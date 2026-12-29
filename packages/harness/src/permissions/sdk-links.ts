/**
 * What the SDK tells this package besides its public API. The symbols are registered under names that the SDK's
 * `gate-links.ts` and `pauses.ts` hold too, because the packages share only public exports.
 */
import type { GateDecision, Interceptors, Resolution, SignedPendingRequest } from "@buildanagent/sdk";

const ON_PERSON_ASKED = Symbol.for("buildanagent.gate.onPersonAsked");
const ANSWERED_BY = Symbol.for("buildanagent.recheck.answeredBy");
const FROM_CONFIRM = Symbol.for("buildanagent.recheck.fromConfirm");
const CALLS_THAT_RAN = Symbol.for("buildanagent.resume.callsThatRan");
const ON_ANSWER = Symbol.for("buildanagent.blocking.onAnswer");
const BEFORE_EXECUTE = Symbol.for("buildanagent.tools.beforeExecute");
const BLOCKING_HANDLER = Symbol.for("buildanagent.sdk.blockingApprovals");

type Allow = Extract<GateDecision, { decision: "allow" }>;

/** `allow`, with a function that the SDK awaits when another gate has a person asked about the call. */
export function withOnPersonAsked(allow: Allow, onPersonAsked: () => Promise<void>): Allow {
  const linked = { ...allow, [ON_PERSON_ASKED]: onPersonAsked };
  return linked;
}

/** The answer that allowed a call. `by` is `undefined` when it names nobody. */
export interface GivenAnswer {
  readonly by: string | undefined;
}

/** The answer that allowed the call, for the request that a `recheck` got. `undefined` for a copy that lost it. */
export function answerOf(request: SignedPendingRequest): GivenAnswer | undefined {
  return (request as { readonly [ANSWERED_BY]?: GivenAnswer })[ANSWERED_BY];
}

/** Whether `composeInterceptors()` made this `recheck` from the `confirm` of an allow, so that no gate gave one. */
export function isFromConfirm(recheck: unknown): boolean {
  return typeof recheck === "function" && (recheck as { readonly [FROM_CONFIRM]?: true })[FROM_CONFIRM] === true;
}

/** `hooks` for a resumed run, with the ids of the waiting calls whose tools ran in an earlier turn. */
export function withCallsThatRan(hooks: Interceptors, callIds: ReadonlySet<string>): Interceptors {
  const linked = { ...hooks, [CALLS_THAT_RAN]: callIds };
  return linked;
}

/**
 * `hooks` with a function that the SDK awaits with each answer that `blockingApprovals()` got, once it has checked that
 * the answer fits its request and before the call can run. When the function rejects, the call doesn't run.
 */
export function withOnAnswer(hooks: Interceptors, onAnswer: (answer: Resolution) => Promise<void>): Interceptors {
  const linked = { ...hooks, [ON_ANSWER]: onAnswer };
  return linked;
}

/**
 * `hooks` with a function that the SDK awaits right before each call's tool runs, approved calls included. A call whose
 * run was aborted meanwhile doesn't run. Unlike a `beforeToolCall`, it is no gate and leaves the run's checks as they are.
 */
export function withBeforeExecute(hooks: Interceptors, beforeExecute: () => Promise<void>): Interceptors {
  const linked = { ...hooks, [BEFORE_EXECUTE]: beforeExecute };
  return linked;
}

/** Whether a run with these hooks waits for a person's answer, because `blockingApprovals()` is among them. */
export function waitsForAnswers(hooks: Interceptors): boolean {
  return (hooks as { readonly [BLOCKING_HANDLER]?: unknown })[BLOCKING_HANDLER] !== undefined;
}
