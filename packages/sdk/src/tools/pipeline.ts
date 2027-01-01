/**
 * The tool pipeline: the fixed steps every tool call runs (agent-SDK guide §4). Resolve the name, coerce, validate,
 * an optional `repair`, the gate, `execute`, the write outcome, then `afterToolCall`. A failure the model caused
 * becomes an error result and never throws; only a programmer error, such as a malformed tool result, throws an
 * `SdkError`.
 *
 * The gate runs after validation and `after` runs after `execute`. The run's interceptors fill them (`beforeToolCall`
 * and `afterToolCall`), and a pipeline without them allows every call and keeps every result. A step's calls are
 * checked and gated one at a time, in model order, and then scheduled together (see `runCalls`).
 */
import type { AssistantMessage, ModelContent } from "@buildanagent/gateway";
import { messageOf, SdkError } from "../errors.js";
import { isKeptBack } from "../gate-links.js";
import type { Clock } from "../testing/determinism.js";
import type { CanonicalApprovalCard } from "../vendor/agent-safety/card-hygiene.js";
import type { HandoffDetails } from "../vendor/agent-safety/handoff-details.js";
import type { SignedPendingRequest } from "../vendor/agent-safety/pending.js";
import { coerceValue } from "./coerce.js";
import { preparedSchemaOf } from "./define.js";
import { formatToolError, REDACTED_MESSAGE } from "./format-error.js";
import { withOutcome } from "./outcome.js";
import { type Settled, schedule } from "./scheduler.js";
import type { ToolCall, ToolDefinition, ToolFailure, ToolResult } from "./types.js";

/** A tool of any input and structured type, as the pipeline holds it. */
export type AnyTool = ToolDefinition<unknown, unknown>;

/** What the pipeline needs from the run around it. */
export interface PipelineContext {
  readonly runId: string;
  readonly signal: AbortSignal;
  readonly depth: number;
  readonly maxDepth: number;
  readonly clock: Clock;
  /** The caller's app data, which every tool receives as `ctx.app`. */
  readonly app?: unknown;
  /**
   * The gate: asked once for each call that passed validation, one call at a time in model order, and before any call
   * of the step executes. It returns `{ blocked }` to stop the call with that result, `{ paused, input }` to hold the
   * call for a person with no result at all, with the signed request and the input it signs, `{ input }` to run it
   * with another input, which must pass the tool's schema, or `undefined` to let it run as it is. Without a gate every
   * call is allowed.
   */
  gate?(e: {
    readonly call: ToolCall;
    readonly tool: AnyTool;
    readonly input: unknown;
  }): Promise<GateOutcome | undefined>;
  /**
   * Awaited before each call's last check, and again after a check, right before the call executes. A call whose run
   * is aborted meanwhile doesn't execute.
   */
  beforeExecute?(call: ToolCall, input: unknown): Promise<void>;
  /**
   * Called with the result of each call that executed, and returns the result to use in its place. It runs inside the
   * call's own task, so a sibling is never left running while it works, and a programmer error it throws cancels the
   * siblings like one from `execute`.
   */
  after?(e: {
    readonly call: ToolCall;
    readonly tool: AnyTool;
    readonly input: unknown;
    readonly result: ToolResult;
  }): Promise<ToolResult>;
  /** Called for each call of a message before its result is worked out, whether or not the call will run. */
  onStart?(call: ToolCall): void;
  /** The id of the handoff that `call` may return: the same one each time it is asked about one call. */
  handoffId(call: ToolCall): string;
  /** Receives a tool's progress updates. */
  onUpdate?(callId: string, details: unknown): void;
  /**
   * Receives each call's result as soon as `runToolCalls` has it, so the run can record a write before a later call
   * in the same message throws. The next result is passed on once this one's promise has settled.
   */
  onResult?(entry: ToolCallResult): void | Promise<void>;
  /**
   * Receives each call the gate paused, with its signed request and the input that request signs, in model order and
   * only once every call of the message has been gated. A call its last check paused arrives when its turn to run comes.
   */
  onPause?(entry: PausedCall): void;
  /**
   * Called as soon as a tool's `execute` returns or throws, before the result is checked, so the run knows a write
   * may have happened even when its result then throws an `SdkError`.
   */
  onExecuted?(call: ToolCall): void;
  /**
   * Called as soon as a tool returns a handoff, before its result is checked, and again when `after` returns one. The
   * run then knows that a page was handed over, even when a programmer error in this call or another ends the step.
   */
  onHandoff?(call: ToolCall, handoff: HandoffDetails): void;
  /**
   * True when every call already holds the input a verified approval signed: each runs with that input exactly, once
   * it still passes the tool's schema, and no gate is asked. Coercion and `repair` are skipped, because they ran
   * before the input was signed.
   */
  readonly approved?: boolean;
  /**
   * Whether the step that approved calls come from ran one call at a time. It then decides which later calls a question
   * keeps waiting, and this batch runs one call at a time too. Only a batch that is `approved` uses it.
   */
  readonly stepOneAtATime?: boolean;
  /**
   * Receives an approved call that didn't run because it waits behind `asking`, a call that asked for a person. It gets
   * no result, so the caller decides what becomes of it. Only a batch that is `approved` uses it.
   */
  onApprovedCallHeld?(call: ToolCall, asking: ToolCall): void;
  /** Called when the calls of a message start one at a time, because of a sequential tool or a last check. */
  onOneAtATime?(): void;
  /** The last check of an approved call, when it needs one. Only a batch that is `approved` uses it. */
  beforeRunOf?(call: ToolCall, tool: AnyTool): BeforeRun | undefined;
  /** Whether this call may use this tool. A call that may not gets the unknown-tool error. Without it, every call may. */
  offers?(call: ToolCall, tool: AnyTool): boolean;
  /**
   * Whether a call that is asked about again has run already. When the step fails, it gets no result that says it didn't
   * run, so its question keeps waiting.
   */
  hasRun?(call: ToolCall): boolean;
}

