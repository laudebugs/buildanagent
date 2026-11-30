// What the playground's summary says of a local run's loop (book plan BK25): how many tool calls the model made,
// whether the harness took them all as valid, and whether the loop ended on an answer. loopWatch() reads that from the
// requests and replies of the run's model calls, so a call the harness refused shows up as the refusal's text in the
// next request's tool result. The first tests make each harness produce that text itself: a scripted local model
// calls a tool with arguments the tool's schema refuses, or with good arguments to a tool that throws, and the test
// reads the result the SDK sent back. The five SDKs resolve from their own harnesses, bundled with the playground's
// build options as the frame runs them. Nothing leaves the process.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createModel } from "@buildanagent/gateway";
import { openaiChat } from "@buildanagent/gateway/openai-chat";
import { defineTool, run } from "@buildanagent/sdk";
import { Window } from "happy-dom";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// A relative import, as in local-model-engine.test.ts: `@buildanagent/gateway/testing` brings in a mock server.
import { markMockTransport } from "../../../packages/gateway/src/request-policy.js";
import type { ModelReport, PlaygroundRun } from "../src/playground/host.js";
import { loopWatch, refusedCallTexts } from "../src/playground/local-model/failures.js";
import { createLocalFetch } from "../src/playground/local-model/fetch-shim.js";
import { bridgeResultOf, idFactory } from "../src/playground/local-model/messages.js";
import type { BridgeResult, ChatRequest, JsonObject } from "../src/playground/local-model/types.js";
import type { FrameModel } from "../src/playground/shims/local-frame.js";
import { renderRun } from "../src/scripts/playground-dom.js";
import { importBundle } from "./local-listing.js";

