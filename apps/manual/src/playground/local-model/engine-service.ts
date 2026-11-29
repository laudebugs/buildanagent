// The engine worker's logic (book plan BK25), apart from WebLLM itself so a test can drive it with a stand-in engine.
// engine-worker.ts gives it WebLLM's CreateMLCEngine and the worker's postMessage.
//
// The service loads one model at a time and answers one request at a time, because WebLLM's engine holds a single
// conversation: each request resets the chat and sends the whole conversation again. The tool-calling measurement's
// runner did the same (spikes/tool-calling/engines.ts; docs/research/book/tool-calling-on-small-browser-models.md).
// Every request goes through the manual JSON bridge (manual-bridge.ts), which writes the tools into the system prompt
// and constrains the reply with WebLLM's JSON mode. The service caps each answer at MAX_OUTPUT_TOKENS, whatever the
// frame asked for, so a request cannot keep the GPU busy for long.
import { classifyFailure } from "./failures.js";
import { localModelOf, MODEL_HOSTING, type ModelHosting, type PrebuiltRecord, pinnedRecord } from "./hosting.js";
import { manualBridge } from "./manual-bridge.js";
import { isWorkerCommand, type WorkerEvent } from "./protocol.js";
import type { EngineRequest, EngineResponse } from "./types.js";

/**
 * The most output tokens one answer may use: the limit every run of the tool-calling measurement had, under which
 * Qwen3 1.7B and 4B passed (docs/research/book/tool-calling-on-small-browser-models.md).
 */
export const MAX_OUTPUT_TOKENS = 1024;

/** WebLLM's progress report while it loads a model. */
export interface LoadProgress {
  readonly progress: number;
  readonly text: string;
}

/** The parts of WebLLM's MLCEngine the service uses. */
export interface Engine {
  resetChat(): Promise<void>;
  interruptGenerate(): void;
  readonly chat: { readonly completions: { create(request: EngineRequest): Promise<EngineResponse> } };
}

/** What the service needs from WebLLM: its prebuilt records, and a way to make an engine for one model. */
export interface EngineFactory {
  readonly records: readonly PrebuiltRecord[];
  create(
    modelId: string,
    options: { appConfig: { model_list: PrebuiltRecord[] }; onProgress: (report: LoadProgress) => void },
  ): Promise<Engine>;
}

/** The service: hand it each message the worker receives. */
export interface EngineService {
  handle(data: unknown): Promise<void>;
}

/** Creates the service over `factory`, posting its events through `post`. */
export function createEngineService(
  factory: EngineFactory,
  post: (event: WorkerEvent) => void,
  hosting: ModelHosting = MODEL_HOSTING,
): EngineService {
  let loaded: { key: string; engine: Engine } | undefined;
  // One request at a time: each waits for the one before it to settle.
  let queue: Promise<unknown> = Promise.resolve();
  const controllers = new Map<number, AbortController>();
  let current: number | undefined;

  async function load(key: string): Promise<void> {
    if (loaded?.key === key) {
      post({ type: "ready", model: key });
      return;
    }
    const spec = localModelOf(key);
    const record = factory.records.find((entry) => entry.model_id === spec?.id);
    if (spec === undefined || record === undefined) {
      post({ type: "load-failed", failure: { kind: "engine", detail: `no local model ${key}` } });
      return;
    }
    let progress = 0;
    try {
      const appConfig = { model_list: [pinnedRecord(record, spec, hosting)] };
      const engine = await factory.create(spec.id, {
        appConfig,
        onProgress: (report) => {
          progress = Math.min(1, Math.max(progress, report.progress));
          post({ type: "progress", progress, text: report.text });
        },
      });
      loaded = { key, engine };
      post({ type: "ready", model: key });
    } catch (error) {
      post({ type: "load-failed", failure: classifyFailure(error, progress) });
    }
  }

  async function complete(id: number, request: Parameters<ReturnType<typeof manualBridge>["complete"]>[0]) {
    const controller = controllers.get(id);
    if (controller === undefined) return;
    const engine = loaded?.engine;
    try {
      if (engine === undefined) throw new Error("the local model is not loaded");
      if (controller.signal.aborted) throw new DOMException("the request was aborted", "AbortError");
      current = id;
      const bridge = manualBridge(
        async (engineRequest) => {
          await engine.resetChat();
          return engine.chat.completions.create(engineRequest);
        },
        { maxTokens: MAX_OUTPUT_TOKENS },
      );
      const result = await bridge.complete(request, controller.signal);
      // An interrupted generation returns what it wrote so far, which is not an answer.
      if (controller.signal.aborted) throw new DOMException("the request was aborted", "AbortError");
      post({ type: "reply", id, result });
    } catch (error) {
      post({ type: "failed", id, failure: classifyFailure(error) });
    } finally {
      current = undefined;
      controllers.delete(id);
    }
  }

  return {
    async handle(data) {
      if (!isWorkerCommand(data)) return;
      if (data.type === "abort") {
        controllers.get(data.id)?.abort();
        if (current === data.id) loaded?.engine.interruptGenerate();
        return;
      }
      if (data.type === "complete") {
        if (controllers.has(data.id)) return;
        controllers.set(data.id, new AbortController());
      }
      // Loads and requests share one queue, so a request sent while its model loads waits for the load.
      const step = queue.then(() => (data.type === "load" ? load(data.model) : complete(data.id, data.request)));
      queue = step.catch(() => undefined);
      await step;
    },
  };
}