/**
 * The last check of one call, made just before that call executes. `undefined` lets it run, `blocked` gives it a result
 * in its place, a pause holds it for a person as the gate's own would, and `"card_changed"` leaves it without a result
 * for the caller to ask about again.
 */
export type BeforeRun = () => Promise<{ readonly blocked: ToolResult } | PausedGate | "card_changed" | undefined>;

/** What a gate decides besides letting a call run unchanged. */
export type GateOutcome = { readonly blocked: ToolResult } | PausedGate | AllowedGate;

/** The gate let the call run, with `input` in place of the model's when it is set. */
interface AllowedGate {
  readonly input?: unknown;
  /** Whether `input` already passed the tool's schema. It runs as it is then, so a schema never changes it twice. */
  readonly isValidated?: boolean;
  readonly beforeRun?: BeforeRun;
}

/** The gate held the call for a person. */
export interface PausedGate {
  readonly paused: SignedPendingRequest;
  readonly input: unknown;
  /** The card the request is bound to, when the run builds cards. */
  readonly card?: CanonicalApprovalCard;
}

/** A tool call a gate paused: its signed request, the input the request signs, and its card if it has one. */
export interface PausedCall {
  readonly call: ToolCall;
  readonly request: SignedPendingRequest;
  readonly input: unknown;
  readonly card?: CanonicalApprovalCard;
}

/** One tool call and the result the model will read for it. */
export interface ToolCallResult {
  readonly call: ToolCall;
  readonly result: ToolResult;
  /** The input the gate put in place of the model's, present only when the gate replaced it. */
  readonly input?: unknown;
  /** The input the call executed with, present only for a call that executed. */
  readonly ranWith?: unknown;
}

function toolsByName(tools: readonly AnyTool[]): ReadonlyMap<string, AnyTool> {
  const byName = new Map<string, AnyTool>();
  for (const tool of tools) {
    preparedSchemaOf(tool);
    if (byName.has(tool.name)) {
      throw new SdkError("invalid_tool_definition", `two tools are named "${tool.name}"; tool names must be unique`);
    }
    byName.set(tool.name, tool);
  }
  return byName;
}

