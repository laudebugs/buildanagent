/**
 * `run()`, `continueRun()` and `runOrThrow()`, and the `Run` object they share (SDK plan §3.3; D10). A run streams
 * its events to anyone who iterates it and settles `result` with the same run's outcome, so the streaming and the
 * non-streaming caller drive one loop.
 */
import {
  abortableSleep,
  type ContentBlock,
  MAX_RETRY_DELAY_MS,
  type Message,
  type Model,
  type Sleep,
} from "@buildanagent/gateway";
import { isHashable } from "./app-data.js";
import type { ApprovalCardBuilder } from "./approval-cards.js";
import { checkBudgetOption } from "./budget.js";
import { CAPABILITIES } from "./capabilities.js";
import { DEFAULTS_HASH, SDK_DEFAULTS } from "./defaults.js";
import { messageOf, RunStoppedError, SdkError } from "./errors.js";
import type { AgentEvent, AgentEventBody } from "./events.js";
import type { HandoffCheck, HandoffEndListener } from "./handoffs.js";
import type { CallOptions, Interceptors, Observer } from "./hooks.js";
import { type LoopSetup, runLoop } from "./loop.js";
import { ObserverBus } from "./observers.js";
import type { OpenWrite } from "./open-writes.js";
import { blockingHandlerOf, isSigner } from "./pauses.js";
import { type ProgressCheck, type ProgressPolicy, progressCheck, resolveProgress } from "./progress.js";
import type { Context, DoneResult, RunResult } from "./result.js";
import { checkOpenWrites, resumeSetupOf } from "./resume.js";
import { type DeliveryReceipt, type SteeringOptions, SteeringQueue } from "./steering.js";
import type { Clock } from "./testing/determinism.js";
import { preparedSchemaOf } from "./tools/define.js";
import type { AnyTool } from "./tools/pipeline.js";
import type { ToolContext, ToolDefinition } from "./tools/types.js";
import type { Recheck, Resolution } from "./vendor/agent-safety/pending.js";
import { type ApprovalSigner, ephemeralSigner, isEd25519 } from "./vendor/agent-safety/signer.js";
import { SDK_VERSION } from "./version.js";

/** The longest delay `setTimeout` accepts; a larger one fires at once on Node and workerd alike. */
const MAX_TIMER_MS = 2_147_483_647;

const systemClock: Clock = { now: () => new Date().toISOString() };
const randomIds = (): string => globalThis.crypto.randomUUID();

type AnyTools = readonly ToolDefinition<unknown, unknown, unknown>[];

/**
 * The app type a tool declares, wrapped in a one-element tuple so that intersecting the tools' types cannot split a
 * union that one tool declares, or `never` for a tool that declares none (its type is `unknown`).
 */
type DeclaredApp<T> = T extends ToolDefinition<unknown, unknown, infer A> ? (unknown extends A ? never : [A]) : never;

type UnionToIntersection<U> = (U extends unknown ? (value: U) => void : never) extends (value: infer I) => void
  ? I
  : never;

/** The value type of an intersection of one-element tuples, which is the intersection of their element types. */
type Unwrapped<T> = T extends readonly [unknown] ? T[0] : never;

/**
 * What `run()` and `continueRun()` require of `app`, from the tools' declared types alone: nothing when no tool
 * declares one, and otherwise an `app` that has every declared type at once, so a typed tool beside an untyped one
 * still needs it, and `null` or another type is refused. When two tools declare types that cannot both hold, such as
 * `string` and `number`, no `app` compiles, which tells you the tools cannot share a run. The requirement depends on the type of the `tools` list the
 * call infers, so it does not apply when you give `run()` explicit type arguments.
 */
export type AppFor<T extends AnyTools> = [DeclaredApp<T[number]>] extends [never]
  ? unknown
  : { readonly app: Unwrapped<UnionToIntersection<DeclaredApp<T[number]>>> };

