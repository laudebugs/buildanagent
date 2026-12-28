/** Asks a `Recheck` about a call that a person approved: on a resume, and after an answer inside the run. */
import type { Recheck, SignedPendingRequest } from "./vendor/agent-safety/pending.js";

/**
 * Why current policy blocks an approved call, or `undefined` when `recheck` allows it. It fails closed: a `recheck` that
 * throws blocks the call. `onError` hears the error first, and may throw it on to fail the run instead.
 */
export async function policyBlock(
  recheck: Recheck,
  request: SignedPendingRequest,
  input: unknown,
  onError: (error: unknown) => void,
): Promise<string | undefined> {
  let answer: unknown;
  try {
    // Copies, so a callback that edits what it is handed can't change the input the run executes after the check. A
    // request or input that can't be copied fails the check closed.
    answer = await recheck(structuredClone(request), structuredClone(input));
  } catch (error) {
    onError(error);
    return "the policy check failed";
  }
  if (answer === "allow") return undefined;
  const deny = typeof answer === "object" && answer !== null && "deny" in answer ? answer.deny : undefined;
  return typeof deny === "string" && deny !== "" ? deny : "the policy check did not allow it";
}
