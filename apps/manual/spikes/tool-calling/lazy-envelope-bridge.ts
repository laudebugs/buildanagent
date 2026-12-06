// The manual bridge's JSON envelope with the lazy choice. The manual bridge forces a choice: JSON mode holds every
// reply to one envelope, a tool call or an answer. Here only a call is an envelope, and a final answer is plain text:
//
//   {"type": "tool_call", "name": "<tool>", "arguments": {...}}   one tool call
//   any other text                                                the final answer
//
// The constraint is WebLLM's structural_tag with `triggered_tags`: free text, until the model writes CALL_TRIGGER; from
// there one call to a known tool, with arguments of its schema, and then the reply ends, since the protocol asks for
// one call at a time. The prompt is the manual bridge's, with LAZY_PROTOCOL in place of its PROTOCOL. Past calls are
// written as the constraint spells them, and past answers as their text.
//
// The parser reads a reply holding a complete call, in any JSON spelling, as that call, with the text around it as the
// content, and a reply with no `"type": "tool_call"` as the answer. A reply that opens a call and never completes it
// is unparseable, as the manual and native bridges read a cut-off call.
import type { StructuralTag, TagFormat } from "@mlc-ai/web-xgrammar";
import {
  manualSystemPrompt,
  PROTOCOL,
  parametersOf,
  protocolMessages,
} from "../../src/playground/local-model/manual-bridge.js";
import {
  argumentsOf,
  bridgeResultOf,
  idFactory,
  maxTokensOf,
  systemOf,
  usageOf,
} from "../../src/playground/local-model/messages.js";
import { splitReasoning } from "../../src/playground/local-model/reasoning.js";
import type {
  ChatBridge,
  ChatRequest,
  ChatTool,
  ChatToolCall,
  EngineMessage,
  JsonObject,
} from "../../src/playground/local-model/types.js";
// The engine call and the reply's reading are the native bridge's types, because this bridge sends the same
// structural_tag response format and, unlike the manual bridge, reads text around a call.
import type { NativeEngineCall, NativeReply } from "./native-bridge.js";

/** What `lazyEnvelopeBridge()` takes besides the engine. */
export interface LazyEnvelopeOptions {
  /** The most output tokens one answer may use. */
  readonly maxTokens: number;
  /** Whether the model's template has a thinking switch, as for the manual bridge. Defaults to true. */
  readonly thinkingSwitch?: boolean;
}

/** PROTOCOL with the answer moved out of JSON: its first and third lines change, and the rest stays the same. */
export const LAZY_PROTOCOL = PROTOCOL.replace(
  "You can call tools. Reply with exactly one JSON object and nothing else.",
  "You can call tools. To call one, reply with exactly one JSON object and nothing else.",
).replace(
  'To give your final answer to the user: {"type": "answer", "text": "<your answer>"}',
  "To give your final answer to the user: reply with the answer as plain text, not JSON.",
);

/** The text that opens a call, as the protocol spells it. */
export const CALL_TRIGGER = '{"type": "tool_call"';

/** A call to `name` up to its arguments, spelled as the protocol's example spells it. */
const callHead = (name: string) => `${CALL_TRIGGER}, "name": ${JSON.stringify(name)}, "arguments": `;

/** The system prompt: the manual bridge's, with LAZY_PROTOCOL in place of PROTOCOL. */
export const lazyEnvelopeSystemPrompt = (system: string, tools: readonly ChatTool[]) =>
  manualSystemPrompt(system, tools).replace(PROTOCOL, LAZY_PROTOCOL);

/** A past call as the constraint spells it. */
const callText = (call: ChatToolCall) => `${callHead(call.function.name)}${JSON.stringify(argumentsOf(call))}}`;

/** A past assistant turn: its text, then each of its calls on a line of its own. */
const assistantText = (content: string, toolCalls: readonly ChatToolCall[]) =>
  [content, ...toolCalls.map(callText)].filter((part) => part !== "").join("\n");

/** The request's conversation under the lazy protocol. */
export function lazyEnvelopeMessages(request: ChatRequest): EngineMessage[] {
  const system = lazyEnvelopeSystemPrompt(systemOf(request), request.tools ?? []);
  return protocolMessages(request, system, assistantText);
}

