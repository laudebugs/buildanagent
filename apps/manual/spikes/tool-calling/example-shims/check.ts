// The spike's stand-in for packages/sdk/examples/lib/check.ts. It keeps the three exports the examples import, but
// check() only records, and never throws, because the examples assert the scripted model's exact exchange, which a
// real model is not meant to reproduce. scripted() and pricedScripted() ignore their script and return the run's
// local model, with an adapter stand-in whose `calls` stay empty and whose assertComplete() does nothing.
import type { Model } from "@buildanagent/gateway";
import type { ScriptedModel, ScriptStep } from "@buildanagent/sdk/testing";
import { localModel, spikeRun } from "./spike-run.js";

export function check(cond: unknown, msg: string): asserts cond {
  spikeRun().check(Boolean(cond), msg);
}

/** What the examples read of a scripted model; a real model follows no script, so nothing is recorded. */
export type ScriptedRun = Pick<ScriptedModel, "calls" | "assertComplete">;

const idle = () => ({ calls: [], assertComplete: () => {} }) as unknown as ScriptedModel;

export function scripted(_steps: ScriptStep[]): { adapter: ScriptedRun; model: Model } {
  return { adapter: idle(), model: localModel() };
}

export function pricedScripted(
  _steps: ScriptStep[],
  id = "claude-sonnet-5-5",
): { adapter: ScriptedModel; model: Model } {
  return { adapter: idle(), model: localModel(id, "anthropic") };
}