/** The options `run()` and `continueRun()` share. */
export interface RunOptions<S = unknown, A = unknown> {
  /** The model, from `createModel()`. */
  readonly model: Model;
  /**
   * The tools the model may call. Tools whose `exposure` is `deferred` or `hidden` are not sent unless a
   * `beforeModelCall` interceptor names them in `activeTools`.
   */
  readonly tools?: readonly ToolDefinition<unknown, unknown, A>[];
  /**
   * App data for the tools, which each reads as `ctx.app`: facts the caller knows and the model must not choose, such as
   * the signed-in customer. Build it for each request from the authenticated session, never once at module level. It
   * reaches no model request, event or saved `Context`. A pause binds a keyed MAC of it into the signed request, so
   * pass the original caller's `app` again to `continueRun()`: store it, or a reference to it, beside the stored
   * context. Another `app`, or none, ends the resume with an `error` result whose `error.kind` is `app_mismatch`,
   * before any approved call runs. Two values are the same `app` when their RFC 8785 canonical JSON is the same, so
   * key order does not matter. An `app` with no canonical form, such as one holding a `Date`, cannot be bound, and a
   * run with a `beforeToolCall` gate refuses it at once with `invalid_run_options`. A nested run a tool starts gets
   * none unless the tool passes it on.
   *
   * Once a tool declares an app type, `app` is required and must have every declared type, which the compiler checks
   * only while `run()` infers its type arguments. The SDK passes this object to every call without copying it, so pass
   * an immutable value.
   */
  readonly app?: A;
  /**
   * A tool from `outputTool()` whose input is the final answer. It is sent with the other tools; once the model calls
   * it with input that passes its schema, the run ends `done`, and `result.output` holds the validated answer.
   */
  readonly output?: ToolDefinition<S, S>;
  /**
   * The most model calls the run may make. Default 20. A run that reaches it while the model still wants to go on
   * ends with `stopReason: "max_steps"` and emits a `warning` event with `code: "max_steps"`.
   */
  readonly maxSteps?: number;
  /**
   * How many times the loop re-issues a model call that ended with a `retryable` error, such as a stream cut off
   * after it had started to answer. Default 0: the run ends `error` on the first failure, and `continueRun()` is the
   * way to try again. `turnRetries: 3` retries as Pi does. This is the third retry layer: the model's own retries
   * (`createModel({ retries })`) re-send a request that failed before any output, so a call can make up to
   * `(retries + 1) * (turnRetries + 1)` requests. The count restarts after each call that succeeds. Only
   * `retryable` failures are retried: `overflow`, `quota` and `fatal` end the run, and so does a `retryable` failure
   * whose `error.retryAfterMs` is over the gateway's 60-second cap. Every attempt counts against `maxSteps`, and a
   * failed attempt's usage and cost go into the result; a run that `maxSteps` stops after a retry ends `max_steps`. With `budgetUsd` set, a retry the budget can't cover, or one after an attempt whose cost is
   * unknown, is not made: the run ends `budget`, or `error` with the failure's own error.
   * Each retry emits a `retry` event with `layer: "turn"`.
   */
  readonly turnRetries?: number;
  /**
   * The wait before the first turn retry, in milliseconds. Default 2000; each later retry of a streak waits twice as
   * long, up to 60 seconds, or as long as the failure's `error.retryAfterMs` asks if that is longer.
   */
  readonly turnRetryDelayMs?: number;
  /**
   * Waits between turn retries. Defaults to a timer that ends early, without rejecting, when the run is aborted; a
   * test passes a fake to skip the wait. A `sleep` that rejects ends the wait early and emits a `hook_error` event.
   */
  readonly sleep?: Sleep;
  /**
   * The most the run's model calls may cost, in USD. Before each call the run projects its cost with
   * `projectCallCost()` and, if the spend so far plus that projection would pass the cap, ends with
   * `stopReason: "budget"` without making the call. The cap counts the calls this run makes, not the cost of the
   * history a `continueRun()` starts from. A budgeted run on a model whose price is unknown ends `error` with
   * `error.kind: "unknown_price"` before its first call, because it could not tell what it spent. Without it, a run
   * has no cap.
   */
  readonly budgetUsd?: number;
  /**
   * The default progress policy: the run ends `no_progress` after 3 identical failing tool calls in a row, or after 5
   * calls to a tool with one `progressKey` and no success between them. It runs after your own `shouldStop`, whose
   * `{ continue }` can't keep a stuck run going. Pass numbers to change either threshold, or `false` to turn the
   * policy off.
   */
  readonly progress?: ProgressPolicy | false;
  /**
   * How deeply this run is nested inside other agents' tool calls. Default 0. A tool that starts a run of its own
   * passes `depth: ctx.depth + 1` and `maxDepth: ctx.maxDepth`; `run()` throws an `SdkError` with code
   * `max_depth_exceeded` when `depth` is above `maxDepth`, which the tool's caller reads as an error result.
   */
  readonly depth?: number;
  /** The deepest nesting allowed, which tools read as `ctx.maxDepth`. Default 2. */
  readonly maxDepth?: number;
  /**
   * The run and tool call that start this run, which `run_start` carries as `parentRunId` and `parentCallId`, so an
   * observer can place this run under the calling tool call. A tool that starts a run passes
   * `{ runId: ctx.runId, callId: ctx.callId }`, or spreads `nestedRunDepth(ctx)`, which sets it with `depth` and
   * `maxDepth`. Both ids must be non-empty strings. The run does not check them: an observer trusts them to place
   * this run's span, so a pair that names another run's call parents the span there.
   */
  readonly parentRun?: ParentRun;
  /** Aborts the run, like `run.abort()`. */
  readonly signal?: AbortSignal;
  /** Options for every model call, such as `maxOutputTokens`. The run passes its own abort signal. */
  readonly modelOptions?: CallOptions;
  /**
   * Also emit the provider's own stream events, each as a `raw` event. Default `false`: the run then asks the model
   * for none and emits none. The run sets the model call's `includeRaw` from this alone, so one in `modelOptions` or
   * a `beforeModelCall` patch is ignored. A raw event holds the model's output and provider metadata, so keep raw
   * events out of logs.
   */
  readonly includeRaw?: boolean;
  /**
   * The interceptors: hooks that can change the run at six moments. A run takes one object; join several with
   * `composeInterceptors()`. See `Interceptors` for the order and for what a failing hook does.
   */
  readonly interceptors?: Interceptors;
  /**
   * Observers, which receive every event from `run_start` on and can't change the run. Each observer sees the events in
   * order and waits for its own promises, but observers don't wait for each other. An observer that throws becomes a
   * `hook_error` event. The run waits for every observer to handle the last event before it settles, for at most
   * `observerTimeoutMs` each time it waits; an observer that hasn't caught up by then is removed and reported as a
   * `hook_error`.
   */
  readonly observers?: readonly Observer[];
  /**
   * The longest the run waits for its observers each time it waits for them: before `agent_settled`, before
   * `run_end` and before it settles. A number from 1 to 2147483647; the default is 10000. It bounds an observer whose promise never settles.
   */
  readonly observerTimeoutMs?: number;
  /** Stamps each event's `timestamp`, and is passed to tools. Defaults to the system clock. */
  readonly clock?: Clock;
  /**
   * Makes the run's id, then the id of each pending request the run signs. A request id that repeats the run's id or
   * an earlier request's id is replaced by `crypto.randomUUID()`, so a generator that always returns one id still
   * pauses every call; return a fresh id on every call to keep request ids deterministic. The id of a handoff is
   * made when its tool first reads `ctx.handoffId()`, and otherwise when the handoff is signed or reported as
   * `"not_asked"`. An app that tells the handoffs of several runs apart needs a generator that never repeats an id
   * across them. Defaults to `crypto.randomUUID()`.
   */
  readonly idGenerator?: () => string;
  /**
   * The ids of tool calls made earlier in the conversation. The run gives a call a new id when the model's is among
   * these or in the transcript, so no two calls of a conversation share one. Some providers use an id again in a later
   * message, and a `guardedWrite()` without a business key would take the second call for the first and skip it. Pass
   * the ids when you shorten the transcript or start a run without it, and keep them where you keep the conversation.
   * Defaults to none: a run always knows the ids in its own transcript. A `warning` event with `code:
   * "call_id_changed"` says when an id was replaced.
   */
  readonly usedCallIds?: readonly string[];
  /**
   * Whether your app can ask a person about a call that may repeat a write whose outcome is unknown or partial. With
   * `true`, the run asks: it ends `awaiting_approval`, or waits for `blockingApprovals()`. Without it, the run asks only
   * with `blockingApprovals()`, or when your `beforeToolCall` asks about that call anyway. Otherwise it refuses the call,
   * and the model goes on and reports that the earlier write isn't settled. Default false.
   */
  readonly interactive?: boolean;
  /**
   * Signs the pending request a run writes when a `beforeToolCall` gate returns `ask`. The default,
   * `ephemeralSigner()`, holds a random key that lives only in this process, so only this process can verify its
   * pauses: on a serverless host, or anywhere a pause may resume in another process, pass `hmacSigner()` over a key
   * ring you keep. A pause that can't be signed is never written unsigned; its call is blocked instead. A run given a
   * signer marked `"Ed25519"` throws an `SdkError` with code `invalid_run_options`.
   */
  readonly signer?: ApprovalSigner;
  /**
   * Builds the card a person sees for a call that needs approval. The run binds the card's hash into the signed request
   * and returns the card in `context.pendingCards` and on the `approval_request` event. A function that throws or
   * returns something other than a card denies the call: nobody is asked, the model reads that the card could not be
   * built, and a `hook_error` event carries the error. A function that returns `undefined` leaves that request without
   * a card, so return one for every tool that spends or sends something. When `continueRun()` or `blockingApprovals()`
   * gets an approval, the run calls the function again. If the card then differs from the signed one, the approval is
   * refused with the cause `card_mismatch`, and so is an approval signed without a card. Without this option a request
   * has no card. An approval of a request that has one is refused without this option, and when the function returns no
   * card.
   */
  readonly approvalCard?: ApprovalCardBuilder;
  /**
   * Says what really happened when a person reports a handoff finished, because their word alone proves nothing.
   * `continueRun()` calls it once for each such report, with the signed request and the call's input, one at a time in
   * model order. Answer `"confirmed"`, `"not_done"` or `"unknown"`, and the model reads a fixed text for it. Without
   * this option the result is `"unknown"`, and so it is when the function throws or answers anything else, which also
   * emits `hook_error`. The tool never runs again to find out, and a cancelled handoff doesn't call the function. The
   * run sets no time limit, so set your own and pass `signal` on. An aborted run records `"unknown"` without waiting,
   * and that answers the handoff for good.
   */
  readonly checkHandoff?: HandoffCheck;
  /**
   * Hears how each handoff ended, so that an app can stop holding the page back from the agent. After a person's report
   * it gets what `checkHandoff` found, or `"cancelled"`. It gets `"not_asked"` when no person ever heard of the
   * handoff, for example because its request could not be signed. The run calls it once for each handoff that ends in
   * it, an aborted run included, and waits for it before the model goes on. A handoff that still waits when a run ends
   * has not ended. A function that throws emits `hook_error` and changes nothing that the model reads. The run sets no
   * time limit, so set your own; an abort ends the wait. After a crash the function can hear of one handoff twice.
   * Nothing is reported for a paused context that you never resume.
   */
  readonly onHandoffEnd?: HandoffEndListener;
}

