/**
 * What the pipeline knows about a decision and its log entry doesn't hold. The pipeline notes it under the entry it
 * passes to `PolicySession.append()`, and the harness reads it there for the turn's receipt.
 */
import type { RecordedEntry } from "./types.js";

/** What a `permission_decision` entry leaves out. */
export interface DecisionNote {
  /** Why the decision fell as it did. */
  readonly reason: string;
}

const notes = new WeakMap<RecordedEntry, DecisionNote>();

/** Notes what `entry` leaves out, before it is appended. */
export function noteDecision(entry: RecordedEntry, note: DecisionNote): void {
  notes.set(entry, note);
}

/** What was noted under `entry`, or `undefined` for one that another pipeline than the harness's own wrote. */
export function decisionNoteOf(entry: RecordedEntry): DecisionNote | undefined {
  return notes.get(entry);
}
