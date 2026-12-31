/**
 * The events a run streams: one closed union in two layers (agent-SDK guide §5). The delta layer streams each content
 * block by its index; the item layer's end events (`model_call_end`, `tool_call_end`, `run_end`) carry the
 * authoritative item, which a session log stores. `AGENT_EVENT_TYPES` lists the union at run time, so a test can
 * check that the loop emits no type the union does not declare.
 */
import type { AssistantMessage, ContentBlock, DumpedOptions, ModelContext, ModelRef } from "@buildanagent/gateway";
import type { RunError, RunResult } from "./result.js";
import type { DeliveryReceipt } from "./steering.js";
import type { ToolResult } from "./tools/types.js";
import type { CanonicalApprovalCard } from "./vendor/agent-safety/card-hygiene.js";
import type { RejectionCause, SignedPendingRequest } from "./vendor/agent-safety/pending.js";

/** The fields every event carries. `seq` counts the run's events from 0; `stepIndex` counts its model calls from 0. */
export interface EventBase {
  readonly runId: string;
  readonly seq: number;
  readonly stepIndex: number;
  /** When the event was emitted, from the run's clock, in ISO 8601. */
  readonly timestamp: string;
}

/** One model call's request as the loop sends it: the model, the context and the options. */
export interface ModelCallRequest {
  readonly model: ModelRef;
  readonly context: ModelContext;
  readonly options: DumpedOptions;
}

/**
 * Why a `warning` event fired. `max_steps`: the run reached `maxSteps` and stopped. `model_warning`: the model call
 * reported something that did not stop it, such as an option the provider would reject and the adapter dropped.
 * `call_id_changed`: a tool call got a new id, because the model's was empty or already used.
 */
export type WarningCode = "max_steps" | "model_warning" | "call_id_changed";

/**
 * Why a tool call got a new id. `same_message`: another call of the message has the id the model gave. `earlier_message`:
 * a call of an earlier message used it. `missing`: the model gave none.
 */
export type CallIdChangeReason = "same_message" | "earlier_message" | "missing";

/**
 * What the run did with a call that may repeat an earlier write whose outcome is unknown or partial. `looked_up`: the
 * tool's `lookUp` settled the earlier writes. `asked`: a person is asked. `refused`: nobody can be asked, so the call
 * didn't run. `first_key`: the call is an identical retry that the tool calls safe, so it ran under the earlier call's
 * effect key.
 */
export type WriteRepeatAction = "looked_up" | "asked" | "refused" | "first_key";

/**
 * Why `continueRun()` refused a resolution or a stored request: one of `verifyResolution()`'s causes, `replayed` when
 * two resolutions name one request, or `error` when the check itself threw, such as a signer whose `verify()` threw.
 * `unknown_request` also covers a resolution that names no request in the context.
 */
export type ResolutionRejectionCause = RejectionCause | "replayed" | "error";

