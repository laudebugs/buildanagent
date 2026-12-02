// Shared helpers for the verified OpenAI Agents SDK examples.
import { ModelBehaviorError, Runner } from "@openai/agents";
// Attaches the transcript recorder to ScriptedModel when the runner preloads it (scripts/transcripts/).
import "./transcript.ts";

/** A runner with tracing off, so tests make no network requests (guides/testing.mdx). */
export const runner = new Runner({ tracingDisabled: true });

/**
 * A `.catch()` handler for a run on a model that may not follow the script. The SDK throws ModelBehaviorError when a
 * reply fails the output schema, calls a tool the agent lacks or sends bad tool arguments; this turns that error into
 * `undefined`, so the example's checks report what went wrong, and rethrows any other error.
 */
export function onBadReply(error: unknown): undefined {
  if (error instanceof ModelBehaviorError) return undefined;
  throw error;
}

// The third argument, `{ script: true }`, marks a check that holds only because the scripted model's replies force
// it. Node judges a marked check like any other; only the playground's run on a local model skips it
// (apps/manual/src/playground/shims/local-frame.ts).
export function check(cond: unknown, msg: string, _mark?: { script: boolean }): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`ok - ${msg}`);
}
