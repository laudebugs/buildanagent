/**
 * When a session writes its receipts. Each turn and each code call runs inside `recordingReceipts()`, which writes what
 * is missing once it has ended, after another try with what the app's store refused before. A new turn first writes what
 * a crash left without a receipt. The order is always the same: sign, pass to the app's store, then note the receipt in
 * the log. After a crash between the last two, the same receipt gets the same id again, so the store can tell.
 *
 * Nothing here fails the turn: what the turn did has happened. Every failure goes to `receipts.onError`.
 */
import type { Harness } from "../harness.js";
import { type OwnLog, ownLogOf } from "./own-log.js";
import { newTurnWaits, withReceiptHost } from "./receipt-host.js";
import { receiptStateOf, waitingHelper, waitsOfParent, withReceiptState } from "./receipt-memory.js";
import { helperStartOf, isParentTurnOpen } from "./receipt-parent.js";
import { forgetPurged } from "./receipt-purged.js";
import { type RecordingOptions, type Scope, Series, type SeriesContext } from "./receipt-series.js";
import { type LogUnits, unitsOf } from "./receipt-units.js";
import { turnStateOf } from "./receipts.js";
import { openSession, type Session, storageOf } from "./session.js";

/** While a turn may still go on. */
const ENDED: Scope = { states: new Set(["ended"]), withCutOffCalls: false };
/** When a new turn begins, so the session has moved on from every turn before it. */
const LEFT_BEHIND: Scope = { states: new Set(["ended", "waiting", "open"]), withCutOffCalls: true };
/** In a helper's session that nobody else has open: whatever has no end was cut off, but a person may still answer. */
const CUT_OFF: Scope = { states: new Set(["ended", "open"]), withCutOffCalls: true };

/** One run through a session's log, to write what is missing. */
interface Pass extends SeriesContext {
  /** Whether the store gets the receipts again that it refused before. */
  readonly withRetries: boolean;
  /** Set when the turn that started this helper's session has ended, so the helper needn't wait for it. */
  readonly isParentDone?: boolean;
}

// The helpers whose receipts are done, by their link's id, for each session that started some.
const finishedHelpers = new WeakMap<Session, Set<string>>();

function finishedHelpersOf(session: Session): Set<string> {
  const finished = finishedHelpers.get(session) ?? new Set<string>();
  finishedHelpers.set(session, finished);
  return finished;
}

/**
 * Writes the receipts of one helper, whose parent's turn has ended. Returns whether the app's store has them all: it
 * can refuse one, and another process can have the helper's session open.
 */
async function writeHelper(parent: Pass, childId: string): Promise<boolean> {
  const known = waitingHelper(parent.session, childId);
  const host = parent.host.withSettings(known?.harness.receipts ?? parent.host.settings);
  const registry = known?.harness.registry ?? parent.registry;
  const { options, withRetries } = parent;
  const wanted = { host, registry, options, withRetries, isParentDone: true };
  if (known?.session.writable() === true) return writeReceipts({ ...wanted, session: known.session, scope: ENDED });
  const { lock, ...unlocked } = storageOf(parent.session).options;
  const key = { userId: parent.session.key.userId, sessionId: childId };
  const handle = await lock?.acquire(key);
  if (lock === undefined || handle === undefined || handle === "would_block") return false;
  const session = await openSession({ ...unlocked, key, lock: { acquire: async () => handle } });
  try {
    return await writeReceipts({ ...wanted, session, scope: CUT_OFF });
  } finally {
    await session.close();
  }
}

/** Writes the receipts of the helpers that a turn started, once that turn is over. */
async function writeHelpers(pass: Pass, log: OwnLog, { turnOf }: LogUnits): Promise<void> {
  const finished = finishedHelpersOf(pass.session);
  for (const link of log.own) {
    if (link.type !== "subagent_link" || finished.has(link.id)) continue;
    const turn = turnOf(link.id);
    if (turn?.hasReceipts !== true) continue;
    const isOver = [...turn.ends.keys()].some((end) => {
      const entries = log.between(turn.firstEntryId, end);
      return pass.scope.states.has(turnStateOf(entries)) && entries.includes(link);
    });
    if (!isOver) continue;
    try {
      if (await writeHelper(pass, link.childSession)) finished.add(link.id);
    } catch (error) {
      pass.host.report({ error });
    }
  }
}

/** Returns whether the app's store has every receipt of the session. */
async function runPass(pass: Pass, harness: Harness<never> | undefined): Promise<boolean> {
  const { session, state } = pass;
  await forgetPurged(session, state);
  const log = await ownLogOf(session);
  const logUnits = unitsOf(log);
  for (const entryId of state.notes.keys()) if (logUnits.isLeftOut(entryId)) state.notes.delete(entryId);
  await writeHelpers(pass, log, logUnits);
  const start = await helperStartOf(session, log);
  const series = new Series(pass, log, start);
  if (start !== undefined && pass.isParentDone !== true && isParentTurnOpen(start)) {
    if (harness !== undefined) state.helper = { session, harness };
    await series.saveUnwritten();
    return false;
  }
  if (pass.withRetries) await series.retryUnstored();
  const areAllWritten = await series.writeMissing(logUnits.units);
  // The app has heard why a receipt failed, but not that the log can't keep what a later try needs.
  if (!areAllWritten) await series.saveUnwritten().catch((error: unknown) => pass.host.report({ error }));
  const isDone = areAllWritten && series.isStored();
  // The parent's next turn writes what is left of a helper's receipts, with the helper's own harness.
  if (isDone) delete state.helper;
  else if (start !== undefined && harness !== undefined) state.helper = { session, harness };
  return isDone;
}

/**
 * Writes a session's missing receipts, after any that are being written now, and returns whether the app's store has
 * them all. It never rejects.
 */
async function writeReceipts(
  wanted: Omit<Pass, "state">,
  { harness, isInsideTurn = false }: { readonly harness?: Harness<never>; readonly isInsideTurn?: boolean } = {},
): Promise<boolean> {
  return withReceiptState(wanted.session, (state) => {
    const next = state.queue.then(async () => {
      // A turn that runs now writes to the log, and its own end writes what is missing.
      if (state.running > (isInsideTurn ? 1 : 0)) return false;
      try {
        return await runPass({ ...wanted, state }, harness);
      } catch (error) {
        wanted.host.report({ error });
        return false;
      }
    });
    state.queue = next;
    return next;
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
    if (state.running === 0) state.waits = waitsOfParent(session) ?? newTurnWaits();
    state.running += 1;
    try {
      // The turn can save its notes to the log before its end writes a receipt.
      await forgetPurged(session, state).catch(() => state.notes.clear());
      return await task();
    } finally {
      state.running -= 1;
      await withReceiptHost(settings, options.signal, state.waits, (host) => {
        const wanted = { session, host, registry, scope: ENDED, options, withRetries: true };
        return writeReceipts(wanted, { harness: harness as Harness<never> });
      });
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
  await withReceiptHost(settings, options.signal, receiptStateOf(session).waits, (host) => {
    const wanted = { session, host, registry, scope: LEFT_BEHIND, options, withRetries: false };
    return writeReceipts(wanted, { isInsideTurn: true });
  });
}
