// The OpenAI Agents SDK's and LangChain's local models (book plan BK25): the models that openai-agents-testing.ts and
// langchain-check.ts hand an example in a run against the model on the reader's device. The code under test imports
// packages that resolve only from each harness's node_modules, so each test bundles it with esbuild from there, as the
// playground's build does, and imports the bundle. The engine is local-listing.ts's stand-in, which replays Qwen3
// 1.7B's recorded output on the weather tool loop through the manual JSON bridge; no engine runs and nothing leaves
// the process.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createLocalFetch, type LocalFetch } from "../src/playground/local-model/fetch-shim.js";
import { type FrameModel, LOCAL_BASE_URL } from "../src/playground/shims/local-frame.js";
import { importBundle, RECORDED_ANSWER, replayBridge, repoRoot, runListing } from "./local-listing.js";

const shims = fileURLToPath(new URL("../src/playground/shims/", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "manual-agents-langchain-local-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const AGENTS = "verify/openai-agents-sdk";
const LANGCHAIN = "verify/langchain";
const CHAT_COMPLETIONS = `POST ${LOCAL_BASE_URL}/chat/completions`;
// Each test bundles an SDK with esbuild first, which takes longer than Vitest's 5 s default while the whole suite runs.
const BUNDLE_TIMEOUT_MS = 60_000;

/** A `fetch` that records each request's method and URL, then hands it to the local fetch shim over `bridge`. */
function recordingFetch(bridge: { complete: FrameModel["complete"] }) {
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
  localAgentsModel(local: FrameModel, fetch: LocalFetch): unknown;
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
    local: FrameModel,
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

describe("an OpenAI Agents listing in a local run", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("runs 02-function-tool.ts to the model's answer, reporting the checks a real model fails instead of throwing", async () => {
    const { bridge } = replayBridge();
    const { models, checks, error } = await runListing(work, AGENTS, "02-function-tool", bridge);
    expect(error).toBeUndefined();
    expect(models).toHaveLength(2);
    expect(models.every((request) => request.tools?.[0]?.function.name === "get_weather")).toBe(true);
    // The example's checks of the model's calls read the recorded calls of the SDK's ScriptedModel.
    expect(checks).toContainEqual({ ok: true, message: "execute() received the parsed arguments" });
    expect(checks).toContainEqual({ ok: true, message: "the tool is offered to the model" });
    expect(checks).toContainEqual({ ok: true, message: "the second request carries the tool result" });
    // The model's answer is its own, not the script's: the check that it ends with an answer holds, and the check of the
    // scripted words is skipped, not judged.
    expect(checks).toContainEqual({ ok: true, message: "the loop ends with a non-empty final answer" });
    expect(checks).toContainEqual({
      ok: true,
      message: "the final answer is the script's exact text",
      skipped: true,
    });
  });
});

describe("a LangChain listing in a local run", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("runs 02-tool-loop.ts to the model's answer, reporting the checks a real model fails instead of throwing", async () => {
    const { bridge } = replayBridge();
    const { models, checks, error } = await runListing(work, LANGCHAIN, "02-tool-loop", bridge);
    expect(error).toBeUndefined();
    expect(models).toHaveLength(2);
    expect(models.every((request) => request.tools?.[0]?.function.name === "get_weather")).toBe(true);
    // The checks that name no scripted word hold on the recorded run.
    expect(checks).toContainEqual({ ok: true, message: "the tool gets parsed input with defaults" });
    expect(checks).toContainEqual({
      ok: true,
      message: "the loop runs a tool call, a tool result and ends on the model's answer",
    });
    expect(checks).toContainEqual({ ok: true, message: "the tool result reaches the next model call" });
    expect(checks).toContainEqual({ ok: true, message: "the loop ends on the model's answer" });
    // Every check of the script's exact exchange is skipped, whatever the model said.
    expect(checks).toContainEqual({ ok: true, message: "human, tool call, tool result, answer", skipped: true });
    expect(checks).toContainEqual({ ok: true, message: "the final answer is the script's exact text", skipped: true });
  });
});

describe("a check marked script-only in a local run of each harness's stand-in", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  type Reported = [ok: boolean, message: string, skipped?: boolean];
  const frame = globalThis as { __manualPlayground?: unknown };
  afterEach(() => {
    vi.restoreAllMocks();
    delete frame.__manualPlayground;
  });

  /**
   * Bundles the module an example imports its checks from, with the harness's stand-in in its place, and runs one
   * marked check that fails and one unmarked check that fails, against a frame that offers a model no call may reach.
   */
  async function runMarked(harness: string, name: string) {
    const reported: Reported[] = [];
    const logged: string[] = [];
    frame.__manualPlayground = {
      check: (...args: Reported) => reported.push(args),
      model: { id: "qwen3-1.7b", complete: () => Promise.reject(new Error("no model call expected")) },
    };
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logged.push(String(line));
    });
    const stdin = {
      contents: 'export { check } from "./lib/check.ts";',
      resolveDir: join(repoRoot, harness, "examples"),
      loader: "ts" as const,
    };
    const { check } = await importBundle<{ check(cond: unknown, msg: string, mark?: { script: boolean }): void }>(
      join(work, `${name}-marked.mjs`),
      harness,
      { stdin },
    );
    expect(() => check(false, "the script's exact reply", { script: true })).not.toThrow();
    expect(() => check(false, "the model offered the tool")).not.toThrow();
    return { reported, logged };
  }

  it.each([
    ["OpenAI Agents", AGENTS, "agents"],
    ["LangChain", LANGCHAIN, "langchain"],
  ])(
    "skips it in %s without judging its condition, and still judges an unmarked check",
    async (_name, harness, key) => {
      const { reported, logged } = await runMarked(harness, key);
      expect(reported).toEqual([
        [true, "the script's exact reply", true],
        [false, "the model offered the tool"],
      ]);
      expect(logged).toEqual([
        "ok - the script's exact reply # SKIP script only",
        "not ok - the model offered the tool",
      ]);
    },
  );
});
