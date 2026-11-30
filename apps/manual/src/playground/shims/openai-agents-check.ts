// The playground's stand-in for verify/openai-agents-sdk/examples/lib/check.ts, which the playground's bundler puts in
// its place. It keeps the two exports the examples import, check() and runner, and leaves out the transcript recorder,
// which only a Node run needs. The examples build their own ScriptedModel from @openai/agents/testing, a Model object
// the SDK accepts, so the scripted model enters through the SDK's own seam with no change here. The runner is a copy
// of the Node module's, which test/playground.test.ts keeps the same.
import { Runner } from "@openai/agents";

export { check } from "./local-frame.js";

/** A runner with tracing off, as in Node, so a run never tries to export a trace. */
export const runner = new Runner({ tracingDisabled: true });
