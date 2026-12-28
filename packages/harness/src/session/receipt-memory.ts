/**
 * What this process knows about a session's calls and its log doesn't hold, kept until their receipt is written. It is
 * kept by session and not by `Session` object, because a host may close a session while a turn waits and open it again.
 */
import type { Harness } from "../harness.js";
import { type DecisionNote, decisionNoteOf, type Judgment } from "../permissions/decision-notes.js";
import type { PolicySession, RecordedEntry } from "../permissions/types.js";
import type { LoggedCall } from "./receipt-calls.js";
import type { CallMemory, CheckedCall, JudgedCheck } from "./receipts.js";
import { type Session, storageOf } from "./session.js";
import type { SessionKey, SessionStore } from "./store.js";

/** What this process knows about one log entry. */
export interface EntryNote {
  /** Of a decision: why it fell as it did. */
  readonly reason?: string;
  /** Of a decision: what its checks were given and found. Left out when no check covers the call. */
  readonly checked?: CheckedCall;
  /** Of a result: whether the tool's `execute` was called. Left out when that isn't certain. */
  readonly ran?: boolean;
  /** Of a result: the input the tool ran with. */
  readonly input?: unknown;
}

/** One session's receipts in this process. */
export interface ReceiptState {
  /** The writing of receipts goes one after another. */
  queue: Promise<unknown>;
  /** How many turns and code calls run now. No one else may append to the log while one does. */
  running: number;
  /** How many callers hold this state. It is dropped with the last one, unless it still has something to say. */
  holders: number;
  readonly notes: Map<string, EntryNote>;
  /** Set for a helper whose receipts wait for the turn that started it: what that turn's end writes them with. */
  helper?: OpenHelper;
}

/** A helper's session as this process last ran it. */
export interface OpenHelper {
  readonly session: Session;
  readonly harness: Harness<never>;
}

const statesByStore = new WeakMap<SessionStore, Map<string, ReceiptState>>();

const stateKey = ({ userId, sessionId }: SessionKey): string => JSON.stringify([userId, sessionId]);

function statesFor(session: Session): Map<string, ReceiptState> {
  const { store } = storageOf(session).options;
  const states = statesByStore.get(store) ?? new Map<string, ReceiptState>();
  statesByStore.set(store, states);
  return states;
}

function stateOf(session: Session): ReceiptState {
  const states = statesFor(session);
  const state = states.get(stateKey(session.key)) ?? {
    queue: Promise.resolve(),
    running: 0,
    holders: 0,
    notes: new Map<string, EntryNote>(),
  };
  states.set(stateKey(session.key), state);
  return state;
}

/** Runs `task` with the session's state, and drops the state afterwards when nothing needs it. */
export async function withReceiptState<T>(session: Session, task: (state: ReceiptState) => Promise<T>): Promise<T> {
  const state = stateOf(session);
  state.holders += 1;
  try {
    return await task(state);
  } finally {
    state.holders -= 1;
    if (state.holders === 0 && state.notes.size === 0 && state.helper === undefined) {
      statesFor(session).delete(stateKey(session.key));
    }
  }
}

/** The helper `sessionId` of `parent`, when this process ran it and its receipts wait for the parent's turn. */
export function waitingHelper(parent: Session, sessionId: string): OpenHelper | undefined {
  return statesFor(parent).get(stateKey({ userId: parent.key.userId, sessionId }))?.helper;
}

/** Keeps what this process knows about an entry it has written. */
export function rememberEntry(session: Session, entryId: string, note: EntryNote): void {
  stateOf(session).notes.set(entryId, note);
}

const judgedCheckOf = ({ id, result }: Judgment["findings"][number]): JudgedCheck => {
  const { reason, status } = result;
  if (status !== "verdict") return { id, failure: status, reason };
  const { verdict, span } = result;
  return { id, verdict, reason, ...(span === undefined ? {} : { span }) };
};

function entryNoteOf(note: DecisionNote | undefined): EntryNote {
  if (note === undefined) return {};
  const { judgments, reason } = note;
  const [first, ...others] = judgments;
  if (first === undefined) return { reason };
  // Several lists of checks each got evidence of their own, so the receipt lists all of it, in their order.
  const evidence = others.length === 0 ? first.evidence : judgments.map((judgment) => judgment.evidence);
  return { reason, checked: { evidence, checks: judgments.flatMap(({ findings }) => findings.map(judgedCheckOf)) } };
}

/**
 * The pipeline's view of the log, which writes through `write` and remembers what the pipeline noted. `isRemembering`
 * is false for a harness without receipts, which would never let go of what it remembers.
 */
export function rememberingPolicySession(
  session: Session,
  isRemembering: boolean,
  write: (entry: RecordedEntry) => Promise<{ readonly id: string }>,
): PolicySession {
  return {
    async append(entry) {
      const stored = await write(entry);
      if (isRemembering) rememberEntry(session, stored.id, entryNoteOf(decisionNoteOf(entry)));
      return stored;
    },
  };
}

/**
 * What this process remembers of a call. Without a memory of the decision, as after a crash, what the checks said is
 * lost. An earlier answer that covers a call is a decision of its own, and no check ran for it.
 */
export function recallCall({ events, result }: LoggedCall, { notes }: ReceiptState): CallMemory {
  const decisions = events.filter((event) => event.type === "permission_decision");
  const last = decisions.at(-1);
  const judged = decisions.findLast(({ by }) => by !== "sticky");
  const checked = judged === undefined ? undefined : notes.has(judged.id) ? notes.get(judged.id)?.checked : "lost";
  const reason = last === undefined ? undefined : notes.get(last.id)?.reason;
  const { ran, input } = (result === undefined ? undefined : notes.get(result.id)) ?? {};
  return {
    ...(ran === undefined ? {} : { ran }),
    ...(input === undefined ? {} : { input }),
    ...(reason === undefined ? {} : { reason }),
    ...(checked === undefined ? {} : { checked }),
  };
}
