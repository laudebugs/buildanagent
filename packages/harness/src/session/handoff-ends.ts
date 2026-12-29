/**
 * Tells the app about the handoffs that end outside a run, which reports its own: one from the host's own code, which
 * nobody can be asked about, and one that a crash cut off before its turn could wait.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import type { HandoffDetails, HandoffEnd } from "@buildanagent/sdk";
import type { Harness } from "../harness.js";
import type { OpenCall } from "./open-calls.js";

/** What the app's `onHandoffEnd` gets besides the ending. */
export interface EndSettings<H> {
  readonly hostContext?: H | undefined;
  readonly signal: AbortSignal;
}

/** Returns a promise that resolves once `signal` has fired, and a `release` that removes the listener. */
function watchForAbort(signal: AbortSignal): { readonly fired: Promise<void>; release(): void } {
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
export async function tellAppOfEnd<H>(
  { onHandoffEnd }: Harness<H>,
  end: HandoffEnd,
  { hostContext, signal }: EndSettings<H>,
): Promise<{ readonly error: string } | undefined> {
  if (onHandoffEnd === undefined) return undefined;
  const abort = watchForAbort(signal);
  try {
    // The fields of `HandoffDetails` are texts, so one level is enough. `structuredClone()` would refuse what a tool
    // may have added, such as a function, and the app would hear nothing.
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
 * too for a handoff from before any checkout: on a branch left behind it has ended, or it still waits. The turn died
 * before it could wait, so what the person did is unknown, unless their latest answer in the log says that they
 * cancelled. An earlier answer doesn't count, because the handoff waited again after it.
 */
export function crashedHandoffEnd(
  path: readonly SessionEntry[],
  { callId, requests }: OpenCall,
): HandoffEnd | undefined {
  const asked = requests.at(-1);
  if (asked?.request.kind !== "handoff") return undefined;
  if (headMovedAfter(path, asked)) return undefined;
  const { id: handoffId, tool, handoff } = asked.request;
  const answers = path.flatMap((entry) => (entry.type === "approval_resolved" ? [entry.resolution] : []));
  const latest = answers.findLast((answer) => answer.requestId === handoffId);
  const isCancelled = latest !== undefined && "report" in latest && latest.report === "cancelled";
  const ending = isCancelled ? "cancelled" : "unknown";
  return { handoffId, callId, tool, handoff: handoff as HandoffDetails, ending };
}
