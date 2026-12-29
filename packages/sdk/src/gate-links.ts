/**
 * What a run tells the permission gate of `@buildanagent/harness` besides the hooks' own arguments: that a person is
 * asked about a call the gate allowed, and who answered. None of it is public API. The packages share only their public
 * exports, so these facts travel under registered symbols, whose names the harness repeats in its `sdk-links.ts`.
 */
import type { GateDecision, Interceptors } from "./hooks.js";
import type { Recheck, Resolution, SignedPendingRequest } from "./vendor/agent-safety/pending.js";

/** On an allow: what to call when a person is asked about the call anyway, because another gate asks. */
const ON_PERSON_ASKED = Symbol.for("buildanagent.gate.onPersonAsked");
/** On the request that a `recheck` gets: the answer that allowed the call. */
const ANSWERED_BY = Symbol.for("buildanagent.recheck.answeredBy");
/** On a `recheck` that no gate gave: a joined gate made it from the `confirm` of an allow. */
const FROM_CONFIRM = Symbol.for("buildanagent.recheck.fromConfirm");
/** On the hooks of a resumed run: the ids of the waiting calls whose tools ran in an earlier turn. */
const CALLS_THAT_RAN = Symbol.for("buildanagent.resume.callsThatRan");

/** On the hooks of a run: what to call with each answer that `blockingApprovals()` got, before it takes effect. */
const ON_ANSWER = Symbol.for("buildanagent.blocking.onAnswer");

/** On the hooks of a run: what to wait for right before each call's tool runs. */
const BEFORE_EXECUTE = Symbol.for("buildanagent.tools.beforeExecute");

/** On the error of a call that the harness stopped inside the tool's `execute`, before the tool itself started. */
const KEPT_BACK = Symbol.for("buildanagent.tools.keptBack");

type OnPersonAsked = () => Promise<void>;
/** What a `recheck` may learn of the answer. It is an object, so that an answer that names nobody differs from none. */
export interface GivenAnswer {
  readonly by: string | undefined;
}
type LinkedDecision = GateDecision & { readonly [ON_PERSON_ASKED]?: OnPersonAsked };
type LinkedRequest = SignedPendingRequest & { readonly [ANSWERED_BY]?: GivenAnswer };

/** Tells every gate that allowed the call that a person is asked about it. */
export async function tellPersonAsked(decisions: readonly GateDecision[]): Promise<void> {
  for (const decision of decisions) await (decision as LinkedDecision)[ON_PERSON_ASKED]?.();
}

/** The field of a joined allow that passes the news on to each of the allows it joins. */
export function passingPersonAsked(allows: readonly GateDecision[]): object {
  if (allows.every((allow) => (allow as LinkedDecision)[ON_PERSON_ASKED] === undefined)) return {};
  return { [ON_PERSON_ASKED]: () => tellPersonAsked(allows) };
}

/** `copy` with the answer that allowed the call. `structuredClone()` drops it, so each copy needs it again. */
export function withAnswer(copy: SignedPendingRequest, answer: GivenAnswer | undefined): SignedPendingRequest {
  // Not enumerable, so that the request a callback logs or stores is the one that was signed.
  return Object.defineProperty(copy, ANSWERED_BY, { value: answer });
}

/** The answer that allowed the call of `request`, or `undefined` for a copy that lost it. */
export function answerOf(request: SignedPendingRequest): GivenAnswer | undefined {
  return (request as LinkedRequest)[ANSWERED_BY];
}

/** `recheck`, marked as made from a `confirm`. */
export function markFromConfirm(recheck: Recheck): Recheck {
  return Object.defineProperty(recheck, FROM_CONFIRM, { value: true });
}

/** Whether `recheck` was made from a `confirm`, and no gate gave it. */
export function isFromConfirm(recheck: Recheck): boolean {
  return (recheck as { readonly [FROM_CONFIRM]?: true })[FROM_CONFIRM] === true;
}

/**
 * The waiting calls that the harness's log shows to have run. A question that was asked again waits as an approval, so
 * its request no longer says that the tool ran.
 */
export function callsThatRanOf(hooks: Interceptors): ReadonlySet<string> {
  return (hooks as { readonly [CALLS_THAT_RAN]?: ReadonlySet<string> })[CALLS_THAT_RAN] ?? new Set();
}

/** An answer to an approval request. */
export type ApprovalAnswer = Extract<Resolution, { decision: string }>;

/**
 * Tells the harness of an answer that fits its request, so that its log holds the answer before the call can run. It
 * rejects when the log can't take it.
 */
export async function tellAnswer(hooks: Interceptors, answer: ApprovalAnswer): Promise<void> {
  await (hooks as { readonly [ON_ANSWER]?: (answer: ApprovalAnswer) => Promise<void> })[ON_ANSWER]?.(answer);
}

/** A call whose tool is about to run. The harness's `sdk-links.ts` declares the same shape, so change both together. */
export interface UpcomingCall {
  readonly callId: string;
  /** The input that the tool gets. */
  readonly input: unknown;
  /** The `seq` of the last event that the loop has sent. Observers may not have handled that event yet. */
  readonly lastSeq: number;
  /** Aborted once the run is stopped. The wait then ends early, and the call doesn't run. */
  readonly signal: AbortSignal;
}
type BeforeExecute = (call: UpcomingCall) => Promise<void>;

/**
 * What the harness has each call wait for before its last check and again right before its tool runs, so that its log
 * holds the call first. A log that fails aborts the run, and the tool then doesn't run; the function doesn't reject for
 * it. A rejection ends the step as a programmer error does, and the tool doesn't run either.
 */
export function beforeExecuteOf(hooks: Interceptors): BeforeExecute | undefined {
  return (hooks as { readonly [BEFORE_EXECUTE]?: BeforeExecute })[BEFORE_EXECUTE];
}

/** Whether `error` says that the harness kept a call's tool from starting. The call then counts as not run. */
export function isKeptBack(error: unknown): boolean {
  return (error as { readonly [KEPT_BACK]?: true } | null | undefined)?.[KEPT_BACK] === true;
}
