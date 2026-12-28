/**
 * Stops a turn that would lose an app gate's `recheck`. The function lives in the process, and a turn that ends to wait
 * for a person may continue in another one, so nobody would look at the call again after the answer. The app must then
 * set `createHarness({ recheck })`, which exists after a restart too.
 */
import { type GateDecision, type Interceptors, SdkError } from "@buildanagent/sdk";

type Allow = Extract<GateDecision, { decision: "allow" }>;

/** The app's hooks, watched, and the check of what `composeInterceptors()` made of them. */
export interface LostRecheckGuard {
  readonly appHooks: Interceptors;
  /**
   * `joined`, whose gate throws when it would ask about a call for which a gate of the app gave a `recheck`, while
   * `wouldPause()` says that the turn would end to wait for the answer.
   */
  refuseLoss(joined: Interceptors, wouldPause: () => boolean): Interceptors;
}

/** Watches the app's own hooks only, because the pipeline's `recheck` is asked on a resume anyway. */
export function guardLostRecheck(hooks: Interceptors): LostRecheckGuard {
  const callsWithRecheck = new Set<string>();
  const noteRecheck = (callId: string, decision: { readonly recheck?: unknown } | undefined) => {
    if (decision?.recheck !== undefined) callsWithRecheck.add(callId);
  };
  const appHooks = watchGate(hooks, noteRecheck);
  return {
    appHooks,
    refuseLoss: (joined, wouldPause) =>
      watchGate(joined, (callId, decision, tool) => {
        if (decision?.decision === "ask" && callsWithRecheck.has(callId) && wouldPause()) throw lostRecheck(tool);
      }),
  };
}

type Look = (
  callId: string,
  decision: { readonly decision?: unknown; readonly recheck?: unknown } | undefined,
  tool: string,
) => void;

/** `hooks` with `look` called on each decision of the gate, and on what an allow's `confirm` then decides. */
function watchGate(hooks: Interceptors, look: Look): Interceptors {
  const gate = hooks.beforeToolCall;
  if (gate === undefined) return hooks;
  return {
    ...hooks,
    async beforeToolCall(event) {
      const { callId, tool } = event;
      const decision = await gate(event);
      look(callId, decision, tool);
      // A gate in JavaScript may return anything, and the SDK reports it.
      const confirm = (decision as Partial<Allow> | undefined)?.confirm;
      if (typeof confirm !== "function") return decision;
      const watched: Allow = {
        ...(decision as Allow),
        async confirm() {
          const second = await confirm();
          look(callId, second ?? undefined, tool);
          return second;
        },
      };
      return watched;
    },
  };
}

/** The run's `result` rejects with this code whatever `onFailure` says, so the turn can't go on without the check. */
const lostRecheck = (tool: string) =>
  new SdkError(
    "invalid_hook_result",
    `a gate gave a recheck for the call to "${tool}", and the turn would end to wait for a person, which loses that ` +
      "function. Set it once with createHarness({ recheck }). The call didn't run, and nobody was asked about it",
  );
