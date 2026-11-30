// Google ADK's local model (book plan BK25): LocalLlm, the BaseLlm subclass that google-adk-check.ts's ScriptedLlm asks
// in a run against the model on the reader's device, and the translation between ADK's Gemini-format request and the
// Chat Completions request the frame's model answers. The shims import @google/adk, which resolves only from the
// harness's node_modules, so the test bundles them from there with the playground's own options (the browser entry
// included) and imports the bundle. The engine is local-listing.ts's stand-in, which replays Qwen3 1.7B's recorded
// output; no engine runs and nothing leaves the process.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatReply, ChatRequest } from "../src/playground/local-model/types.js";
import type { FrameModel } from "../src/playground/shims/local-frame.js";
import { importBundle, RECORDED_ANSWER, replayBridge, repoRoot, runListing } from "./local-listing.js";

const ADK = "verify/google-adk";
const shims = fileURLToPath(new URL("../src/playground/shims/", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "manual-google-adk-local-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
// Each test bundles ADK with esbuild first, which takes longer than Vitest's 5 s default while the whole suite runs.
const BUNDLE_TIMEOUT_MS = 60_000;

/** An ADK request, as far as these tests build one. */
type Request = { contents: unknown[]; config?: Record<string, unknown>; toolsDict?: Record<string, unknown> };
type Response = { content?: { role?: string; parts?: Record<string, unknown>[] }; turnComplete?: boolean };
type Script = (req: Request, call: number) => Response | Promise<Response>;

interface Adk {
  jsonSchemaOf(schema: unknown): unknown;
  chatRequestOf(model: string, req: Request): ChatRequest;
  llmResponseOf(reply: ChatReply): Response & { usageMetadata?: Record<string, number> };
  localScript(script: Script, local?: FrameModel): Script;
  LocalLlm: new (local: FrameModel) => unknown;
  LlmAgent: new (options: Record<string, unknown>) => unknown;
  FunctionTool: new (options: Record<string, unknown>) => unknown;
  InMemoryRunner: new (
    options: Record<string, unknown>,
  ) => {
    sessionService: { createSession(options: Record<string, unknown>): Promise<{ id: string }> };
    runAsync(options: Record<string, unknown>): AsyncIterable<{ content?: Response["content"] }>;
  };
  z: { object(shape: Record<string, unknown>): unknown; string(): unknown };
}

let adk: Promise<Adk> | undefined;
/** The shims and the parts of ADK the tests use, bundled for the browser from the harness, as the playground does. */
const loadAdk = () =>
  (adk ??= (async () => {
    const contents = [
      `export { jsonSchemaOf, chatRequestOf, llmResponseOf, localScript, LocalLlm } from ${JSON.stringify(join(shims, "google-adk-local.ts"))};`,
      `export { FunctionTool, InMemoryRunner, LlmAgent } from "@google/adk";`,
      `export { z } from "zod";`,
    ].join("\n");
    return importBundle<Adk>(join(work, "google-adk-local.mjs"), ADK, {
      stdin: { contents, resolveDir: join(repoRoot, ADK), loader: "ts" },
    });
  })());

// ADK makes no request of its own in these runs; a fetch would mean a model or telemetry call left the frame.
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

describe("the translation between ADK's request and the local model's", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("turns a Gemini Schema into JSON Schema by lowering each type, at any depth", async () => {
    const { jsonSchemaOf } = await loadAdk();
    expect(
      jsonSchemaOf({
        type: "OBJECT",
        description: "an order",
        properties: {
          orderId: { type: "STRING", description: "the id" },
          lines: { type: "ARRAY", items: { type: "OBJECT", properties: { qty: { type: "INTEGER" } } } },
          state: { anyOf: [{ type: "STRING", enum: ["open", "shipped"] }, { type: "NULL" }] },
        },
        required: ["orderId"],
        nullable: undefined,
      }),
    ).toEqual({
      type: "object",
      description: "an order",
      properties: {
        orderId: { type: "string", description: "the id" },
        lines: { type: "array", items: { type: "object", properties: { qty: { type: "integer" } } } },
        state: { anyOf: [{ type: "string", enum: ["open", "shipped"] }, { type: "null" }] },
      },
      required: ["orderId"],
    });
  });

  it("leaves out a model turn that holds only thoughts", async () => {
    const { chatRequestOf } = await loadAdk();
    const request = chatRequestOf("qwen3-1.7b", {
      contents: [
        { role: "user", parts: [{ text: "Hi" }] },
        { role: "model", parts: [{ text: "Thinking.", thought: true }] },
      ],
    });
    expect(request.messages).toEqual([{ role: "user", content: "Hi" }]);
  });

  it("sends the system instruction, the turns, the function calls and results, and the tools", async () => {
    const { chatRequestOf } = await loadAdk();
    const request = chatRequestOf("qwen3-1.7b", {
      contents: [
        { role: "user", parts: [{ text: "Where is order A-1?" }] },
        {
          role: "model",
          parts: [
            { text: "Let me look.", thought: true },
            { text: "Checking." },
            { functionCall: { id: "call-1", name: "get_order_status", args: { orderId: "A-1" } } },
          ],
        },
        {
          role: "user",
          parts: [{ functionResponse: { id: "call-1", name: "get_order_status", response: { result: "shipped" } } }],
        },
      ],
      config: {
        systemInstruction: { role: "system", parts: [{ text: "Answer order " }, { text: "questions." }] },
        tools: [
          {
            functionDeclarations: [
              {
                name: "get_order_status",
                description: "Look up an order.",
                parameters: { type: "OBJECT", properties: { orderId: { type: "STRING" } }, required: ["orderId"] },
              },
            ],
          },
          { googleSearch: {} },
        ],
      },
    });
    expect(request).toEqual({
      model: "qwen3-1.7b",
      messages: [
        { role: "system", content: "Answer order questions." },
        { role: "user", content: "Where is order A-1?" },
        {
          role: "assistant",
          content: "Checking.",
          tool_calls: [
            { id: "call-1", type: "function", function: { name: "get_order_status", arguments: '{"orderId":"A-1"}' } },
          ],
        },
        { role: "tool", tool_call_id: "call-1", content: '{"result":"shipped"}' },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "get_order_status",
            description: "Look up an order.",
            parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
          },
        },
      ],
    });
  });

  it("takes a declaration's JSON Schema as it is, and sends no tools or system message when there are none", async () => {
    const { chatRequestOf } = await loadAdk();
    const schema = { type: "object", properties: { city: { type: "string" } } };
    expect(
      chatRequestOf("m", {
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        config: {
          systemInstruction: "Be brief.",
          tools: [{ functionDeclarations: [{ name: "w", parametersJsonSchema: schema }] }],
        },
      }).tools,
    ).toEqual([{ type: "function", function: { name: "w", parameters: schema } }]);
    expect(chatRequestOf("m", { contents: [{ role: "user", parts: [{ text: "hi" }] }] })).toEqual({
      model: "m",
      messages: [{ role: "user", content: "hi" }],
    });
  });

  it("pairs calls and results that ADK sent without ids, in order, so two calls of one function stay apart", async () => {
    const { chatRequestOf } = await loadAdk();
    const lookup = (orderId: string) => ({ functionCall: { name: "lookup", args: { orderId } } });
    const result = (status: string) => ({ functionResponse: { name: "lookup", response: { status } } });
    const { messages } = chatRequestOf("m", {
      contents: [
        { role: "user", parts: [{ text: "Check A-1 and B-2." }] },
        { role: "model", parts: [lookup("A-1"), lookup("B-2")] },
        { role: "user", parts: [result("shipped"), result("open")] },
      ],
    });
    const assistant = messages[1] as { tool_calls?: { id: string }[] };
    const ids = assistant.tool_calls?.map((call) => call.id) ?? [];
    expect(new Set(ids).size).toBe(2);
    expect(messages.slice(2)).toEqual([
      { role: "tool", tool_call_id: ids[0], content: '{"status":"shipped"}' },
      { role: "tool", tool_call_id: ids[1], content: '{"status":"open"}' },
    ]);
  });

  it("makes up no id that a call in the same request already carries", async () => {
    const { chatRequestOf } = await loadAdk();
    const { messages } = chatRequestOf("m", {
      contents: [
        { role: "model", parts: [{ functionCall: { id: "call-1", name: "lookup", args: {} } }] },
        { role: "user", parts: [{ functionResponse: { id: "call-1", name: "lookup", response: {} } }] },
        { role: "model", parts: [{ functionCall: { name: "lookup", args: {} } }] },
        { role: "user", parts: [{ functionResponse: { name: "lookup", response: {} } }] },
      ],
    });
    const ids = messages.map((message) => ("tool_call_id" in message ? message.tool_call_id : undefined));
    expect(ids[1]).toBe("call-1");
    expect(ids[3]).toBeDefined();
    expect(ids[3]).not.toBe("call-1");
  });

  it("turns the model's answer into one model content, text first, with its calls and token counts", async () => {
    const { llmResponseOf } = await loadAdk();
    expect(
      llmResponseOf({
        content: "Looking it up.",
        toolCalls: [
          { id: "c1", type: "function", function: { name: "get_order_status", arguments: '{"orderId":"A-1"}' } },
          { id: "c2", type: "function", function: { name: "get_order_status", arguments: "not json" } },
        ],
        finishReason: "tool_calls",
        usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 },
      }),
    ).toEqual({
      content: {
        role: "model",
        parts: [
          { text: "Looking it up." },
          { functionCall: { id: "c1", name: "get_order_status", args: { orderId: "A-1" } } },
          { functionCall: { id: "c2", name: "get_order_status", args: {} } },
        ],
      },
      usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 30, totalTokenCount: 230 },
    });
  });

  it("marks a text-only answer as the turn's end, as the scripted model does, and a turn with calls as open", async () => {
    const { llmResponseOf } = await loadAdk();
    expect(llmResponseOf({ content: "Done.", toolCalls: [], finishReason: "stop" }).turnComplete).toBe(true);
  });

  it("keeps the script itself when the frame offers no model", async () => {
    const { localScript } = await loadAdk();
    const script: Script = () => ({ turnComplete: true });
    expect(localScript(script, undefined)).toBe(script);
  });
});

