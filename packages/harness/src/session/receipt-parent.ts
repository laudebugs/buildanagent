/**
 * The session that started a helper's: whether its turn still runs, and what a helper's receipt calls the tool call that
 * started the helper. That call's id is settled only when the turn ends, because a later call can have the id that a
 * repeat would get, so a helper's receipts wait for that end.
 */
import type { ReceiptFields } from "@buildanagent/agent-safety";
import { scrubString } from "@buildanagent/agent-safety/secrets";
import type { SessionEntry } from "@buildanagent/protocol";
import { scrubSecrets } from "../credentials/scrub.js";
import { type OwnLog, ownLogOf } from "./own-log.js";
import { callsIn, uniqueCallIds } from "./receipt-calls.js";
import { unitsOf } from "./receipt-units.js";
import { turnStateOf } from "./receipts.js";
import { openSession, type Session, storageOf } from "./session.js";

type ReceiptParent = NonNullable<ReceiptFields["parent"]>;

/** What a helper's session says about its start, and the log of the session that started it. */
export interface HelperStart {
  readonly parentId: string;
  readonly spawn: { readonly spawningCallId?: string; readonly stepId?: string };
  /** The parent's `subagent_link` entry. */
  readonly linkId: string;
  readonly parentLog: OwnLog;
  readonly parentHead: string | null;
}

/** How a helper's session started, or `undefined` for a session that no other one started. */
export async function helperStartOf(session: Session, log: OwnLog): Promise<HelperStart | undefined> {
  const header = log.own[0];
  if (header?.type !== "session_header" || header.spawn === undefined || header.parent === undefined) return undefined;
  const { session: file, entryId: linkId, sessionId } = header.parent;
  // A header from before `sessionId` names only the file, which has the session's id unless the parent was reverted.
  const parentId = sessionId ?? file;
  const { store, index } = storageOf(session).options;
  const parent = await openSession({ store, index, key: { userId: session.key.userId, sessionId: parentId } });
  const parentLog = await ownLogOf(parent);
  return { parentId, spawn: header.spawn, linkId, parentLog, parentHead: parent.head() };
}

const hasEntry = (entries: readonly SessionEntry[], id: string): boolean => entries.some((entry) => entry.id === id);

/**
 * Whether the turn that started the helper still runs or waits, so that its end writes the helper's receipts. A turn
 * that the parent's session has moved on from never ends, and one without receipts writes none.
 */
export function isParentTurnOpen({ linkId, parentHead, parentLog }: HelperStart): boolean {
  if (parentHead === null) return false;
  const { turnOf } = unitsOf(parentLog);
  const turn = turnOf(linkId);
  if (turn?.hasReceipts !== true || turnOf(parentHead) !== turn) return false;
  const entries = parentLog.between(turn.firstEntryId, parentHead);
  return turnStateOf(entries) !== "ended" && hasEntry(entries, linkId);
}

/** The id that the parent's receipt gives the call that started the helper. An id that no call has stays as it is. */
async function callIdInParentReceipt(start: HelperStart, callId: string, secrets: readonly string[]): Promise<string> {
  const { linkId, parentLog } = start;
  const turn = unitsOf(parentLog).turnOf(linkId);
  if (turn === undefined) return callId;
  const branches = [...turn.ends.keys()].map((end) => parentLog.between(turn.firstEntryId, end));
  const branch = branches.find((entries) => hasEntry(entries, linkId));
  if (branch === undefined) return callId;
  const entries = branch.map((entry) => scrubSecrets(entry, secrets));
  const position = new Map(entries.map((entry, index) => [entry.id, index]));
  const linkedAt = position.get(linkId) ?? -1;
  const calls = await callsIn(entries, "model");
  const ids = uniqueCallIds(calls.map((call) => call.callId));
  const candidates = calls.flatMap((call, index) => {
    const wasOpen = call.result === undefined || (position.get(call.result.id) as number) > linkedAt;
    const isMade = (position.get(call.entryId) as number) < linkedAt;
    return call.callId === callId && isMade && wasOpen ? [ids[index] as string] : [];
  });
  return candidates[0] ?? callId;
}

/** The `parent` of a helper's receipts, with `secrets` blanked out of the call's id as in the parent's receipt. */
export async function receiptParentOf(start: HelperStart, secrets: readonly string[]): Promise<ReceiptParent> {
  const { parentId: sessionId, spawn } = start;
  if (spawn.spawningCallId === undefined) {
    return { sessionId, stepId: scrubString(spawn.stepId as string, secrets) };
  }
  const callId = scrubString(spawn.spawningCallId, secrets);
  return { sessionId, callId: await callIdInParentReceipt(start, callId, secrets) };
}
