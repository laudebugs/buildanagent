// The slice of OpenAI's Chat Completions format that the local model speaks (book plan BK25). Our gateway's
// OpenAI-compatible adapter sends these requests, the fetch shim hands them to a bridge, and a bridge answers them from
// a model running in the browser. The types cover only the fields our adapter sends and reads, as
// packages/gateway/src/adapters/openai-chat/request.ts builds them; anything else passes through untyped.

/** A JSON object, as a request carries a tool's parameters. */
export type JsonObject = { [key: string]: unknown };

/** One function tool, as `tools` lists it. */
export interface ChatTool {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters?: JsonObject;
    readonly strict?: boolean;
  };
}

/** One tool call an assistant message makes; `arguments` is a JSON text. */
export interface ChatToolCall {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
}

/** A content part of a message. The local model reads only the text ones. */
export interface ChatContentPart {
  readonly type: string;
  readonly text?: string;
}

/** One message of a request. */
export type ChatMessage =
  | { readonly role: "system" | "developer" | "user"; readonly content: string | readonly ChatContentPart[] }
  | {
      readonly role: "assistant";
      readonly content: string | readonly ChatContentPart[] | null;
      readonly tool_calls?: readonly ChatToolCall[];
    }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string };

/**
 * The reply format a request asks for. Our gateway never sends one; `@ai-sdk/openai` sends `json_schema` when a call
 * asks for structured output with a schema, and `json_object` when it asks for JSON without one.
 */
export type ChatResponseFormat =
  | { readonly type: "text" }
  | { readonly type: "json_object" }
  | {
      readonly type: "json_schema";
      readonly json_schema: {
        readonly name?: string;
        readonly description?: string;
        readonly schema?: JsonObject;
        readonly strict?: boolean;
      };
    };

/** A Chat Completions request, as our gateway's adapter or `@ai-sdk/openai` sends it. */
export interface ChatRequest {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly tools?: readonly ChatTool[];
  readonly tool_choice?: unknown;
  readonly stream?: boolean;
  readonly stream_options?: { readonly include_usage?: boolean };
  readonly max_completion_tokens?: number;
  readonly max_tokens?: number;
  readonly temperature?: number;
  readonly top_p?: number;
  readonly response_format?: ChatResponseFormat;
}

/** The token counts an engine reports for one answer. */
export interface ChatUsage {
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly total_tokens: number;
}

/** Why an answer ended, in the wire's words. */
export type FinishReason = "stop" | "length" | "tool_calls";

/** One answer, before the fetch shim encodes it for the wire. */
export interface ChatReply {
  /** The answer's text, or null when it holds only tool calls. */
  readonly content: string | null;
  /** The model's reasoning, which Qwen3 writes between `<think>` tags, kept apart from the answer. */
  readonly reasoning?: string;
  readonly toolCalls: readonly ChatToolCall[];
  readonly finishReason: FinishReason;
  readonly usage?: ChatUsage;
}

/** What a bridge saw while it answered, for a harness that classifies the run. */
export interface BridgeDiagnostics {
  /** The model's raw output, before any parsing. */
  readonly raw: string;
  /** Why the output could not be read as a tool call or an answer, when it could not. */
  readonly parseError?: string;
}

/** A bridge's answer to one request. */
export interface BridgeResult {
  readonly reply: ChatReply;
  readonly diagnostics: BridgeDiagnostics;
}

/**
 * Answers a Chat Completions request from a local model. A bridge throws when the engine fails; output it cannot parse
 * is not an error, it comes back as text with `diagnostics.parseError` set.
 */
export interface ChatBridge {
  /** A short name for records, such as `"webllm-manual"`. */
  readonly name: string;
  complete(request: ChatRequest, signal?: AbortSignal): Promise<BridgeResult>;
}

/** The engine's own request: an OpenAI-style, non-streaming call, as WebLLM's `chat.completions.create` takes it. */
export interface EngineRequest {
  readonly messages: readonly EngineMessage[];
  readonly tools?: readonly ChatTool[];
  readonly tool_choice?: unknown;
  readonly response_format?: { readonly type: "json_object"; readonly schema?: string };
  readonly max_tokens?: number;
  readonly temperature?: number;
  readonly top_p?: number;
  readonly extra_body?: { readonly enable_thinking?: boolean };
  readonly stream: false;
}

/** One message the engine reads: plain text content, which WebLLM requires of every role. */
export type EngineMessage =
  | { readonly role: "system" | "user"; readonly content: string }
  | { readonly role: "assistant"; readonly content: string; readonly tool_calls?: readonly ChatToolCall[] }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string };

/** The engine's answer, the fields of an OpenAI `chat.completion` that a bridge reads. */
export interface EngineResponse {
  readonly choices: readonly {
    readonly message: { readonly content?: string | null; readonly tool_calls?: readonly ChatToolCall[] | null };
    readonly finish_reason?: string | null;
  }[];
  readonly usage?: ChatUsage;
}

/** Sends one request to the engine. WebLLM's `engine.chat.completions.create`, bound, has this shape. */
export type EngineCall = (request: EngineRequest, signal?: AbortSignal) => Promise<EngineResponse>;
