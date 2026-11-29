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
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { buildOptions, harnessOf } from "../src/playground/bundle.js";
import { MAX_OUTPUT_TOKENS } from "../src/playground/local-model/engine-service.js";
import { createLocalFetch, type LocalFetch } from "../src/playground/local-model/fetch-shim.js";
import { manualBridge } from "../src/playground/local-model/manual-bridge.js";
import type { BridgeResult, ChatRequest, EngineRequest } from "../src/playground/local-model/types.js";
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

describe("an AI SDK listing in a local run", () => {
  const frame = globalThis as { __manualPlayground?: unknown };
  afterEach(() => {
    delete frame.__manualPlayground;
  });

  it("runs 02-tool-loop.ts to the model's answer, reporting the checks a real model fails instead of throwing", async () => {
    // The example bundled as the playground's build bundles it, with ai-sdk-check.ts in place of lib/check.ts.
    const example = join(repoRoot, HARNESS, "examples", "02-tool-loop.ts");
    const result = await build({
      ...buildOptions(repoRoot, HARNESS, harnessOf(HARNESS)),
      entryPoints: [example],
      outfile: join(work, "02-tool-loop.mjs"),
    });
    const file = join(work, "02-tool-loop.mjs");
    writeFileSync(file, result.outputFiles[0]?.text ?? "");

    const { bridge } = replayBridge();
    const models: ChatRequest[] = [];
    const checks: { ok: boolean; message: string }[] = [];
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
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await import(/* @vite-ignore */ pathToFileURL(file).href);
    } finally {
      log.mockRestore();
    }
    // Three generateText runs: one step, then two loops of a tool call and an answer.
    expect(models).toHaveLength(5);
    expect(models.every((request) => request.tools?.[0]?.function.name === "weather")).toBe(true);
    expect(checks).toContainEqual({ ok: true, message: "two steps: tool call, then answer" });
    expect(checks).toContainEqual({ ok: true, message: "the tool result is sent back to the model" });
    // The scripted model's exact words are not the real model's, so that check fails, and the run goes on.
    expect(checks).toContainEqual({ ok: false, message: "the final step's text is the result" });
    expect(checks.at(-1)?.message).toBe("invalid input: the loop continues so the model can recover");
  });
});
