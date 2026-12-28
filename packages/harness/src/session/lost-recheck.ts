/**
 * Stops a turn that would lose an app gate's `recheck`. The function lives in the process, and a turn that ends to wait
 * for a person may continue in another one, so nobody would look at the call again after the answer. The app must then
 * set `createHarness({ recheck })`, which exists after a restart too.
 */
import { type GateDecision, type Interceptors, SdkError } from "@buildanagent/sdk";
import { isFromConfirm } from "../permissions/sdk-links.js";

type Allow = Extract<GateDecision, { decision: "allow" }>;
/** What the guard reads of a gate's or a `confirm`'s answer. A gate in JavaScript may return anything. */
type Answer = { readonly decision?: unknown; readonly recheck?: unknown } | undefined;

/** The app's hooks, watched, and the check of what `composeInterceptors()` made of them. */
export interface LostRecheckGuard {
  readonly appHooks: Interceptors;
  /** `joined`, whose gate throws when the turn would end to wait for a person and lose a `recheck` of the app. */
  refuseLoss(joined: Interceptors, turn: TurnState): Interceptors;
}

interface TurnState {
  /** Whether the turn waits for each answer, because `blockingApprovals()` is among the hooks. */
  readonly isWaiting: boolean;
  /** Whether the gate is asked about a call that a resumed run then asks a person about, whatever the gate allows. */
  isAskingAgain(): boolean;
}

/** Watches the app's own hooks only, because the pipeline's `recheck` is asked on a resume anyway. */
export function guardLostRecheck(hooks: Interceptors): LostRecheckGuard {
  const callsWithRecheck = new Set<string>();
  const appHooks = watchGate(hooks, {
    // The model may use a call id again in a later step.
    onAsked: (callId) => callsWithRecheck.delete(callId),
    onAnswer: (callId, answer) => {
      if (answer?.recheck !== undefined && !isFromConfirm(answer.recheck)) callsWithRecheck.add(callId);
    },
  });
  return {
    appHooks,
    refuseLoss: (joined, { isWaiting, isAskingAgain }) =>
      watchGate(joined, {
        onAnswer: (callId, answer, tool) => {
          const wouldPause = isAskingAgain() ? answer?.decision !== "deny" : !isWaiting && answer?.decision === "ask";
          if (wouldPause && callsWithRecheck.has(callId)) throw lostRecheck(tool);
        },
      }),
  };
}

interface GateWatcher {
  onAsked?(callId: string): void;
  /** Hears each decision of the gate, and what an allow's `confirm` then decides. */
  onAnswer(callId: string, answer: Answer, tool: string): void;
}

/** `hooks` with a gate that `watcher` hears of. */
function watchGate(hooks: Interceptors, watcher: GateWatcher): Interceptors {
  const gate = hooks.beforeToolCall;
  if (gate === undefined) return hooks;
  return {
    ...hooks,
    async beforeToolCall(event) {
      const { callId, tool } = event;
      watcher.onAsked?.(callId);
      const decision = await gate(event);
      watcher.onAnswer(callId, decision, tool);
      const confirm = (decision as Partial<Allow> | undefined)?.confirm;
      if (typeof confirm !== "function") return decision;
      const watched: Allow = {
        ...(decision as Allow),
        async confirm() {
          const second = await confirm();
          watcher.onAnswer(callId, second ?? undefined, tool);
          return second;
        },
      };
      return watched;
    },
  };
}

const lostRechecks = new WeakSet<Error>();

/** The run's `result` rejects with this code whatever `onFailure` says, so the turn can't go on without the check. */
function lostRecheck(tool: string): SdkError {
  const error = new SdkError(
    "invalid_hook_result",
    `a gate gave a recheck for the call to "${tool}", and the turn would end to wait for a person, which loses that ` +
      "function. Set it once with createHarness({ recheck }). This turn did not start the call, and asked nobody about it",
  );
  lostRechecks.add(error);
  return error;
}

/** Whether a run ended because it would have lost a `recheck`. */
export const isLostRecheck = (error: unknown): boolean => error instanceof Error && lostRechecks.has(error);
