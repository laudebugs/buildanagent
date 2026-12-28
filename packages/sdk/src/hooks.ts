/**
 * The hook types: six interceptors that can change a run, and the observer that only watches it. Each interceptor
 * takes one event object and returns a replacement, never mutating its input, because the event's data is frozen.
 */
import type {
  AssistantMessage,
  ContentBlock,
  Message,
  Model,
  ModelCallOptions,
  ModelContext,
  ModelRef,
  Usage,
} from "@buildanagent/gateway";
import type { AgentEvent } from "./events.js";
import type { ToolResult } from "./tools/types.js";
import type { Recheck } from "./vendor/agent-safety/pending.js";

/** A value or a promise of one: a hook may be a plain function or an `async` one. */
export type MaybePromise<T> = T | Promise<T>;

/**
 * A value, or nothing: what a hook that may change something returns. `void` lets an `async` hook that has nothing
 * to change simply end, where `undefined` would force it to return explicitly.
 */
// biome-ignore lint/suspicious/noConfusingVoidType: a hook's return type, where void lets a function return nothing
export type OrNothing<T> = T | void;

/**
 * The options of one model call, without the abort signal, which the run supplies, and without `includeRaw`, which
 * the run's own `includeRaw` sets.
 */
export type CallOptions = Omit<ModelCallOptions, "signal" | "includeRaw">;

/** The fields every hook event carries. */
export interface HookEventBase {
  /** The run's id. */
  readonly runId: string;
  /** The index of the model call the hook belongs to, counted from 0. */
  readonly stepIndex: number;
  /** The tool call's id, for the two tool hooks; absent for the others. */
  readonly callId?: string;
  /** The run's abort signal. Pass it on to any I/O the hook does. */
  readonly signal: AbortSignal;
  /** When the hook was called, from the run's clock, in ISO 8601. */
  readonly timestamp: string;
}

/** What `transformContext` receives: the conversation as it stands before the model call. */
export interface ContextEvent extends HookEventBase {
  /** The system prompt. */
  readonly system: string;
  /** The whole conversation so far, never a view an earlier call's transform returned. */
  readonly messages: readonly Message[];
  /** The model the run was started with. */
  readonly model: ModelRef;
  /** The usage of the last response the run went on with, not a failed turn-retry attempt's. Absent on the first call. */
  readonly lastUsage?: Usage;
}

/** What `beforeModelCall` receives: the request about to be sent. */
export interface ModelCallEvent extends HookEventBase {
  /** The request: the system prompt, the messages `transformContext` returned and the tools this call sends. */
  readonly context: ModelContext;
  /** The options of this call, without the abort signal. */
  readonly options: CallOptions;
}

/** What `afterModelCall` receives: the model's finished response. */
export interface ModelResultEvent extends HookEventBase {
  /** The response, including a failed one, whose `stopReason` is `"error"`. */
  readonly message: AssistantMessage;
}

/** What `beforeToolCall` receives: a call whose input has passed the tool's schema. */
export interface ToolCallEvent extends HookEventBase {
  readonly callId: string;
  /** The tool's name. */
  readonly tool: string;
  /** The validated input. */
  readonly input: unknown;
}

/** What `afterToolCall` receives: the result of a call that executed, before the model reads it. */
export interface ToolResultEvent extends ToolCallEvent {
  readonly result: ToolResult;
}

/** What `shouldStop` receives, after a step's tool calls have their results. */
export interface StepEvent extends HookEventBase {
  /** The whole conversation so far, including this step's response and tool results. */
  readonly messages: readonly Message[];
  /** This step's model response. */
  readonly lastMessage: AssistantMessage;
}

/**
 * Changes to one model call's request. Every field is optional, and a change applies to that call only; the next
 * call starts again from the run's own settings.
 */
export interface ModelCallPatch {
  /** Replaces the system prompt for this call. */
  readonly system?: string;
  /** Replaces the messages sent for this call. The run's own transcript keeps its messages. */
  readonly messages?: readonly Message[];
  /**
   * The names of the tools to send, as the complete list: a tool left out is not sent, and a tool whose `exposure`
   * is `deferred` or `hidden` is sent when named. Tools always go out in definition order, whatever order this list
   * is in. A name that matches no tool throws an `SdkError` with code `invalid_hook_result`. A call to a tool that
   * was not sent gets the unknown-tool error.
   */
  readonly activeTools?: readonly string[];
  /** Makes this call with another model. */
  readonly model?: Model;
  /** Replaces the options of this call. */
  readonly options?: CallOptions;
  /** Never set on a patch: a stop is returned alone, as a `ModelCallStop`. */
  readonly stop?: never;
}

