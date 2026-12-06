// The second bridge: tool calling done by hand, as WebLLM's README calls "manual function calling". The bridge writes
// the tools into the system prompt, asks for one JSON object per turn and constrains the output to it with WebLLM's
// JSON mode (`response_format: { type: "json_object", schema }`), then reads that object back as an OpenAI tool call
// or a final answer. The object is an envelope:
//
//   {"type": "tool_call", "name": "<tool>", "arguments": {...}}   one tool call
//   {"type": "answer", "text": "<answer>"}                          the final answer
//
// The schema names each tool and carries its own parameters, so the grammar keeps the model to a known tool and to
// arguments of the right shape. The parser still checks the envelope, because a grammar can be cut off by the output
// limit, and a reply that is not one of the two shapes comes back as text flagged unparseable. Argument values are
// left to the SDK, which checks every call against the tool's schema itself.
//
// Earlier turns are rewritten into the same protocol, so the model sees its own past calls as the envelopes it wrote:
// an assistant's tool calls become envelopes, and each tool result becomes a user message in `<tool_response>` tags,
// the wrapping Qwen3's own chat template gives tool results. JSON mode leaves no room for a `<think>` block, so the
// bridge turns thinking off for a model whose template has a thinking switch (`thinkingSwitch`, the default). For a
// model without one it sends no switch, because WebLLM 0.2.89 answers `enable_thinking: false` by writing an empty
// `<think>` block into the reply's prefix whatever the model's template.
//
// A request may ask for structured output with `response_format`, as `@ai-sdk/openai` does for the AI SDK's `output`
// setting; our gateway never does. With `json_schema` the answer must match that schema, and with `json_object` it must
// be a JSON object. When the request also offers tools, the envelope stays and its answer branch carries the object:
//
//   {"type": "answer", "output": {...}}                              a structured final answer
//
// Without tools, JSON mode holds the reply to the schema itself. Either way the answer's content is the object's JSON.
// A request with no tools and no `response_format` is answered in plain text, and the bridge unwraps an answer
// envelope the model writes anyway, which it does after a conversation of envelopes.
import {
  argumentsOf,
  bridgeResultOf,
  callNames,
  conversationOf,
  idFactory,
  maxTokensOf,
  systemOf,
  textOf,
  usageOf,
} from "./messages.js";
import { splitReasoning } from "./reasoning.js";
import type {
  BridgeResult,
  ChatBridge,
  ChatRequest,
  ChatResponseFormat,
  ChatTool,
  ChatToolCall,
  EngineCall,
  EngineMessage,
  EngineRequest,
  JsonObject,
} from "./types.js";

/** What `manualBridge()` takes besides the engine. */
export interface ManualBridgeOptions {
  /** The most output tokens one answer may use. */
  readonly maxTokens: number;
  /**
   * Whether the model's chat template has a thinking switch, as Qwen3's does; the bridge then sends
   * `enable_thinking: false`. False sends no switch. Defaults to true.
   */
  readonly thinkingSwitch?: boolean;
}

/** What the model's reply reads as. */
export type ParsedReply =
  | { readonly kind: "tool_call"; readonly name: string; readonly arguments: JsonObject }
  | { readonly kind: "answer"; readonly text: string }
  | { readonly kind: "unparseable"; readonly reason: string };

/** The protocol the system prompt teaches, between the request's own system prompt and the tools. */
export const PROTOCOL = `You can call tools. Reply with exactly one JSON object and nothing else.
To call a tool: {"type": "tool_call", "name": "<tool name>", "arguments": {<arguments that match the tool's parameters>}}
To give your final answer to the user: {"type": "answer", "text": "<your answer>"}
Use a tool whenever the request needs information or an action that a tool provides, and never guess what a tool would
return. Call one tool at a time. The result of a call comes back in <tool_response> tags. Answer once you have what
you need.`;

// The protocol when the answer is structured: the same, with the answer as an object in "output".
const STRUCTURED_PROTOCOL = PROTOCOL.replace(
  '{"type": "answer", "text": "<your answer>"}',
  '{"type": "answer", "output": <a JSON object that matches the answer schema below>}',
);

// The instruction for a structured answer to a request with no tools.
const JSON_ONLY = "Reply with exactly one JSON object and nothing else.";

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A schema without the keys a grammar compiler need not read, or any object when it is empty. */
function schemaOf(schema: JsonObject | undefined): JsonObject {
  const { $schema: _ignored, ...rest } = schema ?? { type: "object" };
  return Object.keys(rest).length === 0 ? { type: "object" } : rest;
}

/** A tool's parameters schema without the keys a grammar compiler need not read. */
export const parametersOf = (tool: ChatTool): JsonObject => schemaOf(tool.function.parameters);