function isModelContent(block: unknown): block is ModelContent {
  if (typeof block !== "object" || block === null) return false;
  const { type, text, mediaType, data } = block as Record<string, unknown>;
  if (type === "text") return typeof text === "string";
  return type === "image" && typeof mediaType === "string" && typeof data === "string";
}

/** True for a list of text and image blocks, the only content a tool result may carry. */
export function isContentList(content: unknown): content is readonly ModelContent[] {
  return Array.isArray(content) && content.every(isModelContent);
}

type Formatted = { readonly content: readonly ModelContent[]; readonly error?: string };

// A formatter that throws, or returns something the model can't read, must not hide the failure from the model, so
// the default text is used instead, and the formatter's error is kept in `details`.
function formatted(failure: ToolFailure, tool: AnyTool | undefined): Formatted {
  const fallback = formatToolError(failure);
  if (tool?.formatError === undefined) return { content: fallback };
  let content: unknown;
  try {
    content = tool.formatError(failure);
  } catch (error) {
    return { content: fallback, error: messageOf(error) };
  }
  if (isContentList(content)) return { content };
  return { content: fallback, error: "formatError did not return a list of text and image blocks" };
}

function failed(failure: ToolFailure, tool: AnyTool | undefined, details: Record<string, unknown> = {}): ToolResult {
  const { content, error: formatterError } = formatted(failure, tool);
  return {
    content,
    isError: true,
    details: { failure, ...details, ...(formatterError === undefined ? {} : { formatterError }) },
  };
}

type Checked = { readonly ok: true; readonly input: unknown } | { readonly ok: false; readonly result: ToolResult };

// Coerce, validate, and on failure give `repair` one chance. The model sees the issues of its own arguments, and
// `details` keeps what repair returned.
async function checkInput(tool: AnyTool, call: ToolCall): Promise<Checked> {
  const schema = preparedSchemaOf(tool);
  const coerced = coerceValue(call.input, schema.jsonSchema);
  const first = await schema.validate(coerced);
  if (first.ok) return { ok: true, input: first.value };
  const failure: ToolFailure = {
    kind: "invalid_input",
    tool: tool.name,
    callId: call.callId,
    input: call.input,
    issues: first.issues,
  };
  if (tool.repair === undefined) return { ok: false, result: failed(failure, tool) };
  let repaired: unknown;
  try {
    repaired = await tool.repair({ input: coerced, issues: first.issues });
  } catch (error) {
    return { ok: false, result: failed(failure, tool, { repairError: messageOf(error) }) };
  }
  if (repaired === undefined) return { ok: false, result: failed(failure, tool) };
  const second = await schema.validate(coerceValue(repaired, schema.jsonSchema));
  if (second.ok) return { ok: true, input: second.value };
  return { ok: false, result: failed(failure, tool, { repaired, repairedIssues: second.issues }) };
}

/** True for no pause and for one of a kind the run knows. A pause of another kind would wait for an answer to nothing. */
export function isOptionalPause(pause: unknown): boolean {
  if (pause === undefined) return true;
  const kind = (pause as { kind?: unknown } | null)?.kind;
  return kind === "clarification" || kind === "handoff";
}

function checkResult(tool: string, result: unknown): ToolResult {
  const content = (result as { content?: unknown } | null)?.content;
  if (typeof result !== "object" || result === null || !isContentList(content)) {
    throw new SdkError(
      "invalid_tool_result",
      `tool "${tool}" must return an object whose content is a list of text and image blocks`,
    );
  }
  if (!isOptionalPause((result as { pause?: unknown }).pause)) {
    throw new SdkError("invalid_tool_result", `tool "${tool}" returned a pause of an unknown kind`);
  }
  return result as ToolResult;
}

/**
 * True for a result that pauses its call instead of reaching the model. A handoff always does, because a tool that stops
 * at a login rightly reports that nothing was applied. A question on an error result is dropped.
 */
export function needsPerson({ pause, isError }: ToolResult): boolean {
  if (pause?.kind === "handoff") return true;
  return pause !== undefined && isError !== true;
}

