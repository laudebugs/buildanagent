// The spike's stand-in for `@buildanagent/sdk/testing`, as the examples import it. Everything passes through except
// ScriptedModel, which some examples build directly and wrap in createModel(): here it is an adapter over the run's
// local model that ignores its script, with an empty `calls` and an assertComplete() that does nothing.
import type { ModelAdapter, ModelCaps } from "@buildanagent/gateway";
import type { ScriptStep } from "@buildanagent/sdk/testing";
import { localAdapter } from "./spike-run.js";

export * from "@buildanagent/sdk/testing";

export class ScriptedModel implements ModelAdapter {
  readonly specificationVersion: ModelAdapter["specificationVersion"];
  readonly api: string;
  readonly provider: string;
  readonly defaultCaps?: ModelCaps;
  readonly stream: ModelAdapter["stream"];
  readonly calls: unknown[] = [];

  constructor(_steps: readonly ScriptStep[], options?: { readonly ref?: { readonly provider?: string } }) {
    const inner = localAdapter(options?.ref?.provider);
    this.specificationVersion = inner.specificationVersion;
    this.api = inner.api;
    this.provider = inner.provider;
    if (inner.defaultCaps !== undefined) this.defaultCaps = inner.defaultCaps;
    this.stream = inner.stream;
  }

  assertComplete(): void {}
}
