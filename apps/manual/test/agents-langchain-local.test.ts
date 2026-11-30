// The OpenAI Agents SDK's and LangChain's local models (book plan BK25): the models that openai-agents-testing.ts and
// langchain-check.ts hand an example in a run against the model on the reader's device. The code under test imports
// packages that resolve only from each harness's node_modules, so each test bundles it with esbuild from there, as the
// playground's build does, and imports the bundle. The engine is a stand-in that replays Qwen3 1.7B's recorded output
// on the weather tool loop (recorded-tool-loop.ts) through the manual JSON bridge; no engine runs and nothing leaves
// the process.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, describe, expect, it, vi } from "vitest";
import { buildOptions, harnessOf } from "../src/playground/bundle.js";
import { MAX_OUTPUT_TOKENS } from "../src/playground/local-model/engine-service.js";
import { createLocalFetch, type LocalFetch } from "../src/playground/local-model/fetch-shim.js";
import { manualBridge } from "../src/playground/local-model/manual-bridge.js";
import type { BridgeResult, ChatRequest, EngineRequest } from "../src/playground/local-model/types.js";
import { LOCAL_BASE_URL } from "../src/playground/shims/local-frame.js";
import { recordedToolLoop } from "./recorded-tool-loop.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const shims = fileURLToPath(new URL("../src/playground/shims/", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "manual-agents-langchain-local-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const AGENTS = "verify/openai-agents-sdk";
const LANGCHAIN = "verify/langchain";
const CHAT_COMPLETIONS = `POST ${LOCAL_BASE_URL}/chat/completions`;
// Each test bundles an SDK with esbuild first, which takes longer than Vitest's 5 s default while the whole suite runs.
const BUNDLE_TIMEOUT_MS = 60_000;

type Local = { id: string; complete(request: ChatRequest, signal?: AbortSignal): Promise<BridgeResult> };

const RECORDED = recordedToolLoop();
/** The recorded answer's text, "The weather in Lisbon is 21°C.", which no listing's scripted answer matches. */
const RECORDED_ANSWER = (JSON.parse(RECORDED.answer.slice(RECORDED.answer.indexOf("{"))) as { text: string }).text;

/**
 * The manual bridge over a stand-in engine that replays the recorded output: the tool call until a tool's result is
 * in the conversation, then the answer. The recording calls our SDK's `weather` tool, so the call is renamed to the
 * tool these listings offer; its arguments, `{ city: "Lisbon", unit: "C" }`, are the model's own. It keeps each
 * request the engine received.
 */
function replayBridge() {
  const call = RECORDED.call.replace('"name": "weather"', '"name": "get_weather"');
  if (call === RECORDED.call) throw new Error("the recorded tool call no longer names the weather tool");
  const engineRequests: EngineRequest[] = [];
  const bridge = manualBridge(
    async (request) => {
      engineRequests.push(request);
      const last = request.messages.at(-1)?.content ?? "";
      const content = last.includes("<tool_response") ? RECORDED.answer : call;
      return {
        choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 },
      };
    },
    { maxTokens: MAX_OUTPUT_TOKENS },
  );
  return { bridge, engineRequests };
}

/** A `fetch` that records each request's method and URL, then hands it to the local fetch shim over `bridge`. */
function recordingFetch(bridge: { complete: Local["complete"] }) {
  const seen: string[] = [];
  const shim = createLocalFetch({ bridge: { name: "test", complete: bridge.complete }, baseURL: LOCAL_BASE_URL });
  const fetch: LocalFetch = async (input, init) => {
    const request = input instanceof Request && init === undefined ? input : new Request(input, init);
    seen.push(`${request.method} ${request.url}`);
    return shim(request);
  };
  return { fetch, seen };
}

