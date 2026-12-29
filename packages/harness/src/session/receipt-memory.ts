/**
 * What this process knows about a session's calls and its log doesn't hold, kept until their receipt is written or the
 * log holds it. It is kept by session and not by `Session` object, because a host may close a session while a turn waits
 * and open it again.
 */
import type { SignedReceipt } from "@buildanagent/agent-safety";
import type { Harness } from "../harness.js";
import { type DecisionNote, decisionNoteOf, type Judgment, markAsNoted } from "../permissions/decision-notes.js";
import type { PolicySession, RecordedEntry } from "../permissions/types.js";
import type { ChangedInput, LoggedCall } from "./receipt-calls.js";
import { newTurnWaits, type TurnWaits } from "./receipt-host.js";
import type { CallMemory, CheckedCall, JudgedCheck } from "./receipts.js";
import { mayHaveWritten } from "./resume.js";
import { type Session, storageOf } from "./session.js";
import type { SessionKey, SessionStore } from "./store.js";

/** Why a decision fell as it did. Another pipeline than the harness's own doesn't say. */
export interface DecisionMemory {
  readonly reason?: string;
  /** What its checks were given and found. Left out when no check covers the call. */
  readonly checked?: CheckedCall;
}

/** What this process knows about one log entry. */
export interface EntryNote {
  /** Of a decision, until the log holds it too. */
  readonly decision?: DecisionMemory;
  /** Whether a receipt can read otherwise without the note, so that the log must hold it when this process may end. */
  readonly mustOutlastProcess?: boolean;
  /** Of a result: whether the tool's `execute` was called. Left out when that isn't certain. */
  readonly ran?: boolean;
  /** Of an entry that says only that an input was changed: the input. */
  readonly input?: unknown;
}

/** What the log keeps of a note, as JSON. An empty one still says that the process which wrote the entry lived on. */
export type SavedNote = DecisionMemory & Pick<EntryNote, "ran">;

/** A signed receipt that the app's store has yet to take. */
export interface UnstoredReceipt {
  /** What the store gave back after the wait for it had ended. */
  readonly lateAnswer?: { readonly held: unknown };
}