/** The constraint: free text, or text and then one call that names a known tool and gives arguments of its schema. */
export function lazyEnvelopeStructuralTag(tools: readonly ChatTool[]): StructuralTag {
  const tags = tools.map(
    (tool): TagFormat => ({
      type: "tag",
      begin: callHead(tool.function.name),
      content: { type: "json_schema", json_schema: parametersOf(tool) },
      end: "}",
    }),
  );
  return {
    type: "structural_tag",
    format: { type: "triggered_tags", triggers: [CALL_TRIGGER], tags, stop_after_first: true },
  };
}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The JSON object whose text starts at `from`, and the index just past it; undefined when no object starting there
 * ends in the text. The object ends at the first `}` up to which the text parses: a complete JSON object is never a
 * prefix of a longer one, so the first parse is the object itself.
 */
function objectAt(text: string, from: number): { value: JsonObject; end: number } | undefined {
  for (let close = text.indexOf("}", from); close >= 0; close = text.indexOf("}", close + 1)) {
    try {
      const value: unknown = JSON.parse(text.slice(from, close + 1));
      return isObject(value) ? { value, end: close + 1 } : undefined;
    } catch {
      // This `}` closes a nested object or sits in a string, so the object goes on: try the next one.
    }
  }
  return undefined;
}

/** A `"type": "tool_call"` member, with any spacing, which marks a reply that tries to call a tool. */
const TOOL_CALL_TYPE = /"type"\s*:\s*"tool_call"/;

/** The first JSON object in the text whose `type` is `tool_call`, where it starts, and the index just past it. */
function envelopeIn(text: string): { value: JsonObject; start: number; end: number } | undefined {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    const object = objectAt(text, start);
    if (object?.value.type === "tool_call") return { ...object, start };
  }
  return undefined;
}

/**
 * Reads a reply of the lazy protocol as a tool call, an answer, or neither, with the reason. Only CALL_TRIGGER's
 * spelling starts the constraint, but a model may still write an envelope compactly or with its keys in another order
 * as free text; that reply meant to call a tool, so it is read as a call when it is complete, and as unparseable
 * otherwise, never as the answer.
 */
export function parseLazyEnvelopeReply(output: string): NativeReply {
  const text = splitReasoning(output).text;
  if (!TOOL_CALL_TYPE.test(text)) return { kind: "answer", text };
  const envelope = envelopeIn(text);
  if (envelope === undefined) {
    return { kind: "unparseable", text, reason: "the reply opens a tool call but holds no complete one" };
  }
  const { name, arguments: args } = envelope.value;
  if (typeof name !== "string" || name === "" || !isObject(args)) {
    return { kind: "unparseable", text, reason: 'a tool call needs a string "name" and an object "arguments"' };
  }
  const outside = [text.slice(0, envelope.start), text.slice(envelope.end)]
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return { kind: "tool_calls", text: outside.join("\n\n"), calls: [{ name, arguments: args }] };
}

const nextCallId = idFactory("call_local_");

/** Creates the lazy envelope bridge. `call` is the engine's `chat.completions.create`, bound. */
export function lazyEnvelopeBridge(call: NativeEngineCall, options: LazyEnvelopeOptions): ChatBridge {
  return {
    name: "webllm-manual-lazy",
    async complete(request, signal) {
      if (request.response_format !== undefined && request.response_format.type !== "text") {
        throw new Error("the lazy envelope bridge does not take response_format; the book's gateway never sends one");
      }
      const tools = request.tools ?? [];
      const response = await call(
        {
          messages: lazyEnvelopeMessages(request),
          ...(tools.length > 0
            ? { response_format: { type: "structural_tag", structural_tag: lazyEnvelopeStructuralTag(tools) } }
            : {}),
          max_tokens: maxTokensOf(request, options.maxTokens),
          ...(options.thinkingSwitch === false ? {} : { extra_body: { enable_thinking: false } }),
          stream: false,
        },
        signal,
      );
      const firstChoice = response.choices[0];
      const raw = firstChoice?.message.content ?? "";
      const parsed: NativeReply =
        tools.length > 0 ? parseLazyEnvelopeReply(raw) : { kind: "answer", text: splitReasoning(raw).text };
      const usage = usageOf(response);
      const read = {
        calls: parsed.kind === "tool_calls" ? parsed.calls : [],
        content: parsed.kind === "tool_calls" && parsed.text === "" ? null : parsed.text,
        ...(parsed.kind === "unparseable" ? { parseError: parsed.reason } : {}),
      };
      return bridgeResultOf(read, raw, firstChoice?.finish_reason, usage ? { usage } : {}, nextCallId);
    },
  };
}
