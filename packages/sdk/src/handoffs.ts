/**
 * What a run does with a person's report on a handoff. The report says only "finished" or "cancelled", so after a
 * "finished" the app's `checkHandoff` function says what really happened. Every ending except its "confirmed" gives the
 * model an error result.
 */
import type { ApprovalCheck } from "./approval-cards.js";
import { fillTemplate, SDK_DEFAULTS } from "./defaults.js";
import { messageOf } from "./errors.js";
import { frozenCopy } from "./freeze.js";
import { ABORTED, textOf, unlessAborted } from "./hook-runner.js";
import type { ToolResult } from "./tools/types.js";
import type { HandoffDetails } from "./vendor/agent-safety/handoff-details.js";
import type { OutcomeKind } from "./vendor/agent-safety/outcome.js";
import type { Resolution, SignedPendingRequest } from "./vendor/agent-safety/pending.js";

/** What a `checkHandoff` function receives besides the request. */
export interface HandoffCheckDetails {
  /** The input of the call that waits, such as which cart it pays for. It is a frozen copy. */
  readonly input: unknown;
  /** The run's `app` data, or `undefined` without any. */
  readonly app: unknown;
  /** Fires when the run is aborted. The run then ends without waiting for the answer. */
  readonly signal: AbortSignal;
}

/**
 * Finds out what happened after a person says that they finished a handoff, for example by asking the shop whether the
 * order is paid. Resolve to `"confirmed"` when the step is done, `"not_done"` when it isn't, and `"unknown"` when you
 * can't tell. Never answer `"confirmed"` because of the person's word alone. The run sets no time limit, so set your
 * own.
 */
export type HandoffCheck = (
  request: SignedPendingRequest,
  details: HandoffCheckDetails,
) => Promise<"confirmed" | "not_done" | "unknown">;

/** What the model is told came of a handoff. */
type Ending = Awaited<ReturnType<HandoffCheck>> | "cancelled";

/** What the checks of a handoff's report need from the run. */
export interface HandoffContext extends ApprovalCheck {
  readonly checkHandoff?: HandoffCheck | undefined;
  readonly signal: AbortSignal;
}

/**
 * Whether a stored request is a handoff, or was one before somebody changed its kind. The request may be untrusted: a
 * handoff must never be asked again as an approval, because allowing that would repeat what the person already did.
 */
export function isOrWasHandoff(request: SignedPendingRequest): boolean {
  return request.kind === "handoff" || request.handoff !== undefined || request.outcome !== undefined;
}

/** What the model reads about the outcome that `tool` reported before it asked for a person. */
export function reportedOutcome(kind: OutcomeKind, tool: string, when: "beforePerson" | "nobodyAsked"): string {
  const { kinds, [when]: template } = SDK_DEFAULTS.reportedOutcomes;
  return fillTemplate(template, { tool, outcome: kinds[kind] });
}

/**
 * The result the model reads for a verified handoff and its verified report. `input` is the call's own. The result has no
 * `outcome`, because a handoff proves none; its details hold the kind that the tool reported.
 */
export async function handoffResult(
  request: SignedPendingRequest,
  { report, by }: Extract<Resolution, { report: unknown }>,
  input: unknown,
  ctx: HandoffContext,
): Promise<ToolResult> {
  const ending = report === "finished" ? await checkedEnding(request, input, ctx) : "cancelled";
  const { obstacle, site } = request.handoff as HandoffDetails;
  const text = fillTemplate(SDK_DEFAULTS.handoffs[ending], { obstacle, site, tool: request.tool });
  const { outcome } = request;
  const reported = outcome === undefined ? "" : `${reportedOutcome(outcome, request.tool, "beforePerson")} `;
  const person = textOf(by);
  return {
    content: [{ type: "text", text: reported + text }],
    ...(ending === "confirmed" ? {} : { isError: true }),
    details: {
      requestId: request.id,
      report,
      ...(ending === "cancelled" ? {} : { check: ending }),
      ...(outcome === undefined ? {} : { outcome }),
      ...(person === undefined ? {} : { by: person }),
    },
  };
}

/** What the app's function found, or `"unknown"` without one, when it fails, and when the run is aborted meanwhile. */
async function checkedEnding(
  request: SignedPendingRequest,
  input: unknown,
  { checkHandoff, app, signal, send }: HandoffContext,
): Promise<Exclude<Ending, "cancelled">> {
  if (checkHandoff === undefined || signal.aborted) return "unknown";
  let answer: unknown;
  try {
    const details = Object.freeze({ input: frozenCopy(input), app, signal });
    answer = await unlessAborted(Promise.resolve(checkHandoff(frozenCopy(request), details)), signal);
  } catch (error) {
    send({ type: "hook_error", hook: "checkHandoff", error: messageOf(error) });
    return "unknown";
  }
  if (answer === "confirmed" || answer === "not_done" || answer === "unknown") return answer;
  if (answer !== ABORTED) {
    const error = 'checkHandoff must return "confirmed", "not_done" or "unknown"';
    send({ type: "hook_error", hook: "checkHandoff", error });
  }
  return "unknown";
}