/**
 * The schema a structured answer must match: the request's own for `json_schema`, any object for `json_object`, or
 * undefined when the answer is plain text.
 */
export function answerSchemaOf(format: ChatResponseFormat | undefined): JsonObject | undefined {
  if (format?.type === "json_schema") return schemaOf(format.json_schema.schema);
  if (format?.type === "json_object") return { type: "object" };
  return undefined;
}

/**
 * The system prompt: the request's own, then the protocol and every tool with its parameters. A structured answer
 * adds its schema, and with no tools it replaces the protocol with a request for the JSON object alone.
 */
export function manualSystemPrompt(system: string, tools: readonly ChatTool[], answer?: JsonObject): string {
  const schema = answer ? `Answer schema: ${JSON.stringify(answer)}` : "";
  if (answer && tools.length === 0) return [system, JSON_ONLY, schema].filter((part) => part !== "").join("\n\n");
  const listed = tools.map((tool) => {
    const description = tool.function.description ? `: ${tool.function.description}` : "";
    return `- ${tool.function.name}${description}\n  parameters: ${JSON.stringify(parametersOf(tool))}`;
  });
  return [system, answer ? STRUCTURED_PROTOCOL : PROTOCOL, `Tools:\n${listed.join("\n")}`, schema]
    .filter((part) => part !== "")
    .join("\n\n");
}

/**
 * The JSON schema of the envelope: one branch per tool, with its parameters, and one for the answer, which holds
 * `text` or, for a structured answer, an `output` that matches `answer`.
 */
export function envelopeSchema(tools: readonly ChatTool[], answer?: JsonObject): JsonObject {
  const calls = tools.map((tool) => ({
    type: "object",
    properties: {
      type: { type: "string", enum: ["tool_call"] },
      name: { type: "string", enum: [tool.function.name] },
      arguments: parametersOf(tool),
    },
    required: ["type", "name", "arguments"],
    additionalProperties: false,
  }));
  const field = answer ? "output" : "text";
  const final = {
    type: "object",
    properties: { type: { type: "string", enum: ["answer"] }, [field]: answer ?? { type: "string" } },
    required: ["type", field],
    additionalProperties: false,
  };
  return { anyOf: [...calls, final] };
}

/** The JSON object a text holds, or undefined when it holds none. */
function objectIn(text: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** An assistant's turn as the envelopes the model would have written for it. */
function assistantEnvelopes(content: string, toolCalls: readonly ChatToolCall[], structured: boolean): string {
  if (toolCalls.length === 0) {
    const output = structured ? objectIn(content) : undefined;
    return JSON.stringify(output ? { type: "answer", output } : { type: "answer", text: content });
  }
  return toolCalls
    .map((call) => JSON.stringify({ type: "tool_call", name: call.function.name, arguments: argumentsOf(call) }))
    .join("\n");
}

/** The request's conversation in the protocol: envelopes for the assistant, tool results as tagged user turns. */
export function manualMessages(request: ChatRequest): EngineMessage[] {
  const tools = request.tools ?? [];
  const answer = answerSchemaOf(request.response_format);
  return protocolMessages(request, manualSystemPrompt(systemOf(request), tools, answer), (content, toolCalls) =>
    assistantEnvelopes(content, toolCalls, answer !== undefined),
  );
}

/**
 * The request's conversation under `system`, a protocol's system prompt: each assistant turn as `assistantText` writes
 * it, and each run of tool results as one user turn of `<tool_response>` blocks named by their calls.
 */
export function protocolMessages(
  request: ChatRequest,
  system: string,
  assistantText: (content: string, toolCalls: readonly ChatToolCall[]) => string,
): EngineMessage[] {
  const messages: EngineMessage[] = [{ role: "system", content: system }];
  const conversation = conversationOf(request);
  const names = callNames(conversation);
  let results: string[] = [];
  const flush = () => {
    if (results.length > 0) messages.push({ role: "user", content: results.join("\n") });
    results = [];
  };
  for (const message of conversation) {
    if (message.role === "tool") {
      const name = names.get(message.tool_call_id) ?? "unknown";
      results.push(`<tool_response name="${name}">\n${message.content}\n</tool_response>`);
      continue;
    }
    flush();
    if (message.role === "assistant") {
      messages.push({ role: "assistant", content: assistantText(textOf(message.content), message.tool_calls ?? []) });
    } else {
      messages.push({ role: "user", content: textOf(message.content) });
    }
  }
  flush();
  return messages;
}

/** Drops a Markdown code fence around the reply, which a model sometimes writes even in JSON mode. */
const unfenced = (text: string) => text.replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/, "$1").trim();

/**
 * Reads a reply of the protocol as a tool call, an answer, or neither, with the reason. When `structured`, an answer
 * holds an object in `output`, and its text is that object's JSON.
 */