/**
 * The value `beforeModelCall` returns to end the run before a call. Nothing is sent to the model, and the run ends
 * `stopped` with `stop` as `stoppedBy`. It works for the first call too, so a hook can refuse a conversation it does
 * not trust. Return it alone. The run throws an `SdkError` with code `invalid_hook_result` when the object has another
 * field, or when `stop` is blank or is `hook` or `no_progress`, the two values `shouldStop` already uses.
 * `composeInterceptors()` ends the run on the first hook that returns one and does not call the hooks after it.
 */
export interface ModelCallStop {
  /** The text the run's `stoppedBy` carries. */
  readonly stop: string;
}

/**
 * What `beforeToolCall` decides. `allow` runs the call, with `input` in place of the model's when given; the
 * replacement must pass the tool's schema. `deny` blocks the call, and the model reads the `reason`. `ask` pauses
 * the call for a person: the run signs a pending request for it with the run's `signer`, and ends
 * `awaiting_approval` once the step's other calls have their results, or, under `blockingApprovals()`, waits for the
 * handler's answer. `reason` is shown to the approver and isn't
 * signed; `policyVersion` is signed. An `ask` may carry an `input`, which must pass the tool's schema like an
 * `allow`'s: the request is then signed over it, because it is the input the call would run with once approved.
 * `composeInterceptors()` passes an earlier gate's replacement on this way when a later gate asks.
 *
 * An `ask` may also carry `recheck`, because things can change while a person decides. Under `blockingApprovals()`, the
 * run calls it right before a call that the person allowed, after the step's earlier calls. It gets copies of the
 * request and of the approved input. Resolve to `"allow"` to run the call, or to `{ deny: reason }` to block it, and the
 * model reads the reason. A `recheck` that throws or returns anything else blocks the call too, whatever `onFailure`
 * says. The person isn't asked again. When the run ends to wait for the answer, the `recheck` of `continueRun()` takes
 * its place, and one function can serve both. An `ask` without a `recheck` runs once the person allows it.
 *
 * An `allow` may carry `recheck` too, for a gate whose rules can change while a person answers the question of another
 * gate. The run calls it only after that person's yes, in place of the allow's `confirm`. When nobody is asked about the
 * call, it is never called.
 *
 * An `allow` may carry `confirm`, for a gate that vouches for something an earlier call of the same step can change, such
 * as a price. The run calls it right before the call runs, after the step's earlier calls. Returning nothing lets the
 * call run. Returning an `ask` pauses it as an `ask` of the gate would, over the input it was about to run with, and no
 * gate is asked again. Returning a `deny` blocks it, and the model reads the `reason`. A `confirm` that throws denies
 * the call, whatever `onFailure` says. A step in which a call has a `confirm`, or a `recheck` to come, runs one call at
 * a time. In a gate that `composeInterceptors()` joined, a `confirm` runs even when an earlier gate's has asked, and a
 * `deny` beats an `ask`. After a person's yes, every joined gate looks again, through its `recheck` or else its `confirm`.
 */
export type GateDecision =
  | {
      readonly decision: "allow";
      readonly input?: unknown;
      readonly reason?: string;
      /** Asked right before the call runs. An `ask` holds the call back for a person, and a `deny` blocks it. */
      readonly confirm?: () => MaybePromise<OrNothing<ConfirmDecision>>;
      /** Asked right before the call runs, once a person has allowed it under `blockingApprovals()`. */
      readonly recheck?: Recheck;
    }
  | { readonly decision: "deny"; readonly reason: string }
  | {
      readonly decision: "ask";
      readonly input?: unknown;
      readonly reason?: string;
      readonly policyVersion?: string;
      /** Asked right before the call runs, once a person has allowed it under `blockingApprovals()`. */
      readonly recheck?: Recheck;
    };

/** What an allow's `confirm` returns to stop the call: an `ask`, or a `deny` whose `reason` the model reads. */
export type ConfirmDecision = ConfirmAsk | { readonly decision: "deny"; readonly reason: string };

/** What an allow's `confirm` returns to hold the call back for a person: an `ask` that can't replace the input. */
export interface ConfirmAsk {
  readonly decision: "ask";
  /** Shown to the approver, and not signed. */
  readonly reason?: string;
  /** Signed with the request. */
  readonly policyVersion?: string;
  /** Asked right before the call runs, once a person has allowed it under `blockingApprovals()`. */
  readonly recheck?: Recheck;
}