/** Tells the run about a handoff in `result`, which may be any value that a tool returned. */
function noteHandoff(call: ToolCall, result: unknown, ctx: PipelineContext): void {
  const pause = (result as Partial<ToolResult> | null | undefined)?.pause;
  if (pause?.kind === "handoff") ctx.onHandoff?.(call, pause.handoff);
}

/** What `execute()` returns for a call whose tool the harness kept from starting. */
const KEPT_BACK = "kept_back";

async function execute(
  tool: AnyTool,
  call: ToolCall,
  input: unknown,
  ctx: PipelineContext,
): Promise<ToolResult | typeof KEPT_BACK> {
  const context = {
    runId: ctx.runId,
    callId: call.callId,
    signal: ctx.signal,
    depth: ctx.depth,
    maxDepth: ctx.maxDepth,
    clock: ctx.clock,
    app: ctx.app,
    handoffId: () => ctx.handoffId(call),
    update: (details: unknown) => ctx.onUpdate?.(call.callId, details),
  };
  let result: unknown;
  try {
    result = await tool.execute(input, context);
  } catch (error) {
    if (isKeptBack(error)) return KEPT_BACK;
    ctx.onExecuted?.(call);
    const message = messageOf(error);
    const redacted = tool.redactErrors === true;
    const failure: ToolFailure = {
      kind: "execution_error",
      tool: tool.name,
      callId: call.callId,
      input: call.input,
      message: redacted ? REDACTED_MESSAGE : message,
      redacted,
    };
    return failed(failure, tool, { error: { name: error instanceof Error ? error.name : typeof error, message } });
  }
  ctx.onExecuted?.(call);
  noteHandoff(call, result, ctx);
  return withOutcome(tool.name, checkResult(tool.name, result));
}

type NotRunReason = Extract<ToolFailure, { kind: "not_run" }>["reason"];

/** The result of a call that never ran, for a reason that isn't its own. */
export function notRun(call: ToolCall, tool: AnyTool | undefined, reason: NotRunReason): ToolResult {
  return failed({ kind: "not_run", reason, tool: call.name, callId: call.callId, input: call.input }, tool);
}

// Why none of a message's calls may run, or undefined when they all may.
function unrunnable(message: AssistantMessage, call: ToolCall, tools: readonly AnyTool[]): ToolResult | undefined {
  const tool = tools.find((candidate) => candidate.name === call.name);
  switch (message.stopReason) {
    case "length":
      return failed({ kind: "truncated", tool: call.name, callId: call.callId, input: call.input }, tool);
    case "error":
      return notRun(call, tool, "response_error");
    case "aborted":
      return notRun(call, tool, "response_aborted");
    default:
      return undefined;
  }
}

/** A call that passed every check before execution and now waits to be scheduled. */
interface Ready {
  readonly kind: "ready";
  readonly call: ToolCall;
  readonly tool: AnyTool;
  readonly input: unknown;
  /** True when the gate replaced the model's input with `input`. */
  readonly replaced: boolean;
  readonly key: string | undefined;
  /** The call's last check. A step with one runs one call at a time, so that the check sees what earlier calls did. */
  readonly beforeRun: BeforeRun | undefined;
}

/** A call whose result is already known: it failed a check, was gated or could not run. */
interface Done {
  readonly kind: "done";
  readonly call: ToolCall;
  readonly result: ToolResult;
}

/** A call held for a person: it never runs in this step and gets no result, so the transcript leaves it open. */
interface Paused {
  readonly kind: "paused";
  readonly call: ToolCall;
  readonly tool: AnyTool;
  readonly entry: PausedCall;
}

type Prepared = Ready | Done | Paused;

function resourceKeyOf(tool: AnyTool, input: unknown): string | undefined {
  if (tool.resourceKey === undefined) return undefined;
  let key: unknown;
  try {
    key = tool.resourceKey(input);
  } catch (cause) {
    throw new SdkError("invalid_tool_definition", `tool "${tool.name}": resourceKey threw: ${messageOf(cause)}`, {
      cause,
    });
  }
  if (typeof key !== "string") {
    throw new SdkError("invalid_tool_definition", `tool "${tool.name}": resourceKey must return a string`);
  }
  return key;
}

