// The local model's messages (book plan BK25). A model call crosses two hops, and each side checks every message it
// receives before acting on it:
//
//   frame ──postMessage──▶ page ──postMessage──▶ engine worker ──▶ WebLLM
//
// The frame runs the example's code, so the page trusts nothing it sends: it accepts a model request only from the
// frame it made for the run (host.ts checks the source), only in the shape below, within the limits below, and only
// while the run is under way. The worker is the book's own code, but the page checks its events too, so a bug there
// cannot hand the frame anything but a reply of the right shape. Every validator here returns false for anything it
// does not recognise, rather than throwing.
import type { BridgeResult, ChatMessage, ChatRequest, ChatTool, ChatToolCall } from "./types.js";

/** The most messages one request may carry; the book's longest loop sends a few dozen. */
export const MAX_MESSAGES = 200;

/** The most tools one request may offer. */
export const MAX_TOOLS = 32;

/** The longest text the page accepts in one request, in characters of its JSON; a larger one is refused. */
export const MAX_REQUEST_CHARS = 512_000;

/** The longest `response_format` the page accepts, in characters of its JSON; the schema is most of it. */
export const MAX_RESPONSE_FORMAT_CHARS = 32_000;

/** The most model requests a frame may have waiting at once. */
export const MAX_PENDING = 4;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === "string";

// A string no longer than a whole request may be. Each text field is held to it as the walk reaches it, so a request
// with one huge field fails at that field, before the walk goes on or JSON.stringify copies the whole request.
const isText = (value: unknown): value is string => typeof value === "string" && value.length <= MAX_REQUEST_CHARS;

const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);

const isCount = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0;

const isUnit = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 2;

/** A request id: a positive whole number that the frame counts up. */
export const isRequestId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function isToolCall(value: unknown): value is ChatToolCall {
  if (!isRecord(value) || !isText(value.id) || value.type !== "function" || !isRecord(value.function)) return false;
  return isText(value.function.name) && isText(value.function.arguments);
}

function isContent(value: unknown): boolean {
  if (isText(value)) return true;
  return (
    Array.isArray(value) && value.every((part) => isRecord(part) && isText(part.type) && optional(part.text, isText))
  );
}

function isMessage(value: unknown): value is ChatMessage {
  if (!isRecord(value)) return false;
  switch (value.role) {
    case "system":
    case "developer":
    case "user":
      return isContent(value.content);
    case "assistant":
      return (
        // A replayed assistant message may carry its text as parts, as the OpenAI Agents SDK sends one.
        (value.content === null || isContent(value.content)) &&
        optional(value.tool_calls, (calls) => Array.isArray(calls) && calls.every(isToolCall))
      );
    case "tool":
      return isText(value.tool_call_id) && isText(value.content);
    default:
      return false;
  }
}

function isTool(value: unknown): value is ChatTool {
  if (!isRecord(value) || value.type !== "function" || !isRecord(value.function)) return false;
  const fn = value.function;
  return (
    isText(fn.name) &&
    /^[A-Za-z0-9_-]{1,64}$/.test(fn.name) &&
    optional(fn.description, isText) &&
    optional(fn.parameters, isRecord) &&
    optional(fn.strict, (strict) => typeof strict === "boolean")
  );
}

/**
 * A reply format: `text`, `json_object`, or `json_schema` with an optional object schema, no longer than
 * MAX_RESPONSE_FORMAT_CHARS, because the bridge hands the schema to the engine's grammar compiler.
 */
function isResponseFormat(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.type === "json_schema") {
    const format = value.json_schema;
    const holds =
      isRecord(format) &&
      optional(format.name, isText) &&
      optional(format.description, isText) &&
      optional(format.schema, isRecord) &&
      optional(format.strict, (strict) => typeof strict === "boolean");
    if (!holds) return false;
  } else if (value.type !== "text" && value.type !== "json_object") {
    return false;
  }
  try {
    return JSON.stringify(value).length <= MAX_RESPONSE_FORMAT_CHARS;
  } catch {
    return false;
  }
}

/**
 * Whether `value` is a chat completion request the local model answers: the fields our gateway's adapter and `@ai-sdk/openai` send, each
 * of the right type, within the limits above. Unknown fields are allowed, because the bridge reads only these.
 */
export function isChatRequest(value: unknown): value is ChatRequest {
  if (!isRecord(value) || !isText(value.model) || !Array.isArray(value.messages)) return false;
  if (value.messages.length === 0 || value.messages.length > MAX_MESSAGES || !value.messages.every(isMessage)) {
    return false;
  }
  if (!optional(value.tools, (tools) => Array.isArray(tools) && tools.length <= MAX_TOOLS && tools.every(isTool))) {
    return false;
  }
  const fieldsHold =
    optional(value.stream, (stream) => typeof stream === "boolean") &&
    optional(value.stream_options, isRecord) &&
    optional(value.max_completion_tokens, isCount) &&
    optional(value.max_tokens, isCount) &&
    optional(value.temperature, isUnit) &&
    optional(value.top_p, isUnit) &&
    optional(value.response_format, isResponseFormat);
  if (!fieldsHold) return false;
  try {
    return JSON.stringify(value).length <= MAX_REQUEST_CHARS;
  } catch {
    return false;
  }
}

