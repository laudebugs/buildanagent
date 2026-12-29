/**
 * One session's receipts as a series: which are missing, which the app's store has yet to take, and the hash that the
 * next one names. The log says all of it. A receipt that the store refused is kept in the log, signed as it is, so that
 * the same receipt goes to the store again, from another process too.
 */
import { receiptHash, type SignedReceipt } from "@buildanagent/agent-safety";
import type { ReceiptDataEntry, ReceiptWrittenEntry, SessionEntry } from "@buildanagent/protocol";
import type { Clock } from "@buildanagent/sdk/testing";
import { HarnessError } from "../errors.js";
import type { OwnLog } from "./own-log.js";
import { appendReceiptData, receiptDataIn } from "./receipt-data.js";
import { isReceiptTimeout, type ReceiptHost } from "./receipt-host.js";
import { type ReceiptState, recallCall } from "./receipt-memory.js";
import { type HelperStart, receiptParentOf } from "./receipt-parent.js";
import { saveNotes } from "./receipt-saving.js";
import type { ReceiptUnit } from "./receipt-units.js";
import {
  approvalLogOf,
  codeCallReceipt,
  escalationReceipt,
  type LoggedTurn,
  type ReceiptBody,
  type ReceiptSource,
  turnReceipt,
  turnStateOf,
} from "./receipts.js";
import type { Session } from "./session.js";
import { sha256Hex } from "./sha256.js";

/** Where the ids and times of the log's entries come from, as in the turn that is recorded, and what stops that turn. */
export interface RecordingOptions {
  readonly clock?: Clock;
  readonly newId?: () => string;
  readonly signal?: AbortSignal;
}

/** Which turns to write: by their state, and whether a code call without a result was cut off by a crash. */
export interface Scope {
  readonly states: ReadonlySet<LoggedTurn["state"]>;
  readonly withCutOffCalls: boolean;
}

/** What writing the receipts of one session needs. */
export interface SeriesContext {
  readonly session: Session;
  readonly host: ReceiptHost;
  readonly registry: ReceiptSource["registry"];
  readonly state: ReceiptState;
  readonly scope: Scope;
  readonly options: RecordingOptions;
}

// The units that need no receipt, which the log can't note, by the id of their last entry.
const finishedUnits = new WeakMap<Session, Set<string>>();

function finishedUnitsOf(session: Session): Set<string> {
  const finished = finishedUnits.get(session) ?? new Set<string>();
  finishedUnits.set(session, finished);
  return finished;
}

/** The id of a receipt, which is the same whenever the harness writes the receipt that ends at this entry. */
function receiptIdOf({ key }: Session, lastEntryId: string): Promise<string> {
  const name = JSON.stringify(["buildanagent.session-receipt", key.userId, key.sessionId, lastEntryId]);
  return sha256Hex(new TextEncoder().encode(name));
}

const timeOf = ({ clock }: RecordingOptions): Date => (clock === undefined ? new Date() : new Date(clock.now()));

/** The hash of the receipt that the store says it holds for `receipt`, which can be one from before a crash. */
async function hashOfHeld(held: unknown, { receiptId, sessionId, turnId }: SignedReceipt): Promise<string> {
  // A store in plain JavaScript may return nothing.
  const given = held as SignedReceipt | undefined;
  if (given?.receiptId !== receiptId || given.sessionId !== sessionId || given.turnId !== turnId) {
    throw new TypeError(`receipts.store must return the receipt it holds with the id ${receiptId}`);
  }
  return receiptHash(given);
}

/**
 * The receipts that the app was told its store never gets. The log notes a receipt once as not stored when the store
 * refuses it, and once more after that.
 */
function givenUpIn(entries: readonly SessionEntry[]): Set<string> {
  const refused = new Set<string>();
  const givenUp = new Set<string>();
  for (const entry of entries) {
    if (entry.type !== "receipt_written" || entry.stored) continue;
    if (refused.has(entry.receiptId)) givenUp.add(entry.receiptId);
    refused.add(entry.receiptId);
  }
  return givenUp;
}

/** Thrown in place of an error that `onError` has heard of. */
const ALREADY_REPORTED = new Error("the secrets couldn't be read");

