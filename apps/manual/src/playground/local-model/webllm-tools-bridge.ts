// The first bridge: WebLLM's own `tools` parameter, as WebLLM ships it. The request goes to the engine nearly as our
// adapter sent it, tools and all, and the engine's `tool_calls` come back unchanged. WebLLM 0.2.89 accepts `tools`
// only for the models in its `functionCallingModelIds` list, Hermes 2 Pro and Hermes 3, and throws
// `UnsupportedModelIdError` for any other, so for Qwen3 this bridge measures that refusal; the manual bridge is the
// one that can work.
//
// WebLLM throws `ToolCallOutputParseError` and similar errors when it cannot read the calls a model wrote. That is the
// model's failure, not the engine's, so the bridge reports it as unparseable output rather than as an engine error.
import { conversationOf, maxTokensOf, systemOf, textOf, usageOf } from "./messages.js";
import { splitReasoning } from "./reasoning.js";
import type {
  BridgeResult,
  ChatBridge,
  ChatRequest,
  EngineCall,
  EngineMessage,
  EngineRequest,
  FinishReason,
} from "./types.js";

/** What `webllmToolsBridge()` takes besides the engine. */
export interface ToolsBridgeOptions {
  /** The most output tokens one answer may use. */
  readonly maxTokens: number;
  /** Passed to the engine as `extra_body.enable_thinking`; undefined leaves the model's default. */
  readonly thinking?: boolean;
}

// The names WebLLM gives the errors it throws when the output does not parse as its tool-call format.
const PARSE_ERRORS = /ToolCallOutput(Parse|InvalidType|MissingFields)Error/;

/** The request's messages in the shape the engine reads: string content, and "" for an assistant's null. */
export function engineMessagesOf(request: ChatRequest): EngineMessage[] {
  const system = systemOf(request);
  const messages: EngineMessage[] = system === "" ? [] : [{ role: "system", content: system }];
  for (const message of conversationOf(request)) {
    if (message.role === "assistant") {
      const toolCalls = message.tool_calls ?? [];
      messages.push({
        role: "assistant",
        content: textOf(message.content),
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
    } else if (message.role === "tool") {
      messages.push({ role: "tool", tool_call_id: message.tool_call_id, content: message.content });
    } else {
      messages.push({ role: "user", content: textOf(message.content) });
    }
  }
  return messages;
}

const finishOf = (reason: string | null | undefined, hasCalls: boolean): FinishReason =>
  hasCalls ? "tool_calls" : reason === "length" ? "length" : "stop";

/** Creates the bridge over WebLLM's `tools` parameter. `call` is the engine's `chat.completions.create`, bound. */
export function webllmToolsBridge(call: EngineCall, options: ToolsBridgeOptions): ChatBridge {
  return {
    name: "webllm-tools",
    async complete(request, signal) {
      const tools = request.tools ?? [];
      const engineRequest: EngineRequest = {
        messages: engineMessagesOf(request),
        ...(tools.length > 0 ? { tools } : {}),
        ...(tools.length > 0 && request.tool_choice !== undefined ? { tool_choice: request.tool_choice } : {}),
        max_tokens: maxTokensOf(request, options.maxTokens),
        ...(options.thinking === undefined ? {} : { extra_body: { enable_thinking: options.thinking } }),
        stream: false,
      };
      let response: Awaited<ReturnType<EngineCall>>;
      try {
        response = await call(engineRequest, signal);
      } catch (error) {
        if (error instanceof Error && PARSE_ERRORS.test(error.name)) return unparseable(error);
        throw error;
      }
      const choice = response.choices[0];
      const { reasoning, text } = splitReasoning(choice?.message.content ?? "");
      const toolCalls = choice?.message.tool_calls ?? [];
      const usage = usageOf(response);
      const result: BridgeResult = {
        reply: {
          content: text === "" ? null : text,
          ...(reasoning === "" ? {} : { reasoning }),
          toolCalls,
          finishReason: finishOf(choice?.finish_reason, toolCalls.length > 0),
          ...(usage ? { usage } : {}),
        },
        diagnostics: { raw: choice?.message.content ?? "" },
      };
      return result;
    },
  };
}

/** The reply to output WebLLM could not parse: the error's text as the answer, flagged as unparseable. */
function unparseable(error: Error): BridgeResult {
  return {
    reply: { content: error.message, toolCalls: [], finishReason: "stop" },
    diagnostics: { raw: error.message, parseError: `${error.name}: ${error.message}` },
  };
}