// Asks the gate about one call. A replacement input is checked against the tool's schema again, because the gate is
// user code and a call must never run with input its own tool would have rejected.
async function gateCall(
  call: ToolCall,
  tool: AnyTool,
  input: unknown,
  ctx: PipelineContext,
): Promise<{ readonly blocked: ToolResult } | PausedGate | Pick<Ready, "input" | "replaced" | "beforeRun">> {
  const outcome = await ctx.gate?.({ call, tool, input });
  if (outcome === undefined) return { input, replaced: false, beforeRun: undefined };
  if ("blocked" in outcome || "paused" in outcome) return outcome;
  const { beforeRun, isValidated } = outcome;
  if (!("input" in outcome)) return { input, replaced: false, beforeRun };
  if (isValidated === true) return { input: outcome.input, replaced: true, beforeRun };
  const checked = await preparedSchemaOf(tool).validate(outcome.input);
  if (!checked.ok) {
    const issues = checked.issues.map((issue) => `${issue.path} ${issue.message}`.trim()).join("; ");
    throw new SdkError(
      "invalid_hook_result",
      `beforeToolCall replaced the input of tool "${tool.name}" with input its schema rejects: ${issues}`,
    );
  }
  return { input: checked.value, replaced: true, beforeRun };
}

function pausedCall(call: ToolCall, { paused: request, ...signed }: PausedGate): PausedCall {
  return { call, request, ...signed };
}

// Everything that happens before execution, for one call: name, cancellation, input checks, resource key, and the
// gate. A call that fails any of them is `Done` with the result the model reads.
async function prepareCall(
  call: ToolCall,
  early: ToolResult | undefined,
  byName: ReadonlyMap<string, AnyTool>,
  ctx: PipelineContext,
): Promise<Prepared> {
  if (early !== undefined) return { kind: "done", call, result: early };
  const tool = byName.get(call.name);
  if (tool === undefined || ctx.offers?.(call, tool) === false) {
    const offered = [...byName.values()].filter((candidate) => ctx.offers?.(call, candidate) !== false);
    const availableTools = offered.map((candidate) => candidate.name);
    const failure: ToolFailure = {
      kind: "unknown_tool",
      tool: call.name,
      callId: call.callId,
      input: call.input,
      availableTools,
    };
    return { kind: "done", call, result: failed(failure, undefined) };
  }
  // Checked before validation, so a cancelled run starts no `repair`, and again after, because `repair` may await.
  if (ctx.signal.aborted) return { kind: "done", call, result: notRun(call, tool, "run_aborted") };
  if (ctx.approved === true) return prepareApproved(call, tool, ctx.beforeRunOf?.(call, tool));
  const checked = await checkInput(tool, call);
  if (!checked.ok) return { kind: "done", call, result: checked.result };
  if (ctx.signal.aborted) return { kind: "done", call, result: notRun(call, tool, "run_aborted") };
  // Each call's gate settles before the next call's is asked, and every gate before any call executes.
  const gated = await gateCall(call, tool, checked.input, ctx);
  if ("blocked" in gated) return { kind: "done", call, result: gated.blocked };
  if ("paused" in gated) return { kind: "paused", call, tool, entry: pausedCall(call, gated) };
  return { kind: "ready", call, tool, ...gated, key: resourceKeyOf(tool, gated.input) };
}

// A call whose input a verified approval signed runs with that input as it is. It is checked against the schema once
// more, because the tool may have changed since the pause, but the checked value never replaces it.
async function prepareApproved(call: ToolCall, tool: AnyTool, beforeRun: BeforeRun | undefined): Promise<Prepared> {
  const checked = await preparedSchemaOf(tool).validate(call.input);
  if (!checked.ok) {
    const failure: ToolFailure = {
      kind: "invalid_input",
      tool: tool.name,
      callId: call.callId,
      input: call.input,
      issues: checked.issues,
    };
    return { kind: "done", call, result: failed(failure, tool) };
  }
  const key = resourceKeyOf(tool, call.input);
  return { kind: "ready", call, tool, input: call.input, replaced: false, key, beforeRun };
}

