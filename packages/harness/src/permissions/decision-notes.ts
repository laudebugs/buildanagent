/**
 * What the pipeline and its checks know about a decision and its log entry doesn't hold. The harness reads it for the
 * turn's receipt. Weak references hold it, so nothing has to be cleared when no one reads it.
 */
import type { CheckResult } from "./check-runner.js";
import type { PolicyContext, RecordedEntry, ToolCall } from "./types.js";

/** What one list of checks was given about a call, and what each check found. */
export interface Judgment {
  /** The app's evidence as JSON, copied when the checks ran. */
  readonly evidence: unknown;
  readonly findings: readonly { readonly id: string; readonly result: CheckResult }[];
}

/** What a `permission_decision` entry leaves out. */
export interface DecisionNote {
  /** Why the decision fell as it did. */
  readonly reason: string;
  /** What the checks found for this decision: one item for each `createChecks()` that has a check of the call. */
  readonly judgments: readonly Judgment[];
}

const judgmentsByDecision = new WeakMap<PolicyContext, WeakMap<ToolCall, Judgment[]>>();
const notes = new WeakMap<RecordedEntry, DecisionNote>();

/** Notes what checks found about `call` in the decision that `ctx` belongs to. */
export function noteJudgment(ctx: PolicyContext, call: ToolCall, judgment: Judgment): void {
  const byCall = judgmentsByDecision.get(ctx) ?? new WeakMap<ToolCall, Judgment[]>();
  judgmentsByDecision.set(ctx, byCall);
  byCall.set(call, [...(byCall.get(call) ?? []), judgment]);
}

/** Notes what `entry`, the record of a decision about `call`, leaves out. Call it before the entry is appended. */
export function noteDecision(entry: RecordedEntry, reason: string, ctx: PolicyContext, call: ToolCall): void {
  notes.set(entry, { reason, judgments: judgmentsByDecision.get(ctx)?.get(call) ?? [] });
}

/** What was noted under `entry`, or `undefined` for one that another pipeline than the harness's own wrote. */
export function decisionNoteOf(entry: RecordedEntry): DecisionNote | undefined {
  return notes.get(entry);
}

/** A copy of `value` as JSON would carry it. A value with no JSON form is replaced by a sentence that says so. */
export function jsonCopyOf(value: unknown): unknown {
  try {
    const text: string | undefined = JSON.stringify(value);
    return text === undefined ? null : JSON.parse(text);
  } catch {
    return "The evidence has no JSON form, so it can't be shown.";
  }
}
