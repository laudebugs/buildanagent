// Shared helpers for the verified OpenAI Agents SDK examples.
import { Runner } from "@openai/agents";
// Attaches the transcript recorder to ScriptedModel when the runner preloads it (scripts/transcripts/).
import "./transcript.ts";

/** A runner with tracing off, so tests make no network requests (guides/testing.mdx). */
export const runner = new Runner({ tracingDisabled: true });

// The third argument, `{ script: true }`, marks a check that holds only because the scripted model's replies force
// it. Node judges a marked check like any other; only the playground's run on a local model skips it
// (apps/manual/src/playground/shims/local-frame.ts).
export function check(cond: unknown, msg: string, _mark?: { script: boolean }): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`ok - ${msg}`);
}
