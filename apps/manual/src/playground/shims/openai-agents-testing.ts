// The playground's stand-in for `@openai/agents/testing`, which the playground's bundler puts in its place for every
// example. It re-exports the SDK's testing module whole and replaces one class, ScriptedModel. The examples build
// their model with `new ScriptedModel([...])`, so this is the one place a run can swap it without changing a listing.
//
// Without a local model the class is the SDK's own. In a run against a local model (book plan BK25) the script is
// never played: each call is answered by the frame's model as a chat-completions model (openai-agents-local.ts), the
// way the Node harness's live mode does (examples/lib/live.ts). The call still goes through the SDK's ScriptedModel, as
// a responder step, so `calls`, `firstCall`, `lastCall` and `assertComplete()` keep working for the example's checks.
import type { Model, ModelRequest, ModelResponse, StreamEvent } from "@openai/agents";
import { modelResponder, ScriptedModel as Scripted } from "@openai/agents/testing";
import { frameModel } from "./local-frame.js";
import { localAgentsModel } from "./openai-agents-local.js";

export * from "@openai/agents/testing";

/** A ScriptedModel that plays its script, or, in a run against a local model, sends each call to that model. */
export class ScriptedModel extends Scripted {
  readonly #local: Model | undefined;

  constructor(script?: ConstructorParameters<typeof Scripted>[0]) {
    const local = frameModel();
    super(local === undefined ? script : []);
    this.#local = local === undefined ? undefined : localAgentsModel(local);
  }

  override getResponse(request: ModelRequest): Promise<ModelResponse> {
    this.#queueLocalAnswer(request);
    return super.getResponse(request);
  }

  override getStreamedResponse(request: ModelRequest): AsyncIterable<StreamEvent> {
    this.#queueLocalAnswer(request);
    return super.getStreamedResponse(request);
  }

  /** Adds the local model's answer to this call as the step the base class takes next. */
  #queueLocalAnswer(request: ModelRequest): void {
    const local = this.#local;
    if (local === undefined) return;
    // The run's own request: the base class records a frozen snapshot, which an SDK client should not be handed.
    this.enqueue(modelResponder(() => local.getResponse(request)));
  }
}
