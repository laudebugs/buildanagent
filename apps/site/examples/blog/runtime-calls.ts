// The same question asked three ways: through WebLLM in a tab, through Chrome's Prompt API, and through a hosted
// model that speaks the same OpenAI-style request as WebLLM.
import { CreateWebWorkerMLCEngine, LanguageModel, OpenAI } from "./fakes.js";

const QUESTION = "Where is order A-102?";

// #region webllm
/** WebLLM: the OpenAI chat API, served from a Web Worker that runs WebLLM's engine. */
export async function askWebLLM(worker: unknown): Promise<string | null | undefined> {
  const engine = await CreateWebWorkerMLCEngine(worker, "Qwen3-1.7B-q4f16_1-MLC");
  const reply = await engine.chat.completions.create({
    messages: [{ role: "user", content: QUESTION }],
  });
  return reply.choices[0]?.message.content;
}
// #endregion

// #region prompt-api
/** Chrome's Prompt API: an interface of its own, available on the page only. */
export async function askPromptApi(): Promise<string> {
  const session = await LanguageModel.create();
  return session.prompt(QUESTION);
}
// #endregion

// #region hosted
/** A hosted model: an API client replaces the engine, and the call itself stays the same. */
export async function askHosted(apiKey: string | undefined): Promise<string | null | undefined> {
  const model = "gpt-4.1-mini";
  const client = new OpenAI({ apiKey });
  const reply = await client.chat.completions.create({
    model,
    messages: [{ role: "user", content: QUESTION }],
  });
  return reply.choices[0]?.message.content;
}
// #endregion
