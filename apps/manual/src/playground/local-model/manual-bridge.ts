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
import {
  argumentsOf,
  callNames,
  conversationOf,
  finishOf,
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
  ChatTool,
  ChatToolCall,
  EngineCall,
  EngineMessage,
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

const PROTOCOL = `You can call tools. Reply with exactly one JSON object and nothing else.
To call a tool: {"type": "tool_call", "name": "<tool name>", "arguments": {<arguments that match the tool's parameters>}}
To give your final answer to the user: {"type": "answer", "text": "<your answer>"}
Use a tool whenever the request needs information or an action that a tool provides, and never guess what a tool would
return. Call one tool at a time. The result of a call comes back in <tool_response> tags. Answer once you have what
you need.`;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A tool's parameters schema without the keys a grammar compiler need not read. */
function parametersOf(tool: ChatTool): JsonObject {
  const { $schema: _ignored, ...rest } = tool.function.parameters ?? { type: "object" };
  return Object.keys(rest).length === 0 ? { type: "object" } : rest;
}

/** The system prompt: the request's own, then the protocol and every tool with its parameters. */
export function manualSystemPrompt(system: string, tools: readonly ChatTool[]): string {
  const listed = tools.map((tool) => {
    const description = tool.function.description ? `: ${tool.function.description}` : "";
    return `- ${tool.function.name}${description}\n  parameters: ${JSON.stringify(parametersOf(tool))}`;
  });
  return [system, PROTOCOL, `Tools:\n${listed.join("\n")}`].filter((part) => part !== "").join("\n\n");
}

/** The JSON schema of the envelope: one branch per tool, with its parameters, and one for the answer. */
export function envelopeSchema(tools: readonly ChatTool[]): JsonObject {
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
  const answer = {
    type: "object",
    properties: { type: { type: "string", enum: ["answer"] }, text: { type: "string" } },
    required: ["type", "text"],
    additionalProperties: false,
  };
  return { anyOf: [...calls, answer] };
}

/** An assistant's turn as the envelopes the model would have written for it. */
function assistantEnvelopes(content: string, toolCalls: readonly ChatToolCall[]): string {
  if (toolCalls.length === 0) return JSON.stringify({ type: "answer", text: content });
  return toolCalls
    .map((call) => JSON.stringify({ type: "tool_call", name: call.function.name, arguments: argumentsOf(call) }))
    .join("\n");
}

/** The request's conversation in the protocol: envelopes for the assistant, tool results as tagged user turns. */
export function manualMessages(request: ChatRequest): EngineMessage[] {
  const tools = request.tools ?? [];
  const messages: EngineMessage[] = [{ role: "system", content: manualSystemPrompt(systemOf(request), tools) }];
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
      messages.push({
        role: "assistant",
        content: assistantEnvelopes(textOf(message.content), message.tool_calls ?? []),
      });
    } else {
      messages.push({ role: "user", content: textOf(message.content) });
    }
  }
  flush();
  return messages;
}

/** Drops a Markdown code fence around the reply, which a model sometimes writes even in JSON mode. */
const unfenced = (text: string) => text.replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/, "$1").trim();

/** Reads a reply of the protocol as a tool call, an answer, or neither, with the reason. */
export function parseManualReply(output: string): ParsedReply {
  const text = unfenced(splitReasoning(output).text);
  if (text === "") return { kind: "unparseable", reason: "the reply is empty" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { kind: "unparseable", reason: `the reply is not JSON: ${(error as Error).message}` };
  }
  if (!isObject(value)) return { kind: "unparseable", reason: "the reply is not a JSON object" };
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
      const response = await call(
        {
          messages: manualMessages(request),
          ...(tools.length > 0
            ? { response_format: { type: "json_object", schema: JSON.stringify(envelopeSchema(tools)) } }
            : {}),
          max_tokens: maxTokensOf(request, options.maxTokens),
          ...(options.thinkingSwitch === false ? {} : { extra_body: { enable_thinking: false } }),
          stream: false,
        },
        signal,
      );
      const choice = response.choices[0];
      const raw = choice?.message.content ?? "";
      const usage = usageOf(response);
      return replyOf(tools.length > 0 ? parseManualReply(raw) : plainAnswer(raw), raw, choice?.finish_reason, usage);
    },
  };
}

/** A reply to a request with no tools, which is not held to the protocol. */
const plainAnswer = (raw: string): ParsedReply => ({ kind: "answer", text: splitReasoning(raw).text });

/** The parsed reply as the bridge's answer. */
export function replyOf(
  parsed: ParsedReply,
  raw: string,
  finish: string | null | undefined,
  usage: ReturnType<typeof usageOf>,
): BridgeResult {
  const extra = usage ? { usage } : {};
  if (parsed.kind === "tool_call") {
    const toolCall: ChatToolCall = {
      id: nextCallId(),
      type: "function",
      function: { name: parsed.name, arguments: JSON.stringify(parsed.arguments) },
    };
    return {
      reply: { content: null, toolCalls: [toolCall], finishReason: "tool_calls", ...extra },
      diagnostics: { raw },
    };
  }
  const finishReason = finishOf(finish, false);
  if (parsed.kind === "answer") {
    return { reply: { content: parsed.text, toolCalls: [], finishReason, ...extra }, diagnostics: { raw } };
  }
  // The text the model wrote, without a think block, goes on as the answer; the raw output stays in the diagnostics.
  return {
    reply: { content: splitReasoning(raw).text, toolCalls: [], finishReason, ...extra },
    diagnostics: { raw, parseError: parsed.reason },
  };
}
