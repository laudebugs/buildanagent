/**
 * What a run does with a person's report on a handoff. The report says only "finished" or "cancelled", so after a
 * "finished" the app's `checkHandoff` function says what really happened. After a report, every ending except
 * `checkHandoff`'s "confirmed" gives the model an error result. The app's `onHandoffEnd` function hears of each ending
 * from here, also of one that nobody was asked about, so that it can stop holding the page back from the agent.
 */
import type { ApprovalCheck } from "./approval-cards.js";
import { fillTemplate, SDK_DEFAULTS } from "./defaults.js";
import { messageOf } from "./errors.js";
import { frozenCopy } from "./freeze.js";
import { ABORTED, textOf, unlessAborted } from "./hook-runner.js";
import type { ToolCall, ToolResult } from "./tools/types.js";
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

/** What the model is told came of a handoff that a person reported on. */
type ReportedEnding = Awaited<ReturnType<HandoffCheck>> | "cancelled";

/** How one handoff ended, as `onHandoffEnd` hears it. */
export interface HandoffEnd {
  /**
   * The handoff's own id, which the tool read from `ctx.handoffId()`. When a person was asked, the signed request has
   * it as its `id`. Tell handoffs apart by it and not by `callId`, which can repeat in another step, run or session.
   */
  readonly handoffId: string;
  /** The call whose tool handed over. */
  readonly callId: string;
  /** The name of that tool. */
  readonly tool: string;
  /**
   * What the tool handed over: the site, the obstacle and the browser partition. With the ending `"not_asked"` these
   * are the tool's own details, which may be the reason why nobody was asked, such as an `http` site. They may then be
   * malformed or missing, so check them before you use them.
   */
  readonly handoff: HandoffDetails;
  /**
   * After the report `finished`, what `checkHandoff` found: `"confirmed"`, `"not_done"` or `"unknown"`. Otherwise
   * `"cancelled"` when the person cancelled, and `"not_asked"` when no person ever heard of the handoff. It is
   * `"unknown"` also when a harness turn died before it could wait for the person.
   */
  readonly ending: "confirmed" | "not_done" | "unknown" | "cancelled" | "not_asked";
}

/** What an `onHandoffEnd` function receives besides the ending. */
export interface HandoffEndDetails {
  /** The run's `app` data, or `undefined` without any. */
  readonly app: unknown;
  /**
   * Fires when the run is aborted, which ends the run's wait for the function. It has fired already when an abort ended
   * the handoff.
   */
  readonly signal: AbortSignal;
}

/**
 * Hears how a handoff ended, for example to let the agent use the page again. It can be called twice for one handoff,
 * so write it so that a second call does no harm: when the process dies after an answer and before the result is
 * stored, the handoff waits again, and its next answer is reported too. Do the work even when `signal` has fired.
 * Nobody waits for the function then or hears that it failed, so catch its errors yourself.
 */
export type HandoffEndListener = (end: HandoffEnd, details: HandoffEndDetails) => void | Promise<void>;

/** What telling the app about an ending needs from the run. */
interface EndContext extends Pick<ApprovalCheck, "app" | "send"> {
  readonly onHandoffEnd?: HandoffEndListener | undefined;
  readonly signal: AbortSignal;
}

/** What the checks of a handoff's report need from the run. */
export interface HandoffContext extends ApprovalCheck, EndContext {
  readonly checkHandoff?: HandoffCheck | undefined;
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
 * How a verified handoff with a verified report ended, and the result the model reads for it. `input` is the call's own.
 * The result has no `outcome`, because a handoff proves none; its details hold the kind that the tool reported.
 */
export async function handoffResult(
  request: SignedPendingRequest,
  { report, by }: Extract<Resolution, { report: unknown }>,
  input: unknown,
  ctx: HandoffContext,
): Promise<{ readonly result: ToolResult; readonly ending: ReportedEnding }> {
  const ending = report === "finished" ? await checkedEnding(request, input, ctx) : "cancelled";
  const { callId, tool, id: handoffId } = request;
  const handoff = request.handoff as HandoffDetails;
  // The app hears of it before the caller has a result to store, so a crash in between repeats the report and never
  // loses it.
  await tellHandoffEnd({ handoffId, callId, tool, handoff, ending }, ctx);
  const { obstacle, site } = handoff;
  const text = fillTemplate(SDK_DEFAULTS.handoffs[ending], { obstacle, site, tool: request.tool });
  const { outcome } = request;
  const reported = outcome === undefined ? "" : `${reportedOutcome(outcome, request.tool, "beforePerson")} `;
  const person = textOf(by);
  const result: ToolResult = {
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
  return { result, ending };
}

/** A handoff that no person is asked about, and the call that returned it. */
interface UnaskedHandoff extends Pick<HandoffEnd, "handoffId" | "handoff"> {
  readonly call: ToolCall;
}

/** Tells the app that nobody is asked about a handoff. */
export function tellNotAsked({ call, handoffId, handoff }: UnaskedHandoff, ctx: EndContext): Promise<void> {
  return tellHandoffEnd({ handoffId, callId: call.callId, tool: call.name, handoff, ending: "not_asked" }, ctx);
}

/**
 * Calls the app's `onHandoffEnd`, also after an abort, and waits for it until the run is aborted. A failure is a
 * `hook_error` and changes nothing else.
 */
async function tellHandoffEnd(end: HandoffEnd, { onHandoffEnd, app, signal, send }: EndContext): Promise<void> {
  if (onHandoffEnd === undefined) return;
  try {
    await unlessAborted(Promise.resolve(onHandoffEnd(frozenCopy(end), Object.freeze({ app, signal }))), signal);
  } catch (error) {
    send({ type: "hook_error", hook: "onHandoffEnd", error: messageOf(error) });
  }
}

/** What the app's function found, or `"unknown"` without one, when it fails, and when the run is aborted meanwhile. */
async function checkedEnding(
  request: SignedPendingRequest,
  input: unknown,
  { checkHandoff, app, signal, send }: HandoffContext,
): Promise<Exclude<ReportedEnding, "cancelled">> {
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
