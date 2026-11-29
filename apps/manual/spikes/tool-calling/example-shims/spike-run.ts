// The stand-ins' way to their run: the `run` parameter of the bundle's own URL. esbuild leaves `import.meta.url` as it
// is in an ES module bundle, so in every module of an example's bundle it is the URL the harness imported, query and
// all.
import { createModel, type Model } from "@buildanagent/gateway";
import { openaiChat } from "@buildanagent/gateway/openai-chat";
import type { SpikeRunHandle } from "../protocol.js";

/** The run this copy of the example belongs to. Throws when the harness has no such run. */
export function spikeRun(): SpikeRunHandle {
  const id = new URL(import.meta.url).searchParams.get("run") ?? "";
  const run = globalThis.__toolSpike?.runs.get(id);
  if (run === undefined) throw new Error(`tool-calling spike: no run ${JSON.stringify(id)} is registered`);
  return run;
}

/** The base URL the stand-in models are given. Nothing serves it: every request goes to the run's fetch shim. */
const LOCAL_BASE_URL = "http://local-model.invalid/v1";

/**
 * Our gateway's OpenAI-compatible adapter over the run's local model. The adapter refuses an empty key, so it gets a
 * fixed placeholder; no request leaves the page, so no key is ever sent anywhere.
 */
export function localAdapter(provider = "local") {
  return openaiChat({ apiKey: "local-model", baseURL: LOCAL_BASE_URL, transport: spikeRun().transport, provider });
}

/**
 * A model on the local adapter. `id` and `provider` default to the run's model; a priced stand-in passes the catalog
 * model the example names, so createModel() prices its answers and a budget still applies.
 */
export function localModel(id?: string, provider?: string): Model {
  return createModel({ adapter: localAdapter(provider), id: id ?? spikeRun().modelId });
}
