/**
 * Tells the app about the handoffs that end outside a run, which reports its own: one from the host's own code, which
 * nobody can be asked about, and one that a crash cut off before its turn could wait.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import type { HandoffDetails, HandoffEnd } from "@buildanagent/sdk";
import type { Harness } from "../harness.js";

/** What the app's `onHandoffEnd` gets besides the ending. */
export interface EndSettings<H> {
  readonly hostContext?: H | undefined;
  readonly signal: AbortSignal;
}

/** Resolves once `signal` has fired. */
function aborted(signal: AbortSignal): { readonly fired: Promise<void>; release(): void } {
  let onAbort = () => {};
  const fired = new Promise<void>((resolve) => {
    onAbort = resolve;
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  return { fired, release: () => signal.removeEventListener("abort", onAbort) };
}

/**
 * Calls the harness's `onHandoffEnd` as a run does: also after an abort, and waiting until `signal` fires. Resolves to
 * the `details` that the call's logged result gets when the function failed, because no observer hears of it here.
 */
export async function tellHandoffEnd<H>(
  { onHandoffEnd }: Harness<H>,
  end: HandoffEnd,
  { hostContext, signal }: EndSettings<H>,
): Promise<{ readonly error: string } | undefined> {
  if (onHandoffEnd === undefined) return undefined;
  const abort = aborted(signal);
  try {
    const told = onHandoffEnd(Object.freeze(structuredClone(end)), Object.freeze({ app: hostContext, signal }));
    await Promise.race([told, abort.fired]);
    return undefined;
  } catch (error) {
    return { error: `onHandoffEnd failed: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    abort.release();
  }
}

/**
 * How the handoff of a call that a crash left open ended, or `undefined` when the call waits on none. The turn died
 * before it could wait, so what the person did is unknown, unless an answer in the log says that they cancelled.
 */
export function crashedHandoffEnd(path: readonly SessionEntry[], callId: string): HandoffEnd | undefined {
  const asked = path.findLast((entry) => entry.type === "approval_requested" && entry.request.callId === callId);
  if (asked?.type !== "approval_requested" || asked.request.kind !== "handoff") return undefined;
  const { id: requestId, tool, handoff } = asked.request;
  const isCancelled = path.some(
    (entry) =>
      entry.type === "approval_resolved" &&
      entry.resolution.requestId === requestId &&
      "report" in entry.resolution &&
      entry.resolution.report === "cancelled",
  );
  const ending = isCancelled ? "cancelled" : "unknown";
  return { callId, tool, handoff: handoff as HandoffDetails, requestId, ending };
}
