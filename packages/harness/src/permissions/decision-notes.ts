/**
 * What the pipeline and its checks know about a decision and its log entry doesn't hold. The harness reads it for the
 * turn's receipt. Weak references hold it, so nothing has to be cleared when no one reads it.
 */
import type { CheckResult } from "./check-runner.js";
import type { PolicyContext, PolicySession, RecordedEntry, ToolCall } from "./types.js";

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

/** A reason as a person or the model reads it, and the whole reason that it was cut from. */
interface CutReason {
  readonly shown: string;
  readonly whole: string;
}

const notedSessions = new WeakSet<PolicySession>();
const cutReasonsByDecision = new WeakMap<PolicyContext, WeakMap<ToolCall, CutReason[]>>();
const judgmentsByDecision = new WeakMap<PolicyContext, WeakMap<ToolCall, Judgment[]>>();
const notes = new WeakMap<RecordedEntry, DecisionNote>();

/** Marks `session` as one whose decisions someone reads the notes of. Without the mark, nothing is copied for it. */
export function markAsNoted(session: PolicySession): PolicySession {
  notedSessions.add(session);
  return session;
}

/** Whether someone reads the notes of the decision that `ctx` belongs to. */
export const isNoted = ({ session }: PolicyContext): boolean => notedSessions.has(session);

/** Adds `item` to the list that `lists` has for `call` in the decision `ctx`. */
function addTo<T>(lists: WeakMap<PolicyContext, WeakMap<ToolCall, T[]>>, ctx: PolicyContext, call: ToolCall, item: T) {
  const byCall = lists.get(ctx) ?? new WeakMap<ToolCall, T[]>();
  lists.set(ctx, byCall);
  byCall.set(call, [...(byCall.get(call) ?? []), item]);
}

/**
 * Notes the whole reason behind one that a hook cut for its reader. A cut can go through a secret, and what is left of
 * it can't be found again and blanked out.
 */
export function noteWholeReason(ctx: PolicyContext, call: ToolCall, reason: CutReason): void {
  if (reason.whole !== reason.shown) addTo(cutReasonsByDecision, ctx, call, reason);
}

/** Notes what checks found about `call` in the decision that `ctx` belongs to. */
export function noteJudgment(ctx: PolicyContext, call: ToolCall, judgment: Judgment): void {
  addTo(judgmentsByDecision, ctx, call, judgment);
}

/** Notes what `entry`, the record of a decision about `call`, leaves out. Call it before the entry is appended. */
export function noteDecision(entry: RecordedEntry, reason: string, ctx: PolicyContext, call: ToolCall): void {
  const cut = cutReasonsByDecision
    .get(ctx)
    ?.get(call)
    ?.find(({ shown }) => shown === reason);
  notes.set(entry, { reason: cut?.whole ?? reason, judgments: judgmentsByDecision.get(ctx)?.get(call) ?? [] });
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
    return "This value has no JSON form, so it can't be shown.";
  }
}
