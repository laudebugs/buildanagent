/**
 * What the SDK tells this package besides its public API. The symbols are registered under names that the SDK's
 * `gate-links.ts` and `pauses.ts` hold too, because the packages share only public exports.
 */
import type { GateDecision, Interceptors, SignedPendingRequest } from "@buildanagent/sdk";

const ON_PERSON_ASKED = Symbol.for("buildanagent.gate.onPersonAsked");
const ANSWERED_BY = Symbol.for("buildanagent.recheck.answeredBy");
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

/** Whether a run with these hooks waits for a person's answer, because `blockingApprovals()` is among them. */
export function waitsForAnswers(hooks: Interceptors): boolean {
  return (hooks as { readonly [BLOCKING_HANDLER]?: unknown })[BLOCKING_HANDLER] !== undefined;
}
