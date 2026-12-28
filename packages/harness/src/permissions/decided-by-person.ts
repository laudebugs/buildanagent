/**
 * Marks a decision about a call that runs only with a person's yes: one they have just given, or one that a resumed
 * turn is about to ask for again. The pipeline then only looks for a reason to refuse the call, so a lease that covers
 * it takes no count, and a call that no rule covers isn't refused for want of a person. The mark is internal, because a
 * call that runs without that yes must be counted.
 */
import type { PolicyInput, ToolCall } from "./types.js";

/** The id of the marked call. A symbol, so that an app's pipeline that copies the input keeps it. */
const DECIDED_BY_PERSON = Symbol("buildanagent.harness.decidedByPerson");

type MarkedInput = PolicyInput & { readonly [DECIDED_BY_PERSON]?: string };
type CallWithId = Pick<ToolCall, "callId">;

/** `input` with the mark for `call`. */
export function markDecidedByPerson({ callId }: CallWithId, input: PolicyInput): PolicyInput {
  const marked: MarkedInput = { ...input, [DECIDED_BY_PERSON]: callId };
  return marked;
}

/** Whether `input` marks this call. The mark names its call, so a hook that reuses the input can't pass it to another. */
export function isDecidedByPerson({ callId }: CallWithId, input: PolicyInput): boolean {
  return (input as MarkedInput)[DECIDED_BY_PERSON] === callId;
}