// Only a first-party tool's hint counts: an MCP server's annotations are claims by someone we don't control. A tool
// with an `effect` changes the world whatever its hint says, so it always queues as a writer.
function isTrustedReadOnly(tool: AnyTool): boolean {
  return tool.firstParty === true && tool.annotations?.readOnlyHint === true && tool.effect === undefined;
}

/** A call's tool, and the key it queues by, if it has one. */
interface Queued {
  readonly tool: AnyTool;
  readonly key: string | undefined;
}

/** `call`'s place in the queues of a step, with the input it runs with. */
export function queuedOf(tool: AnyTool, input: unknown): Queued {
  return { tool, key: resourceKeyOf(tool, input) };
}

/**
 * Whether `later` waits behind `earlier`, a call before it in the same step: always in a step that runs one call at a
 * time, and otherwise when they share a `resourceKey`. Read-only calls with one key run side by side.
 */
export function waitsBehind(later: Queued, earlier: Queued, stepOneAtATime: boolean): boolean {
  if (stepOneAtATime) return true;
  if (later.key === undefined || later.key !== earlier.key) return false;
  return !(isTrustedReadOnly(later.tool) && isTrustedReadOnly(earlier.tool));
}

// Relays the run's cancellation to the signal the batch's tools receive, which a failing sibling can also fire.
function batchController(runSignal: AbortSignal): { batch: AbortController; release(): void } {
  const batch = new AbortController();
  const relay = () => batch.abort(runSignal.reason);
  if (runSignal.aborted) relay();
  else runSignal.addEventListener("abort", relay, { once: true });
  return { batch, release: () => runSignal.removeEventListener("abort", relay) };
}

// Runs one ready call under the batch's signal, or returns undefined when its last check left it without a result. A
// programmer error cancels the siblings before it propagates; a model-caused failure is an ordinary result and cancels
// nothing.
async function runReady(item: Ready, ctx: PipelineContext, batch: AbortController): Promise<ToolResult | undefined> {
  const cancelled = () => notRun(item.call, item.tool, ctx.signal.aborted ? "run_aborted" : "sibling_failed");
  // After an abort, nothing may be saved for a call that won't run.
  if (batch.signal.aborted) return cancelled();
  try {
    await ctx.beforeExecute?.(item.call, item.input);
    if (batch.signal.aborted) return cancelled();
    const stopped = await item.beforeRun?.();
    if (stopped === "card_changed") return undefined;
    if (stopped !== undefined && "paused" in stopped) {
      ctx.onPause?.(pausedCall(item.call, stopped));
      return undefined;
    }
    if (stopped !== undefined) return stopped.blocked;
    // The check may have written something that has to be saved first.
    if (item.beforeRun !== undefined) await ctx.beforeExecute?.(item.call, item.input);
    // The check may have taken a while, such as a request to a shop for its price.
    if (batch.signal.aborted) return cancelled();
    const result = await execute(item.tool, item.call, item.input, { ...ctx, signal: batch.signal });
    if (result === KEPT_BACK) return cancelled();
    if (ctx.after === undefined) return result;
    const replaced = await ctx.after({ call: item.call, tool: item.tool, input: item.input, result });
    noteHandoff(item.call, replaced, ctx);
    return replaced;
  } catch (error) {
    batch.abort(error);
    throw error;
  }
}

/** The checked calls of one step on their way through `start()` and `deliver()`. */
interface Batch {
  readonly prepared: readonly Prepared[];
  readonly ctx: PipelineContext;
  /** Cancels every call of the step. */
  readonly controller: AbortController;
  /** The entry at an index resolves once every result before that index has been passed on. */
  readonly resultsBeforePassedOn: readonly PromiseWithResolvers<void>[];
}

