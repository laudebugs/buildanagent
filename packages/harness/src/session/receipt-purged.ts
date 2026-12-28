/**
 * Keeps deleted data deleted. A purge empties a call's entries in the log, but not what this process still holds of the
 * call for its receipt, such as the evidence of its checks. A purge leaves no entry of its own, so the call's entries
 * have to tell: a purged call has an empty input, and nothing else in its entries holds content.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import { canonicalInputHash } from "@buildanagent/sdk";
import { ESCALATION_TOOL } from "./escalation-log.js";
import { ownLogOf } from "./own-log.js";
import { keepsContent } from "./purge.js";
import { callsIn, escalationIn, type LoggedCall } from "./receipt-calls.js";
import type { ReceiptState } from "./receipt-memory.js";
import { type ReceiptUnit, unitsOf } from "./receipt-units.js";
import type { Session } from "./session.js";

const isEmpty = (input: unknown): boolean => JSON.stringify(input) === "{}";

/**
 * Whether a purge emptied a call's entries. It can't be told for a call that had no input anyway and has no result yet:
 * such a call counts as not purged.
 */
export async function isPurged({ tool, input, changedInput, events, result }: LoggedCall): Promise<boolean> {
  if (!isEmpty(input) || (changedInput !== undefined && changedInput.json !== "")) return false;
  // What a rerun outside the sandbox signs is never empty.
  if (tool === ESCALATION_TOOL) return true;
  if (result !== undefined) return !keepsContent(result);
  if (events.some(keepsContent)) return false;
  if (changedInput !== undefined) return true;
  // A decision keeps the hash of the input it was about.
  const emptyHash = await canonicalInputHash({});
  return events.some((event) => event.type === "permission_decision" && event.inputHash !== emptyHash);
}

async function callsOf({ kind, turnId }: ReceiptUnit, entries: readonly SessionEntry[]): Promise<LoggedCall[]> {
  if (kind !== "escalation") return callsIn(entries, kind === "turn" ? "model" : "code");
  const rerun = escalationIn(entries, turnId);
  return rerun === undefined ? [] : [rerun];
}

/** The entries of purged calls that this process can hold notes on, by their ids. */
async function purgedSubjects(session: Session): Promise<string[]> {
  const log = await ownLogOf(session);
  const subjects: string[] = [];
  for (const unit of unitsOf(log).units) {
    for (const call of await callsOf(unit, log.between(unit.firstEntryId, unit.lastEntryId))) {
      if (!(await isPurged(call))) continue;
      const { events, changedInput } = call;
      subjects.push(...events.map(({ id }) => id), ...(changedInput === undefined ? [] : [changedInput.entryId]));
    }
  }
  return subjects;
}

// The sessions whose log was compared with the notes. A purge needs the session closed, so once per opening is enough.
const compared = new WeakSet<Session>();

/** Drops the notes on each call of the session whose content a purge has deleted. Other calls keep theirs. */
export async function forgetPurged(session: Session, { notes }: ReceiptState): Promise<void> {
  if (compared.has(session)) return;
  if (notes.size > 0) for (const entryId of await purgedSubjects(session)) notes.delete(entryId);
  compared.add(session);
}
