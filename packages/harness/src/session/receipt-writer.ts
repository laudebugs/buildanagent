/**
 * When a session writes its receipts. Each turn and each code call runs inside `recordingReceipts()`, which writes what
 * is missing once it has ended. A new turn first writes what a crash left without a receipt. The order is always the
 * same: sign, pass to the app's store, then note the receipt in the log. After a crash between the last two, the same
 * receipt gets the same id again, so the store can tell.
 *
 * Nothing here fails the turn: what the turn did has happened. Every failure goes to `receipts.onError`.
 */
import { receiptHash, type SignedReceipt, signReceipt } from "@buildanagent/agent-safety";
import type { ReceiptWrittenEntry, SessionEntry } from "@buildanagent/protocol";
import type { Clock } from "@buildanagent/sdk/testing";
import type { Harness } from "../harness.js";
import { type OwnLog, ownLogOf } from "./own-log.js";
import { type ReceiptState, recallCall, waitingHelper, withReceiptState } from "./receipt-memory.js";
import { type HelperStart, helperStartOf, isParentTurnOpen, receiptParentOf } from "./receipt-parent.js";
import type { ReceiptFailure, ReceiptSettings } from "./receipt-settings.js";
import { type LogUnits, type ReceiptUnit, unitsOf } from "./receipt-units.js";
import {
  codeCallReceipt,
  escalationReceipt,
  type LoggedTurn,
  type ReceiptBody,
  type ReceiptSource,
  turnReceipt,
  turnsOf,
} from "./receipts.js";
import { openSession, type Session, storageOf } from "./session.js";

/** Where the ids and times of the log's entries come from, as in the turn that is recorded. */
export interface RecordingOptions {
  readonly clock?: Clock;
  readonly newId?: () => string;
}

/** Which turns to write: by their state, and whether a code call without a result was cut off by a crash. */
interface Scope {
  readonly states: ReadonlySet<LoggedTurn["state"]>;
  readonly withCutOffCalls: boolean;
}

/** While a turn may still go on. */
const ENDED: Scope = { states: new Set(["ended"]), withCutOffCalls: false };
/** When a new turn begins, so the session has moved on from every turn before it. */
const LEFT_BEHIND: Scope = { states: new Set(["ended", "waiting", "open"]), withCutOffCalls: true };
/** In a helper's session that nobody else has open: whatever has no end was cut off, but a person may still answer. */
const CUT_OFF: Scope = { states: new Set(["ended", "open"]), withCutOffCalls: true };

/** One run through a session's log, to write what is missing. */
interface Pass {
  readonly session: Session;
  readonly settings: ReceiptSettings;
  readonly registry: ReceiptSource["registry"];
  readonly state: ReceiptState;
  readonly scope: Scope;
  readonly options: RecordingOptions;
  /** Set when the turn that started this helper's session has ended, so the helper needn't wait for it. */
  readonly isParentDone?: boolean;
}

// What a session's log can't note: the ends that need no receipt, and the helpers whose receipts are done.
const finishedIds = new WeakMap<Session, Set<string>>();

function finishedIn(session: Session): Set<string> {
  const finished = finishedIds.get(session) ?? new Set<string>();
  finishedIds.set(session, finished);
  return finished;
}

function report({ onError }: ReceiptSettings, failure: ReceiptFailure): void {
  try {
    const returned: unknown = onError(failure);
    Promise.resolve(returned).catch(() => undefined);
  } catch {
    // The app's own report failed, and the turn must not.
  }
}

async function readSecrets({ secrets }: ReceiptSettings): Promise<readonly string[]> {
  const known: unknown = await secrets();
  if (Array.isArray(known) && known.every((secret) => typeof secret === "string")) return known;
  throw new TypeError("receipts.secrets must return a list of texts, so no receipt was written");
}