/** What `continueRun()` takes besides the shared options: the answers to a paused context's requests. */
export interface ContinueOptions<S = unknown, A = unknown> extends RunOptions<S, A> {
  /**
   * A person's answer to each pending request of the context: `{ requestId, decision: "allow" | "deny" }` for an
   * approval, `{ requestId, answer }` for a question, `{ requestId, report: "finished" | "cancelled" }` for a handoff.
   * Each is checked against its request and the input `context.pendingInputs` holds for it, with the run's `signer`,
   * before anything runs. A request no resolution names still waits, and the run ends paused again without a model call.
   * The one exception is a call that only the limit of 100 open writes holds: a yes to another call of its message covers
   * it, unless the call may repeat one of those writes.
   */
  readonly resolutions?: readonly Resolution[];
  /**
   * Runs current policy for each verified approval just before its call runs, and after the approved calls before it, so
   * it sees what they changed. It gets copies of the request and input. Resolve to `"allow"` to run the call, or to
   * `{ deny: reason }` to give the model an error result with that reason instead. A `recheck` that throws or returns
   * anything else denies the call. The approved calls run one at a time with it, and aborting the run ends the wait for
   * its answer. Without it, a verified approval runs, so check policy before you resolve.
   */
  readonly recheck?: Recheck;
}

