// LangChain's local model (book plan BK25): what langchain-check.ts swaps in for fakeModel()'s queue in a run against
// the model on the reader's device. The model is the pinned @langchain/openai's `ChatOpenAI` with
// `configuration: { baseURL, fetch }`, whose every call goes through the frame's local fetch shim to that model.
//
// ChatOpenAI posts to `{baseURL}/chat/completions` unless `useResponsesApi` is true, a built-in or custom tool or a
// Responses-only field is bound, or `useResponsesApi` is unset and the model's name prefers Responses
// (`_useResponsesApi` in chat_models/index.js). The fetch shim answers only chat completions, so none of those may
// apply. test/agents-langchain-local.test.ts records each request's method and URL and fails on any other endpoint.
//
// The swap follows the Node harness's live mode (examples/lib/live.ts): the examples build their model with
// fakeModel() and bind tools to it, so the class's `_generate` is replaced by a call to the local model. The model's
// own call log and tool list stay in use, so an example's checks of `calls` and `callCount` work as they do against
// the queue.
import type { BaseChatModelCallOptions } from "@langchain/core/language_models/chat_models";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { ChatOpenAI } from "@langchain/openai";
import { fakeModel } from "langchain";
import type { LocalFetch } from "../local-model/fetch-shim.js";
import { type FrameModel, frameFetch, LOCAL_BASE_URL, LOCAL_CLIENT_OPTIONS } from "./local-frame.js";

/** The private fields of fakeModel()'s class that a local call uses; attachLocalModel() checks they still exist. */
interface FakeModelInternals {
  _state: { callIndex: number; calls: { messages: BaseMessage[]; options: unknown }[] };
  _tools: unknown[];
  _generate(messages: BaseMessage[], options: BaseChatModelCallOptions, runManager?: unknown): Promise<ChatResult>;
}

/** The frame's local model as a LangChain chat model over the chat-completions API. */
export function localChatModel(local: FrameModel, fetch: LocalFetch = frameFetch(local)): ChatOpenAI {
  const { apiKey, maxRetries, dangerouslyAllowBrowser } = LOCAL_CLIENT_OPTIONS;
  return new ChatOpenAI({
    apiKey,
    model: local.id,
    maxRetries,
    useResponsesApi: false,
    configuration: { baseURL: LOCAL_BASE_URL, fetch, dangerouslyAllowBrowser },
  });
}

/**
 * Makes every model that fakeModel() builds answer from the local model instead of its queue. It replaces `_generate`
 * on the class, so call it once, before an example builds a model.
 */
export function attachLocalModel(local: FrameModel, fetch?: LocalFetch): void {
  const sample = fakeModel() as unknown as FakeModelInternals;
  const proto = Object.getPrototypeOf(sample) as FakeModelInternals;
  if (
    typeof proto._generate !== "function" ||
    typeof sample._state?.callIndex !== "number" ||
    !Array.isArray(sample._state.calls) ||
    !Array.isArray(sample._tools)
  ) {
    throw new Error("local model: fakeModel()'s _generate, _state or _tools has changed");
  }
  const real = localChatModel(local, fetch);
  proto._generate = async function (this: FakeModelInternals, messages, options) {
    this._state.calls.push({ messages: [...messages], options });
    this._state.callIndex += 1;
    const sent = { ...options, tools: this._tools } as BaseChatModelCallOptions;
    const result = await real._generate(messages, sent as never);
    const answer = result.generations[0]?.message as AIMessage | undefined;
    if (answer === undefined) throw new Error("local model: the model returned no message");
    // Only what an example reads: the model's reply, without the response's metadata about the request.
    const message = new AIMessage({
      content: answer.content,
      tool_calls: answer.tool_calls ?? [],
      ...(answer.usage_metadata === undefined ? {} : { usage_metadata: answer.usage_metadata }),
    });
    return { generations: [{ text: answer.text, message }] };
  };
}
