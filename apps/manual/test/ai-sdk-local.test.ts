// The AI SDK's local model (book plan BK25): the model ai-sdk-check.ts hands an example in a run against the model on
// the reader's device. The code under test imports `ai` and `@ai-sdk/openai`, which resolve only from the AI SDK
// harness's node_modules, so each test bundles it with esbuild from there, as the playground's build does, and imports
// the bundle. The model's answers are Qwen3 1.7B's own output on the weather tool loop, as T81a recorded it
// (docs/research/book/tool-calling-spike-run/results.jsonl), read through the manual JSON bridge the engine worker
// uses. No engine runs and nothing leaves the process.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, describe, expect, it, vi } from "vitest";
import { buildOptions, harnessOf } from "../src/playground/bundle.js";
import { MAX_OUTPUT_TOKENS } from "../src/playground/local-model/engine-service.js";
import { createLocalFetch, type LocalFetch } from "../src/playground/local-model/fetch-shim.js";
import { manualBridge } from "../src/playground/local-model/manual-bridge.js";
import type { BridgeResult, ChatBridge, ChatRequest, EngineRequest } from "../src/playground/local-model/types.js";
import { LOCAL_BASE_URL } from "../src/playground/shims/local-frame.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const HARNESS = "verify/vercel-ai-sdk";
const shims = fileURLToPath(new URL("../src/playground/shims/", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "manual-ai-sdk-local-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const RESULTS = fileURLToPath(
  new URL("../../../docs/research/book/tool-calling-spike-run/results.jsonl", import.meta.url),
);
const QWEN_17 = "Qwen3-1.7B-q4f16_1-MLC";

/** Qwen3 1.7B's raw outputs on our SDK's weather tool loop, first run: a tool call, then the answer. */
function recordedToolLoop(): { call: string; answer: string } {
  for (const line of readFileSync(RESULTS, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    const record = JSON.parse(line) as {
      cell: { bridge: string; model: string };
      listing: string;
      run: number;
      exchanges: { raw?: string }[];
    };
    if (
      record.cell.bridge === "manual" &&
      record.cell.model === QWEN_17 &&
      record.listing === "packages/sdk/examples/03-tool-loop.ts" &&
      record.run === 0
    ) {
      const [call, answer] = record.exchanges.map((exchange) => exchange.raw ?? "");
      if (call !== undefined && answer !== undefined) return { call, answer };
    }
  }
  throw new Error("no recorded run of the weather tool loop on Qwen3 1.7B");
}

const RECORDED = recordedToolLoop();

/**
 * The manual bridge over a stand-in engine that replays the recorded output: the tool call until a tool's result is
 * in the conversation, then the answer, as the model wrote them.
 */
function replayBridge() {
  const engineRequests: EngineRequest[] = [];
  const bridge = manualBridge(
    async (request) => {
      engineRequests.push(request);
      const last = request.messages.at(-1)?.content ?? "";
      const content = last.includes("<tool_response") ? RECORDED.answer : RECORDED.call;
      return {
        choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 },
      };
    },
    { maxTokens: MAX_OUTPUT_TOKENS },
  );
  return { bridge, engineRequests };
}

/** The slice of the AI SDK and of ai-sdk-local.ts the tests call. */
interface AiSdk {
  localModel(
    local: { id: string; complete(request: ChatRequest, signal?: AbortSignal): Promise<BridgeResult> },
    requests: unknown[],
    fetch?: LocalFetch,
  ): unknown;
  generateText(options: Record<string, unknown>): Promise<{ text: string; steps: unknown[] }>;
  streamText(options: Record<string, unknown>): { text: PromiseLike<string> };
  isStepCount(n: number): unknown;
  tool(definition: Record<string, unknown>): unknown;
  z: { object(shape: Record<string, unknown>): unknown; string(): unknown; enum(values: string[]): unknown };
}

let aiSdk: Promise<AiSdk> | undefined;

/** ai-sdk-local.ts with `ai` and zod, bundled once from the harness's node_modules into one module. */
function loadAiSdk(): Promise<AiSdk> {
  aiSdk ??= (async () => {
    const result = await build({
      stdin: {
        contents: [
          `export { localModel } from ${JSON.stringify(join(shims, "ai-sdk-local.ts"))};`,
          `export { generateText, streamText, isStepCount, tool } from "ai";`,
          `export { z } from "zod";`,
        ].join("\n"),
        resolveDir: join(repoRoot, HARNESS),
        loader: "ts",
      },
      bundle: true,
      write: false,
      format: "esm",
      platform: "node",
      target: "es2022",
      logLevel: "silent",
      nodePaths: [join(repoRoot, HARNESS, "node_modules")],
    });
    const file = join(work, "ai-sdk-local.mjs");
    writeFileSync(file, result.outputFiles[0]?.text ?? "");
    return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as AiSdk;
  })();
  return aiSdk;
}

/** A `fetch` that records each request's method and URL, then hands it to the local fetch shim over `bridge`. */
function recordingFetch(bridge: ReturnType<typeof replayBridge>["bridge"]) {
  const seen: string[] = [];
  const shim = createLocalFetch({ bridge, baseURL: LOCAL_BASE_URL });
  const fetch: LocalFetch = async (input, init) => {
    const request = input instanceof Request && init === undefined ? input : new Request(input, init);
    seen.push(`${request.method} ${request.url}`);
    return shim(request);
  };
  return { fetch, seen };
}

/** The weather tool of verify/vercel-ai-sdk/examples/02-tool-loop.ts, recording each input it runs with. */
function weatherTool(sdk: AiSdk, calls: unknown[]) {
  return sdk.tool({
    description: "Get the weather for a city",
    inputSchema: sdk.z.object({ city: sdk.z.string(), unit: sdk.z.enum(["C", "F"]) }),
    execute: async (input: { city: string; unit: string }) => {
      calls.push(input);
      return { city: input.city, temperature: 21, unit: input.unit };
    },
  });
}

const CHAT_COMPLETIONS = `POST ${LOCAL_BASE_URL}/chat/completions`;

describe("the AI SDK's local model", () => {
  it("sends every call as POST {baseURL}/chat/completions, never /responses, and reads the tool call and answer", async () => {
    const sdk = await loadAiSdk();
    const { bridge, engineRequests } = replayBridge();
    const { fetch, seen } = recordingFetch(bridge);
    const requests: unknown[] = [];
    const calls: unknown[] = [];
    const model = sdk.localModel({ id: "qwen3-1.7b", complete: bridge.complete }, requests, fetch);
    // A model on another endpoint gets the shim's 404, so the run is read only after the endpoints are checked.
    const outcome = await sdk
      .generateText({
        model,
        tools: { weather: weatherTool(sdk, calls) },
        stopWhen: sdk.isStepCount(5),
        prompt: "Weather in Lisbon?",
      })
      .then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
    expect(seen.filter((line) => line.includes("/responses"))).toEqual([]);
    expect(seen).toEqual([CHAT_COMPLETIONS, CHAT_COMPLETIONS]);
    if ("error" in outcome) throw outcome.error;
    const result = outcome.value;
    expect(calls).toEqual([{ city: "Lisbon", unit: "C" }]);
    expect(result.text).toBe("The weather in Lisbon is 21°C.");
    expect(result.steps).toHaveLength(2);
    // The scripted model's record of each request survives, for the examples that read it.
    expect(requests).toHaveLength(2);
    // The second engine request carries the tool's result the way Qwen3's template wraps it.
    expect(engineRequests[1]?.messages.at(-1)?.content).toMatch(/<tool_response name="weather">/);
  });

  it("streams through the same endpoint", async () => {
    const sdk = await loadAiSdk();
    const { bridge } = replayBridge();
    const { fetch, seen } = recordingFetch(bridge);
    const calls: unknown[] = [];
    const model = sdk.localModel({ id: "qwen3-1.7b", complete: bridge.complete }, [], fetch);
    const result = sdk.streamText({
      model,
      tools: { weather: weatherTool(sdk, calls) },
      stopWhen: sdk.isStepCount(5),
      prompt: "Weather in Lisbon?",
    });
    expect(await result.text).toBe("The weather in Lisbon is 21°C.");
    expect(seen).toEqual([CHAT_COMPLETIONS, CHAT_COMPLETIONS]);
    expect(calls).toEqual([{ city: "Lisbon", unit: "C" }]);
  });
});

/** What a listing did in a local run: the requests its model received, its checks and what it logged. */
interface ListingRun {
  readonly models: ChatRequest[];
  readonly checks: { ok: boolean; message: string }[];
  readonly logged: unknown[][];
  readonly error?: unknown;
}

/**
 * Bundles an example as the playground's build bundles it, with ai-sdk-check.ts in place of lib/check.ts, and runs
 * it against `bridge` as the frame's model.
 */
async function runListing(name: string, bridge: ChatBridge): Promise<ListingRun> {
  const example = join(repoRoot, HARNESS, "examples", `${name}.ts`);
  const file = join(work, `${name}.mjs`);
  const result = await build({
    ...buildOptions(repoRoot, HARNESS, harnessOf(HARNESS)),
    entryPoints: [example],
    outfile: file,
  });
  writeFileSync(file, result.outputFiles[0]?.text ?? "");
  const models: ChatRequest[] = [];
  const checks: { ok: boolean; message: string }[] = [];
  const logged: unknown[][] = [];
  const frame = globalThis as { __manualPlayground?: unknown };
  frame.__manualPlayground = {
    check: (ok: boolean, message: string) => checks.push({ ok, message }),
    model: {
      id: "qwen3-1.7b",
      complete: (request: ChatRequest, signal?: AbortSignal) => {
        models.push(request);
        return bridge.complete(request, signal);
      },
    },
  };
  const log = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logged.push(args);
  });
  try {
    await import(/* @vite-ignore */ pathToFileURL(file).href);
    return { models, checks, logged };
  } catch (error) {
    return { models, checks, logged, error };
  } finally {
    log.mockRestore();
    delete frame.__manualPlayground;
  }
}

