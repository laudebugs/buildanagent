/**
 * The approval cards of a run. The caller's `approvalCard` function describes a call in the few fields a person
 * approves; the run signs that card's hash with the request, and builds the card again before an approved call runs, so
 * a call that no longer matches what the person saw is refused.
 */
import { messageOf } from "./errors.js";
import type { AgentEventBody, ResolutionRejectionCause } from "./events.js";
import { frozenCopy } from "./freeze.js";
import type { MaybePromise } from "./hooks.js";
import { type CanonicalApprovalCard, rebuildApprovalCard } from "./vendor/agent-safety/card-hygiene.js";
import {
  type PendingCall,
  type Resolution,
  type SignedPendingRequest,
  verifyResolution,
} from "./vendor/agent-safety/pending.js";
import type { ApprovalSigner } from "./vendor/agent-safety/signer.js";

/** The call an `approvalCard` function describes. */
export interface ApprovalCardCall {
  readonly callId: string;
  /** The tool's name. */
  readonly tool: string;
  /** The input the request signs and the call runs with once allowed. It is a frozen copy. */
  readonly input: unknown;
  /** The run's `app` data, or `undefined` without any. */
  readonly app: unknown;
}

/**
 * Builds the card a person sees for one call, with `buildCanonicalApprovalCard()` from the safety package. It may
 * return `undefined` for a call that needs no card, whose request then goes out without one. Return a card for every
 * tool that spends or sends something, because only a card ties the approval to what the person saw.
 */
export type ApprovalCardBuilder = (call: ApprovalCardCall) => MaybePromise<CanonicalApprovalCard | undefined>;

/**
 * The card `build` gives for `call`, or `undefined` when it gives none. The function gets a copy, so it can't change
 * the input the run signs or runs. The card returned is a frozen copy that the safety package built, never the
 * function's own object, so what is shown and stored is what is signed. Throws what the function throws, and a
 * `SafetyError` for a card the safety package would not have built.
 */
export async function cardFor(
  build: ApprovalCardBuilder,
  call: ApprovalCardCall,
): Promise<CanonicalApprovalCard | undefined> {
  const card = await build(Object.freeze({ ...call, input: frozenCopy(call.input) }));
  // Rebuilding checks the card, so a bad one fails here, before it could be taken for a failure to sign.
  return card === undefined ? undefined : rebuildApprovalCard(card);
}

/** What the checks of an answer need from the run. */
export interface ApprovalCheck {
  readonly signer: ApprovalSigner;
  /** The app data the run received; `undefined` when it received none. */
  readonly app?: unknown;
  /** Builds a call's card again before the approved call runs. */
  readonly approvalCard?: ApprovalCardBuilder | undefined;
  send(body: AgentEventBody): void;
}

/**
 * Whether an approved call needs `rebuiltCardRejection()` before it runs: its request signs a card, or the run builds
 * cards.
 */
export function needsCardCheck(request: SignedPendingRequest, ctx: ApprovalCheck): boolean {
  return ctx.approvalCard !== undefined || request.cardHash !== undefined;
}

/** Why an approved call fails the check of its rebuilt card. */
export interface CardRejection {
  readonly cause: ResolutionRejectionCause;
  /** Whether the card is known to differ. A card that can't be built again gives the same `cause`, but `false` here. */
  readonly cardChanged: boolean;
}

/**
 * Builds an approved call's card again and checks the approval against it, because what the call would do can change
 * while the person decides. Only an approval needs it: a denied call never runs. A request without a card, in a run
 * without an `approvalCard` function, has nothing to check.
 */
export async function rebuiltCardRejection(
  request: SignedPendingRequest,
  resolution: Resolution,
  call: PendingCall,
  ctx: ApprovalCheck,
): Promise<CardRejection | undefined> {
  if (ctx.approvalCard === undefined) {
    return request.cardHash === undefined ? undefined : { cause: "card_mismatch", cardChanged: false };
  }
  let current: CanonicalApprovalCard | undefined;
  try {
    current = await cardFor(ctx.approvalCard, { ...call, app: ctx.app });
  } catch (error) {
    const message = messageOf(error);
    ctx.send({ type: "hook_error", hook: "approvalCard", error: message });
    return { cause: "card_mismatch", cardChanged: false };
  }
  // With no card now, `rejectionCause()` refuses a request that was signed with one.
  const cause = await rejectionCause(request, resolution, call, current, ctx);
  return cause === undefined ? undefined : { cause, cardChanged: cause === "card_mismatch" };
}

/** Why the request or its resolution failed `verifyResolution()`, or `undefined` when both passed. */
export async function rejectionCause(
  request: SignedPendingRequest,
  resolution: Resolution,
  call: PendingCall,
  card: CanonicalApprovalCard | undefined,
  { signer, app }: ApprovalCheck,
): Promise<ResolutionRejectionCause | undefined> {
  try {
    const check = await verifyResolution(request, resolution, {
      signer,
      call,
      ...(app === undefined ? {} : { app }),
      ...(card === undefined ? {} : { card }),
    });
    return check.ok ? undefined : check.cause;
  } catch {
    // A custom signer whose verify() throws fails the check; its message may hold anything, so it isn't passed on.
    return "error";
  }
}
