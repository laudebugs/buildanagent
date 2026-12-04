// Offline stand-ins for the three runtimes that runtime-calls.ts shows, so the example runs without a GPU, a browser or
// an API key. Each has the call signature of the real one (WebLLM's `CreateWebWorkerMLCEngine`, Chrome's
// `LanguageModel` and the `openai` package's `OpenAI` client) and answers with a fixed sentence.
import type { ChatEngine, ChatRequest } from "./shared.js";

const ANSWER = "Order A-102 shipped on Tuesday.";

const engine: ChatEngine = {
  chat: { completions: { create: async (_request: ChatRequest) => ({ choices: [{ message: { content: ANSWER } }] }) } },
};

/** Stands in for WebLLM's `CreateWebWorkerMLCEngine(worker, modelId)`. */
export async function CreateWebWorkerMLCEngine(_worker: unknown, _modelId: string): Promise<ChatEngine> {
  return engine;
}

/** Stands in for Chrome's `LanguageModel`. */
export const LanguageModel = {
  create: async () => ({ prompt: async (_text: string) => ANSWER }),
};

/** Stands in for the `openai` package's client. The key is only held, never sent. */
export class OpenAI {
  readonly chat = engine.chat;
  readonly options: { readonly apiKey: string | undefined };
  constructor(options: { readonly apiKey: string | undefined }) {
    this.options = options;
  }
}