/** Bundles `contents` from `harness`'s node_modules, as the playground's build does, and imports the result. */
async function loadBundle<T>(harness: string, name: string, contents: string): Promise<T> {
  const result = await build({
    stdin: { contents, resolveDir: join(repoRoot, harness), loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "es2022",
    logLevel: "silent",
    nodePaths: [join(repoRoot, harness, "node_modules")],
  });
  const file = join(work, `${name}.mjs`);
  writeFileSync(file, result.outputFiles[0]?.text ?? "");
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as T;
}

interface Agents {
  localAgentsModel(local: Local, fetch: LocalFetch): unknown;
  Agent: new (options: Record<string, unknown>) => unknown;
  Runner: new (
    options: Record<string, unknown>,
  ) => { run(agent: unknown, input: string): Promise<{ finalOutput?: string }> };
  tool(definition: Record<string, unknown>): unknown;
  z: { object(shape: Record<string, unknown>): unknown; string(): unknown };
}

let agents: Promise<Agents> | undefined;
const loadAgents = () =>
  (agents ??= loadBundle<Agents>(
    AGENTS,
    "agents-local",
    [
      `export { localAgentsModel } from ${JSON.stringify(join(shims, "openai-agents-local.ts"))};`,
      `export { Agent, Runner, tool } from "@openai/agents";`,
      `export { z } from "zod";`,
    ].join("\n"),
  ));

interface LangChain {
  localChatModel(
    local: Local,
    fetch: LocalFetch,
  ): { _generate(messages: unknown[], options: object): Promise<unknown> };
  createAgent(options: Record<string, unknown>): {
    invoke(input: unknown): Promise<{ messages: { content: unknown }[] }>;
  };
  tool(fn: (input: never) => unknown, options: Record<string, unknown>): unknown;
  z: { object(shape: Record<string, unknown>): unknown; string(): unknown };
}

let langchain: Promise<LangChain> | undefined;
const loadLangChain = () =>
  (langchain ??= loadBundle<LangChain>(
    LANGCHAIN,
    "langchain-local",
    [
      `export { localChatModel } from ${JSON.stringify(join(shims, "langchain-local.ts"))};`,
      `export { createAgent, tool } from "langchain";`,
      `export { z } from "zod";`,
    ].join("\n"),
  ));

describe("the OpenAI Agents SDK's local model", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("sends every call as POST {baseURL}/chat/completions, never /responses, and reads the tool call and answer", async () => {
    const sdk = await loadAgents();
    const { bridge, engineRequests } = replayBridge();
    const { fetch, seen } = recordingFetch(bridge);
    const calls: unknown[] = [];
    const weather = sdk.tool({
      name: "get_weather",
      description: "Gets the weather for a city.",
      parameters: sdk.z.object({ city: sdk.z.string() }),
      execute: async (input: unknown) => {
        calls.push(input);
        return "sunny";
      },
    });
    const model = sdk.localAgentsModel({ id: "qwen3-1.7b", complete: bridge.complete }, fetch);
    const agent = new sdk.Agent({ name: "Weather", model, tools: [weather] });
    const outcome = await new sdk.Runner({ tracingDisabled: true }).run(agent, "Weather in Lisbon?").then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    // A model on another endpoint gets the shim's 404, so the run is read only after the endpoints are checked.
    expect(seen.filter((line) => line.includes("/responses"))).toEqual([]);
    expect(seen).toEqual([CHAT_COMPLETIONS, CHAT_COMPLETIONS]);
    if ("error" in outcome) throw outcome.error;
    expect(calls).toEqual([{ city: "Lisbon" }]);
    expect(outcome.value.finalOutput).toBe(RECORDED_ANSWER);
    expect(engineRequests[1]?.messages.at(-1)?.content).toMatch(/<tool_response name="get_weather">/);
  });
});

