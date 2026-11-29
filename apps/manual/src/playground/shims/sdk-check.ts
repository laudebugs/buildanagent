// The playground's stand-in for packages/sdk/examples/lib/check.ts, which the playground's bundler puts in its place.
// It keeps the three exports the examples import, check(), scripted() and pricedScripted(), and leaves out what only
// a Node run needs: the live mode, the gateway's offline test setup and the transcript recorder.
//
// In a run against a local model (book plan BK25), scripted() and pricedScripted() ignore their script and return our
// gateway's OpenAI-compatible adapter, whose every call goes through the local fetch shim to the model the frame
// offers. The adapter records each call's request in `calls`, in the shape ScriptedModel records it, so an example
// that reads what the model was sent still can; its assertComplete() does nothing, because a real model follows no
// script. check() and the frame's model come from local-frame.ts, which the AI SDK's stand-in shares.
//
// pricedScripted() keeps its catalog id and the anthropic provider in a local run, so createModel() still prices each
// call and the example's budget code still has costs to read. Those costs are the catalog model's illustrative prices,
// not the local model's, which costs nothing, so the run's console says so before the example's first line of output.
import { createModel, type Model, type ModelAdapter } from "@buildanagent/gateway";
import { openaiChat } from "@buildanagent/gateway/openai-chat";
import { type RecordedRequest, ScriptedModel, type ScriptStep } from "@buildanagent/sdk/testing";
import { createLocalFetch } from "../local-model/fetch-shim.js";
import { type FrameModel, frameModel, LOCAL_API_KEY, LOCAL_BASE_URL } from "./local-frame.js";

export { check } from "./local-frame.js";

// The id the Node examples record their scripted model under (SCRIPTED_MODEL_ID in packages/sdk/examples/lib/
// transcript.ts), so a run reads the same in both places. It is copied, not imported, because that module is the Node
// transcript recorder, which the browser bundle must leave out; test/playground.test.ts checks that the two agree.
const SCRIPTED_MODEL_ID = "scripted-model";

/** Our OpenAI-compatible adapter over the frame's local model, wrapped so it records each call as ScriptedModel does. */
function localModel(local: FrameModel, id: string, provider = "local"): { adapter: ScriptedModel; model: Model } {
  const transport = createLocalFetch({ bridge: { name: "frame", complete: local.complete }, baseURL: LOCAL_BASE_URL });
  const inner = openaiChat({ apiKey: LOCAL_API_KEY, baseURL: LOCAL_BASE_URL, transport, provider });
  const calls: RecordedRequest[] = [];
  const adapter: ModelAdapter = {
    specificationVersion: inner.specificationVersion,
    api: inner.api,
    provider: inner.provider,
    ...(inner.defaultCaps === undefined ? {} : { defaultCaps: inner.defaultCaps }),
    stream(ref, context, options) {
      const recorded = {
        ...(options.maxOutputTokens === undefined ? {} : { maxOutputTokens: options.maxOutputTokens }),
        ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
      };
      calls.push(structuredClone({ model: ref, context, options: recorded }) as RecordedRequest);
      return inner.stream(ref, context, options);
    },
  };
  const stand = Object.assign(adapter, { calls, assertComplete: () => {} }) as unknown as ScriptedModel;
  return { adapter: stand, model: createModel({ adapter, id }) };
}

/** What the examples read of a scripted model: the requests it received, and the check that its script played out. */
export type ScriptedRun = Pick<ScriptedModel, "calls" | "assertComplete">;

/** A `ScriptedModel` that plays back `steps`, one per model call, behind createModel() as a run receives it. */
export function scripted(steps: ScriptStep[]): { adapter: ScriptedRun; model: Model } {
  const local = frameModel();
  if (local !== undefined) return localModel(local, local.id);
  const adapter = new ScriptedModel(steps);
  return { adapter, model: createModel({ adapter, id: SCRIPTED_MODEL_ID }) };
}

// Whether this frame has said that a local run's costs are illustrative: an example that prices several models says it
// once. Each run gets a fresh frame, so the flag starts false again for the next run.
let priceNoteShown = false;

/** Like `scripted()`, but the model reports itself as a catalog model, so createModel() prices every answer. */
export function pricedScripted(
  steps: ScriptStep[],
  id = "claude-sonnet-5-5",
): { adapter: ScriptedModel; model: Model } {
  const local = frameModel();
  if (local !== undefined) {
    if (!priceNoteShown) {
      priceNoteShown = true;
      console.log(
        `note - the costs below use the catalog prices of ${id}; ${local.id} runs on this device and costs nothing`,
      );
    }
    return localModel(local, id, "anthropic");
  }
  const adapter = new ScriptedModel(steps, { ref: { api: "anthropic-messages", provider: "anthropic" } });
  return { adapter, model: createModel({ adapter, id }) };
}