/** One session's receipts in this process. */
export interface ReceiptState {
  /** The writing of receipts goes one after another. */
  queue: Promise<unknown>;
  /** How many turns and code calls run now. No one else may append to the log while one does. */
  running: number;
  /** What the app's functions may still take while turns run. It starts anew when a turn or code call begins while no other runs. */
  waits: TurnWaits;
  /** How many callers hold this state. It is dropped with the last one, unless it still has something to say. */
  holders: number;
  readonly notes: Map<string, EntryNote>;
  /** The receipts that the store refused in this process, by their id. */
  readonly unstored: Map<SignedReceipt["receiptId"], UnstoredReceipt>;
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

/** What this process keeps for the receipts of `session`. */
export function receiptStateOf(session: Session): ReceiptState {
  const states = statesFor(session);
  const state: ReceiptState = states.get(stateKey(session.key)) ?? {
    queue: Promise.resolve(),
    running: 0,
    waits: newTurnWaits(),
    holders: 0,
    notes: new Map(),
    unstored: new Map(),
  };
  states.set(stateKey(session.key), state);
  return state;
}

/** Runs `task` with the session's state, and drops the state afterwards when nothing needs it. */
export async function withReceiptState<T>(session: Session, task: (state: ReceiptState) => Promise<T>): Promise<T> {
  const state = receiptStateOf(session);
  state.holders += 1;
  try {
    return await task(state);
  } finally {
    state.holders -= 1;
    const isEmpty = state.notes.size === 0 && state.unstored.size === 0 && state.helper === undefined;
    if (state.holders === 0 && isEmpty) statesFor(session).delete(stateKey(session.key));
  }
}

/** The helper `sessionId` of `parent`, when this process ran it and its receipts wait for the parent's turn. */
export function waitingHelper(parent: Session, sessionId: string): OpenHelper | undefined {
  return statesFor(parent).get(stateKey({ userId: parent.key.userId, sessionId }))?.helper;
}

/**
 * What the app's functions may still take in the turn that started this helper, or `undefined` when this process runs no
 * such turn.
 */
export function waitsOfParent(session: Session): TurnWaits | undefined {
  const header = storageOf(session).entries[0];
  if (header?.type !== "session_header" || header.spawn === undefined) return undefined;
  const parentId = header.parent?.sessionId;
  if (parentId === undefined) return undefined;
  const parent = statesFor(session).get(stateKey({ userId: session.key.userId, sessionId: parentId }));
  return parent !== undefined && parent.running > 0 ? parent.waits : undefined;
}

/** Keeps what this process knows about an entry it has written. */
export function rememberEntry(session: Session, entryId: string, note: EntryNote): void {
  receiptStateOf(session).notes.set(entryId, note);
}

const judgedCheckOf = ({ id, result }: Judgment["findings"][number]): JudgedCheck => {
  const { reason, status } = result;
  if (status !== "verdict") return { id, failure: status, reason };
  const { verdict, span } = result;
  return { id, verdict, reason, ...(span === undefined ? {} : { span }) };
};

function decisionMemoryOf({ judgments, reason }: DecisionNote): DecisionMemory {
  const [first, ...others] = judgments;
  if (first === undefined) return { reason };
  // Several lists of checks each got evidence of their own, so the receipt lists all of it, in their order.
  const evidence = others.length === 0 ? first.evidence : judgments.map((judgment) => judgment.evidence);
  return { reason, checked: { evidence, checks: judgments.flatMap(({ findings }) => findings.map(judgedCheckOf)) } };
}

/**
 * The pipeline's view of the log, which writes through `write`. For a harness with receipts, it remembers what the
 * pipeline noted. Without them, nothing would ever let go of that.
 */
export function policySessionFor<H>(
  session: Session,
  { receipts, registry }: Pick<Harness<H>, "receipts" | "registry">,
  write: (entry: RecordedEntry) => Promise<{ readonly id: string }>,
): PolicySession {
  if (receipts === undefined) return { append: write };
  return markAsNoted({
    async append(entry) {
      const stored = await write(entry);
      if (entry.type !== "permission_decision") return stored;
      const note = decisionNoteOf(entry);
      const decision = note === undefined ? {} : decisionMemoryOf(note);
      // A read that was allowed is in no receipt, and a turn can have many.
      const mustOutlastProcess =
        entry.decision !== "allow" || decision.checked !== undefined || mayHaveWritten(registry.get(entry.tool));
      rememberEntry(session, stored.id, { decision, mustOutlastProcess });
      return stored;
    },
  });
}

const INPUT_NOT_KEPT = "The app changed this input before the call ran, and the session log doesn't hold it.";

/** The value of a JSON text that this package wrote, or `undefined` for one that is no longer whole. */
function parsedOrNothing(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** The input that a call ran with: from the log, from this process, or a sentence that says it is gone. */
function inputKept({ json, entryId }: ChangedInput, notes: ReceiptState["notes"]): unknown {
  const saved = parsedOrNothing(json);
  if (saved !== undefined) return saved;
  const { input = INPUT_NOT_KEPT } = notes.get(entryId) ?? {};
  return input;
}

/** What an entry's `receipt_data` says about it. */
function savedNote(json: string | undefined): SavedNote | undefined {
  // Only this package writes these entries, and a purged one is empty.
  return json === undefined ? undefined : (parsedOrNothing(json) as SavedNote | undefined);
}

/**
 * What is known of a call beside its log entries: from this process, or from `savedChecks`, which holds the JSON of what
 * the log keeps by the entry's id. When neither knows a decision, a crash took what its checks said. An
 * earlier answer that covers a call is a decision of its own, and no check ran for it.
 */
export function recallCall(
  { events, result, changedInput }: LoggedCall,
  { notes }: ReceiptState,
  savedChecks: ReadonlyMap<string, string>,
): CallMemory {
  const decisionOf = ({ id }: { readonly id: string }) => notes.get(id)?.decision ?? savedNote(savedChecks.get(id));
  const decisions = events.filter((event) => event.type === "permission_decision");
  const last = decisions.at(-1);
  const judged = decisions.findLast(({ by }) => by !== "sticky");
  const judgedDecision = judged === undefined ? undefined : decisionOf(judged);
  const checked = judged !== undefined && judgedDecision === undefined ? "lost" : judgedDecision?.checked;
  const reason = last === undefined ? undefined : decisionOf(last)?.reason;
  const ran = result === undefined ? undefined : (notes.get(result.id) ?? savedNote(savedChecks.get(result.id)))?.ran;
  const input = changedInput === undefined ? undefined : inputKept(changedInput, notes);
  return {
    ...(ran === undefined ? {} : { ran }),
    ...(input === undefined ? {} : { input }),
    ...(reason === undefined ? {} : { reason }),
    ...(checked === undefined ? {} : { checked }),
  };
}
