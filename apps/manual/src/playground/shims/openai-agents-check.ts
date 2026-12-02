// The playground's stand-in for verify/openai-agents-sdk/examples/lib/check.ts, which the playground's bundler puts in
// its place. It keeps the three exports the examples import, check(), runner and onBadReply(), and leaves out the
// transcript recorder, which only a Node run needs. The examples build their own ScriptedModel from
// @openai/agents/testing, a Model object the SDK accepts, so the scripted model enters through the SDK's own seam with
// no change here. The runner and onBadReply() are copies of the Node module's, which test/playground.test.ts keeps the
// same.
import { ModelBehaviorError, Runner } from "@openai/agents";

export { check } from "./local-frame.js";

/** A runner with tracing off, as in Node, so a run never tries to export a trace. */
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