// Starts every ready call by the scheduling rules and returns, in model order, the promise of each call's result.
function start(
  { prepared, ctx, controller, resultsBeforePassedOn }: Batch,
  sequential: boolean,
): (Promise<Settled<ToolResult | undefined>> | undefined)[] {
  const ready = prepared.filter((item): item is Ready => item.kind === "ready");
  const unfinished = new Set<Prepared>(ready);
  const askedPerson: Ready[] = [];
  // A last check makes approved calls run one at a time even when their own step didn't, so `sequential` says nothing
  // about that step.
  const stepOneAtATime = ctx.approved === true ? ctx.stepOneAtATime === true : sequential;
  const run = async (item: Ready) => {
    // The run may fail to record a result, and then no further call may start. So this call first waits until every
    // result before the first unfinished call is passed on. Later results can't be passed on yet, and it doesn't wait
    // for them.
    const firstUnfinished = prepared.findIndex((other) => unfinished.has(other));
    if (firstUnfinished > 0) await resultsBeforePassedOn[firstUnfinished]?.promise;
    try {
      const asking = askedPerson.find((earlier) => waitsBehind(item, earlier, stepOneAtATime));
      if (asking !== undefined && !controller.signal.aborted) {
        if (ctx.approved === true) {
          ctx.onApprovedCallHeld?.(item.call, asking.call);
          return undefined;
        }
        // The model planned this call without the person's answer, so it decides about the call again once it has that.
        return notRun(item.call, item.tool, "person_asked");
      }
      const result = await runReady(item, ctx, controller);
      if (result !== undefined && needsPerson(result)) askedPerson.push(item);
      return result;
    } finally {
      unfinished.delete(item);
    }
  };
  const scheduled = schedule(
    ready.map((item) => ({
      ...(item.key === undefined ? {} : { key: item.key }),
      readOnly: isTrustedReadOnly(item.tool),
      run: () => run(item),
    })),
    sequential,
  );
  const byItem = new Map<Prepared, Promise<Settled<ToolResult | undefined>> | undefined>(
    ready.map((item, index) => [item, scheduled[index]]),
  );
  return prepared.map((item) => {
    if (item.kind === "paused") return undefined;
    if (item.kind === "done") return Promise.resolve<Settled<ToolResult>>({ ok: true, value: item.result });
    return byItem.get(item);
  });
}

/**
 * Gives each checked call its result when a later call's check failed the step. None of them has executed in it, and none
 * will. A paused call gets a not-run result here too: the run is failing, so its pause is never reported or returned.
 */
async function settleUnstarted(prepared: readonly Prepared[], ctx: PipelineContext): Promise<void> {
  for (const item of prepared) {
    if (item.kind !== "done" && ctx.hasRun?.(item.call)) continue;
    const result = item.kind === "done" ? item.result : notRun(item.call, item.tool, "sibling_failed");
    try {
      await ctx.onResult?.({ call: item.call, result });
    } catch {
      // The step's own error is the one thrown, and the other calls still get their results.
    }
  }
}

/**
 * Runs the calls of one step. Each call is checked and gated one at a time, in model order, before any call executes.
 * The calls that passed then start together, except that a call to a sequential tool makes the whole step run one
 * call at a time, even when that call itself fails a check, and so does a call with a last check. Approved calls also
 * run one at a time when their own step did. Calls that share a `resourceKey` queue in model order. Results reach
 * `ctx.onResult` in model order, each as soon as every result before it is in, and a call that starts later waits until
 * `ctx.onResult` is done with those it has. A call whose result asks for a person keeps the calls that wait behind it
 * from running: every later one in a step that runs one call at a time, and otherwise the later ones with its
 * `resourceKey`. A call the gate paused gets no result and is left out; each one reaches `ctx.onPause`, in model order,
 * once every call is gated. A call whose card changed is left out too.
 *
 * A programmer error (an `SdkError`) in one call fires the signal the other calls hold, waits for them to stop, and
 * is then thrown, after every other call's result has been passed on: a call after the failing one may have run and
 * written. A programmer error while the calls are checked, such as a `resourceKey` that throws, is thrown after the
 * calls already checked get their results, so every call that started has one, except the call that failed.
 */