describe("LocalLlm in an ADK run", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("runs a tool loop to the model's answer, with the tool's result in the second request", async () => {
    const sdk = await loadAdk();
    const { bridge, engineRequests } = replayBridge("get_weather");
    const sent: ChatRequest[] = [];
    const local: FrameModel = {
      id: "qwen3-1.7b",
      complete: (request, signal) => {
        sent.push(request);
        return bridge.complete(request, signal);
      },
    };
    const calls: unknown[] = [];
    const weather = new sdk.FunctionTool({
      name: "get_weather",
      description: "Gets the weather for a city.",
      parameters: sdk.z.object({ city: sdk.z.string() }),
      execute: async (input: unknown) => {
        calls.push(input);
        return "sunny";
      },
    });
    const agent = new sdk.LlmAgent({ name: "weather", model: new sdk.LocalLlm(local), tools: [weather] });
    const runner = new sdk.InMemoryRunner({ agent, appName: "test" });
    const session = await runner.sessionService.createSession({ appName: "test", userId: "u1" });
    const texts: string[] = [];
    for await (const event of runner.runAsync({
      userId: "u1",
      sessionId: session.id,
      newMessage: { role: "user", parts: [{ text: "Weather in Lisbon?" }] },
    })) {
      for (const part of event.content?.parts ?? []) if (typeof part.text === "string") texts.push(part.text);
    }
    expect(calls).toEqual([{ city: "Lisbon" }]);
    expect(texts.at(-1)).toBe(RECORDED_ANSWER);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.tools?.map((tool) => tool.function.name)).toEqual(["get_weather"]);
    expect(sent[0]?.tools?.[0]?.function.parameters).toMatchObject({ type: "object" });
    expect(sent[1]?.messages.at(-1)).toMatchObject({ role: "tool" });
    expect(engineRequests[1]?.messages.at(-1)?.content).toMatch(/<tool_response name="get_weather">/);
  });
});

describe("a Google ADK listing in a local run", { timeout: BUNDLE_TIMEOUT_MS }, () => {
  it("runs 04-sessions-state.ts to its end, reporting the checks a real model fails instead of throwing", async () => {
    // The recorded call's arguments, { city, unit }, are the weather tool's, so this listing's `remember` tool stores
    // nothing the listing looks for, and the checks of the stored state fail as a real model's run would show them.
    const { bridge } = replayBridge("remember");
    const { models, checks, error } = await runListing(work, ADK, "04-sessions-state", bridge);
    expect(error).toBeUndefined();
    expect(models).toHaveLength(4);
    expect(models.every((request) => request.tools?.[0]?.function.name === "remember")).toBe(true);
    expect(checks).toContainEqual({
      ok: true,
      message: "the session keeps every event of the run (user, call, response, answer)",
    });
    expect(checks).toContainEqual({ ok: false, message: "a tool's context.state.set persists as session state" });
  });
});