const shims = fileURLToPath(new URL("../src/playground/shims/", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "manual-loop-validity-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
// Each harness's test bundles its SDK with esbuild first, which takes longer than Vitest's 5 s default.
const BUNDLE_TIMEOUT_MS = 60_000;

// No SDK may reach a network in these runs; a fetch would mean a model or telemetry call left the process.
let fetches: string[] = [];
beforeEach(() => {
  fetches = [];
  vi.stubGlobal("fetch", async (input: unknown) => {
    fetches.push(String(input));
    throw new Error("no request may leave the test");
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(fetches).toEqual([]);
});

type Call = { readonly name: string; readonly arguments: JsonObject };
/** One scripted reply: the tool calls it makes, or the answer it gives. */
type Step = readonly Call[] | string;

/**
 * A frame model that replies with `steps` in turn, through the bridges' own reply builder, and keeps every exchange.
 */
function scripted(steps: readonly Step[]) {
  const requests: ChatRequest[] = [];
  const results: BridgeResult[] = [];
  const nextId = idFactory("call_script_");
  const local: FrameModel = {
    id: "qwen3-1.7b",
    async complete(request) {
      requests.push(request);
      const step = steps[Math.min(requests.length - 1, steps.length - 1)] ?? "";
      const result =
        typeof step === "string"
          ? bridgeResultOf({ calls: [], content: step }, step, "stop", {}, nextId)
          : bridgeResultOf({ calls: step, content: null }, JSON.stringify(step), "stop", {}, nextId);
      results.push(result);
      return result;
    },
  };
  /** The run's exchanges read by loopWatch(), as host.ts reads them, for `harness`. */
  const summary = (harness: string) => {
    const watch = loopWatch(harness);
    requests.forEach((request, index) => {
      const result = results[index];
      if (result !== undefined) watch.observe(request, result);
    });
    return watch.summary();
  };
  /** The tool results the second request carried: what the SDK told the model of the first reply's calls. */
  const toolResults = () =>
    (requests[1]?.messages ?? []).flatMap((message) => (message.role === "tool" ? [message.content] : []));
  return { local, requests, results, summary, toolResults };
}

const ANSWER = "The weather in Lisbon is 21°C.";
// `city` must be a string, so a number fails every tool's schema; the second script's tool throws on good arguments.
const BAD_CALL: Step[] = [[{ name: "weather", arguments: { city: 5 } }], ANSWER];
const GOOD_CALL: Step[] = [[{ name: "weather", arguments: { city: "Lisbon" } }], ANSWER];
const TOOL_FAILURE = "the weather service is down";
// A call to a tool no harness here has.
const UNKNOWN_CALL: Step[] = [[{ name: "forecast", arguments: { city: "Lisbon" } }], ANSWER];

/** Whether `harness`'s refusal patterns mark `text` as a refused call. */
const refused = (harness: string, text: string) =>
  refusedCallTexts(harness)?.some((pattern) => pattern.test(text)) ?? false;

/** Our SDK's run over `local`, with a weather tool that throws when `fails`. */
async function runOurSdk(local: FrameModel, fails = false) {
  const transport = markMockTransport(
    createLocalFetch({
      bridge: { name: "script", complete: local.complete },
      baseURL: "http://local-model.invalid/v1",
    }),
  );
  const adapter = openaiChat({ apiKey: "local-model", baseURL: "http://local-model.invalid/v1", transport });
  const weather = defineTool({
    name: "weather",
    description: "Get the weather for a city",
    inputSchema: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
      additionalProperties: false,
    },
    async execute() {
      if (fails) throw new Error(TOOL_FAILURE);
      return { content: [{ type: "text", text: "21°C" }] };
    },
  });
  await run({
    model: createModel({ adapter, id: local.id }),
    system: "You report the weather.",
    tools: [weather],
    maxSteps: 4,
    input: "Weather?",
  }).result;
}

interface Zod {
  object(shape: Record<string, unknown>): unknown;
  string(): unknown;
}

interface AiSdk {
  localModel(local: FrameModel, requests: unknown[]): unknown;
  generateText(options: Record<string, unknown>): Promise<unknown>;
  isStepCount(n: number): unknown;
  tool(definition: Record<string, unknown>): unknown;
  z: Zod;
}

interface Agents {
  localAgentsModel(local: FrameModel): unknown;
  Agent: new (options: Record<string, unknown>) => unknown;
  Runner: new (options: Record<string, unknown>) => { run(agent: unknown, input: string): Promise<unknown> };
  tool(definition: Record<string, unknown>): unknown;
  z: Zod;
}

interface LangChain {
  localChatModel(local: FrameModel): unknown;
  createAgent(options: Record<string, unknown>): { invoke(input: unknown): Promise<unknown> };
  tool(fn: (input: never) => unknown, options: Record<string, unknown>): unknown;
  z: Zod;
}

interface Adk {
  LocalLlm: new (local: FrameModel) => unknown;
  LlmAgent: new (options: Record<string, unknown>) => unknown;
  FunctionTool: new (options: Record<string, unknown>) => unknown;
  InMemoryRunner: new (
    options: Record<string, unknown>,
  ) => {
    sessionService: { createSession(options: Record<string, unknown>): Promise<{ id: string }> };
    runAsync(options: Record<string, unknown>): AsyncIterable<unknown>;
  };
  z: Zod;
}

/**
 * A harness's local-model shim and the SDK parts these tests call, bundled from that harness as the frame runs them.
 */
function loader<T>(harness: string, shim: string, sdk: string) {
  let loaded: Promise<T> | undefined;
  return () =>
    (loaded ??= importBundle<T>(join(work, `${harness.replace("/", "-")}.mjs`), harness, {
      stdin: {
        contents: [`export * from ${JSON.stringify(join(shims, shim))};`, sdk, `export { z } from "zod";`].join("\n"),
        resolveDir: fileURLToPath(new URL(`../../../${harness}`, import.meta.url)),
        loader: "ts",
      },
    }));
}

const loadAiSdk = loader<AiSdk>(
  "verify/vercel-ai-sdk",
  "ai-sdk-local.ts",
  `export { generateText, isStepCount, tool } from "ai";`,
);
const loadAgents = loader<Agents>(
  "verify/openai-agents-sdk",
  "openai-agents-local.ts",
  `export { Agent, Runner, tool } from "@openai/agents";`,
);
const loadLangChain = loader<LangChain>(
  "verify/langchain",
  "langchain-local.ts",
  `export { createAgent, tool } from "langchain";`,
);
const loadAdk = loader<Adk>(
  "verify/google-adk",
  "google-adk-local.ts",
  `export { FunctionTool, InMemoryRunner, LlmAgent } from "@google/adk";`,
);

async function runAiSdk(local: FrameModel, fails = false) {
  const sdk = await loadAiSdk();
  const weather = sdk.tool({
    description: "Get the weather for a city",
    inputSchema: sdk.z.object({ city: sdk.z.string() }),
    execute: async () => {
      if (fails) throw new Error(TOOL_FAILURE);
      return "21°C";
    },
  });
  await sdk.generateText({
    model: sdk.localModel(local, []),
    tools: { weather },
    stopWhen: sdk.isStepCount(4),
    prompt: "Weather?",
  });
}

async function runAgents(local: FrameModel, fails = false) {
  const sdk = await loadAgents();
  const weather = sdk.tool({
    name: "weather",
    description: "Get the weather for a city",
    parameters: sdk.z.object({ city: sdk.z.string() }),
    execute: async () => {
      if (fails) throw new Error(TOOL_FAILURE);
      return "21°C";
    },
  });
  const agent = new sdk.Agent({ name: "Weather", model: sdk.localAgentsModel(local), tools: [weather] });
  await new sdk.Runner({ tracingDisabled: true }).run(agent, "Weather?");
}

async function runLangChain(local: FrameModel, fails = false) {
  const sdk = await loadLangChain();
  const weather = sdk.tool(
    async () => {
      if (fails) throw new Error(TOOL_FAILURE);
      return "21°C";
    },
    { name: "weather", description: "Get the weather for a city", schema: sdk.z.object({ city: sdk.z.string() }) },
  );
  await sdk
    .createAgent({ model: sdk.localChatModel(local), tools: [weather] })
    .invoke({ messages: [{ role: "user", content: "Weather?" }] });
}

async function runAdk(local: FrameModel, fails = false) {
  const sdk = await loadAdk();
  const weather = new sdk.FunctionTool({
    name: "weather",
    description: "Get the weather for a city",
    parameters: sdk.z.object({ city: sdk.z.string() }),
    execute: async () => {
      if (fails) throw new Error(TOOL_FAILURE);
      return "21°C";
    },
  });
  const agent = new sdk.LlmAgent({ name: "weather", model: new sdk.LocalLlm(local), tools: [weather] });
  const runner = new sdk.InMemoryRunner({ agent, appName: "test" });
  const session = await runner.sessionService.createSession({ appName: "test", userId: "u1" });
  for await (const _ of runner.runAsync({
    userId: "u1",
    sessionId: session.id,
    newMessage: { role: "user", parts: [{ text: "Weather?" }] },
  })) {
    // Only the requests the model received matter here.
  }
}

/** A refused call's result and a failing tool's result, as `harness`'s SDK sent each back to the model. */
async function rejectionAndFailure(harness: string, runHarness: (local: FrameModel, fails?: boolean) => Promise<void>) {
  const refused = scripted(BAD_CALL);
  await runHarness(refused.local);
  const failed = scripted(GOOD_CALL);
  await runHarness(failed.local, true);
  const [rejection = ""] = refused.toolResults();
  const [failure = ""] = failed.toolResults();
  return { rejection, failure, refused: refused.summary(harness), failed: failed.summary(harness) };
}

describe("each harness's text for a call whose arguments fail the tool's schema", {
  timeout: BUNDLE_TIMEOUT_MS,
}, () => {
  it("our SDK: 'Error: The arguments for tool … are invalid:', unlike a tool's own error", async () => {
    const texts = await rejectionAndFailure("packages/sdk", runOurSdk);
    expect(texts.rejection).toMatch(/^Error: The arguments for tool "weather" are invalid:\n- \/city: expected string/);
    expect(texts.failure).toMatch(new RegExp(`^Error: Tool "weather" failed: ${TOOL_FAILURE}\n`));
    expect(refused("packages/sdk", texts.rejection)).toBe(true);
    expect(refused("packages/sdk", texts.failure)).toBe(false);
    expect(texts.refused).toMatchObject({ calls: 2, toolCalls: 1, badCalls: 1, answered: true });
    expect(texts.failed).toMatchObject({ calls: 2, toolCalls: 1, badCalls: 0, answered: true });
  });

  it("the AI SDK: an AI_InvalidToolInputError, and a tool's own error reads as a plain Error", async () => {
    const texts = await rejectionAndFailure("verify/vercel-ai-sdk", runAiSdk);
    expect(texts.rejection).toMatch(/^\{"error":"AI_InvalidToolInputError: Invalid input for tool weather: /);
    expect(texts.failure).toBe(JSON.stringify({ error: `Error: ${TOOL_FAILURE}` }));
    expect(refused("verify/vercel-ai-sdk", texts.rejection)).toBe(true);
    expect(refused("verify/vercel-ai-sdk", texts.failure)).toBe(false);
    expect(texts.refused).toMatchObject({ toolCalls: 1, badCalls: 1, answered: true });
    expect(texts.failed).toMatchObject({ toolCalls: 1, badCalls: 0, answered: true });
  });

  it("LangChain: 'Error invoking tool … try again.', unlike a tool's own error", async () => {
    const texts = await rejectionAndFailure("verify/langchain", runLangChain);
    expect(texts.rejection).toMatch(/^Error invoking tool 'weather' with kwargs \{"city":5\} with error: /);
    expect(texts.rejection).toMatch(/Received tool input did not match expected schema/);
    expect(texts.failure).toBe(`Error: ${TOOL_FAILURE}\n Please fix your mistakes.`);
    expect(refused("verify/langchain", texts.rejection)).toBe(true);
    expect(refused("verify/langchain", texts.failure)).toBe(false);
    expect(texts.refused).toMatchObject({ toolCalls: 1, badCalls: 1, answered: true });
    expect(texts.failed).toMatchObject({ toolCalls: 1, badCalls: 0, answered: true });
  });

  it("OpenAI Agents: one text for a refused call and a failing tool alike, so no validity is claimed", async () => {
    const texts = await rejectionAndFailure("verify/openai-agents-sdk", runAgents);
    expect(texts.rejection).toBe("An error occurred while running the tool.");
    expect(texts.failure).toBe(texts.rejection);
    expect(refusedCallTexts("verify/openai-agents-sdk")).toBeUndefined();
    expect(texts.refused).toEqual({ calls: 2, toolCalls: 1, answered: true, lastAnswer: ANSWER });
  });

  it("Google ADK: 'Error in tool …:' for a refused call and a failing tool alike, so no validity", async () => {
    const texts = await rejectionAndFailure("verify/google-adk", runAdk);
    expect(texts.rejection).toMatch(/^\{"error":"Error in tool 'weather': /);
    expect(texts.failure).toBe(JSON.stringify({ error: `Error in tool 'weather': ${TOOL_FAILURE}` }));
    expect(refusedCallTexts("verify/google-adk")).toBeUndefined();
    expect(texts.refused).toEqual({ calls: 2, toolCalls: 1, answered: true, lastAnswer: ANSWER });
  });
});

/** The result `harness`'s SDK sent back for a call to a tool it does not have, and the run's summary. */
async function unknownTool(harness: string, runHarness: (local: FrameModel) => Promise<void>) {
  const script = scripted(UNKNOWN_CALL);
  await runHarness(script.local);
  const [result = ""] = script.toolResults();
  return { result, summary: script.summary(harness) };
}

describe("each harness's text for a call to a tool it does not have", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("our SDK: 'Error: There is no tool named …', counted as not valid", async () => {
    const { result, summary } = await unknownTool("packages/sdk", runOurSdk);
    expect(result).toMatch(/^Error: There is no tool named "forecast"\. The available tools are: weather\.\n/);
    expect(refused("packages/sdk", result)).toBe(true);
    expect(summary).toMatchObject({ calls: 2, toolCalls: 1, badCalls: 1, answered: true });
  });

  it("the AI SDK: an AI_NoSuchToolError, counted as not valid", async () => {
    const { result, summary } = await unknownTool("verify/vercel-ai-sdk", runAiSdk);
    expect(result).toBe(
      JSON.stringify({
        error: "AI_NoSuchToolError: Model tried to call unavailable tool 'forecast'. Available tools: weather.",
      }),
    );
    expect(refused("verify/vercel-ai-sdk", result)).toBe(true);
    expect(summary).toMatchObject({ calls: 2, toolCalls: 1, badCalls: 1, answered: true });
  });

  it("LangChain: 'Error: … is not a valid tool', counted as not valid", async () => {
    const { result, summary } = await unknownTool("verify/langchain", runLangChain);
    expect(result).toBe("Error: forecast is not a valid tool, try one of [weather].");
    expect(refused("verify/langchain", result)).toBe(true);
    expect(summary).toMatchObject({ calls: 2, toolCalls: 1, badCalls: 1, answered: true });
  });

  it("OpenAI Agents: no result reaches the model, because the run throws", async () => {
    const script = scripted(UNKNOWN_CALL);
    await expect(runAgents(script.local)).rejects.toThrow("Tool forecast not found in agent Weather.");
    expect(script.requests).toHaveLength(1);
  });

  it("Google ADK: an exact text, left uncounted because bad arguments give none", async () => {
    const { result, summary } = await unknownTool("verify/google-adk", runAdk);
    expect(result).toBe(JSON.stringify({ error: "Function forecast is not found in the toolsDict." }));
    expect(refusedCallTexts("verify/google-adk")).toBeUndefined();
    expect(summary).toEqual({ calls: 2, toolCalls: 1, answered: true, lastAnswer: ANSWER });
  });
});

describe("loopWatch()", () => {
  it("counts every tool call of a reply, and only the refused ones among the next request's results", async () => {
    // One reply makes two calls: one the schema refuses, one whose tool throws, which is no bad call.
    const both = scripted([
      [
        { name: "weather", arguments: { city: 5 } },
        { name: "weather", arguments: { city: "Lisbon" } },
      ],
      ANSWER,
    ]);
    await runOurSdk(both.local, true);
    const results = both.toolResults();
    expect(results).toHaveLength(2);
    expect(results[0]).toMatch(/^Error: The arguments for tool "weather" are invalid:/);
    expect(results[1]).toMatch(/^Error: Tool "weather" failed: /);
    expect(both.summary("packages/sdk")).toEqual({
      calls: 2,
      toolCalls: 2,
      badCalls: 1,
      answered: true,
      lastAnswer: ANSWER,
    });
  });

  it("counts a refusal once, though every later request carries it again", async () => {
    const twice = scripted([
      [{ name: "weather", arguments: { city: 5 } }],
      [{ name: "weather", arguments: { city: "Lisbon" } }],
      ANSWER,
    ]);
    await runOurSdk(twice.local);
    expect(twice.requests).toHaveLength(3);
    expect(twice.summary("packages/sdk")).toMatchObject({ calls: 3, toolCalls: 2, badCalls: 1, answered: true });
  });

  it("counts a refusal once when a program sends the same history twice", async () => {
    const script = scripted(BAD_CALL);
    await runOurSdk(script.local);
    const [first, second] = script.requests;
    const [call, answer] = script.results;
    expect(script.toolResults()).toHaveLength(1);
    if (first === undefined || second === undefined || call === undefined || answer === undefined) throw new Error();
    const watch = loopWatch("packages/sdk");
    watch.observe(first, call);
    watch.observe(second, answer);
    watch.observe(second, answer);
    expect(watch.summary()).toMatchObject({ calls: 3, toolCalls: 1, badCalls: 1, answered: true });
  });

  it("keeps a guessed answer an answer, and says why the loop stopped", async () => {
    const guessed = scripted([ANSWER]);
    await runOurSdk(guessed.local);
    expect(guessed.summary("packages/sdk")).toEqual({
      calls: 1,
      toolCalls: 0,
      answered: true,
      lastAnswer: ANSWER,
      stopped: "it answered without calling any tool, so its answer guesses what a tool would return",
    });
  });

  it("says a reply cut off at the output limit stopped the loop, though the loop ended on its text", () => {
    const nextId = idFactory("call_cut_");
    const request: ChatRequest = {
      model: "qwen3-1.7b",
      messages: [{ role: "user", content: "Weather?" }],
      tools: [{ type: "function", function: { name: "weather" } }],
    };
    const call = bridgeResultOf(
      { calls: [{ name: "weather", arguments: { city: "Lisbon" } }], content: null },
      "",
      "stop",
      {},
      nextId,
    );
    const cut = bridgeResultOf({ calls: [], content: "The weather in" }, "The weather in", "length", {}, nextId);
    const watch = loopWatch("packages/sdk");
    watch.observe(request, call);
    watch.observe(request, cut);
    expect(watch.summary()).toEqual({
      calls: 2,
      toolCalls: 1,
      answered: true,
      lastAnswer: "The weather in",
      stopped: "the reply reached its output limit before it ended",
    });
  });

  it("ends on a tool call, and claims no validity, when the model never saw the last call's result", async () => {
    const capped = scripted([[{ name: "weather", arguments: { city: "Lisbon" } }]]);
    await runOurSdk(capped.local);
    expect(capped.requests).toHaveLength(4);
    const summary = capped.summary("packages/sdk");
    expect(summary).toEqual({ calls: 4, toolCalls: 4, answered: false });
  });
});

describe("renderRun()'s sentence for a finished local run", () => {
  const window = new Window();
  const document = window.document as unknown as Document;

  const checks3 = [1, 2, 3].map((n) => ({ ok: true, message: `check ${n}` }));

  function summaryOf(model: Partial<ModelReport>, checks: PlaygroundRun["checks"] = [{ ok: true, message: "a" }]) {
    vi.stubGlobal("document", document);
    const target = document.createElement("div");
    const report: ModelReport = { label: "Qwen3 1.7B", calls: 3, toolCalls: 2, answered: true, ...model };
    renderRun(target, { status: "done", logs: [], checks, model: report });
    return target.querySelector(".playground__status")?.textContent;
  }

  it("says how many tool calls were valid when the harness gives a signal, and leaves validity out when not", () => {
    expect(summaryOf({ badCalls: 0 })).toBe(
      "Finished against Qwen3 1.7B on this device: 3 model calls, 2 tool calls, all valid, ending in an answer. " +
        "1 check held.",
    );
    expect(summaryOf({ badCalls: 1 })).toBe(
      "Finished against Qwen3 1.7B on this device: 3 model calls, 2 tool calls, 1 not valid, ending in an answer. " +
        "1 check held.",
    );
    expect(summaryOf({})).toBe(
      "Finished against Qwen3 1.7B on this device: 3 model calls, 2 tool calls, ending in an answer. 1 check held.",
    );
  });

  it("reads right for no tool call, one, and several, and for a loop that ends on a tool call", () => {
    expect(summaryOf({ calls: 1, toolCalls: 0 })).toBe(
      "Finished against Qwen3 1.7B on this device: 1 model call, no tool calls, ending in an answer. 1 check held.",
    );
    expect(summaryOf({ calls: 2, toolCalls: 1, badCalls: 0 })).toBe(
      "Finished against Qwen3 1.7B on this device: 2 model calls, 1 tool call, valid, ending in an answer. " +
        "1 check held.",
    );
    expect(summaryOf({ calls: 2, toolCalls: 1, badCalls: 1 })).toBe(
      "Finished against Qwen3 1.7B on this device: 2 model calls, 1 tool call, not valid, ending in an answer. " +
        "1 check held.",
    );
    expect(summaryOf({ calls: 5, toolCalls: 5, answered: false })).toBe(
      "Finished against Qwen3 1.7B on this device: 5 model calls, 5 tool calls, ending on a tool call. 1 check held.",
    );
  });

  it("names no ending for a run that stopped, which the report box explains", () => {
    const guessed = "it answered without calling any tool, so its answer guesses what a tool would return";
    expect(summaryOf({ label: "Qwen3 0.6B", calls: 1, toolCalls: 0, stopped: guessed }, checks3)).toBe(
      "Finished against Qwen3 0.6B on this device: 1 model call, no tool calls. 3 checks held.",
    );
    const cut = "the reply reached its output limit before it ended";
    expect(summaryOf({ calls: 2, toolCalls: 1, badCalls: 0, stopped: cut })).toBe(
      "Finished against Qwen3 1.7B on this device: 2 model calls, 1 tool call, valid. 1 check held.",
    );
  });

  it("keeps the checks' counts, script-only ones apart, in the second sentence", () => {
    const checks = [
      { ok: true, message: "a" },
      { ok: false, message: "b" },
      { ok: true, message: "c", skipped: true as const },
    ];
    expect(summaryOf({ badCalls: 0 }, checks)).toBe(
      "Finished against Qwen3 1.7B on this device: 3 model calls, 2 tool calls, all valid, ending in an answer. " +
        "1 check held, 1 not held, 1 script only.",
    );
  });

  it("keeps the old sentence for a run that never asked the model", () => {
    expect(summaryOf({ calls: 0, toolCalls: 0, answered: false })).toBe(
      "Finished against Qwen3 1.7B on this device, in 0 model calls: 1 check held.",
    );
  });
});