/** Whether `value` is a bridge's answer: a reply with text or tool calls, a finish reason, and the raw output. */
export function isBridgeResult(value: unknown): value is BridgeResult {
  if (!isRecord(value) || !isRecord(value.reply) || !isRecord(value.diagnostics)) return false;
  const { reply, diagnostics } = value;
  const usageHolds = optional(
    reply.usage,
    (usage) =>
      isRecord(usage) &&
      [usage.prompt_tokens, usage.completion_tokens, usage.total_tokens].every((n) => typeof n === "number"),
  );
  return (
    (reply.content === null || isString(reply.content)) &&
    optional(reply.reasoning, isString) &&
    Array.isArray(reply.toolCalls) &&
    reply.toolCalls.every(isToolCall) &&
    (reply.finishReason === "stop" || reply.finishReason === "length" || reply.finishReason === "tool_calls") &&
    usageHolds &&
    isString(diagnostics.raw) &&
    optional(diagnostics.parseError, isString)
  );
}

// The frame's side of the first hop. Every message the frame and the page exchange carries `manualPlayground: 1`.

/** Frame to page: answer this request from the local model. */
export interface ModelRequestMessage {
  readonly manualPlayground: 1;
  readonly type: "model-request";
  readonly id: number;
  readonly request: ChatRequest;
}

/** Frame to page: the example aborted this request. */
export interface ModelAbortMessage {
  readonly manualPlayground: 1;
  readonly type: "model-abort";
  readonly id: number;
}

/** Page to frame: the answer to a request, or why there is none. */
export type ModelAnswerMessage =
  | { readonly type: "model-reply"; readonly id: number; readonly result: BridgeResult }
  | { readonly type: "model-error"; readonly id: number; readonly message: string };

/** The message a frame sends to ask for a model call, when `data` is one. */
export function modelRequestOf(data: Record<string, unknown>): ModelRequestMessage | undefined {
  if (data.type !== "model-request" || !isRequestId(data.id) || !isChatRequest(data.request)) return undefined;
  return data as unknown as ModelRequestMessage;
}

// The second hop: the page and the engine worker.

/** What makes a load fail, as the panel words it (failures.ts). */
export type FailureKind = "no-webgpu" | "download" | "integrity" | "storage" | "memory" | "engine";

/** Why a load or a request failed: the kind, the engine's own text, and how far the download had got (0 to 1). */
export interface Failure {
  readonly kind: FailureKind;
  readonly detail: string;
  readonly progress?: number;
}

/**
 * Page to worker. `has` asks whether a model's weights are all in the browser's cache, without fetching anything;
 * `remove` deletes everything of a model the cache holds, unloading it first when it is loaded.
 */
export type WorkerCommand =
  | { readonly type: "load"; readonly model: string }
  | { readonly type: "has"; readonly model: string }
  | { readonly type: "remove"; readonly model: string }
  | { readonly type: "complete"; readonly id: number; readonly request: ChatRequest }
  | { readonly type: "abort"; readonly id: number };

/** Worker to page. */
export type WorkerEvent =
  | { readonly type: "progress"; readonly progress: number; readonly text: string }
  | { readonly type: "ready"; readonly model: string }
  | { readonly type: "load-failed"; readonly failure: Failure }
  | { readonly type: "cached"; readonly model: string; readonly cached: boolean }
  | { readonly type: "removed"; readonly model: string }
  | { readonly type: "remove-failed"; readonly model: string; readonly failure: Failure }
  | { readonly type: "reply"; readonly id: number; readonly result: BridgeResult }
  | { readonly type: "failed"; readonly id: number; readonly failure: Failure };

const FAILURE_KINDS = new Set<string>(["no-webgpu", "download", "integrity", "storage", "memory", "engine"]);

const isFailure = (value: unknown): value is Failure =>
  isRecord(value) &&
  isString(value.kind) &&
  FAILURE_KINDS.has(value.kind) &&
  isString(value.detail) &&
  optional(value.progress, (progress) => typeof progress === "number" && progress >= 0 && progress <= 1);

const isModelKey = (value: unknown): value is string => isString(value) && /^[a-z0-9.]{1,16}$/.test(value);

/** Whether `value` is a command the worker obeys. */
export function isWorkerCommand(value: unknown): value is WorkerCommand {
  if (!isRecord(value)) return false;
  if (value.type === "load" || value.type === "has" || value.type === "remove") return isModelKey(value.model);
  if (value.type === "complete") return isRequestId(value.id) && isChatRequest(value.request);
  if (value.type === "abort") return isRequestId(value.id);
  return false;
}

/** Whether `value` is an event the page accepts from the worker. */
export function isWorkerEvent(value: unknown): value is WorkerEvent {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case "progress":
      return typeof value.progress === "number" && value.progress >= 0 && value.progress <= 1 && isString(value.text);
    case "ready":
      return isModelKey(value.model);
    case "load-failed":
      return isFailure(value.failure);
    case "cached":
      return isModelKey(value.model) && typeof value.cached === "boolean";
    case "removed":
      return isModelKey(value.model);
    case "remove-failed":
      return isModelKey(value.model) && isFailure(value.failure);
    case "reply":
      return isRequestId(value.id) && isBridgeResult(value.result);
    case "failed":
      return isRequestId(value.id) && isFailure(value.failure);
    default:
      return false;
  }
}
