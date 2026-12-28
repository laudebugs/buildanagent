// Offline stand-ins for the four runtimes that runtime-calls.ts shows, so the example runs without a GPU, a browser or
// an API key. Each has the call signature of the real one (WebLLM's `CreateWebWorkerMLCEngine`, Chrome's
// `LanguageModel`, Transformers.js's `pipeline` and the `openai` package's `OpenAI` client) and answers with a fixed sentence.
import type { ChatEngine, ChatRequest, Message } from "./shared.js";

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

/** Stands in for Transformers.js's `pipeline(task, model, options)`: the pipeline returns the chat with the reply added. */
export async function pipeline(
  _task: "text-generation",
  _model: string,
  _options: { readonly device: "webgpu"; readonly dtype: "q4f16" },
) {
  return async (chat: readonly Message[], _settings: { readonly max_new_tokens: number }) => [
    { generated_text: [...chat, { role: "assistant", content: ANSWER }] },
  ];
}

/** Stands in for the `openai` package's client. The key is only held, never sent. */
export class OpenAI {
  readonly chat = engine.chat;
  readonly options: { readonly apiKey: string | undefined };
  constructor(options: { readonly apiKey: string | undefined }) {
    this.options = options;
  }
}
