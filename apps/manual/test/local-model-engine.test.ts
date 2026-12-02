// The local model's engine path (book plan BK25): the messages each hop accepts, the hosting setting, the failure
// states in words, and the page's client driving the engine worker's service over a stand-in for WebLLM that replays
// Qwen3 1.7B's recorded output from the tool-calling measurement (docs/research/book/tool-calling-on-small-browser-
// models.md). No engine runs and nothing leaves the process.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createModel } from "@buildanagent/gateway";
import { openaiChat } from "@buildanagent/gateway/openai-chat";
import { defineTool, run } from "@buildanagent/sdk";
import { prebuiltAppConfig } from "@mlc-ai/web-llm";
import { describe, expect, it, vi } from "vitest";
// A relative import, not `@buildanagent/gateway/testing`: that entry brings in the gateway's mock-server.ts, which
// fails this app's typecheck under its DOM lib (TS2379 on the RequestInit body at mock-server.ts:82).
import { markMockTransport } from "../../../packages/gateway/src/request-policy.js";
import {
  LocalModelClient,
  LocalModelError,
  type WorkerLike,
  webgpuProblem,
} from "../src/playground/local-model/client.js";
import {
  createEngineService,
  type Engine,
  type EngineFactory,
  MAX_OUTPUT_TOKENS,
} from "../src/playground/local-model/engine-service.js";
import {
  classifyFailure,
  failureMessage,
  loopWatch,
  midLoopStop,
  workerFailure,
} from "../src/playground/local-model/failures.js";
import { createLocalFetch } from "../src/playground/local-model/fetch-shim.js";
import {
  connectSources,
  HostingMismatchError,
  LIBRARY_COMMIT,
  LOCAL_MODELS,
  localModelOf,
  MODEL_HOSTING,
  type ModelHosting,
  type PrebuiltRecord,
  pinnedRecord,
} from "../src/playground/local-model/hosting.js";
import { parseManualReply, replyOf } from "../src/playground/local-model/manual-bridge.js";
import {
  isBridgeResult,
  isChatRequest,
  isWorkerCommand,
  isWorkerEvent,
  MAX_MESSAGES,
  MAX_REQUEST_CHARS,
  MAX_RESPONSE_FORMAT_CHARS,
  modelRequestOf,
  type WorkerCommand,
  type WorkerEvent,
} from "../src/playground/local-model/protocol.js";
import type { BridgeResult, ChatRequest, EngineRequest, EngineResponse } from "../src/playground/local-model/types.js";
import { overrideOf } from "../src/playground/model-choice.js";

const RESULTS = fileURLToPath(
  new URL("../../../docs/research/book/tool-calling-spike-run/results.jsonl", import.meta.url),
);

interface RecordedRun {
  readonly cell: { readonly bridge: string; readonly model: string };
  readonly listing: string;
  readonly run: number;
  readonly exchanges: readonly { readonly raw?: string; readonly finishReason?: string }[];
}