/**
 * Changes to a tool's result. Each field present replaces the result's own. A replaced `outcome` is not available
 * here: a write's outcome is rendered into `content` once, so replace `content` instead.
 */
export type ToolResultPatch = Partial<Omit<ToolResult, "outcome">>;

/**
 * What `shouldStop` decides. `true` or `{ stop: "hook" }` ends the run `stopped`, with the reason as `stoppedBy`
 * (`"hook"` for `true`). `{ stop: "no_progress" }` ends it `no_progress`. `{ continue }` keeps a run going that the
 * model ended by answering in text, adding the content as a user message. When the model's step called tools, the run goes on anyway and the content is
 * not added, so a hook that must reach the model should return it after a text answer. `false` leaves the decision to the run.
 */
export type StopDecision =
  | boolean
  | { readonly continue: string | readonly ContentBlock[] }
  | { readonly stop: "no_progress" | "hook"; readonly reason: string };

/**
 * The six interceptors, in the order a step calls them: `transformContext`, `beforeModelCall`, the model call,
 * `afterModelCall`, then for each tool call `beforeToolCall` and `afterToolCall`, and last `shouldStop`. A run takes
 * one object; `composeInterceptors()` joins several. Each hook may be `async`.
 */
export interface Interceptors {
  /**
   * Returns the messages to send for this model call, such as a masked or summarised view of a long conversation.
   * The view reaches that call's request only: the next call's event, `result.messages` and `result.context` hold
   * the full history. Each call emits a `context_transformed` event with the message counts.
   */
  readonly transformContext?: (e: ContextEvent) => MaybePromise<readonly Message[]>;
  /**
   * Changes the request about to be sent, or ends the run before it with `{ stop }`. Return nothing to leave it as it
   * is.
   */
  readonly beforeModelCall?: (e: ModelCallEvent) => MaybePromise<OrNothing<ModelCallPatch | ModelCallStop>>;
  /**
   * Replaces the model's response. The transcript and the `model_call_end` event hold the replacement, and its tool
   * calls are the ones that run. The call's usage and cost stay those of the model's own response. If it throws
   * while the run fails closed, both hold an empty stand-in with `stopReason: "error"` and that usage and cost.
   */
  readonly afterModelCall?: (e: ModelResultEvent) => MaybePromise<OrNothing<{ readonly message?: AssistantMessage }>>;
  /**
   * The gate: decides whether a tool call runs, once for each call that passed validation, one call at a time in
   * model order, and before any call of the step executes. With no `beforeToolCall`, no gate stands in the way and
   * every registered tool is allowed. A gate that returns `ask` pauses the call, and the run ends `awaiting_approval`
   * with a signed pending request for it. A gate that throws denies the call unless `onFailure` is `"continue"`. A gate must return a
   * decision: returning nothing throws an `SdkError` with code `invalid_hook_result`.
   */
  readonly beforeToolCall?: (e: ToolCallEvent) => MaybePromise<GateDecision>;
  /**
   * Replaces fields of a result before the model reads it, and before `tool_call_end` reports it. It runs for calls
   * that executed, including ones whose `execute` threw, and not for calls that never ran, such as an unknown tool,
   * invalid input or a denied call. Return nothing to keep the result.
   */
  readonly afterToolCall?: (e: ToolResultEvent) => MaybePromise<OrNothing<ToolResultPatch>>;
  /** Ends the run, or keeps it going, after a step. It is not asked once the run has a stop reason of its own. */
  readonly shouldStop?: (e: StepEvent) => MaybePromise<StopDecision>;
  /**
   * What a hook that throws does. `"fail_closed"` (the default) stops the unsafe thing: a failed `beforeToolCall`
   * denies the call, a failed `afterToolCall` withholds the result, and a failed model-moment hook or `shouldStop`
   * ends the run with `stopReason: "error"` and `error.kind: "hook"`. `"continue"` skips the failed hook and goes on
   * as if it had returned nothing. Either way the run emits a `hook_error` event.
   */
  readonly onFailure?: "fail_closed" | "continue";
}

/**
 * Watches a run: called with each event, in order, and never able to change the run. A promise it returns is waited
 * for before the next event is delivered to it. A throw or a rejection becomes a `hook_error` event.
 */
export type Observer = (event: AgentEvent) => MaybePromise<void>;
