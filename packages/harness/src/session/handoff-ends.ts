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
    // A tool's own details may hold anything, such as a function, which `structuredClone()` refuses.
    const copy = Object.freeze({ ...end, handoff: Object.freeze({ ...end.handoff }) });
    const told = onHandoffEnd(copy, Object.freeze({ app: hostContext, signal }));
    await Promise.race([told, abort.fired]);
    return undefined;
  } catch (error) {
    return { error: `onHandoffEnd failed: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    abort.release();
  }
}

/**
 * Whether a checkout moved HEAD between `entry` and the end of `path`. The `checkout` entry itself is on no path, so
 * the sequence numbers skip it there.
 */
function headMovedAfter(path: readonly SessionEntry[], entry: SessionEntry): boolean {
  const following = path.slice(path.indexOf(entry) + 1);
  return following.some(({ seq }, index) => seq !== entry.seq + index + 1);
}

/**
 * How the handoff of a call that a crash left open ended, or `undefined` when the call waits on none. It is `undefined`
 * too for a handoff from before a checkout: on the branch left behind it has ended, or it still waits. The turn died
 * before it could wait, so what the person did is unknown, unless their latest answer in the log says that they
 * cancelled. An earlier answer doesn't count, because the handoff waited again after it.
 */
export function crashedHandoffEnd(path: readonly SessionEntry[], callId: string): HandoffEnd | undefined {
  // An earlier step's call can have had the same id.
  const start = path.findLastIndex(
    (entry) => entry.type === "message_block" && entry.block.type === "tool_call" && entry.block.callId === callId,
  );
  const sinceCall = path.slice(start + 1);
  const asked = sinceCall.findLast((entry) => entry.type === "approval_requested" && entry.request.callId === callId);
  if (asked?.type !== "approval_requested" || asked.request.kind !== "handoff") return undefined;
  if (headMovedAfter(path, asked)) return undefined;
  const { id: handoffId, tool, handoff } = asked.request;
  const answers = sinceCall.flatMap((entry) => (entry.type === "approval_resolved" ? [entry.resolution] : []));
  const latest = answers.findLast((answer) => answer.requestId === handoffId);
  const isCancelled = latest !== undefined && "report" in latest && latest.report === "cancelled";
  const ending = isCancelled ? "cancelled" : "unknown";
  return { handoffId, callId, tool, handoff: handoff as HandoffDetails, ending };
}
