// The Transformers.js bridge, the spike's second runtime. Its text-generation pipeline renders the request through the
// model's own chat template, `tools` included (Transformers.js 4.2.0 and later), so Qwen3 sees tools as its template
// presents them and answers with `<tool_call>{"name": ..., "arguments": ...}</tool_call>` blocks, which this bridge
// parses into OpenAI tool calls. Nothing constrains the output, so a block that is not valid JSON is a parse failure.
import {
  argumentsOf,
  conversationOf,
  maxTokensOf,
  systemOf,
  textOf,
} from "../../src/playground/local-model/messages.js";
import { splitReasoning } from "../../src/playground/local-model/reasoning.js";
import type {
  BridgeResult,
  ChatBridge,
  ChatRequest,
  ChatToolCall,
  JsonObject,
} from "../../src/playground/local-model/types.js";

/** A chat message as Qwen3's chat template reads it. */
export type TemplateMessage =
  | { role: "system" | "user" | "tool"; content: string }
  | {
      role: "assistant";
      content: string;
      tool_calls?: { type: "function"; function: { name: string; arguments: unknown } }[];
    };

/** The pipeline call the bridge makes: messages in, the assistant's new text out, with the token counts. */
export type Generate = (
  messages: TemplateMessage[],
  options: { tools: readonly unknown[]; maxNewTokens: number; signal?: AbortSignal },
) => Promise<{ text: string; promptTokens?: number; completionTokens?: number; truncated: boolean }>;

/** The request's messages as the chat template reads them. */
export function templateMessages(request: ChatRequest): TemplateMessage[] {
  const system = systemOf(request);
  const messages: TemplateMessage[] = system === "" ? [] : [{ role: "system", content: system }];
  for (const message of conversationOf(request)) {
    if (message.role === "assistant") {
      const calls = (message.tool_calls ?? []).map((call) => ({
        type: "function" as const,
        function: { name: call.function.name, arguments: argumentsOf(call) },
      }));
      messages.push({
        role: "assistant",
        content: textOf(message.content),
        ...(calls.length > 0 ? { tool_calls: calls } : {}),
      });
    } else if (message.role === "tool") {
      messages.push({ role: "tool", content: message.content });
    } else {
      messages.push({ role: "user", content: textOf(message.content) });
    }
  }
  return messages;
}

/** The text outside any tool-call block, the calls inside them, and why one could not be read. */
export interface TaggedOutput {
  readonly content: string;
  readonly calls: readonly { readonly name: string; readonly arguments: JsonObject }[];
  readonly parseError?: string;
}

const BLOCK = /<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g;

/** Reads Qwen3's `<tool_call>` blocks out of `text`. */
export function parseTaggedCalls(text: string): TaggedOutput {
  const calls: { name: string; arguments: JsonObject }[] = [];
  const problems: string[] = [];
  for (const [, body = ""] of text.matchAll(BLOCK)) {
    let value: unknown;
    try {
      value = JSON.parse(body.trim());
    } catch (error) {
      problems.push(`a tool call is not JSON: ${(error as Error).message}`);
      continue;
    }
    const call = value as { name?: unknown; arguments?: unknown };
    const args = typeof call.arguments === "string" ? safeParse(call.arguments) : call.arguments;
    if (typeof call.name !== "string" || typeof args !== "object" || args === null || Array.isArray(args)) {
      problems.push('a tool call needs a string "name" and an object "arguments"');
      continue;
    }
    calls.push({ name: call.name, arguments: args as JsonObject });
  }
  const content = text.replace(BLOCK, "").trim();
  return problems.length > 0 ? { content, calls, parseError: problems.join("; ") } : { content, calls };
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

let sequence = 0;

/** Creates the bridge over a Transformers.js text-generation pipeline, wrapped as `generate`. */
export function transformersBridge(generate: Generate, options: { readonly maxTokens: number }): ChatBridge {
  return {
    name: "transformers-tools",
    async complete(request, signal) {
      const out = await generate(templateMessages(request), {
        tools: request.tools ?? [],
        maxNewTokens: maxTokensOf(request, options.maxTokens),
        ...(signal ? { signal } : {}),
      });
      const { reasoning, text } = splitReasoning(out.text);
      const parsed = parseTaggedCalls(text);
      const toolCalls: ChatToolCall[] = parsed.calls.map((call) => {
        sequence += 1;
        return {
          id: `call_tjs_${sequence}`,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        };
      });
      const usage =
        out.promptTokens !== undefined && out.completionTokens !== undefined
          ? {
              prompt_tokens: out.promptTokens,
              completion_tokens: out.completionTokens,
              total_tokens: out.promptTokens + out.completionTokens,
            }
          : undefined;
      const result: BridgeResult = {
        reply: {
          content: parsed.content === "" ? null : parsed.content,
          ...(reasoning === "" ? {} : { reasoning }),
          toolCalls,
          finishReason: toolCalls.length > 0 ? "tool_calls" : out.truncated ? "length" : "stop",
          ...(usage ? { usage } : {}),
        },
        diagnostics: {
          raw: out.text,
          ...(parsed.parseError === undefined ? {} : { parseError: parsed.parseError }),
        },
      };
      return result;
    },
  };
}