describe("LangChain's local model", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("sends every call as POST {baseURL}/chat/completions, never /responses, and reads the tool call and answer", async () => {
    const sdk = await loadLangChain();
    const { bridge, engineRequests } = replayBridge();
    const { fetch, seen } = recordingFetch(bridge);
    const calls: unknown[] = [];
    const weather = sdk.tool(
      async (input: unknown) => {
        calls.push(input);
        return "Lisbon: 21C";
      },
      {
        name: "get_weather",
        description: "Get the weather for a city",
        schema: sdk.z.object({ city: sdk.z.string() }),
      },
    );
    const model = sdk.localChatModel({ id: "qwen3-1.7b", complete: bridge.complete }, fetch);
    const result = await sdk
      .createAgent({ model, tools: [weather] })
      .invoke({ messages: [{ role: "user", content: "Weather in Lisbon?" }] })
      .then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
    expect(seen.filter((line) => line.includes("/responses"))).toEqual([]);
    expect(seen).toEqual([CHAT_COMPLETIONS, CHAT_COMPLETIONS]);
    if ("error" in result) throw result.error;
    expect(calls).toEqual([{ city: "Lisbon" }]);
    expect(result.value.messages.at(-1)?.content).toBe(RECORDED_ANSWER);
    expect(engineRequests[1]?.messages.at(-1)?.content).toMatch(/<tool_response name="get_weather">/);
  });
});

/** What a listing did in a local run: the requests its model received, its checks and what it logged. */
interface ListingRun {
  readonly models: ChatRequest[];
  readonly checks: { ok: boolean; message: string }[];
  readonly error?: unknown;
}

/**
 * Bundles an example as the playground's build bundles it, with the harness's stand-ins in place of its lib/check and
 * its testing module, and runs it against `bridge` as the frame's model.
 */
async function runListing(harness: string, name: string, bridge: { complete: Local["complete"] }): Promise<ListingRun> {
  const file = join(work, `${harness.replace("/", "-")}-${name}.mjs`);
  const result = await build({
    ...buildOptions(repoRoot, harness, harnessOf(harness)),
    entryPoints: [join(repoRoot, harness, "examples", `${name}.ts`)],
    outfile: file,
  });
  writeFileSync(file, result.outputFiles[0]?.text ?? "");
  const models: ChatRequest[] = [];
  const checks: { ok: boolean; message: string }[] = [];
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
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import(/* @vite-ignore */ pathToFileURL(file).href);
    return { models, checks };
  } catch (error) {
    return { models, checks, error };
  } finally {
    log.mockRestore();
    delete frame.__manualPlayground;
  }
}

describe("an OpenAI Agents listing in a local run", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("runs 02-function-tool.ts to the model's answer, reporting the checks a real model fails instead of throwing", async () => {
    const { bridge } = replayBridge();
    const { models, checks, error } = await runListing(AGENTS, "02-function-tool", bridge);
    expect(error).toBeUndefined();
    expect(models).toHaveLength(2);
    expect(models.every((request) => request.tools?.[0]?.function.name === "get_weather")).toBe(true);
    // The example's checks of the model's calls read the recorded calls of the SDK's ScriptedModel.
    expect(checks).toContainEqual({ ok: true, message: "execute() received the parsed arguments" });
    expect(checks).toContainEqual({ ok: true, message: "the tool is offered to the model" });
    expect(checks).toContainEqual({ ok: true, message: "the second request carries the tool result" });
    // The model's answer is its own, not the script's, so the check of the scripted words is reported as failing.
    expect(checks).toContainEqual({ ok: false, message: "the final answer follows the tool result" });
  });
});

describe("a LangChain listing in a local run", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("runs 02-tool-loop.ts to the model's answer, reporting the checks a real model fails instead of throwing", async () => {
    const { bridge } = replayBridge();
    const { models, checks, error } = await runListing(LANGCHAIN, "02-tool-loop", bridge);
    expect(error).toBeUndefined();
    expect(models).toHaveLength(2);
    expect(models.every((request) => request.tools?.[0]?.function.name === "get_weather")).toBe(true);
    expect(checks).toContainEqual({ ok: true, message: "the tool gets parsed input with defaults" });
    expect(checks).toContainEqual({ ok: true, message: "human, tool call, tool result, answer" });
    expect(checks).toContainEqual({ ok: true, message: "the tool result reaches the next model call" });
    expect(checks).toContainEqual({ ok: false, message: "the loop ends on the model's answer" });
  });
});
