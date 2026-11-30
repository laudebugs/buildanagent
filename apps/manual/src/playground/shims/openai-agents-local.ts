// The OpenAI Agents SDK's local model (book plan BK25): what openai-agents-testing.ts's ScriptedModel answers with in a
// run against the model on the reader's device. It is the pinned @openai/agents-openai's chat-completions model,
// `new OpenAIChatCompletionsModel(client, id)`, over an `openai` client whose `fetch` is the frame's local fetch shim.
//
// It must be the chat-completions model. The SDK's default model for an OpenAI client is the Responses API, which posts
// to `{baseURL}/responses`; the fetch shim answers only `{baseURL}/chat/completions`, so that model would get a 404 on
// every call. test/agents-langchain-local.test.ts records each request's method and URL and fails on any other
// endpoint.
import { type Model, OpenAIChatCompletionsModel } from "@openai/agents";
import OpenAI from "openai";
import type { LocalFetch } from "../local-model/fetch-shim.js";
import { type FrameModel, frameFetch, LOCAL_BASE_URL, LOCAL_CLIENT_OPTIONS } from "./local-frame.js";

/** The frame's local model as an OpenAI Agents SDK model, over the chat-completions API. */
export function localAgentsModel(local: FrameModel, fetch: LocalFetch = frameFetch(local)): Model {
  const client = new OpenAI({ ...LOCAL_CLIENT_OPTIONS, baseURL: LOCAL_BASE_URL, fetch });
  return new OpenAIChatCompletionsModel(client, local.id);
}