/** One run's raw outputs from the measurement's results file, in the order the model wrote them. */
function recordedRaws(model: string, listing: string, runIndex = 0): string[] {
  for (const line of readFileSync(RESULTS, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    const record = JSON.parse(line) as RecordedRun;
    if (record.cell.bridge === "manual" && record.cell.model === model && record.listing === listing) {
      if (record.run === runIndex) return record.exchanges.map((exchange) => exchange.raw ?? "");
    }
  }
  throw new Error(`no recorded run of ${listing} on ${model}`);
}

const QWEN_17 = "Qwen3-1.7B-q4f16_1-MLC";
const TOOL_LOOP = recordedRaws(QWEN_17, "packages/sdk/examples/03-tool-loop.ts");

const weatherRequest: ChatRequest = {
  model: QWEN_17,
  messages: [
    { role: "system", content: "You report the weather." },
    { role: "user", content: "Weather in Lisbon?" },
  ],
  tools: [
    {
      type: "function",
      function: {
        name: "weather",
        description: "Get the weather for a city",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      },
    },
  ],
  stream: true,
  max_completion_tokens: 16384,
};

describe("the messages each hop accepts", () => {
  it("accepts the request our gateway's adapter sends, and refuses one of the wrong shape or size", () => {
    expect(isChatRequest(weatherRequest)).toBe(true);
    const bad: unknown[] = [
      null,
      "text",
      { ...weatherRequest, messages: [] },
      { ...weatherRequest, model: 3 },
      { ...weatherRequest, messages: [{ role: "robot", content: "hi" }] },
      { ...weatherRequest, messages: [{ role: "user", content: 3 }] },
      { ...weatherRequest, messages: [{ role: "tool", content: "x" }] },
      { ...weatherRequest, messages: [{ role: "assistant", content: null, tool_calls: [{ id: "a" }] }] },
      { ...weatherRequest, tools: [{ type: "function", function: { name: "two words" } }] },
      { ...weatherRequest, max_completion_tokens: -1 },
      { ...weatherRequest, temperature: 9 },
      { ...weatherRequest, messages: Array.from({ length: MAX_MESSAGES + 1 }, () => ({ role: "user", content: "x" })) },
      { ...weatherRequest, messages: [{ role: "user", content: "x".repeat(MAX_REQUEST_CHARS) }] },
    ];
    for (const value of bad) expect(isChatRequest(value), JSON.stringify(value)?.slice(0, 80)).toBe(false);
  });

  it("accepts the response_format @ai-sdk/openai sends, and refuses one of the wrong shape or size", () => {
    const schema = { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] };
    const good = [
      { type: "text" },
      { type: "json_object" },
      { type: "json_schema", json_schema: { schema, strict: true, name: "triage" } },
      { type: "json_schema", json_schema: { name: "response", description: "A triage record" } },
    ];
    for (const format of good) expect(isChatRequest({ ...weatherRequest, response_format: format })).toBe(true);
    const bad: unknown[] = [
      "json",
      { type: "yaml" },
      { type: "json_schema" },
      { type: "json_schema", json_schema: { schema: "object" } },
      { type: "json_schema", json_schema: { schema, strict: "yes" } },
      { type: "json_schema", json_schema: { schema, name: 3 } },
      { type: "json_schema", json_schema: { schema: { description: "x".repeat(MAX_RESPONSE_FORMAT_CHARS) } } },
    ];
    for (const format of bad) {
      const request = { ...weatherRequest, response_format: format };
      expect(isChatRequest(request), JSON.stringify(format).slice(0, 80)).toBe(false);
    }
  });

  it("refuses a request at its first overlong text field, before it reads further or copies the request", () => {
    const later = vi.fn(() => "x");
    const overlong = {
      ...weatherRequest,
      messages: [
        { role: "user", content: "x".repeat(MAX_REQUEST_CHARS + 1) },
        Object.defineProperty({ role: "user" }, "content", { enumerable: true, get: later }),
      ],
    };
    const stringify = vi.spyOn(JSON, "stringify");
    try {
      expect(isChatRequest(overlong)).toBe(false);
      expect(later).not.toHaveBeenCalled();
      expect(stringify).not.toHaveBeenCalled();
      const longName = { ...weatherRequest, model: "m".repeat(MAX_REQUEST_CHARS + 1) };
      expect(isChatRequest(longName)).toBe(false);
      expect(stringify).not.toHaveBeenCalled();
    } finally {
      stringify.mockRestore();
    }
  });

  it("reads a frame's model request only with a whole-number id and a valid request", () => {
    expect(modelRequestOf({ type: "model-request", id: 1, request: weatherRequest })?.id).toBe(1);
    for (const id of [0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) {
      expect(modelRequestOf({ type: "model-request", id, request: weatherRequest })).toBeUndefined();
    }
    expect(modelRequestOf({ type: "model-request", id: 2, request: { messages: "hi" } })).toBeUndefined();
    expect(modelRequestOf({ type: "check", id: 3, request: weatherRequest })).toBeUndefined();
  });

  it("accepts an assistant message whose text is parts, as a replayed session sends it, and no other shape", () => {
    const withAssistant = (content: unknown) => ({
      ...weatherRequest,
      messages: [...weatherRequest.messages, { role: "assistant", content }],
    });
    expect(isChatRequest(withAssistant([{ type: "text", text: "It is 18 C." }]))).toBe(true);
    expect(isChatRequest(withAssistant(null))).toBe(true);
    expect(isChatRequest(withAssistant("It is 18 C."))).toBe(true);
    expect(isChatRequest(withAssistant(7))).toBe(false);
    expect(isChatRequest(withAssistant([{ text: "no type" }]))).toBe(false);
  });

  it("checks the worker's commands and events, and drops anything else", () => {
    expect(isWorkerCommand({ type: "load", model: "1.7b" })).toBe(true);
    expect(isWorkerCommand({ type: "complete", id: 1, request: weatherRequest })).toBe(true);
    expect(isWorkerCommand({ type: "abort", id: 1 })).toBe(true);
    expect(isWorkerCommand({ type: "has", model: "4b" })).toBe(true);
    expect(isWorkerCommand({ type: "remove", model: "4b" })).toBe(true);
    expect(isWorkerEvent({ type: "cached", model: "4b", cached: false })).toBe(true);
    expect(isWorkerEvent({ type: "removed", model: "4b" })).toBe(true);
    expect(isWorkerEvent({ type: "remove-failed", model: "4b", failure: { kind: "engine", detail: "x" } })).toBe(true);
    expect(isWorkerEvent({ type: "cached", model: "4b", cached: "yes" })).toBe(false);
    expect(isWorkerCommand({ type: "remove", model: "../4b" })).toBe(false);
    for (const value of [
      { type: "load", model: "../x" },
      { type: "complete", id: 1 },
      { type: "eval", code: "1" },
      7,
    ]) {
      expect(isWorkerCommand(value)).toBe(false);
    }
    const result = replyOf(parseManualReply(TOOL_LOOP[0] ?? ""), TOOL_LOOP[0] ?? "", "stop", undefined);
    expect(isBridgeResult(result)).toBe(true);
    expect(isWorkerEvent({ type: "reply", id: 1, result })).toBe(true);
    expect(isWorkerEvent({ type: "progress", progress: 0.5, text: "Fetching" })).toBe(true);
    expect(isWorkerEvent({ type: "load-failed", failure: { kind: "memory", detail: "lost" } })).toBe(true);
    const wrong = [
      { type: "reply", id: 1, result: { reply: { content: 3 } } },
      { type: "progress", progress: 2, text: "" },
      { type: "load-failed", failure: { kind: "boom", detail: "" } },
      { type: "ready", model: "<script>" },
    ];
    for (const value of wrong) expect(isWorkerEvent(value)).toBe(false);
  });
});

describe("the hosting setting", () => {
  it("pins each offered model's WebLLM record to its measured revision, on the hosts the policy allows", () => {
    for (const spec of LOCAL_MODELS) {
      const record = prebuiltAppConfig.model_list.find(
        (entry) => entry.model_id === spec.id,
      ) as unknown as PrebuiltRecord;
      expect(record, spec.id).toBeDefined();
      const pinned = pinnedRecord(record, spec, MODEL_HOSTING);
      expect(pinned.model).toBe(`https://huggingface.co/mlc-ai/${spec.id}/resolve/${spec.revision}/`);
      expect(new URL(pinned.model).hostname).toBe("huggingface.co");
      expect(new URL(pinned.model_lib).origin).toBe("https://raw.githubusercontent.com");
      expect(connectSources(MODEL_HOSTING)).toContain(new URL(pinned.model).origin);
      expect(connectSources(MODEL_HOSTING)).toContain(new URL(pinned.model_lib).origin);
    }
  });

  it("loads every library from one commit, and gives every record the hashes WebLLM checks", () => {
    expect(LIBRARY_COMMIT).toMatch(/^[0-9a-f]{40}$/);
    const sri = /^sha384-[A-Za-z0-9+/]{64}$/;
    for (const spec of LOCAL_MODELS) {
      const record = prebuiltAppConfig.model_list.find(
        (entry) => entry.model_id === spec.id,
      ) as unknown as PrebuiltRecord;
      const pinned = pinnedRecord(record, spec, MODEL_HOSTING);
      expect(pinned.model_lib).toBe(
        `https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/${LIBRARY_COMMIT}/web-llm-models/${spec.library}`,
      );
      expect(pinned.model_lib, spec.id).not.toMatch(/\/main\//);
      expect(spec.revision).toMatch(/^[0-9a-f]{40}$/);
      const integrity = pinned.integrity as { config: string; model_lib: string; tokenizer: Record<string, string> };
      expect(integrity.config, spec.id).toMatch(sri);
      expect(integrity.model_lib, spec.id).toMatch(sri);
      expect(Object.keys(integrity.tokenizer)).toEqual(["tokenizer.json"]);
      expect(integrity.tokenizer["tokenizer.json"], spec.id).toMatch(sri);
      expect(pinned.integrity).toMatchObject({ onFailure: "error" });
    }
  });

  it("moves every URL onto another host by changing the setting alone, as R2 would", () => {
    const r2: ModelHosting = {
      weights: "https://models.example.org/mlc-ai/",
      redirects: [],
      libraries: "https://models.example.org/libs/",
    };
    const spec = localModelOf("1.7b");
    if (spec === undefined) throw new Error("no 1.7b");
    const record = prebuiltAppConfig.model_list.find(
      (entry) => entry.model_id === spec.id,
    ) as unknown as PrebuiltRecord;
    const pinned = pinnedRecord(record, spec, r2);
    expect(pinned.model).toBe(`https://models.example.org/mlc-ai/${spec.id}/resolve/${spec.revision}/`);
    expect(pinned.model_lib).toBe(`https://models.example.org/libs/${spec.library}`);
    expect(pinned.integrity).toMatchObject(spec.integrity);
    expect(connectSources(r2)).toEqual(["https://models.example.org"]);
  });

  it("refuses a record that WebLLM moved to another host, rather than rewrite it wrongly", () => {
    const spec = LOCAL_MODELS[0];
    if (spec === undefined) throw new Error("no model");
    const moved = {
      model: `https://elsewhere.example/${spec.id}`,
      model_id: spec.id,
      model_lib: "https://x.example/a.wasm",
    };
    expect(() => pinnedRecord(moved, spec, MODEL_HOSTING)).toThrow(HostingMismatchError);
    // A newer WebLLM that names another library would load a file the hashes are not for.
    const record = prebuiltAppConfig.model_list.find(
      (entry) => entry.model_id === spec.id,
    ) as unknown as PrebuiltRecord;
    const upgraded = { ...record, model_lib: record.model_lib.replace("v0_2_87", "v0_2_99") };
    expect(() => pinnedRecord(upgraded, spec, MODEL_HOSTING)).toThrow(HostingMismatchError);
  });

  it("offers only the models that passed the tool-calling measurement, and reads the reader's switch", () => {
    expect(LOCAL_MODELS.map((model) => model.key)).toEqual(["1.7b", "4b"]);
    expect(overrideOf("")).toBeUndefined();
    expect(overrideOf("?local-model")).toBe("1.7b");
    expect(overrideOf("?local-model=4b")).toBe("4b");
    expect(overrideOf("?local-model=0.6b")).toBeUndefined();
  });
});

describe("the failure states in words", () => {
  it("sorts WebLLM's errors into the six kinds", () => {
    const named = (name: string, message: string) => Object.assign(new Error(message), { name });
    expect(classifyFailure(named("WebGPUNotAvailableError", "WebGPU is not supported")).kind).toBe("no-webgpu");
    expect(classifyFailure(named("ShaderF16SupportError", "f16")).kind).toBe("no-webgpu");
    expect(classifyFailure(named("DeviceLostError", "The WebGPU device was lost")).kind).toBe("memory");
    expect(classifyFailure(new RangeError("Array buffer allocation failed")).kind).toBe("memory");
    expect(classifyFailure(named("QuotaExceededError", "quota")).kind).toBe("storage");
    expect(classifyFailure(new TypeError("Failed to fetch"), 0.4)).toEqual({
      kind: "download",
      detail: "TypeError: Failed to fetch",
      progress: 0.4,
    });
    expect(classifyFailure(new Error("Cannot fetch https://huggingface.co/x")).kind).toBe("download");
    expect(classifyFailure(new Error("something else")).kind).toBe("engine");
    // Chrome's connection error codes count as a download failure, but only in capitals and as a word of their own.
    expect(classifyFailure(new TypeError("net::ERR_CONNECTION_RESET")).kind).toBe("download");
    expect(classifyFailure(new TypeError("net::ERR_INTERNET_DISCONNECTED")).kind).toBe("download");
    expect(classifyFailure(new TypeError("net::ERR_BLOCKED_BY_CSP")).kind).toBe("engine");
    expect(classifyFailure(new Error("buffer_err_x")).kind).toBe("engine");
    expect(classifyFailure(new Error("err_connection_reset")).kind).toBe("engine");
    // A TypeError is a download failure only when its message says so; otherwise it is a bug in the engine.
    expect(classifyFailure(new TypeError("Cannot read properties of undefined (reading 'x')")).kind).toBe("engine");
    expect(workerFailure("the script did not load")).toEqual({
      kind: "engine",
      detail: "its engine stopped (the script did not load). Press Run to start it again.",
    });
  });

  it("says a file that differs from its pinned hash is a mismatch, not a bug in the engine", () => {
    // WebLLM 0.2.89's IntegrityError, as lib/index.js builds it.
    const url = "https://huggingface.co/mlc-ai/Qwen3-1.7B-q4f16_1-MLC/resolve/80b3abc/tokenizer.json";
    const message = `Integrity verification failed for ${url}\n  Expected: sha384-a\n  Actual: sha384-b\nThis may indicate file corruption or tampering.`;
    const thrown = Object.assign(new Error(message), { name: "IntegrityError" });
    const failure = classifyFailure(thrown, 0.2);
    expect(failure.kind).toBe("integrity");
    // A copy that lost its class on the way still says so in its message.
    expect(classifyFailure(new Error(message)).kind).toBe("integrity");
    expect(failureMessage(failure, "Qwen3 1.7B")).toBe(
      `Qwen3 1.7B did not start: a file it downloaded (${url}) does not match the hash the book pinned for it. The file changed at its source or arrived damaged. Run fails the same way while the browser keeps that copy.`,
    );
    expect(isWorkerEvent({ type: "load-failed", failure })).toBe(true);
  });

  it("says each one plainly, and that an interrupted download keeps what it fetched", () => {
    const label = "Qwen3 1.7B";
    expect(failureMessage({ kind: "no-webgpu", detail: "" }, label)).toMatch(/no WebGPU.*scripted model instead/);
    expect(failureMessage({ kind: "download", detail: "", progress: 0.4 }, label)).toBe(
      "The download of Qwen3 1.7B stopped at 40%. The parts already downloaded are kept, so Run downloads only the rest.",
    );
    expect(failureMessage({ kind: "download", detail: "", progress: 0 }, label)).toMatch(/failed before it started/);
    expect(failureMessage({ kind: "memory", detail: "" }, label)).toMatch(/ran out of memory/);
    expect(failureMessage({ kind: "storage", detail: "" }, label)).toMatch(/no room/);
    expect(failureMessage({ kind: "engine", detail: "boom" }, label)).toBe("Qwen3 1.7B failed: boom");
  });

  it("finds where a recorded loop stopped early, and finds no stop in one that finished", () => {
    const finished = loopWatch();
    for (const raw of TOOL_LOOP)
      finished.observe(weatherRequest, replyOf(parseManualReply(raw), raw, "stop", undefined));
    expect(finished.summary()).toEqual({
      calls: 2,
      toolCalls: 1,
      answered: true,
      lastAnswer: "The weather in Lisbon is 21°C.",
    });

    // Qwen3 0.6B's recorded reply to the same listing: an answer without the tool call the loop needs.
    const [guess = ""] = recordedRaws("Qwen3-0.6B-q4f16_1-MLC", "packages/sdk/examples/03-tool-loop.ts");
    const guessed = loopWatch();
    guessed.observe(weatherRequest, replyOf(parseManualReply(guess), guess, "stop", undefined));
    expect(guessed.summary().stopped).toMatch(/without calling any tool/);

    // A reply cut off by the output limit, and one that is not the protocol's JSON.
    const cut = '{"type": "tool_call", "name": "weather", "argu';
    expect(midLoopStop(weatherRequest, replyOf(parseManualReply(cut), cut, "length", undefined))).toMatch(
      /output limit/,
    );
    const prose = "I think it is sunny.";
    expect(midLoopStop(weatherRequest, replyOf(parseManualReply(prose), prose, "stop", undefined))).toMatch(
      /neither a tool call nor an answer/,
    );
  });

  it("reports no WebGPU, no GPU and no 16-bit floats before anything downloads", async () => {
    const adapter = (features: string[]) => ({ requestAdapter: async () => ({ features: new Set(features) }) });
    expect(await webgpuProblem(undefined)).toMatch(/no WebGPU/);
    expect(await webgpuProblem({ requestAdapter: async () => null })).toMatch(/no GPU/);
    expect(await webgpuProblem(adapter([]))).toMatch(/shader-f16/);
    expect(await webgpuProblem(adapter(["shader-f16"]))).toBeUndefined();
  });
});

/** A stand-in for WebLLM's engine that replays `raws` in order and records each request it was sent. */
function replayEngine(raws: readonly string[]) {
  const requests: EngineRequest[] = [];
  let next = 0;
  let interrupted = 0;
  let unloads = 0;
  const engine: Engine = {
    async resetChat() {},
    async unload() {
      unloads += 1;
    },
    interruptGenerate() {
      interrupted += 1;
    },
    chat: {
      completions: {
        async create(request: EngineRequest): Promise<EngineResponse> {
          requests.push(request);
          const content = raws[next % raws.length] ?? "";
          next += 1;
          return {
            choices: [{ message: { content }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          };
        },
      },
    },
  };
  return { engine, requests, interrupted: () => interrupted, unloads: () => unloads };
}

/** A factory whose loads follow `plan`: each entry is the progress to report and, when set, the error to throw. */
function plannedFactory(engine: Engine, plan: { progress: number[]; error?: Error }[]) {
  const loads: { modelId: string; urls: string[] }[] = [];
  // The stand-in's cache: the models whose load finished, by their pinned base URL, as WebLLM keys them.
  const cached = new Set<string>();
  const removed: string[] = [];
  const factory: EngineFactory = {
    async has(record) {
      return cached.has(record.model);
    },
    async remove(record) {
      removed.push(record.model);
      cached.delete(record.model);
    },
    records: prebuiltAppConfig.model_list as unknown as PrebuiltRecord[],
    async create(modelId, { appConfig, onProgress }) {
      const step = plan[loads.length] ?? { progress: [1] };
      loads.push({ modelId, urls: appConfig.model_list.flatMap((record) => [record.model, record.model_lib]) });
      for (const progress of step.progress) onProgress({ progress, text: `Fetching ${Math.round(progress * 100)}%` });
      if (step.error) throw step.error;
      for (const record of appConfig.model_list) cached.add(record.model);
      return engine;
    },
  };
  return { factory, loads, cached, removed };
}

/** A worker stand-in that runs the service in this process, passing every message through structuredClone. */
function inProcessWorker(factory: EngineFactory) {
  const listeners: ((event: MessageEvent) => void)[] = [];
  const posted: WorkerEvent[] = [];
  const service = createEngineService(factory, (event) => {
    posted.push(event);
    const copy = structuredClone(event);
    queueMicrotask(() => {
      for (const listener of listeners) listener({ data: copy } as MessageEvent);
    });
  });
  const worker: WorkerLike = {
    postMessage(command) {
      void service.handle(structuredClone(command));
    },
    addEventListener(type: string, listener: (event: never) => void) {
      if (type === "message") listeners.push(listener as (event: MessageEvent) => void);
    },
    removeEventListener() {},
    terminate() {},
  };
  return { worker, posted };
}

describe("the client and the engine worker's service", () => {
  it("answers whether a model is cached, and removes it, unloading it first", async () => {
    const replay = replayEngine(TOOL_LOOP);
    const { factory, removed } = plannedFactory(replay.engine, [{ progress: [1] }]);
    const { worker } = inProcessWorker(factory);
    const client = new LocalModelClient("1.7b", () => worker);
    expect(await client.cached()).toBe(false);
    await client.load();
    expect(await client.cached()).toBe(true);
    await client.remove();
    expect(client.ready).toBe(false);
    expect(replay.unloads()).toBe(1);
    expect(removed).toEqual([
      "https://huggingface.co/mlc-ai/Qwen3-1.7B-q4f16_1-MLC/resolve/80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc/",
    ]);
    expect(await client.cached()).toBe(false);
    // A removal of a model that is not loaded unloads nothing, and the next load downloads it again.
    await client.remove();
    expect(replay.unloads()).toBe(1);
    await client.load();
    expect(client.ready).toBe(true);
  });

  it("fails what waits on a worker that the page disposes", async () => {
    const replay = replayEngine(TOOL_LOOP);
    const { factory } = plannedFactory(replay.engine, [{ progress: [1] }]);
    let ended = 0;
    const client = new LocalModelClient("1.7b", () => ({
      ...inProcessWorker(factory).worker,
      terminate: () => {
        ended += 1;
      },
    }));
    const loading = client.load();
    client.dispose();
    await expect(loading).rejects.toThrow(/switched to another model/);
    expect(ended).toBe(1);
    expect(client.ready).toBe(false);
  });

  it("runs our SDK's tool loop to its final answer over Qwen3 1.7B's recorded output", async () => {
    const replay = replayEngine(TOOL_LOOP);
    const { factory, loads } = plannedFactory(replay.engine, [{ progress: [0.25, 1] }]);
    const { worker } = inProcessWorker(factory);
    const client = new LocalModelClient("1.7b", () => worker);
    const progress: number[] = [];
    await client.load((share) => progress.push(share));
    expect(progress).toEqual([0.25, 1]);
    expect(loads).toHaveLength(1);
    expect(loads[0]?.urls[0]).toBe(
      "https://huggingface.co/mlc-ai/Qwen3-1.7B-q4f16_1-MLC/resolve/80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc/",
    );

    const watch = loopWatch("packages/sdk");
    const bridge = {
      name: "client",
      async complete(request: ChatRequest, signal?: AbortSignal): Promise<BridgeResult> {
        const result = await client.complete(request, signal);
        watch.observe(request, result);
        return result;
      },
    };
    const transport = markMockTransport(createLocalFetch({ bridge, baseURL: "http://local-model.invalid/v1" }));
    const adapter = openaiChat({ apiKey: "local-model", baseURL: "http://local-model.invalid/v1", transport });
    const calls: unknown[] = [];
    const weather = defineTool({
      name: "weather",
      description: "Get the weather for a city",
      inputSchema: {
        type: "object",
        properties: { city: { type: "string" }, unit: { type: "string", enum: ["C", "F"] } },
        required: ["city"],
        additionalProperties: false,
      },
      async execute(input) {
        calls.push(input);
        return { content: [{ type: "text", text: JSON.stringify({ ...(input as object), temperature: 21 }) }] };
      },
    });
    const result = await run({
      model: createModel({ adapter, id: QWEN_17 }),
      system: "You report the weather.",
      tools: [weather],
      maxSteps: 5,
      input: "Weather in Lisbon?",
    }).result;
    expect(result.stopReason).toBe("done");
    expect(calls).toEqual([{ city: "Lisbon", unit: "C" }]);
    expect(watch.summary()).toEqual({
      calls: 2,
      toolCalls: 1,
      badCalls: 0,
      answered: true,
      lastAnswer: "The weather in Lisbon is 21°C.",
    });
    // Every request went through the manual bridge: JSON mode, thinking off, and the output held to the cap.
    for (const request of replay.requests) {
      expect(request.response_format?.type).toBe("json_object");
      expect(request.extra_body).toEqual({ enable_thinking: false });
      expect(request.max_tokens).toBe(MAX_OUTPUT_TOKENS);
    }
    // The second request carries the tool's result the way Qwen3's template wraps it.
    expect(replay.requests[1]?.messages.at(-1)?.content).toMatch(/<tool_response name="weather">/);
  });

  it("an interrupted download fails with its progress, and the next load resumes and loads", async () => {
    const replay = replayEngine(TOOL_LOOP);
    const { factory, loads } = plannedFactory(replay.engine, [
      { progress: [0.1, 0.4], error: new TypeError("Failed to fetch") },
      { progress: [0.4, 1] },
    ]);
    const { worker } = inProcessWorker(factory);
    const client = new LocalModelClient("1.7b", () => worker);
    const failed = await client.load().catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(LocalModelError);
    expect((failed as LocalModelError).failure).toEqual({
      kind: "download",
      detail: "TypeError: Failed to fetch",
      progress: 0.4,
    });
    expect(client.ready).toBe(false);
    await client.load();
    expect(client.ready).toBe(true);
    expect(loads).toHaveLength(2);
  });

  it("an out-of-memory load and an unknown model fail in words, and a request before any load fails too", async () => {
    const replay = replayEngine(TOOL_LOOP);
    const lost = Object.assign(new Error("The WebGPU device was lost while loading the model."), {
      name: "DeviceLostError",
    });
    const { factory } = plannedFactory(replay.engine, [{ progress: [0.9], error: lost }]);
    const { worker } = inProcessWorker(factory);
    const client = new LocalModelClient("1.7b", () => worker);
    await expect(client.complete(weatherRequest)).rejects.toThrow(/not loaded/);
    const failed = (await client.load().catch((error: unknown) => error)) as LocalModelError;
    expect(failed.failure.kind).toBe("memory");
    const unknown = new LocalModelClient("0.6b", () => inProcessWorker(factory).worker);
    await expect(unknown.load()).rejects.toThrow(/no local model 0.6b/);
  });

  it("an aborted request rejects as fetch does and interrupts the engine", async () => {
    let release: () => void = () => {};
    const slow: Engine = {
      async resetChat() {},
      async unload() {},
      interruptGenerate() {
        release();
      },
      chat: {
        completions: {
          create: () =>
            new Promise<EngineResponse>((resolve) => {
              release = () => resolve({ choices: [{ message: { content: TOOL_LOOP[0] ?? "" } }] });
            }),
        },
      },
    };
    const { factory } = plannedFactory(slow, [{ progress: [1] }]);
    const { worker, posted } = inProcessWorker(factory);
    const client = new LocalModelClient("1.7b", () => worker);
    await client.load();
    const controller = new AbortController();
    const pending = client.complete(weatherRequest, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted.filter((event) => event.type === "reply")).toEqual([]);
    expect(posted.at(-1)).toMatchObject({ type: "failed", id: 1 });
  });

  it("ignores a command that is not the protocol's and an event that is not, from either side", async () => {
    const replay = replayEngine(TOOL_LOOP);
    const { factory, loads } = plannedFactory(replay.engine, []);
    const posted: WorkerEvent[] = [];
    const service = createEngineService(factory, (event) => posted.push(event));
    await service.handle({ type: "complete", id: 1, request: { messages: "x" } });
    await service.handle({ type: "load", model: "1.7b", extra: "ignored" });
    await service.handle("load");
    expect(loads).toHaveLength(1);
    expect(posted.map((event) => event.type)).toEqual(["progress", "ready"]);

    const listeners: ((event: MessageEvent) => void)[] = [];
    const fake: WorkerLike = {
      postMessage() {
        queueMicrotask(() => {
          for (const listener of listeners) listener({ data: { type: "ready", model: "<b>" } } as MessageEvent);
          for (const listener of listeners) listener({ data: { type: "ready", model: "1.7b" } } as MessageEvent);
        });
      },
      addEventListener(type: string, listener: (event: never) => void) {
        if (type === "message") listeners.push(listener as (event: MessageEvent) => void);
      },
      removeEventListener() {},
      terminate() {},
    };
    const client = new LocalModelClient("1.7b", () => fake);
    await client.load();
    expect(client.ready).toBe(true);
  });

  it("ends a worker that fails after the model loaded, and the next request starts a new one and loads again", async () => {
    const replay = replayEngine(TOOL_LOOP);
    const { factory, loads } = plannedFactory(replay.engine, []);
    const workers: {
      worker: WorkerLike;
      fail: (message: string) => void;
      terminated: () => boolean;
      listening: () => number;
    }[] = [];
    // Each stand-in runs its own service, and passes its events on only while the client listens.
    const makeWorker = (): WorkerLike => {
      const inner = inProcessWorker(factory).worker;
      const listeners = new Map<string, Set<(event: never) => void>>();
      let terminated = false;
      const worker: WorkerLike = {
        postMessage: (command) => inner.postMessage(command),
        addEventListener(type: string, listener: (event: never) => void) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type)?.add(listener);
          if (type === "message") {
            inner.addEventListener("message", (event: MessageEvent) => {
              if (listeners.get("message")?.has(listener)) (listener as (event: MessageEvent) => void)(event);
            });
          }
        },
        removeEventListener(type: string, listener: (event: never) => void) {
          listeners.get(type)?.delete(listener);
        },
        terminate() {
          terminated = true;
        },
      };
      workers.push({
        worker,
        fail: (message) => {
          for (const listener of listeners.get("error") ?? [])
            (listener as (event: Event) => void)({ message } as never);
        },
        terminated: () => terminated,
        listening: () => [...listeners.values()].reduce((count, set) => count + set.size, 0),
      });
      return worker;
    };
    const client = new LocalModelClient("1.7b", makeWorker);
    await client.load();
    expect(client.ready).toBe(true);

    const waiting = client.complete(weatherRequest);
    workers[0]?.fail("the worker crashed");
    const failed = (await waiting.catch((error: unknown) => error)) as LocalModelError;
    expect(failed).toBeInstanceOf(LocalModelError);
    expect(failed.failure).toEqual(workerFailure("the worker crashed"));
    expect(workers[0]?.terminated()).toBe(true);
    expect(workers[0]?.listening()).toBe(0);
    expect(client.ready).toBe(false);

    const result = await client.complete(weatherRequest);
    expect(isBridgeResult(result)).toBe(true);
    expect(workers).toHaveLength(2);
    expect(loads).toHaveLength(2);
    expect(client.ready).toBe(true);
  });

  it("a request during a load waits for that load instead of starting another", async () => {
    const { worker, posted, emit } = handWorker();
    const client = new LocalModelClient("1.7b", () => worker);
    const loading = client.load();
    const answer = client.complete(weatherRequest);
    await Promise.resolve();
    expect(posted.map((command) => command.type)).toEqual(["load"]);
    emit({ type: "ready", model: "1.7b" });
    await loading;
    await vi.waitFor(() => expect(posted.map((command) => command.type)).toEqual(["load", "complete"]));
    const [, sent] = posted;
    const raw = TOOL_LOOP[0] ?? "";
    const result: BridgeResult = replyOf(parseManualReply(raw), raw, "stop", undefined);
    emit({ type: "reply", id: sent?.type === "complete" ? sent.id : -1, result });
    expect(await answer).toEqual(result);
  });

  it("a request aborted while it waits for the load fails at once, and the load goes on", async () => {
    const { worker, posted, emit } = handWorker();
    const client = new LocalModelClient("1.7b", () => worker);
    const loading = client.load();
    const controller = new AbortController();
    const answer = client.complete(weatherRequest, controller.signal).catch((error: unknown) => error);
    controller.abort();
    // It rejects as an aborted fetch does, not as a failure of the engine.
    expect(await answer).toMatchObject({ name: "AbortError" });
    expect(posted.map((command) => command.type)).toEqual(["load"]);
    emit({ type: "ready", model: "1.7b" });
    await loading;
    expect(client.ready).toBe(true);
  });
});

/** A stand-in worker that records each command and sends only the events a test emits. */
function handWorker() {
  const posted: WorkerCommand[] = [];
  const listeners = new Set<(event: MessageEvent) => void>();
  const worker: WorkerLike = {
    postMessage: (command) => posted.push(command),
    addEventListener(type: string, listener: (event: never) => void) {
      if (type === "message") listeners.add(listener as (event: MessageEvent) => void);
    },
    removeEventListener(type: string, listener: (event: never) => void) {
      if (type === "message") listeners.delete(listener as (event: MessageEvent) => void);
    },
    terminate() {},
  };
  const emit = (event: WorkerEvent) => {
    for (const listener of listeners) listener({ data: event } as MessageEvent);
  };
  return { worker, posted, emit };
}

describe("the stand-in's pricedScripted", () => {
  it("says once per frame that a local run's costs are illustrative", async () => {
    // Imported by a path held in a variable, so the type check does not follow it into the SDK's testing entry, whose
    // gateway mock server does not type-check under this app's compiler options.
    const shim = "../src/playground/shims/sdk-check.js";
    const { pricedScripted } = (await import(/* @vite-ignore */ shim)) as {
      pricedScripted(steps: unknown[], id?: string): unknown;
    };
    const frame = globalThis as { __manualPlayground?: unknown };
    frame.__manualPlayground = { model: { id: "qwen3-1.7b", complete: async () => ({}) } };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      pricedScripted([]);
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0]?.[0])).toMatch(
        /^note - the costs below use the catalog prices of claude-sonnet-5-5/,
      );
      pricedScripted([], "claude-haiku-4-5");
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
      delete frame.__manualPlayground;
    }
  });
});