/** The body of each event, without the fields of `EventBase`. */
export type AgentEventBody =
  | {
      readonly type: "run_start";
      readonly sdkVersion: string;
      readonly specVersion: "v1";
      /**
       * `DEFAULTS_HASH`: a hash of every default value, built-in prompt and tool description this SDK uses. It
       * changes whenever one of them does, so a stored run shows whether a change in behaviour came with new defaults.
       */
      readonly defaultsHash: string;
      /** `CAPABILITIES`: the behaviours this SDK release supports, such as `steering_v1`. */
      readonly capabilities: readonly string[];
      readonly model: ModelRef;
      /**
       * The run and tool call that started this run, when its options carried `parentRun`, which `nestedRunDepth()`
       * supplies. Left out for a top-level run. An observer parents this run under the calling tool call with them.
       */
      readonly parentRunId?: string;
      readonly parentCallId?: string;
    }
  | { readonly type: "run_end"; readonly result: RunResult }
  /** Fires once nothing is running any more, retries and tools included; `run_end` follows it. */
  | { readonly type: "agent_settled" }
  | { readonly type: "step_start" }
  | { readonly type: "step_end"; readonly stopCheck: "continue" | "stop" }
  | { readonly type: "model_call_start"; readonly request: ModelCallRequest }
  | { readonly type: "model_call_end"; readonly message: AssistantMessage }
  | { readonly type: "text_start" | "reasoning_start" | "tool_input_start"; readonly index: number }
  | {
      readonly type: "text_delta" | "reasoning_delta" | "tool_input_delta";
      readonly index: number;
      readonly delta: string;
    }
  | {
      readonly type: "text_end" | "reasoning_end" | "tool_input_end";
      readonly index: number;
      readonly block: ContentBlock;
    }
  | { readonly type: "tool_call_start"; readonly callId: string; readonly tool: string; readonly input: unknown }
  | { readonly type: "tool_call_update"; readonly callId: string; readonly details: unknown }
  /**
   * `result` is what the model reads for the call, after `afterToolCall` has had its say. `input` is present only
   * when a `beforeToolCall` gate replaced the model's input, and holds the input the gate gave the call instead.
   */
  | {
      readonly type: "tool_call_end";
      readonly callId: string;
      readonly result: ToolResult;
      readonly input?: unknown;
    }
  /**
   * The call `callId` may repeat the earlier calls `firstCallIds` of the same tool, whose outcome is unknown or partial.
   * `action` says what the run did. A call can have several of these: `looked_up` for the earlier calls that a look-up
   * settled, its own or that of another call of the message, then `asked` or `refused` for the others, and `asked` again
   * when another open write turns up after the answer.
   */
  | {
      readonly type: "write_repeat";
      readonly callId: string;
      readonly tool: string;
      readonly firstCallIds: readonly string[];
      readonly action: WriteRepeatAction;
    }
  /** `transformContext` returned the messages for one model call: `before` messages in, `after` messages out. */
  | { readonly type: "context_transformed"; readonly before: number; readonly after: number }
  /**
   * A failed model call is being retried; `attempt` is 1 for the first retry. `layer` says which retry it is.
   * `gateway`: the model retries an HTTP request that failed before any output. Its events follow `model_call_start`,
   * and the failed attempt streamed no output, only any `raw` events, which this event supersedes. `turn`: the loop
   * re-issues a call that ended with a `retryable` error, which `turnRetries` turns on. This event comes right after
   * that call's `model_call_end`, whose message is superseded: it is not in the transcript. A UI that rendered the
   * call's streamed deltas or kept its `raw` events should discard them, because the retry streams its own. Once the
   * wait ends, the failed call's `step_end` follows, then the retry's own `step_start` and `model_call_start` at the
   * next `stepIndex`.
   */
  | {
      readonly type: "retry";
      readonly layer: "gateway" | "turn";
      readonly attempt: number;
      readonly delayMs: number;
      readonly error: string;
    }
  /**
   * One event of the provider's own stream, emitted only when the run set `includeRaw`. `event` is the gateway's
   * `raw` payload, unchanged: for the Anthropic and OpenAI Chat adapters, `{ event, data }`, one server-sent event
   * with its data unparsed. Its shape is the provider's and outside the SDK's versioning. Raw events come between a
   * call's `model_call_start` and its `model_call_end`, each before the delta events it produced; those of an
   * attempt the gateway retried come before that `retry` event and are superseded by it. They hold the model's
   * output and provider metadata, so keep them out of logs you would keep content out of.
   */
  | { readonly type: "raw"; readonly event: unknown }
  /**
   * A queued steer or follow-up entered the transcript as a user message, at the start of the step named by
   * `receipt.stepIndex`, before its model call. `receipt.kind` tells the two apart.
   */
  | { readonly type: "steer_applied"; readonly receipt: DeliveryReceipt }
  /**
   * The run signed a pending request for a call that waits for a person: an approval, a clarification or a handoff, as
   * `request.kind` says.
   * An `approval`: a gate returned `ask`. `input` is the input the request signs and the call would run with once
   * approved: the model's input after coercion, `repair` and any gate's replacement, so show the approver this, not
   * the model's raw arguments. It comes once every call of the step has been gated, after the call's
   * `tool_call_start` and before any call of the step runs; under `blockingApprovals()` it comes before the run waits
   * for the answer. A `clarification`: a tool asked the user `request.question`, and `input` is the input it ran
   * with; it comes once every call of the step has its result. A `handoff`: a tool asked a person to take over the
   * browser, as `request.handoff` says, and it comes as a `clarification` does. A waiting call gets no `tool_call_end`,
   * and the run ends `awaiting_approval`, `awaiting_handoff` or `clarification_requested` after the step.
   */
  | {
      readonly type: "approval_request";
      readonly request: SignedPendingRequest;
      readonly input: unknown;
      /** The card the request is bound to, when the run has an `approvalCard` function. A question has none. */
      readonly card?: CanonicalApprovalCard;
    }
  /**
   * `continueRun()` refused a resolution, or a stored request it had to check: the call did not run. An approval or a
   * clarification asks again with a new request, which an `approval_request` event follows, unless the run ends with
   * `app_mismatch`, `app_unhashable` or `request_unverified`. A handoff never asks again: it keeps waiting after an
   * answer that doesn't fit, and ends the run after a change to the request. A resolution that named no request in the
   * context changes nothing. `requestId` is the id the resolution or the stored request gave, and `callId` the waiting
   * call's, when there is one. It holds no signature and no key.
   */
  | {
      readonly type: "resolution_rejected";
      readonly requestId: string;
      readonly callId?: string;
      readonly cause: ResolutionRejectionCause;
    }
  /**
   * An interceptor or an observer threw, a pause could not be signed, or a `sleep` passed to `run()` rejected. `hook`
   * names it (`beforeToolCall`, `checkHandoff`, `lookUp`, `onHandoffEnd`, `observer`, `safeToRepeat`, `signer`, `sleep`
   * and so on) and `error` is the thrown message; for `signer` it is a fixed text with the safety package's error code,
   * never the signer's own message. The run goes on or fails by the interceptors' `onFailure` setting; a failed observer
   * or `onHandoffEnd` function never affects it, a call whose pause could not be signed is blocked, and a rejected
   * `sleep` ends the wait before a turn retry early.
   */
  | { readonly type: "hook_error"; readonly hook: string; readonly error: string }
  | { readonly type: "warning"; readonly code: Exclude<WarningCode, "call_id_changed">; readonly detail: string }
  /**
   * The SDK gave a call of `tool` the id `callId`, because `givenCallId`, the one the model gave, was empty or already
   * used. Every other event, the transcript and the next request hold only `callId`, while the provider's own logs and a
   * `raw` event show `givenCallId`. It comes before any event that names the call. A run reports each repeat within one
   * message, but only its first `earlier_message` and its first `missing` one. `tool` and `givenCallId` hold what the model
   * wrote, at any length and with any characters. `detail` quotes both, cut to one short line.
   */
  | {
      readonly type: "warning";
      readonly code: "call_id_changed";
      readonly detail: string;
      readonly tool: string;
      readonly callId: string;
      readonly givenCallId: string;
      readonly reason: CallIdChangeReason;
    }
  | { readonly type: "error"; readonly error: RunError }
  | { readonly type: "abort"; readonly reason?: string };

/** One event of a run. Switch on `type`: the union is closed, so a `switch` over it can be exhaustive. */
export type AgentEvent = EventBase & AgentEventBody;

/** Every `AgentEvent` type. A run emits no type this list lacks. */
export const AGENT_EVENT_TYPES = Object.freeze([
  "run_start",
  "step_start",
  "model_call_start",
  "retry",
  "raw",
  "text_start",
  "text_delta",
  "text_end",
  "reasoning_start",
  "reasoning_delta",
  "reasoning_end",
  "tool_input_start",
  "tool_input_delta",
  "tool_input_end",
  "warning",
  "model_call_end",
  "context_transformed",
  "hook_error",
  "steer_applied",
  "write_repeat",
  "tool_call_start",
  "approval_request",
  "resolution_rejected",
  "tool_call_update",
  "tool_call_end",
  "step_end",
  "error",
  "abort",
  "agent_settled",
  "run_end",
] as const satisfies readonly AgentEvent["type"][]);