/** The id of a receipt, which is the same whenever the harness writes the receipt that ends at this entry. */
async function receiptIdOf({ key }: Session, lastEntryId: string): Promise<string> {
  const name = JSON.stringify(["buildanagent.session-receipt", key.userId, key.sessionId, lastEntryId]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const timeOf = ({ clock }: RecordingOptions): Date => (clock === undefined ? new Date() : new Date(clock.now()));

/**
 * Passes a receipt to the app's store and returns the hash of the receipt the store holds, which can be from before a
 * crash.
 */
async function storedReceiptHash({ store }: ReceiptSettings, receipt: SignedReceipt): Promise<string> {
  // A store in plain JavaScript may return nothing.
  const held: SignedReceipt | undefined = await store(receipt);
  if (held?.receiptId !== receipt.receiptId || held.sessionId !== receipt.sessionId || held.turnId !== receipt.turnId) {
    throw new TypeError(`receipts.store must return the receipt it holds with the id ${receipt.receiptId}`);
  }
  return receiptHash(held);
}

type ReceiptNote = Extract<SessionEntry, { type: "receipt_written" }>;

async function noteReceipt({ session, options }: Pass, body: ReceiptWrittenEntry): Promise<void> {
  const newId = options.newId ?? (() => globalThis.crypto.randomUUID());
  const timestamp = timeOf(options).toISOString();
  await session.append([{ id: newId(), parentId: session.head(), timestamp, origin: "harness", ...body }]);
}

/** Thrown in place of an error that `onError` has heard of. */
const ALREADY_REPORTED = new Error("the secrets couldn't be read");

/** The receipts of one session: which ones are missing, and the hash that the next one names. */
class Series {
  readonly #pass: Pass;
  readonly #log: OwnLog;
  readonly #start: HelperStart | undefined;
  readonly #written: ReceiptNote[];
  readonly #inherited: ReadonlySet<string>;
  #previousHash: string | null;

  constructor(pass: Pass, log: OwnLog, start: HelperStart | undefined) {
    this.#pass = pass;
    this.#log = log;
    this.#start = start;
    this.#written = log.own.filter((entry) => entry.type === "receipt_written");
    this.#inherited = new Set(log.inherited.map((entry) => entry.id));
    this.#previousHash = this.#written.at(-1)?.hash ?? null;
  }

  /** The entries of `path` that an earlier receipt of the same turn covers, or that another session wrote. */
  #coveredOn(path: readonly SessionEntry[], turnId: string): ReadonlySet<string> {
    const notedEnds = new Set(this.#written.flatMap((note) => (note.turnId === turnId ? [note.lastEntryId] : [])));
    const last = path.findLastIndex(({ id }) => notedEnds.has(id) || this.#inherited.has(id));
    return new Set(path.slice(0, last + 1).map(({ id }) => id));
  }

  /** The seven steps of a unit's receipt, `"later"` for a unit that isn't over, or `undefined` when it needs none. */
  async #bodyOf(unit: ReceiptUnit, secrets: readonly string[]): Promise<ReceiptBody | "later" | undefined> {
    const { registry, scope, state } = this.#pass;
    const path = this.#log.pathTo(unit.lastEntryId);
    const covered = this.#coveredOn(path, unit.turnId);
    const source: ReceiptSource = {
      registry,
      secrets,
      memoryOf: (call) => recallCall(call, state),
      isCovered: (entryId) => covered.has(entryId),
    };
    if (unit.kind !== "turn") {
      if (!unit.hasResult && !scope.withCutOffCalls) return "later";
      const receiptOf = unit.kind === "code_call" ? codeCallReceipt : escalationReceipt;
      const body = await receiptOf(path, unit.turnId, source);
      // Without a result, the call may still wait for its answer.
      return body === undefined && !unit.hasResult ? "later" : body;
    }
    const turn = turnsOf(path).at(-1);
    if (turn === undefined || !scope.states.has(turn.state)) return "later";
    const body = await turnReceipt(path, turn, source, this.#isReplyLost(turn));
    return body === undefined && turn.state !== "ended" ? "later" : body;
  }

  /** Whether a crash ended the turn. One that this process saw end as aborted was stopped on purpose. */
  #isReplyLost({ entries, state }: LoggedTurn): boolean {
    if (state === "open") return true;
    const end = entries.findLast((entry) => entry.type === "turn_end");
    return end?.type === "turn_end" && end.stopReason === "aborted" && !this.#pass.state.notes.has(end.id);
  }

  async #sign(unit: ReceiptUnit, body: ReceiptBody, secrets: readonly string[]): Promise<SignedReceipt> {
    const { session, settings, options } = this.#pass;
    const { userId, sessionId } = session.key;
    const receiptId = await receiptIdOf(session, unit.lastEntryId);
    const parent = this.#start === undefined ? undefined : await receiptParentOf(this.#start, secrets);
    return signReceipt(
      {
        ...body,
        sessionId,
        userId: userId.trim() === "" ? { status: "none" } : userId,
        ...(parent === undefined ? {} : { parent }),
        previousReceiptHash: this.#previousHash,
      },
      settings.signer,
      { generateId: () => receiptId, now: () => timeOf(options) },
    );
  }

  /** Drops what this process remembers of a unit's calls, once their receipt is written or they need none. */
  #forget({ kind, lastEntryId, turnId }: ReceiptUnit): void {
    const { notes } = this.#pass.state;
    const path = this.#log.pathTo(lastEntryId);
    // A code call can stand inside a turn that still waits, whose notes its own receipt needs.
    const entries =
      kind === "turn"
        ? (turnsOf(path).at(-1)?.entries ?? [])
        : path.filter((entry) => "callId" in entry && entry.callId === turnId);
    for (const { id } of entries) notes.delete(id);
  }

  async #write(unit: ReceiptUnit, secretsOnce: () => Promise<readonly string[]>): Promise<void> {
    const { settings, session } = this.#pass;
    // Most units need no receipt, so build a draft before reading the secrets. Blanking them out changes only text, never
    // whether there is a receipt, so the second build returns a body too.
    const draft = await this.#bodyOf(unit, []);
    if (draft === "later") return;
    if (draft === undefined) {
      finishedIn(session).add(unit.lastEntryId);
      this.#forget(unit);
      return;
    }
    const secrets = await secretsOnce();
    const body = (await this.#bodyOf(unit, secrets)) as ReceiptBody;
    const receipt = await this.#sign(unit, body, secrets);
    let hash = await receiptHash(receipt);
    let stored = true;
    try {
      hash = await storedReceiptHash(settings, receipt);
    } catch (error) {
      stored = false;
      report(settings, { error, receipt });
    }
    const { turnId, receiptId } = receipt;
    const note: ReceiptWrittenEntry = {
      type: "receipt_written",
      turnId,
      lastEntryId: unit.lastEntryId,
      receiptId,
      hash,
      stored,
    };
    this.#previousHash = hash;
    await noteReceipt(this.#pass, note);
    this.#forget(unit);
  }

  /** Writes every missing receipt, the oldest first. One that can't be signed doesn't stop the others. */
  async writeMissing(units: readonly ReceiptUnit[]): Promise<void> {
    const { settings, session } = this.#pass;
    const noted = new Set(this.#written.map((note) => note.lastEntryId));
    const missing = units.filter(({ lastEntryId }) => !noted.has(lastEntryId) && !finishedIn(session).has(lastEntryId));
    let secrets: Promise<readonly string[]> | undefined;
    const secretsOnce = () => {
      // One failure to read the secrets keeps every receipt back, and is one failure.
      secrets ??= readSecrets(settings).catch((error: unknown) => {
        report(settings, { error });
        throw ALREADY_REPORTED;
      });
      return secrets;
    };
    for (const unit of missing) {
      try {
        await this.#write(unit, secretsOnce);
      } catch (error) {
        if (error !== ALREADY_REPORTED) report(settings, { error });
      }
    }
  }
}

/** Writes the receipts of one helper, whose parent's turn has ended. Returns false when another process has it open. */
async function writeHelper(parent: Pass, childId: string): Promise<boolean> {
  const known = waitingHelper(parent.session, childId);
  const settings = known?.harness.receipts ?? parent.settings;
  const registry = known?.harness.registry ?? parent.registry;
  const { options } = parent;
  if (known?.session.writable() === true) {
    await writeReceipts({ session: known.session, settings, registry, scope: ENDED, options, isParentDone: true });
    return true;
  }
  const { lock, ...unlocked } = storageOf(parent.session).options;
  const key = { userId: parent.session.key.userId, sessionId: childId };
  const handle = await lock?.acquire(key);
  if (lock === undefined || handle === undefined || handle === "would_block") return false;
  const session = await openSession({ ...unlocked, key, lock: { acquire: async () => handle } });
  try {
    await writeReceipts({ session, settings, registry, scope: CUT_OFF, options, isParentDone: true });
  } finally {
    await session.close();
  }
  return true;
}

/** Writes the receipts of the helpers that a turn started, once that turn is over. */
async function writeHelpers(pass: Pass, log: OwnLog, { turnOf }: LogUnits): Promise<void> {
  const finished = finishedIn(pass.session);
  for (const link of log.own) {
    if (link.type !== "subagent_link" || finished.has(link.id)) continue;
    const turn = turnOf(link.id);
    if (turn?.hasReceipts !== true) continue;
    const isOver = [...turn.lastEntryIds].some((end) => {
      const path = log.pathTo(end);
      const state = turnsOf(path).at(-1)?.state;
      return state !== undefined && pass.scope.states.has(state) && path.includes(link);
    });
    if (!isOver) continue;
    try {
      if (await writeHelper(pass, link.childSession)) finished.add(link.id);
    } catch (error) {
      report(pass.settings, { error });
    }
  }
}

async function runPass(pass: Pass, harness: Harness<never> | undefined): Promise<void> {
  const { session, state } = pass;
  const log = await ownLogOf(session);
  const logUnits = unitsOf(log);
  await writeHelpers(pass, log, logUnits);
  const start = await helperStartOf(session, log);
  if (start !== undefined && pass.isParentDone !== true && isParentTurnOpen(start)) {
    if (harness !== undefined) state.helper = { session, harness };
    return;
  }
  delete state.helper;
  await new Series(pass, log, start).writeMissing(logUnits.units);
}

/** Writes a session's missing receipts, after any that are being written now. It never rejects. */
async function writeReceipts(
  wanted: Omit<Pass, "state">,
  { harness, isInsideTurn = false }: { readonly harness?: Harness<never>; readonly isInsideTurn?: boolean } = {},
): Promise<void> {
  await withReceiptState(wanted.session, async (state) => {
    const next = state.queue.then(async () => {
      // A turn that runs now writes to the log, and its own end writes what is missing.
      if (state.running > (isInsideTurn ? 1 : 0)) return;
      try {
        await runPass({ ...wanted, state }, harness);
      } catch (error) {
        report(wanted.settings, { error });
      }
    });
    state.queue = next;
    await next;
  });
}

/**
 * Runs one turn or one code call of a session, and writes the receipts that are missing once it has ended. Without the
 * harness's `receipts`, it only runs `task`.
 */
export async function recordingReceipts<H, T>(
  session: Session,
  harness: Harness<H>,
  options: RecordingOptions,
  task: () => Promise<T>,
): Promise<T> {
  const { receipts: settings, registry } = harness;
  if (settings === undefined) return task();
  return withReceiptState(session, async (state) => {
    // Receipts of this session that another turn's end writes come first, because two writers can't share the log.
    let queue: Promise<unknown> | undefined;
    while (queue !== state.queue) {
      queue = state.queue;
      await queue;
    }
    state.running += 1;
    try {
      return await task();
    } finally {
      state.running -= 1;
      const wanted = { session, settings, registry, scope: ENDED, options };
      await writeReceipts(wanted, { harness: harness as Harness<never> });
    }
  });
}

/** Writes the receipts of everything the session moves on from, inside a turn that is about to begin. */
export async function writeLeftBehind<H>(
  session: Session,
  { receipts: settings, registry }: Harness<H>,
  options: RecordingOptions,
): Promise<void> {
  if (settings === undefined) return;
  await writeReceipts({ session, settings, registry, scope: LEFT_BEHIND, options }, { isInsideTurn: true });
}