/** What `run()` takes besides the shared options. */
export interface RunInput {
  /** The system prompt. */
  readonly system: string;
  /** The user's message that starts the run. */
  readonly input: string | readonly ContentBlock[];
  /** Earlier messages to send before `input`, such as a previous conversation. */
  readonly history?: readonly Message[];
  /**
   * The `context.openWrites` of the run that `history` comes from. This run then holds a call that may repeat one of
   * those writes, as `continueRun()` does. Without it, the run doesn't know of them.
   */
  readonly openWrites?: readonly OpenWrite[] | undefined;
}

/**
 * A run in progress. Iterate it to stream its events: each iteration starts from the run's first event, so you can
 * start iterating at any time. Await `result` for the outcome; it rejects only for a programmer error, such as a
 * tool that returns a malformed result, and iteration then throws the same error after the last event.
 */
export interface Run<S = unknown> extends AsyncIterable<AgentEvent> {
  /** The run's id, which every event carries. */
  readonly id: string;
  /** The outcome, once the run has stopped. */
  readonly result: Promise<RunResult<S>>;
  /**
   * Stops the run. A model call in flight ends, a running tool sees its `signal` fire, and calls that haven't started
   * get an error result instead. The run then ends with `stopReason: "aborted"`, unless a gate already paused a call
   * in the step, which ends it `awaiting_approval`, because that call's signed request still waits. Does nothing once
   * the run has its outcome and is ending, which is before `agent_settled`.
   */
  abort(reason?: string): void;
  /**
   * Adds an observer that receives the events from now on, in order, and returns the function that removes it. An
   * event that was queued for it but not yet handled is dropped when you remove it. Add it right after `run()` to
   * see every event but `run_start`, which `run()` emits before it returns; to see that one too, pass the observer
   * in the `observers` option.
   */
  on(observer: Observer): () => void;
  /**
   * Queues a user message that redirects the run. The run applies it at the next step boundary: after the model call
   * or tool batch in flight, never inside it, and before the next model call. The promise resolves with a
   * `DeliveryReceipt` once the message is in the transcript, and the run emits a `steer_applied` event for it. It
   * rejects with an `SdkError` whose code is `undelivered_message` when the run ends first, and with
   * `invalid_run_options` for a blank message or a block that isn't text or an image. Steers are applied in the
   * order they were sent. Pass `inputOrigin: "operator"` for a message that your app wrote and not the user.
   */
  steer(message: string | readonly ContentBlock[], options?: SteeringOptions): Promise<DeliveryReceipt>;
  /**
   * Queues a user message that waits until the run would otherwise end. When the model has answered and no tool call
   * is left, the run applies every waiting follow-up as user messages and makes one more model call, so a follow-up
   * sent before the run ends extends it by one step. A steer that is waiting goes first. The run still ends, and the
   * follow-up rejects with `undelivered_message`, when another stop reason ends it: a `shouldStop` hook or progress
   * policy that stops it, its output tool, an abort or `maxSteps`. The receipt and the
   * options work as for `steer()`.
   */
  followUp(message: string | readonly ContentBlock[], options?: SteeringOptions): Promise<DeliveryReceipt>;
}

function checkObserver(observer: unknown): void {
  if (typeof observer !== "function") {
    throw new SdkError("invalid_run_options", `an observer must be a function, got ${typeof observer}`);
  }
}

const HOOK_NAMES = [
  "transformContext",
  "beforeModelCall",
  "afterModelCall",
  "beforeToolCall",
  "afterToolCall",
  "shouldStop",
] as const;

/** Checks the interceptors option once, so a misspelt or mistyped hook fails at `run()` and not mid-run. */
function checkInterceptors(interceptors: Interceptors): Interceptors {
  if (typeof interceptors !== "object" || interceptors === null) {
    throw new SdkError("invalid_run_options", "interceptors must be an object of hooks");
  }
  for (const name of HOOK_NAMES) {
    const hook: unknown = interceptors[name];
    if (hook !== undefined && typeof hook !== "function") {
      throw new SdkError("invalid_run_options", `interceptors.${name} must be a function, got ${typeof hook}`);
    }
  }
  blockingHandlerOf(interceptors);
  const { onFailure } = interceptors;
  if (onFailure !== undefined && onFailure !== "fail_closed" && onFailure !== "continue") {
    throw new SdkError("invalid_run_options", `interceptors.onFailure must be "fail_closed" or "continue"`);
  }
  return interceptors;
}

function reasonOf(reason: unknown): string | undefined {
  if (typeof reason === "string") return reason;
  return reason instanceof Error ? reason.message : undefined;
}