export function parseManualReply(output: string, structured = false): ParsedReply {
  const text = unfenced(splitReasoning(output).text);
  if (text === "") return { kind: "unparseable", reason: "the reply is empty" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { kind: "unparseable", reason: `the reply is not JSON: ${(error as Error).message}` };
  }
  if (!isObject(value)) return { kind: "unparseable", reason: "the reply is not a JSON object" };
  if (value.type === "answer" && structured) {
    return isObject(value.output)
      ? { kind: "answer", text: JSON.stringify(value.output) }
      : { kind: "unparseable", reason: 'a structured answer needs an object "output"' };
  }
  if (value.type === "answer") {
    return typeof value.text === "string"
      ? { kind: "answer", text: value.text }
      : { kind: "unparseable", reason: 'an answer needs a string "text"' };
  }
  if (value.type === "tool_call") {
    if (typeof value.name !== "string" || value.name === "") {
      return { kind: "unparseable", reason: 'a tool call needs a string "name"' };
    }
    if (!isObject(value.arguments)) return { kind: "unparseable", reason: 'a tool call needs an object "arguments"' };
    return { kind: "tool_call", name: value.name, arguments: value.arguments };
  }
  return { kind: "unparseable", reason: 'the reply\'s "type" is neither "tool_call" nor "answer"' };
}

const nextCallId = idFactory("call_local_");

/** Creates the manual bridge. `call` is the engine's `chat.completions.create`, bound. */
export function manualBridge(call: EngineCall, options: ManualBridgeOptions): ChatBridge {
  return {
    name: "webllm-manual",
    async complete(request, signal) {
      const tools = request.tools ?? [];
      const answer = answerSchemaOf(request.response_format);
      const response = await call(
        {
          messages: manualMessages(request),
          ...engineFormatOf(tools, answer, request.response_format),
          max_tokens: maxTokensOf(request, options.maxTokens),
          ...(options.thinkingSwitch === false ? {} : { extra_body: { enable_thinking: false } }),
          stream: false,
        },
        signal,
      );
      const choice = response.choices[0];
      const raw = choice?.message.content ?? "";
      const usage = usageOf(response);
      const parsed =
        tools.length > 0 ? parseManualReply(raw, answer !== undefined) : answer ? jsonAnswer(raw) : plainAnswer(raw);
      return replyOf(parsed, raw, choice?.finish_reason, usage);
    },
  };
}

/**
 * The engine's JSON mode for a request: the envelope's schema when there are tools, the answer's schema for a
 * structured answer without tools (any object for `json_object`), and none for plain text.
 */
function engineFormatOf(
  tools: readonly ChatTool[],
  answer: JsonObject | undefined,
  format: ChatResponseFormat | undefined,
): Pick<EngineRequest, "response_format"> {
  if (tools.length > 0) {
    return { response_format: { type: "json_object", schema: JSON.stringify(envelopeSchema(tools, answer)) } };
  }
  if (format?.type === "json_schema" && answer) {
    return { response_format: { type: "json_object", schema: JSON.stringify(answer) } };
  }
  return answer ? { response_format: { type: "json_object" } } : {};
}

/**
 * A reply to a request with no tools, which is not held to the protocol. A model that has read a conversation of
 * envelopes may still write `{"type": "answer", "text": …}`, so an answer envelope gives its text.
 */
function plainAnswer(raw: string): ParsedReply {
  const text = splitReasoning(raw).text;
  const parsed = parseManualReply(raw);
  return parsed.kind === "answer" ? parsed : { kind: "answer", text };
}

/** A structured reply to a request with no tools: the JSON object itself, flagged when it is not one. */
function jsonAnswer(raw: string): ParsedReply {
  const text = unfenced(splitReasoning(raw).text);
  return objectIn(text)
    ? { kind: "answer", text }
    : { kind: "unparseable", reason: "the reply is not a JSON object, which the request's response_format asks for" };
}

/** The parsed reply as the bridge's answer. */
export function replyOf(
  parsed: ParsedReply,
  raw: string,
  finish: string | null | undefined,
  usage: ReturnType<typeof usageOf>,
): BridgeResult {
  const extra = usage ? { usage } : {};
  if (parsed.kind === "tool_call") {
    const read = { calls: [{ name: parsed.name, arguments: parsed.arguments }], content: null };
    return bridgeResultOf(read, raw, finish, extra, nextCallId);
  }
  if (parsed.kind === "answer")
    return bridgeResultOf({ calls: [], content: parsed.text }, raw, finish, extra, nextCallId);
  // The text the model wrote, without a think block, goes on as the answer; the raw output stays in the diagnostics.
  const read = { calls: [], content: splitReasoning(raw).text, parseError: parsed.reason };
  return bridgeResultOf(read, raw, finish, extra, nextCallId);
}