/** The receipts of one session. */
export class Series {
  readonly #context: SeriesContext;
  readonly #log: OwnLog;
  readonly #start: HelperStart | undefined;
  /** The latest note of each receipt, in the order the receipts were signed. */
  readonly #notes: Map<string, ReceiptWrittenEntry>;
  /** The ids of the receipts that the store never took and never will, which the app was told. */
  readonly #givenUp: Set<string>;
  readonly #inherited: ReadonlySet<string>;
  /** What a process has saved of its notes on the log's entries. */
  readonly #savedChecks: ReadonlyMap<string, string>;
  readonly #approvals: ReceiptSource["approvals"];
  #secrets: Promise<readonly string[]> | undefined;

  constructor(context: SeriesContext, log: OwnLog, start: HelperStart | undefined) {
    const whole = [...log.inherited, ...log.own];
    this.#context = context;
    this.#log = log;
    this.#start = start;
    this.#notes = new Map(
      log.own.flatMap((entry) => (entry.type === "receipt_written" ? [[entry.receiptId, entry]] : [])),
    );
    this.#givenUp = givenUpIn(log.own);
    this.#inherited = new Set(log.inherited.map((entry) => entry.id));
    this.#savedChecks = receiptDataIn(whole, "checks");
    this.#approvals = approvalLogOf(whole);
  }

  /** Whether the app's store has every receipt of the session, but for those that the app was told it won't get. */
  isStored(): boolean {
    return [...this.#notes.values()].every(({ stored, receiptId }) => stored || this.#givenUp.has(receiptId));
  }

  async #append(body: ReceiptDataEntry | ReceiptWrittenEntry): Promise<SessionEntry> {
    const { session, options } = this.#context;
    const newId = options.newId ?? (() => globalThis.crypto.randomUUID());
    const timestamp = timeOf(options).toISOString();
    const entry = { id: newId(), parentId: session.head(), timestamp, origin: "harness" as const, ...body };
    const [stored] = await session.append([entry]);
    return stored as SessionEntry;
  }

  async #note(note: ReceiptWrittenEntry): Promise<void> {
    await this.#append(note);
    this.#notes.set(note.receiptId, note);
  }

  /** The known secrets, read once. One failure keeps every receipt back, and is one failure. */
  #readSecrets(): Promise<readonly string[]> {
    const { host } = this.#context;
    this.#secrets ??= host.secretsForReceipts().catch((error: unknown) => {
      host.report({ error });
      throw ALREADY_REPORTED;
    });
    return this.#secrets;
  }

  /**
   * Whether an earlier receipt of the same turn covers an entry, or another session wrote it. A turn that a person went
   * back to has a receipt for another branch, and both branches share their first entries.
   */
  #coveredIn({ turnId, firstEntryId }: ReceiptUnit): (entryId: string) => boolean {
    const earlier = [...this.#notes.values()].filter((note) => note.turnId === turnId);
    const noted = earlier.flatMap(({ lastEntryId }) => this.#log.between(firstEntryId, lastEntryId));
    const covered = new Set(noted.map(({ id }) => id));
    return (entryId) => covered.has(entryId) || this.#inherited.has(entryId);
  }

  /** The seven steps of a unit's receipt, `"later"` for a unit that isn't over, or `undefined` when it needs none. */
  async #bodyOf(
    unit: ReceiptUnit,
    entries: readonly SessionEntry[],
    secrets: readonly string[],
  ): Promise<ReceiptBody | "later" | undefined> {
    const { registry, scope, state } = this.#context;
    const { kind, turnId, hasResult } = unit;
    const source: ReceiptSource = {
      registry,
      secrets,
      approvals: this.#approvals,
      memoryOf: (call) => recallCall(call, state, this.#savedChecks),
      isCovered: this.#coveredIn(unit),
    };
    if (kind !== "turn") {
      if (!hasResult && !scope.withCutOffCalls) return "later";
      const body =
        kind === "code_call"
          ? await codeCallReceipt(entries, source)
          : await escalationReceipt(entries, turnId, source);
      // Without a result, the call may still wait for its answer.
      return body === undefined && !hasResult ? "later" : body;
    }
    const turn: LoggedTurn = { turnId, entries, state: turnStateOf(entries) };
    if (!scope.states.has(turn.state)) return "later";
    const body = await turnReceipt(turn, source, this.#isReplyLost(turn));
    return body === undefined && turn.state !== "ended" ? "later" : body;
  }

  /** Whether a crash ended the turn. One that this process saw end as aborted was stopped on purpose. */
  #isReplyLost({ entries, state }: LoggedTurn): boolean {
    if (state === "open") return true;
    const end = entries.findLast((entry) => entry.type === "turn_end");
    if (end?.type !== "turn_end" || end.stopReason !== "aborted") return false;
    return !this.#context.state.notes.has(end.id) && !this.#savedChecks.has(end.id);
  }

  async #sign(unit: ReceiptUnit, body: ReceiptBody, secrets: readonly string[]): Promise<SignedReceipt> {
    const { session, host, options } = this.#context;
    const { userId, sessionId } = session.key;
    const receiptId = await receiptIdOf(session, unit.lastEntryId);
    const parent = this.#start === undefined ? undefined : await receiptParentOf(this.#start, secrets);
    return host.sign(
      {
        ...body,
        sessionId,
        userId: userId.trim() === "" ? { status: "none" } : userId,
        ...(parent === undefined ? {} : { parent }),
        previousReceiptHash: [...this.#notes.values()].at(-1)?.hash ?? null,
      },
      { generateId: () => receiptId, now: () => timeOf(options) },
    );
  }

  /** Drops what this process remembers of a unit's calls, once their receipt is written or they need none. */
  #forget({ kind, turnId }: ReceiptUnit, entries: readonly SessionEntry[]): void {
    const { notes } = this.#context.state;
    // A code call can stand inside a turn that still waits, whose notes its own receipt needs.
    const isOfUnit = (entry: SessionEntry) => kind === "turn" || ("callId" in entry && entry.callId === turnId);
    for (const entry of entries) {
      if (isOfUnit(entry) || (entry.type === "receipt_data" && entry.subjectId === turnId)) notes.delete(entry.id);
    }
  }

  /** Passes a receipt to the app's store, and returns the hash of the receipt that the store holds. */
  async #store(receipt: SignedReceipt): Promise<string> {
    const { host, state } = this.#context;
    const { receiptId } = receipt;
    const { lateAnswer } = state.unstored.get(receiptId) ?? {};
    const held =
      lateAnswer === undefined
        ? await host.store(receipt, (late) => {
            const waiting = state.unstored.get(receiptId);
            if (waiting !== undefined) state.unstored.set(receiptId, { ...waiting, lateAnswer: { held: late } });
          })
        : lateAnswer.held;
    const hash = await hashOfHeld(held, receipt);
    state.unstored.delete(receiptId);
    return hash;
  }

  /** Tells the app that a receipt wasn't stored, unless this process has told it so before. */
  #reportUnstored(receipt: SignedReceipt, error: unknown): void {
    const { host, state } = this.#context;
    const isReported = state.unstored.has(receipt.receiptId);
    // An answer that wasn't the receipt is of no use later, so the store is asked again.
    state.unstored.set(receipt.receiptId, {});
    if (!isReported) host.report({ error, receipt });
  }

  /** Stores a new receipt and notes it. When the store refuses it, the log keeps the receipt for the next turn. */
  async #storeNew(receipt: SignedReceipt, lastEntryId: string): Promise<void> {
    const { turnId, receiptId } = receipt;
    const note = { type: "receipt_written" as const, turnId, lastEntryId, receiptId };
    let hash: string;
    try {
      hash = await this.#store(receipt);
    } catch (error) {
      this.#reportUnstored(receipt, error);
      const copy = { about: "receipt" as const, subjectId: receiptId, json: JSON.stringify(receipt) };
      await appendReceiptData((body) => this.#append(body), copy);
      await this.#note({ ...note, hash: await receiptHash(receipt), stored: false });
      return;
    }
    await this.#note({ ...note, hash, stored: true });
  }

  async #write(unit: ReceiptUnit): Promise<void> {
    const entries = this.#log.between(unit.firstEntryId, unit.lastEntryId);
    // Most units need no receipt, so build a draft before reading the secrets. Blanking them out changes only text, never
    // whether there is a receipt, so the second build returns a body too.
    const draft = unit.hasCall ? await this.#bodyOf(unit, entries, []) : undefined;
    if (draft === "later") return;
    if (draft === undefined) {
      finishedUnitsOf(this.#context.session).add(unit.lastEntryId);
    } else {
      const secrets = await this.#readSecrets();
      const body = (await this.#bodyOf(unit, entries, secrets)) as ReceiptBody;
      await this.#storeNew(await this.#sign(unit, body, secrets), unit.lastEntryId);
    }
    this.#forget(unit, entries);
  }

  /**
   * Runs `work` for each of `items`, in their order. A failure is reported and doesn't stop the others, unless a function
   * of the app gave no answer: the others would wait for it too. Returns whether `work` succeeded for every item.
   */
  async #forEach<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<boolean> {
    const { host } = this.#context;
    let isComplete = true;
    for (const item of items) {
      if (host.isOver()) return false;
      try {
        await work(item);
      } catch (error) {
        if (error === ALREADY_REPORTED) return false;
        host.report({ error });
        if (isReceiptTimeout(error)) return false;
        isComplete = false;
      }
    }
    return isComplete;
  }

  /** Writes every missing receipt, the oldest first. Returns whether none of them failed. */
  async writeMissing(units: readonly ReceiptUnit[]): Promise<boolean> {
    const finished = finishedUnitsOf(this.#context.session);
    const noted = new Set([...this.#notes.values()].map((note) => note.lastEntryId));
    const missing = units.filter(({ lastEntryId }) => !noted.has(lastEntryId) && !finished.has(lastEntryId));
    return this.#forEach(missing, (unit) => this.#write(unit));
  }

  /** Saves what this process alone knows of receipts that aren't written yet, so that it may end before they are. */
  async saveUnwritten(): Promise<void> {
    const { state } = this.#context;
    // The app has heard why the secrets can't be read.
    const readSecrets = () => this.#readSecrets().catch(() => undefined);
    await saveNotes(state, readSecrets, (body) => this.#append(body));
  }

  /** Tells the app once that the store never gets a receipt, because a purge has emptied the log's copy. */
  async #giveUp({ type, turnId, lastEntryId, receiptId, hash }: ReceiptWrittenEntry): Promise<void> {
    const { host, state } = this.#context;
    const why = "a purge deleted data that it may hold, and receipts.store hadn't confirmed it yet";
    const message = `the receipt ${receiptId} of the turn or call ${turnId} is gone from the session log: ${why}`;
    host.report({ error: new HarnessError("receipt_purged", message) });
    state.unstored.delete(receiptId);
    this.#givenUp.add(receiptId);
    await this.#note({ type, turnId, lastEntryId, receiptId, hash, stored: false });
  }

  /** Passes the receipts that the store refused to it again, the oldest first and each as it was signed. */
  async retryUnstored(): Promise<void> {
    const unstored = [...this.#notes.values()].filter(({ stored, receiptId }) => {
      return !stored && !this.#givenUp.has(receiptId);
    });
    if (unstored.length === 0) return;
    const copies = receiptDataIn(this.#log.own, "receipt");
    await this.#forEach(unstored, async (note) => {
      const { turnId, lastEntryId, receiptId, hash } = note;
      const json = copies.get(receiptId);
      if (json === undefined) return;
      if (json === "") return this.#giveUp(note);
      const receipt = JSON.parse(json) as SignedReceipt;
      if ((await receiptHash(receipt)) !== hash) {
        throw new Error(`the session log's copy of the receipt ${receiptId} isn't the one that was signed`);
      }
      let held: string;
      try {
        held = await this.#store(receipt);
      } catch (error) {
        this.#reportUnstored(receipt, error);
        return;
      }
      await this.#note({ type: "receipt_written", turnId, lastEntryId, receiptId, hash: held, stored: true });
    });
  }
}
