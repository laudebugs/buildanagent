/** Asks a `Recheck` about a call that a person approved: on a resume, and after an answer inside the run. */
import { withAnsweredBy } from "./gate-links.js";
import type { ToolCall } from "./tools/types.js";
import type { Recheck, SignedPendingRequest } from "./vendor/agent-safety/pending.js";

/** A call that an answer allowed, with the input that was approved. `by` is `undefined` when the answer names nobody. */
export interface ApprovedCall {
  readonly call: ToolCall;
  readonly request: SignedPendingRequest;
  readonly by: string | undefined;
}

/**
 * Why current policy blocks an approved call, or `undefined` when `recheck` allows it. It fails closed: a `recheck` that
 * throws blocks the call. `onError` hears the error first, and may throw it on to fail the run instead.
 */
export async function policyBlock(
  recheck: Recheck,
  { call, request, by }: ApprovedCall,
  onError: (error: unknown) => void,
): Promise<string | undefined> {
  let answer: unknown;
  try {
    // Copies, so a callback that edits what it is handed can't change the input the run executes after the check. A
    // request or input that can't be copied fails the check closed.
    answer = await recheck(withAnsweredBy(structuredClone(request), by), structuredClone(call.input));
  } catch (error) {
    onError(error);
    return "the policy check failed";
  }
  if (answer === "allow") return undefined;
  const deny = typeof answer === "object" && answer !== null && "deny" in answer ? answer.deny : undefined;
  return typeof deny === "string" && deny !== "" ? deny : "the policy check did not allow it";
}
