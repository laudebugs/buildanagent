// What the bridges share: reading a request's text, its output limit and its tool calls, and building the reply's
// usage, finish reason and ids. WebLLM requires every message's content to be one string, so content parts are joined
// into one.
import type {
  BridgeResult,
  ChatContentPart,
  ChatMessage,
  ChatReply,
  ChatRequest,
  ChatToolCall,
  ChatUsage,
  EngineResponse,
  FinishReason,
  JsonObject,
} from "./types.js";

/** A message's text: a string as it is, and the text parts of a list joined by blank lines. */
export function textOf(content: string | readonly ChatContentPart[] | null): string {
  if (content === null) return "";
  if (typeof content === "string") return content;
  return content
    .flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []))
    .join("\n\n");
}

/** The request's system prompt: the text of a leading system or developer message, or "". */
export function systemOf(request: ChatRequest): string {
  const [first] = request.messages;
  return first !== undefined && (first.role === "system" || first.role === "developer") ? textOf(first.content) : "";
}

/** The request's messages after its system prompt. */
export function conversationOf(request: ChatRequest): readonly ChatMessage[] {
  const [first, ...rest] = request.messages;
  return first !== undefined && (first.role === "system" || first.role === "developer") ? rest : request.messages;
}

/**
 * The output limit to send the engine: the request's own, held to `cap`. Our adapter asks for the model's whole
 * output allowance, 16,384 tokens for a model it has no catalog entry for, which a small local model never needs.
 */
export function maxTokensOf(request: ChatRequest, cap: number): number {
  const asked = request.max_completion_tokens ?? request.max_tokens ?? cap;
  return Math.min(asked, cap);
}

/** The usage the engine reported, or undefined when it reported none. */
export function usageOf(response: EngineResponse): ChatUsage | undefined {
  const usage = response.usage;
  if (usage === undefined) return undefined;
  return {
    prompt_tokens: usage.prompt_tokens,
    completion_tokens: usage.completion_tokens,
    total_tokens: usage.total_tokens,
  };
}

/** The reply's finish reason: `tool_calls` when it calls a tool, `length` when the engine hit the limit, else `stop`. */
export const finishOf = (reason: string | null | undefined, hasCalls: boolean): FinishReason =>
  hasCalls ? "tool_calls" : reason === "length" ? "length" : "stop";

/** A source of ids that are unique within the page: `prefix` and a count, such as `call_local_3`. */
export function idFactory(prefix: string): () => string {
  let sequence = 0;
  return () => {
    sequence += 1;
    return `${prefix}${sequence}`;
  };
}

/** The names of the tools the request's earlier assistant messages called, by call id. */
export function callNames(messages: readonly ChatMessage[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.tool_calls ?? []) names.set(call.id, call.function.name);
  }
  return names;
}

/** A tool call's arguments as a value, or the text itself when it is not JSON. */
export function argumentsOf(call: ChatToolCall): unknown {
  try {
    return JSON.parse(call.function.arguments);
  } catch {
    return call.function.arguments;
  }
}

/** What a bridge's parser read from a reply: the calls it makes, the text to answer with, and why it failed. */
export interface ReadReply {
  readonly calls: readonly { readonly name: string; readonly arguments: JsonObject }[];
  /** The reply's text: beside the calls, or the answer when there are none. */
  readonly content: string | null;
  readonly parseError?: string;
}

/**
 * The bridge's answer for what its parser read: the calls, each with an id from `nextId`, or else the text, with the
 * raw output kept in the diagnostics. `extra` adds the usage and the reasoning, when the bridge has them.
 */
export function bridgeResultOf(
  read: ReadReply,
  raw: string,
  finish: string | null | undefined,
  extra: Pick<ChatReply, "usage" | "reasoning">,
  nextId: () => string,
): BridgeResult {
  if (read.calls.length > 0) {
    const toolCalls: ChatToolCall[] = read.calls.map((call) => ({
      id: nextId(),
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    }));
    return { reply: { content: read.content, toolCalls, finishReason: "tool_calls", ...extra }, diagnostics: { raw } };
  }
  const reply = { content: read.content ?? "", toolCalls: [], finishReason: finishOf(finish, false), ...extra };
  const diagnostics = read.parseError === undefined ? { raw } : { raw, parseError: read.parseError };
  return { reply, diagnostics };
}
