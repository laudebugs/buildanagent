// The playground's stand-in for packages/sdk/examples/lib/check.ts, which the playground's bundler puts in its place.
// It keeps the three exports the examples import, check(), scripted() and pricedScripted(), and leaves out what only
// a Node run needs: the live mode, the gateway's offline test setup and the transcript recorder.
//
// check() comes from frame-check.ts, which every stand-in shares.
import { createModel, type Model } from "@buildanagent/gateway";
import { ScriptedModel, type ScriptStep } from "@buildanagent/sdk/testing";

export { check } from "./frame-check.js";

// The id the Node examples record their scripted model under (SCRIPTED_MODEL_ID in packages/sdk/examples/lib/
// transcript.ts), so a run reads the same in both places. It is copied, not imported, because that module is the Node
// transcript recorder, which the browser bundle must leave out; test/playground.test.ts checks that the two agree.
const SCRIPTED_MODEL_ID = "scripted-model";

/** What the examples read of a scripted model: the requests it received, and the check that its script played out. */
export type ScriptedRun = Pick<ScriptedModel, "calls" | "assertComplete">;

/** A `ScriptedModel` that plays back `steps`, one per model call, behind createModel() as a run receives it. */
export function scripted(steps: ScriptStep[]): { adapter: ScriptedRun; model: Model } {
  const adapter = new ScriptedModel(steps);
  return { adapter, model: createModel({ adapter, id: SCRIPTED_MODEL_ID }) };
}

/** Like `scripted()`, but the model reports itself as a catalog model, so createModel() prices every answer. */
export function pricedScripted(
  steps: ScriptStep[],
  id = "claude-sonnet-5-5",
): { adapter: ScriptedModel; model: Model } {
  const adapter = new ScriptedModel(steps, { ref: { api: "anthropic-messages", provider: "anthropic" } });
  return { adapter, model: createModel({ adapter, id }) };
}
