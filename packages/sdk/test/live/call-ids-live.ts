// The opt-in live check that each provider accepts a call id the SDK made. It never runs in CI or under `pnpm test`: it
// is not a `*.test.ts` file, and it exits at once unless SDK_CALL_IDS_LIVE=1. Run it from the repository root with
//
//   ANTHROPIC_API_KEY=… OPENAI_API_KEY=… pnpm --filter @buildanagent/sdk call-ids:live
//
// It checks the providers whose key is set. Mistral also needs MISTRAL_MODEL, and Google needs GEMINI_API_KEY and
// GEMINI_MODEL, because our catalog holds no models of theirs. Each check makes two short requests, which cost money,
// and two more when the provider refuses the second one, to see whether the id was the cause.
// A key goes only to its own provider, and the script never prints one. It prints one line per check.
import type { ModelAdapter } from "@buildanagent/gateway";
import { anthropic } from "@buildanagent/gateway/anthropic";
import { openaiChat } from "@buildanagent/gateway/openai-chat";
import { checkRepeatedId } from "./repeated-id-check.js";

interface Check {
  readonly name: string;
  readonly keyName: string;
  readonly model: string | undefined;
  readonly adapter: (apiKey: string) => ModelAdapter;
  readonly thinks?: boolean;
}

if (process.env.SDK_CALL_IDS_LIVE !== "1") {
  console.error("Set SDK_CALL_IDS_LIVE=1 to run the live call id checks; they make paid requests with your keys.");
  process.exit(2);
}

const ANTHROPIC = { keyName: "ANTHROPIC_API_KEY", model: "claude-haiku-5-5" };
const CHECKS: readonly Check[] = [
  { ...ANTHROPIC, name: "Anthropic", adapter: (apiKey) => anthropic({ apiKey }) },
  {
    ...ANTHROPIC,
    name: "Anthropic with thinking",
    adapter: (apiKey) => anthropic({ apiKey }),
    thinks: true,
  },
  {
    name: "OpenAI",
    keyName: "OPENAI_API_KEY",
    model: "gpt-5.4-mini",
    adapter: (apiKey) => openaiChat({ apiKey }),
  },
  {
    name: "Mistral",
    keyName: "MISTRAL_API_KEY",
    model: process.env.MISTRAL_MODEL,
    adapter: (apiKey) =>
      openaiChat({
        apiKey,
        baseURL: "https://api.mistral.ai/v1",
        // Mistral's API reference lists `max_tokens` and `strict`, and neither `max_completion_tokens` nor
        // `stream_options` (read on 2026-12-29).
        compat: { maxTokensField: "max_tokens", streamUsage: false },
      }),
  },
  {
    name: "Google",
    keyName: "GEMINI_API_KEY",
    model: process.env.GEMINI_MODEL,
    // Google's page on OpenAI compatibility shows `stream_options` and names no field for the output limit (read on
    // 2026-12-29), so the adapter's default stays.
    adapter: (apiKey) => openaiChat({ apiKey, baseURL: "https://generativelanguage.googleapis.com/v1beta/openai" }),
  },
];

let failed = false;
for (const { name, keyName, model, adapter, thinks = false } of CHECKS) {
  const apiKey = process.env[keyName] ?? "";
  if (apiKey === "" || model === undefined) {
    console.log(`skip  ${name} (${apiKey === "" ? `${keyName} is not set` : "its model is not set"})`);
    continue;
  }
  const result = await checkRepeatedId({ adapter: adapter(apiKey), modelId: model, thinks });
  if (result.status !== "accepted") failed = true;
  const detail = result.status === "accepted" ? result.callIds.join(", ") : result.detail;
  const verdict = { accepted: "pass", refused: "FAIL", unclear: "unclear", not_tried: "not tried" }[result.status];
  console.log(`${verdict}  ${name} (${detail.replaceAll(apiKey, "[key]")})`);
}
process.exit(failed ? 1 : 0);