class RunHandle<S> implements Run<S> {
  readonly id: string;
  readonly result: Promise<RunResult<S>>;
  readonly #events: AgentEvent[] = [];
  readonly #controller = new AbortController();
  readonly #clock: Clock;
  readonly #bus: ObserverBus;
  #waiters: (() => void)[] = [];
  #ended = false;
  /** Set once the loop has its outcome and starts to end the run, so `abort()` no longer does anything. */
  #settled = false;
  /** Set by `run_end`: nothing may follow it, so a late observer report is dropped. */
  #closed = false;
  readonly #steering: SteeringQueue;
  #failure: { readonly error: unknown } | undefined;
  #stepIndex = 0;

  constructor(setup: Omit<LoopSetup, "signal" | "steering">, signal: AbortSignal | undefined, watch: ObserverSetup) {
    this.id = setup.runId;
    this.#clock = setup.clock;
    this.#steering = new SteeringQueue(setup.runId);
    this.#bus = new ObserverBus((hook, error) => {
      if (!this.#closed) this.#push({ type: "hook_error", hook, error: messageOf(error) }, this.#stepIndex);
    }, watch.timeoutMs);
    const { observers } = watch;
    for (const observer of observers) this.#bus.add(observer);
    const emit = (body: AgentEventBody, stepIndex: number) => this.#push(body, stepIndex);
    const { model } = setup;
    const versions = {
      sdkVersion: SDK_VERSION,
      specVersion: "v1" as const,
      defaultsHash: DEFAULTS_HASH,
      capabilities: CAPABILITIES,
    };
    const parent = setup.parentRun;
    const parentIds = parent === undefined ? {} : { parentRunId: parent.runId, parentCallId: parent.callId };
    emit({ type: "run_start", ...versions, model: model.ref, ...parentIds }, 0);
    const forwardAbort = () => this.abort(reasonOf(signal?.reason));
    if (signal?.aborted) forwardAbort();
    else signal?.addEventListener("abort", forwardAbort, { once: true });
    // The loop starts after this turn, so an observer added with `run.on()` straight after `run()` sees every event
    // after `run_start`, and a `run.abort()` straight after it stops the run before its first model call.
    // The loop drains the observers only once it has its outcome (`finish()`), so the first drain is also where an
    // abort stops mattering: it could no longer change the outcome, only add an `abort` event after it.
    const drain = () => {
      this.#settled = true;
      return this.#bus.flush();
    };
    const loop = Promise.resolve().then(() =>
      runLoop({ ...setup, signal: this.#controller.signal, steering: this.#steering }, emit, drain),
    );
    // The loop's result type is `RunResult<unknown>`; only the output tool, whose type is `S`, fills `output`.
    this.result = loop as Promise<RunResult<S>>;
    // Handling the rejection here also keeps a caller who only iterates from an unhandled rejection: iteration
    // throws the same error.
    loop.then(
      () => this.#end(signal, forwardAbort, undefined),
      (error: unknown) => this.#end(signal, forwardAbort, { error }),
    );
  }

  abort(reason?: string): void {
    if (this.#settled || this.#ended || this.#controller.signal.aborted) return;
    this.#push(reason === undefined ? { type: "abort" } : { type: "abort", reason }, this.#stepIndex);
    this.#controller.abort(reason);
  }

  on(observer: Observer): () => void {
    checkObserver(observer);
    return this.#bus.add(observer);
  }

  steer(message: string | readonly ContentBlock[], options?: SteeringOptions): Promise<DeliveryReceipt> {
    return this.#steering.add("steer", message, options);
  }

  followUp(message: string | readonly ContentBlock[], options?: SteeringOptions): Promise<DeliveryReceipt> {
    return this.#steering.add("follow_up", message, options);
  }

  [Symbol.asyncIterator](): AsyncIterator<AgentEvent> {
    let cursor = 0;
    return {
      next: async () => {
        while (cursor >= this.#events.length && !this.#ended) {
          await new Promise<void>((resolve) => this.#waiters.push(resolve));
        }
        const event = this.#events[cursor];
        if (event !== undefined) {
          cursor += 1;
          return { value: event, done: false };
        }
        if (this.#failure !== undefined) throw this.#failure.error;
        return { value: undefined, done: true };
      },
    };
  }

  /** Records an event, passes it on and returns its `seq`. */
  #push(body: AgentEventBody, stepIndex: number): number {
    this.#stepIndex = stepIndex;
    if (body.type === "run_end") this.#closed = true;
    const base = { runId: this.id, seq: this.#events.length, stepIndex, timestamp: this.#clock.now() };
    const event = { ...base, ...body } as AgentEvent;
    this.#events.push(event);
    this.#bus.deliver(event);
    this.#wake();
    return event.seq;
  }

  #end(signal: AbortSignal | undefined, forwardAbort: () => void, failure: { readonly error: unknown } | undefined) {
    signal?.removeEventListener("abort", forwardAbort);
    this.#failure = failure;
    this.#ended = true;
    this.#wake();
  }

  #wake(): void {
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const wake of waiters) wake();
  }
}

function isModel(model: unknown): model is Model {
  const candidate = model as Partial<Model> | null;
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    typeof candidate.stream === "function" &&
    typeof candidate.price === "function" &&
    typeof candidate.ref === "object"
  );
}

