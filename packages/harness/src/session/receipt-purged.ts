/**
 * Keeps deleted data deleted. A purge empties a call's entries in the log, but not what this process still holds of the
 * call for its receipt, such as the evidence of its checks. The purge names the call in a `call_purged` entry. The emptied
 * entries prove nothing: a call can have had no input, and a tool can return the text that a purge writes.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import { ownLogOf } from "./own-log.js";
import { callsIn, escalationIn, type LoggedCall } from "./receipt-calls.js";
import type { ReceiptState } from "./receipt-memory.js";
import { type ReceiptUnit, unitsOf } from "./receipt-units.js";
import type { Session } from "./session.js";

async function callsOf({ kind, turnId }: ReceiptUnit, entries: readonly SessionEntry[]): Promise<LoggedCall[]> {
  if (kind !== "escalation") return callsIn(entries, kind === "turn" ? "model" : "code");
  const rerun = escalationIn(entries, turnId);
  return rerun === undefined ? [] : [rerun];
}

/** The id of the call whose private data this process can hold a note on because of `entry`. */
function notedCallId(entry: SessionEntry): string | undefined {
  if (entry.type === "permission_decision") return entry.callId;
  return entry.type === "receipt_data" && entry.about === "input" ? entry.subjectId : undefined;
}

/**
 * The entries that this process can hold notes on and that may be about a purged call, by their ids. When calls of one
 * turn share an id, nothing says for certain which of them an entry is about, so it counts for each.
 */
async function purgedSubjects(session: Session): Promise<string[]> {
  const log = await ownLogOf(session);
  const purged = new Set(log.own.flatMap((entry) => (entry.type === "call_purged" ? [entry.callEntryId] : [])));
  if (purged.size === 0) return [];
  const subjects: string[] = [];
  for (const unit of unitsOf(log).units) {
    const entries = log.between(unit.firstEntryId, unit.lastEntryId);
    const purgedCalls = (await callsOf(unit, entries)).filter(({ entryId }) => purged.has(entryId));
    const callIds = new Set(purgedCalls.map(({ callId }) => callId));
    for (const entry of entries) {
      const callId = notedCallId(entry);
      if (callId !== undefined && callIds.has(callId)) subjects.push(entry.id);
    }
  }
  return subjects;
}

// The sessions whose log was compared with the notes. A purge needs the session closed, so once per opening is enough.
const compared = new WeakSet<Session>();

/** Drops the notes on each call of the session whose content a purge has deleted. Calls with other ids keep theirs. */
export async function forgetPurged(session: Session, { notes }: ReceiptState): Promise<void> {
  if (compared.has(session)) return;
  if (notes.size > 0) for (const entryId of await purgedSubjects(session)) notes.delete(entryId);
  compared.add(session);
}
