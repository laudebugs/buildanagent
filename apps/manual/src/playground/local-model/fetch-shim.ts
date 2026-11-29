// The local model's `fetch` (book plan BK25). Our gateway's OpenAI-compatible adapter, `openaiChat()`, posts every
// call to `{baseURL}/chat/completions` through its `transport`, a function from a `Request` to a `Response`. This
// module is such a function: it answers that one endpoint from a bridge over a model in the browser, so an example
// runs unchanged against a local model with no server, no key and no network.
//
// The adapter always streams (`stream: true`), so the shim answers in server-sent events, the chunks OpenAI's API
// sends: one chunk with the text or the tool calls, one with the finish reason, a usage chunk when the request asks
// for one, then `[DONE]`. A request without `stream` gets one `chat.completion` object instead. The answer is whole
// before the first chunk goes out, because the bridges parse the complete output before they know what it is.
//
// An engine failure answers 400 with an OpenAI-style error body. The gateway classifies a 400 as final, so the run
// ends with an error at once instead of retrying a local failure that a retry would only repeat. An aborted request
// throws instead, as `fetch` does, so the gateway reports the call as aborted rather than as a failed one.
import { idFactory } from "./messages.js";
import type { BridgeResult, ChatBridge, ChatReply, ChatRequest } from "./types.js";

/** One request the shim answered, or failed to, for a harness that records the run. */
export interface LocalExchange {
  readonly request: ChatRequest;
  /** The bridge's answer, when it gave one. */
  readonly result?: BridgeResult;
  /** Why the request failed, when it did: a malformed request or the engine's error. */
  readonly error?: string;
  /** How long the bridge took, in milliseconds. */
  readonly ms: number;
}

/** What `createLocalFetch()` needs. */
export interface LocalFetchOptions {
  readonly bridge: ChatBridge;
  /** The base URL the adapter was given, such as `http://local-model.invalid/v1`; only its `/chat/completions` answers. */
  readonly baseURL: string;
  /** Called once per request, after it is answered or fails. */
  readonly onExchange?: (exchange: LocalExchange) => void;
  /**
   * The clock, in milliseconds since the epoch; `Date.now()` by default. It times each exchange and stamps each
   * answer's `created`.
   */
  readonly now?: () => number;
}

/** A `fetch` that answers only the local model's endpoint; usable as a gateway `Transport`. */
export type LocalFetch = (input: Request | string | URL, init?: RequestInit) => Promise<Response>;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const errorResponse = (status: number, message: string, type: string) =>
  json(status, { error: { message, type, code: null } });

/** The endpoint a base URL names, with its trailing slashes trimmed as the adapter trims them. */
const endpointOf = (baseURL: string) => `${baseURL.replace(/\/+$/, "")}/chat/completions`;

/** Creates the local model's `fetch` over `options.bridge`. */
export function createLocalFetch(options: LocalFetchOptions): LocalFetch {
  const endpoint = endpointOf(options.baseURL);
  const now = options.now ?? (() => Date.now());
  return async (input, init) => {
    const request = input instanceof Request && init === undefined ? input : new Request(input, init);
    if (request.method !== "POST" || request.url !== endpoint) {
      return errorResponse(404, `the local model answers only POST ${endpoint}`, "not_found");
    }
    const body = await readBody(request);
    if (body === undefined) return errorResponse(400, "the request body is not a chat completion request", "invalid");
    const started = now();
    let result: BridgeResult;
    try {
      result = await options.bridge.complete(body, request.signal);
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      options.onExchange?.({ request: body, error: message, ms: now() - started });
      if (request.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
      return errorResponse(400, message, "local_engine_error");
    }
    const ended = now();
    options.onExchange?.({ request: body, result, ms: ended - started });
    const created = Math.floor(ended / 1000);
    return body.stream === true
      ? streamResponse(body, result.reply, created)
      : json(200, completionOf(body, result.reply, created));
  };
}

/** The request's JSON body when it is a chat completion request, or undefined. */
async function readBody(request: Request): Promise<ChatRequest | undefined> {
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null || !Array.isArray((body as { messages?: unknown }).messages)) {
    return undefined;
  }
  return body as ChatRequest;
}

const completionId = idFactory("chatcmpl-local-");

/** The reply as one `chat.completion`, for a request that does not stream. `created` is in seconds since the epoch. */
export function completionOf(request: ChatRequest, reply: ChatReply, created: number) {
  return {
    id: completionId(),
    object: "chat.completion",
    created,
    model: request.model,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: reply.content,
          ...(reply.reasoning ? { reasoning_content: reply.reasoning } : {}),
          ...(reply.toolCalls.length > 0 ? { tool_calls: reply.toolCalls } : {}),
        },
        finish_reason: reply.finishReason,
      },
    ],
    ...(reply.usage ? { usage: reply.usage } : {}),
  };
}

/** The reply as the chunks a streamed answer sends, in order, without the closing `[DONE]`. */
export function chunksOf(request: ChatRequest, reply: ChatReply, created: number): unknown[] {
  const base = { id: completionId(), object: "chat.completion.chunk", created };
  const head = { ...base, model: request.model };
  const delta = {
    role: "assistant",
    ...(reply.reasoning ? { reasoning_content: reply.reasoning } : {}),
    ...(reply.content ? { content: reply.content } : {}),
    ...(reply.toolCalls.length > 0 ? { tool_calls: reply.toolCalls.map((call, index) => ({ index, ...call })) } : {}),
  };
  const chunks: unknown[] = [
    { ...head, choices: [{ index: 0, delta, finish_reason: null }] },
    { ...head, choices: [{ index: 0, delta: {}, finish_reason: reply.finishReason }] },
  ];
  if (request.stream_options?.include_usage === true && reply.usage) {
    chunks.push({ ...head, choices: [], usage: reply.usage });
  }
  return chunks;
}

/** The reply as a server-sent event stream, which the adapter reads as it reads OpenAI's. */
function streamResponse(request: ChatRequest, reply: ChatReply, created: number): Response {
  const text = `${chunksOf(request, reply, created)
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join("")}data: [DONE]\n\n`;
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}