/** Every tool the run may send, the output tool last unless `tools` already holds it, after checking each one. */
function toolsOf(options: RunOptions<unknown>): AnyTool[] {
  const tools = [...(options.tools ?? [])] as AnyTool[];
  const output = options.output as AnyTool | undefined;
  if (output !== undefined && !tools.includes(output)) tools.push(output);
  const names = new Set<string>();
  for (const tool of tools) {
    preparedSchemaOf(tool);
    if (names.has(tool.name)) {
      throw new SdkError("invalid_tool_definition", `two tools are named "${tool.name}"; tool names must be unique`);
    }
    names.add(tool.name);
  }
  return tools;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** The run and tool call that start a nested run: `ToolContext`'s `runId` and `ownCallId`. */
export interface ParentRun {
  readonly runId: string;
  readonly callId: string;
}

/**
 * The `depth`, `maxDepth` and `parentRun` options for a run that a tool starts: one level deeper than the tool's own
 * run, under the same cap, and named after the tool call that starts it. Spread it into the nested `run()`; the
 * nested run throws `max_depth_exceeded` when the tool was already at `maxDepth`. A context without `runId` and
 * `ownCallId` or `callId` gets no `parentRun`.
 */
export function nestedRunDepth(
  ctx: Pick<ToolContext, "depth" | "maxDepth"> & Partial<Pick<ToolContext, "runId" | "callId" | "ownCallId">>,
): { depth: number; maxDepth: number; parentRun?: ParentRun } {
  // A retry under an earlier call's key has that call's `callId`, and events know it by its own.
  const { runId, ownCallId: callId = ctx.callId } = ctx;
  const parentRun = runId === undefined || callId === undefined ? {} : { parentRun: { runId, callId } };
  return { depth: ctx.depth + 1, maxDepth: ctx.maxDepth, ...parentRun };
}

/**
 * The `app` setup field. A run that can pause needs an `app` with a canonical JSON form, because a pause binds a MAC of
 * it, so one with a gate refuses an `app` it could not bind, at once and naming `app`. Without a gate an unusable
 * `app` is left alone until a pause is signed, such as a clarification or a call a resume asks again, which blocks
 * that call with a `hook_error`.
 */
function appOf(options: RunOptions<unknown>): { app?: unknown } {
  const { app } = options;
  if (app === undefined) return {};
  const mayPause = options.interceptors?.beforeToolCall !== undefined || options.interactive === true;
  if (mayPause && !isHashable(app)) {
    throw new SdkError(
      "invalid_run_options",
      "app has no canonical JSON form (a Date, a class instance, a function or a non-finite number), so a pause could not bind it to the caller",
    );
  }
  return { app };
}

/** Checks `approvalCard`. Returns it as a field to spread, or nothing when absent. */
function approvalCardOf({ approvalCard }: RunOptions<unknown>): { approvalCard?: ApprovalCardBuilder } {
  if (approvalCard === undefined) return {};
  if (typeof approvalCard !== "function") {
    throw new SdkError("invalid_run_options", "approvalCard must be a function that builds a card for a call");
  }
  return { approvalCard };
}

/** Checks `checkHandoff`. Returns it as a field to spread, or nothing when absent. */
function checkHandoffOf({ checkHandoff }: RunOptions<unknown>): { checkHandoff?: HandoffCheck } {
  if (checkHandoff === undefined) return {};
  if (typeof checkHandoff !== "function") {
    throw new SdkError("invalid_run_options", "checkHandoff must be a function that says what happened in a handoff");
  }
  return { checkHandoff };
}

/** Checks `onHandoffEnd`. Returns it as a field to spread, or nothing when absent. */
function onHandoffEndOf({ onHandoffEnd }: RunOptions<unknown>): { onHandoffEnd?: HandoffEndListener } {
  if (onHandoffEnd === undefined) return {};
  if (typeof onHandoffEnd !== "function") {
    throw new SdkError("invalid_run_options", "onHandoffEnd must be a function that hears how a handoff ended");
  }
  return { onHandoffEnd };
}

/** Checks `parentRun`: both ids are non-empty strings. Returns it as a field to spread, or nothing when absent. */
function parentRunOf(options: RunOptions<unknown>): { parentRun?: ParentRun } {
  const { parentRun } = options;
  if (parentRun === undefined) return {};
  const ok = (id: unknown) => typeof id === "string" && id !== "";
  if (typeof parentRun !== "object" || parentRun === null || !ok(parentRun.runId) || !ok(parentRun.callId)) {
    throw new SdkError("invalid_run_options", "parentRun needs a non-empty runId and callId");
  }
  return { parentRun: { runId: parentRun.runId, callId: parentRun.callId } };
}

/** Checks `depth` and `maxDepth`, and refuses a run nested deeper than the cap allows (D11). */
function depthsOf(options: RunOptions<unknown>): { depth: number; maxDepth: number } {
  const { depth = 0, maxDepth = SDK_DEFAULTS.run.maxDepth } = options;
  if (!isCount(depth) || !isCount(maxDepth)) {
    throw new SdkError(
      "invalid_run_options",
      `depth and maxDepth must be whole numbers, 0 or more, got ${String(depth)} and ${String(maxDepth)}`,
    );
  }
  if (depth > maxDepth) {
    throw new SdkError("max_depth_exceeded", `a run at depth ${depth} is deeper than maxDepth ${maxDepth} allows`);
  }
  return { depth, maxDepth };
}

/**
 * The default progress policy for this run, or `undefined` when `progress: false` turns it off. `skip` is the number
 * of messages before the run's own.
 */
function progressOf(options: RunOptions<unknown>, tools: readonly AnyTool[], skip: number): ProgressCheck | undefined {
  const policy = resolveProgress(options.progress);
  return policy === undefined ? undefined : progressCheck(tools, policy, skip);
}

/** Checks the turn-retry options and fills in their defaults. */
function turnRetriesOf(options: RunOptions<unknown>): Pick<LoopSetup, "turnRetries" | "turnRetryDelayMs" | "sleep"> {
  const turnRetries = options.turnRetries ?? SDK_DEFAULTS.run.turnRetries;
  if (!Number.isInteger(turnRetries) || turnRetries < 0) {
    throw new SdkError("invalid_run_options", `turnRetries must be a non-negative integer, got ${String(turnRetries)}`);
  }
  const turnRetryDelayMs = options.turnRetryDelayMs ?? SDK_DEFAULTS.run.turnRetryDelayMs;
  if (!Number.isFinite(turnRetryDelayMs) || turnRetryDelayMs < 0 || turnRetryDelayMs > MAX_RETRY_DELAY_MS) {
    throw new SdkError(
      "invalid_run_options",
      `turnRetryDelayMs must be a number from 0 to ${MAX_RETRY_DELAY_MS}, got ${String(turnRetryDelayMs)}`,
    );
  }
  const sleep = options.sleep ?? abortableSleep;
  if (typeof sleep !== "function") {
    throw new SdkError("invalid_run_options", "sleep must be a function, such as async (ms, signal) => {}");
  }
  return { turnRetries, turnRetryDelayMs, sleep };
}

/** Checks `includeRaw`, which is off unless set. */
function includeRawOf(options: RunOptions<unknown>): boolean {
  const includeRaw = options.includeRaw ?? false;
  if (typeof includeRaw !== "boolean") {
    throw new SdkError("invalid_run_options", `includeRaw must be a boolean, got ${String(includeRaw)}`);
  }
  return includeRaw;
}

/** Checks `interactive`, which is off unless set. */
function interactiveOf(options: RunOptions<unknown>): boolean {
  const interactive = options.interactive ?? false;
  if (typeof interactive !== "boolean") {
    throw new SdkError("invalid_run_options", `interactive must be a boolean, got ${String(interactive)}`);
  }
  return interactive;
}

/** Checks `usedCallIds`, which is empty unless set. */
function usedCallIdsOf(options: RunOptions<unknown>): readonly string[] {
  const usedCallIds: unknown = options.usedCallIds === undefined ? [] : options.usedCallIds;
  if (!Array.isArray(usedCallIds) || !usedCallIds.every((id) => typeof id === "string")) {
    throw new SdkError("invalid_run_options", "usedCallIds must be a list of tool call ids, each a string");
  }
  // A copy, because an app may add to its own list while the run goes on.
  return [...usedCallIds];
}

/** The run's signer, or the process's own by default. */
function signerOf(options: Pick<RunOptions<unknown>, "signer">): ApprovalSigner {
  const signer = options.signer ?? ephemeralSigner();
  if (!isSigner(signer)) {
    throw new SdkError(
      "invalid_run_options",
      "signer must be an ApprovalSigner, such as hmacSigner() or ephemeralSigner()",
    );
  }
  // Signing would refuse it too, but only once a call asks, and that call would then be blocked with nobody asked.
  if (isEd25519(signer)) {
    throw new SdkError(
      "invalid_run_options",
      "signer uses Ed25519, which approvals refuse; pass a signer with a secret key, such as hmacSigner()",
    );
  }
  return signer;
}

function setupOf(
  options: RunOptions<unknown>,
  context: Pick<Context, "system" | "messages" | "openWrites">,
  input: readonly Message[],
): Omit<LoopSetup, "signal" | "steering"> {
  if (!isModel(options.model)) {
    throw new SdkError(
      "invalid_run_options",
      "the model must come from createModel(), such as createModel({ adapter, id })",
    );
  }
  const maxSteps = options.maxSteps ?? SDK_DEFAULTS.run.maxSteps;
  if (!Number.isInteger(maxSteps) || maxSteps < 1) {
    throw new SdkError("invalid_run_options", `maxSteps must be a positive integer, got ${maxSteps}`);
  }
  const signer = signerOf(options);
  const retries = turnRetriesOf(options);
  const includeRaw = includeRawOf(options);
  const budgetUsd = checkBudgetOption(options.budgetUsd);
  const tools = toolsOf(options);
  const { depth, maxDepth } = depthsOf(options);
  const progress = progressOf(options, tools, context.messages.length + input.length);
  if (options.output !== undefined && (options.output.exposure ?? "direct") !== "direct") {
    throw new SdkError(
      "invalid_run_options",
      `the output tool "${options.output.name}" must be sent to the model, so its exposure must be "direct"`,
    );
  }
  const nextId = options.idGenerator ?? randomIds;
  const { openWrites = [] } = context;
  return {
    runId: nextId(),
    nextId,
    // A new call with the id of an open write would get its effect key.
    usedCallIds: [...usedCallIdsOf(options), ...openWrites.map(({ callId }) => callId)],
    openWrites,
    interactive: interactiveOf(options),
    signer,
    model: options.model,
    system: context.system,
    history: context.messages,
    input,
    tools,
    output: options.output as AnyTool | undefined,
    maxSteps,
    ...retries,
    ...(budgetUsd === undefined ? {} : { budgetUsd }),
    depth,
    maxDepth,
    ...parentRunOf(options),
    ...appOf(options),
    ...approvalCardOf(options),
    ...checkHandoffOf(options),
    ...onHandoffEndOf(options),
    modelOptions: options.modelOptions ?? {},
    includeRaw,
    interceptors: checkInterceptors(options.interceptors ?? {}),
    ...(progress === undefined ? {} : { progress }),
    clock: options.clock ?? systemClock,
  };
}

/** The observers a run starts with, and how long it waits for them. */
interface ObserverSetup {
  readonly observers: readonly Observer[];
  readonly timeoutMs: number;
}

function observersOf(options: RunOptions<unknown>): ObserverSetup {
  const observers = options.observers ?? [];
  for (const observer of observers) checkObserver(observer);
  const timeoutMs = options.observerTimeoutMs ?? SDK_DEFAULTS.run.observerTimeoutMs;
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_MS) {
    throw new SdkError(
      "invalid_run_options",
      `observerTimeoutMs must be a number from 1 to ${MAX_TIMER_MS}, got ${timeoutMs}`,
    );
  }
  return { observers, timeoutMs };
}