async function runCalls(
  calls: readonly ToolCall[],
  early: (call: ToolCall) => ToolResult | undefined,
  tools: readonly AnyTool[],
  ctx: PipelineContext,
): Promise<ToolCallResult[]> {
  const byName = toolsByName(tools);
  const prepared: Prepared[] = [];
  try {
    for (const call of calls) {
      ctx.onStart?.(call);
      prepared.push(await prepareCall(call, early(call), byName, ctx));
    }
  } catch (error) {
    await settleUnstarted(prepared, ctx);
    throw error;
  }
  // Reported only now, once every call has been gated, so a step that fails while its calls are checked never reports
  // a pause and then gives the same call a result.
  for (const item of prepared) {
    if (item.kind === "paused") ctx.onPause?.(item.entry);
  }
  const sequential =
    calls.some((call) => byName.get(call.name)?.executionMode === "sequential") ||
    prepared.some((item) => item.kind === "ready" && item.beforeRun !== undefined) ||
    (ctx.approved === true && ctx.stepOneAtATime === true);
  if (sequential) ctx.onOneAtATime?.();
  const { batch: controller, release } = batchController(ctx.signal);
  try {
    const resultsBeforePassedOn = prepared.map(() => Promise.withResolvers<void>());
    const batch: Batch = { prepared, ctx, controller, resultsBeforePassedOn };
    return await deliver(batch, start(batch, sequential));
  } finally {
    release();
  }
}

// Passes each result on in model order, as soon as every result before it is in. A failed call has already cancelled
// the others; the loop still waits for each of them and passes its result on, so none is left running and a write
// that happened is recorded, and then the first error is thrown. A receiver that throws is a failed call too: it
// cancels the siblings, and the results after it are still passed on.
async function deliver(
  { prepared, ctx, controller, resultsBeforePassedOn }: Batch,
  running: readonly (Promise<Settled<ToolResult | undefined>> | undefined)[],
): Promise<ToolCallResult[]> {
  const results: ToolCallResult[] = [];
  let failure: { readonly error: unknown } | undefined;
  for (const [index, pending] of running.entries()) {
    resultsBeforePassedOn[index]?.resolve();
    if (pending === undefined) continue;
    const settled = await pending;
    if (!settled.ok) {
      failure ??= { error: settled.error };
      continue;
    }
    if (settled.value === undefined) continue; // Its last check left the call without a result.
    const item = prepared[index] as Prepared;
    const replaced = item.kind === "ready" && item.replaced ? { input: item.input } : {};
    const ran = item.kind === "ready" ? { ranWith: item.input } : {};
    const entry: ToolCallResult = { call: item.call, result: settled.value, ...replaced, ...ran };
    results.push(entry);
    try {
      await ctx.onResult?.(entry);
    } catch (error) {
      failure ??= { error };
      controller.abort(error);
    }
  }
  if (failure !== undefined) throw failure.error;
  return results;
}

/**
 * Runs one tool call through the pipeline and returns the result the model reads. It never throws for a failure
 * the model caused: an unknown tool, invalid input or a throwing `execute` each become an error result. It throws
 * an `SdkError` for a programmer error: a bad tool definition, two tools with one name, or a malformed result.
 */
export async function runToolCall(
  call: ToolCall,
  tools: readonly AnyTool[],
  ctx: PipelineContext,
): Promise<ToolResult> {
  const { onStart: _start, onResult: _result, onPause: _pause, ...quiet } = ctx;
  const [entry] = await runCalls([call], () => undefined, tools, quiet);
  if (entry === undefined)
    throw new SdkError("invalid_hook_result", `runToolCall() can't pause the call "${call.name}"`);
  return entry.result;
}

/**
 * Runs every tool call of an assistant message and passes each result to `ctx.onResult` in model order. A message
 * that stopped at the output limit (`stopReason: "length"`) runs nothing: each of its calls gets an error asking the
 * model to re-issue it, because its arguments may be cut short. A message that ended in an error or was aborted also
 * runs nothing, because its calls may be partial. Otherwise the calls are scheduled as `runCalls` describes.
 */
export async function runToolCalls(
  message: AssistantMessage,
  tools: readonly AnyTool[],
  ctx: PipelineContext,
): Promise<ToolCallResult[]> {
  const calls = message.content.filter((block): block is ToolCall => block.type === "tool_call");
  return runCalls(calls, (call) => unrunnable(message, call, tools), tools, ctx);
}