/** A manual bridge over a stand-in engine that answers each request with `reply(request)`, keeping the requests. */
function scriptedBridge(reply: (request: EngineRequest) => string) {
  const engineRequests: EngineRequest[] = [];
  const bridge = manualBridge(
    async (request) => {
      engineRequests.push(request);
      return {
        choices: [{ message: { content: reply(request) }, finish_reason: "stop" }],
        usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 },
      };
    },
    { maxTokens: MAX_OUTPUT_TOKENS },
  );
  return { bridge, engineRequests };
}

describe("an AI SDK listing in a local run", () => {
  it("runs 02-tool-loop.ts to the model's answer, reporting the checks a real model fails instead of throwing", async () => {
    const { bridge } = replayBridge();
    const { models, checks, error } = await runListing("02-tool-loop", bridge);
    expect(error).toBeUndefined();
    // Three generateText runs: one step, then two loops of a tool call and an answer.
    expect(models).toHaveLength(5);
    expect(models.every((request) => request.tools?.[0]?.function.name === "weather")).toBe(true);
    expect(checks).toContainEqual({ ok: true, message: "two steps: tool call, then answer" });
    expect(checks).toContainEqual({ ok: true, message: "the tool result is sent back to the model" });
    // The scripted model's exact words are not the real model's, so that check fails, and the run goes on.
    expect(checks).toContainEqual({ ok: false, message: "the final step's text is the result" });
    expect(checks.at(-1)?.message).toBe("invalid input: the loop continues so the model can recover");
  });

  it("runs 04-prepare-step.ts to plain text when the last step offers no tools and the model writes an envelope", async () => {
    // T81d's real-model run: on the step with no tools, Qwen3 1.7B still wrote the protocol's answer envelope.
    const { bridge, engineRequests } = scriptedBridge((request) =>
      request.response_format
        ? '{"type":"tool_call","name":"search","arguments":{"q":"pi"}}'
        : '{"type":"answer","text":"Pi is about 3.14."}',
    );
    const { models, checks, error } = await runListing("04-prepare-step", bridge);
    expect(error).toBeUndefined();
    expect(models).toHaveLength(2);
    expect(models[1]?.tools ?? []).toEqual([]);
    expect(engineRequests[1]?.response_format).toBeUndefined();
    expect(checks).toContainEqual({ ok: true, message: "the loop finishes with the model's answer" });
    expect(checks.every((entry) => entry.ok)).toBe(true);
  });

  it("runs 09-triage-agent.ts to a typed record, with the triage schema in the envelope's answer branch", async () => {
    const triage = { category: "billing", action: "refunded", summary: "Refunded A-1 after a double charge." };
    const { bridge, engineRequests } = scriptedBridge((request) => {
      const last = request.messages.at(-1)?.content ?? "";
      if (last.includes('<tool_response name="issueRefund">'))
        return JSON.stringify({ type: "answer", output: triage });
      if (last.includes('<tool_response name="lookupOrder">')) {
        return JSON.stringify({
          type: "tool_call",
          name: "issueRefund",
          arguments: { orderId: "A-1", reason: "charged twice" },
        });
      }
      return JSON.stringify({ type: "tool_call", name: "lookupOrder", arguments: { orderId: "A-1" } });
    });
    const { models, checks, logged, error } = await runListing("09-triage-agent", bridge);
    expect(error).toBeUndefined();
    // @ai-sdk/openai 4.0.118 asks for the schema on every step of the agent, beside the tools.
    expect(models).toHaveLength(3);
    for (const request of models) {
      expect(request.tools?.map((tool) => tool.function.name).sort()).toEqual(["issueRefund", "lookupOrder"]);
      expect(request.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "triage" } });
    }
    const schema = JSON.parse(engineRequests[2]?.response_format?.schema ?? "{}") as {
      anyOf: { properties: Record<string, { properties?: Record<string, unknown> }> }[];
    };
    const answer = schema.anyOf.at(-1)?.properties;
    expect(answer?.output?.properties?.category).toEqual({
      type: "string",
      enum: ["billing", "shipping", "bug", "other"],
    });
    expect(answer?.text).toBeUndefined();
    expect(engineRequests[2]?.messages[0]?.content).toContain('"output": <a JSON object');
    expect(checks).toContainEqual({ ok: true, message: "the agent returns a typed triage record" });
    expect(checks).toContainEqual({ ok: true, message: "the final call asks for JSON" });
    expect(checks.every((entry) => entry.ok)).toBe(true);
    expect(logged.at(-1)).toEqual([triage.summary]);
  });
});