/**
 * Starts a run: the model answers `input`, runs the tools it asks for, and goes on until it answers without a tool
 * call, an output tool accepts its answer, or a stop reason ends the run early. Throws an `SdkError` at once for an
 * unusable option: a model that isn't from `createModel()`, a `maxSteps` that isn't a positive integer, an output tool
 * that isn't sent to the model, or two tools with one name.
 */
export function run<S = unknown, const T extends AnyTools = AnyTools>(
  options: RunOptions<S> & { readonly tools?: T } & RunInput & AppFor<T>,
): Run<S> {
  const content = typeof options.input === "string" ? [{ type: "text" as const, text: options.input }] : options.input;
  const input: Message = { role: "user", content: [...content] };
  const { system, openWrites = [] } = options;
  checkOpenWrites("run()", openWrites);
  const setup = setupOf(options, { system, messages: options.history ?? [], openWrites }, [input]);
  return new RunHandle<S>(setup, options.signal, observersOf(options));
}

/**
 * Goes on with a conversation from a result's `context`, or one you rebuilt from your own store. It runs like
 * `run()`, from the last message in the context, and `result.messages` holds only the messages it adds. The context
 * is sent as it stands, so add a user message to one that ends with the model's answer, such as a `done` result's.
 * A context whose last response ended in an error asks the model again.
 *
 * A paused context resumes with `resolutions`. Before the first model call, each waiting call's stored request is
 * verified with the run's `signer` against its call and its input in `context.pendingInputs`, then:
 *
 * - a verified `allow` runs the call once, with the input its request signs and without `beforeToolCall`, after
 *   `recheck` allows it and, with `approvalCard`, once its card is built again and matches the signed one;
 * - a verified `deny` gives the model an error result with the reason, and a verified `answer` reaches the model as
 *   the call's result;
 * - a verified `cancelled` report, or what `checkHandoff` found after a `finished` one, reaches the model as the call's
 *   result, and the call never runs again;
 * - a request no resolution names still waits, except that a yes to a request with 100 open writes also covers the
 *   other calls of its message that may repeat none of them: `beforeToolCall` and `recheck` decide each one, and it runs;
 * - a handoff whose answer doesn't fit still waits, and one that changed ends the run with the error
 *   `request_unverified`, before any call runs;
 * - any other request or resolution that fails its check runs nothing, emits `resolution_rejected`, and the call asks
 *   again with a new approval request: the gate is asked as for a new call, and the call pauses even when the gate
 *   allows it. A call to a tool the model isn't sent by default gets the unknown-tool error result instead.
 *
 * Settling the requests is not a step. When a call still waits, the run ends paused again without a model call, and
 * when none does and an approved call's result sets `terminate`, the run ends `done` without one.
 * Each request answers once per context, but the SDK can't see other processes: mark a request used in your store
 * before you resume it, so a second resume of the same stored context is refused there.
 *
 * Throws an `SdkError` with code `invalid_run_options` for a context it can't read, for a context whose last
 * assistant message has a call with no result and no pending request, for a pending request whose call doesn't wait
 * in the context, and for malformed `resolutions` or `recheck`, besides the options `run()` refuses.
 */
export function continueRun<S = unknown, const T extends AnyTools = AnyTools>(
  context: Context,
  options: ContinueOptions<S> & { readonly tools?: T } & AppFor<T>,
): Run<S> {
  const resume = resumeSetupOf(context, options?.resolutions, options?.recheck);
  const setup = setupOf(options, context, []);
  const continued = resume === undefined ? setup : { ...setup, resume };
  return new RunHandle<S>(continued, options.signal, observersOf(options));
}

/**
 * Awaits a run and returns its result if it ended `done`. Any other stop reason throws a `RunStoppedError` that
 * carries the result and the context to continue from.
 */
export async function runOrThrow<S>(started: Run<S>): Promise<DoneResult<S>> {
  const result = await started.result;
  if (result.stopReason === "done") return result;
  throw new RunStoppedError(result);
}
