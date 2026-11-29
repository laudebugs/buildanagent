// The AI SDK's local model (book plan BK25): what ai-sdk-check.ts's scripted() returns in a run against the model on
// the reader's device. The model is the pinned @ai-sdk/openai's chat-completions model, `createOpenAI(...).chat(id)`,
// whose every call goes through the frame's local fetch shim to that model.
//
// It must be `.chat(id)`. The provider's bare call, `createOpenAI(...)(id)`, returns the Responses API model, which posts
// to `{baseURL}/responses`; the fetch shim answers only `{baseURL}/chat/completions`, so that model would get a 404 on
// every call. test/ai-sdk-local.test.ts records each request's method and URL and fails on any other endpoint.
//
// The model is wrapped in a MockLanguageModelV4, as the harness's live mode wraps a real provider (lib/live.ts), so it
// records each request in `requests` the way the scripted model does, and an example that reads what the model was
// sent still can.
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";
import { createLocalFetch, type LocalFetch } from "../local-model/fetch-shim.js";
import { type FrameModel, LOCAL_API_KEY, LOCAL_BASE_URL } from "./local-frame.js";

/** The `fetch` the model sends through: the local fetch shim over the frame's model, unless a test passes its own. */
const frameFetch = (local: FrameModel): LocalFetch =>
  createLocalFetch({ bridge: { name: "frame", complete: local.complete }, baseURL: LOCAL_BASE_URL });

/** The frame's local model as an AI SDK model that records each request in `requests`. */
export function localModel(
  local: FrameModel,
  requests: LanguageModelV4CallOptions[],
  fetch: LocalFetch = frameFetch(local),
): MockLanguageModelV4 {
  const chat = createOpenAI({ apiKey: LOCAL_API_KEY, baseURL: LOCAL_BASE_URL, fetch }).chat(local.id);
  return new MockLanguageModelV4({
    provider: "local",
    modelId: local.id,
    doGenerate: async (options) => {
      requests.push(options);
      return chat.doGenerate(options);
    },
    doStream: async (options) => {
      requests.push(options);
      return chat.doStream(options);
    },
  });
}
