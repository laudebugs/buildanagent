/**
 * Marks a decision about a call that runs only with a person's yes: one they have just given, or one that a resumed
 * turn is about to ask for again. The pipeline then only looks for a reason to refuse the call, so a lease that covers
 * it takes no count, and a call that no rule covers isn't refused for want of a person. The mark is internal, because a
 * call that runs without that yes must be counted.
 */
import type { GivenAnswer } from "./sdk-links.js";
import type { PolicyInput, ToolCall } from "./types.js";

/** The id of the marked call. A symbol, so that an app's pipeline that copies the input keeps it. */
const NEEDS_PERSONS_YES = Symbol("buildanagent.harness.needsPersonsYes");

type MarkedInput = PolicyInput & { readonly [NEEDS_PERSONS_YES]?: string };
type CallWithId = Pick<ToolCall, "callId">;

/** `input` with the mark for `call`. */
export function markNeedsPersonsYes({ callId }: CallWithId, input: PolicyInput): PolicyInput {
  const marked: MarkedInput = { ...input, [NEEDS_PERSONS_YES]: callId };
  return marked;
}

/**
 * `input` as it is told of the answer that allowed `call`: with the mark, unless a classifier answered. The app may let
 * a classifier answer, but a limit that a person set, and a run in which nobody is asked, hold for its answers. They
 * hold too when it isn't known that anybody answered, because an app's gate rebuilt the request.
 */
export function markAnswered(call: CallWithId, input: PolicyInput, answer: GivenAnswer | undefined): PolicyInput {
  return answer === undefined || isClassifier(answer.by) ? input : markNeedsPersonsYes(call, input);
}

/** Whether the `by` of an answer names a classifier and not a person. */
export function isClassifier(by: unknown): boolean {
  return typeof by === "string" && by.trim().toLowerCase().startsWith("classifier:");
}

/** Whether `input` marks this call. The mark names its call, so a hook that reuses the input can't pass it to another. */
export function needsPersonsYes({ callId }: CallWithId, input: PolicyInput): boolean {
  return (input as MarkedInput)[NEEDS_PERSONS_YES] === callId;
}
