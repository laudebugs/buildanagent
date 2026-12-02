// The local model's fetch shim and bridges (src/playground/local-model/), and the T81a spike's run classifier and
// Transformers.js parser (spikes/tool-calling/). Every model output here is a hand-written string; no engine runs and
// nothing leaves the process.
import { createModel } from "@buildanagent/gateway";
import { openaiChat } from "@buildanagent/gateway/openai-chat";
import { describe, expect, it } from "vitest";
// From the gateway's source, because its `testing` entry also exports the Node mock server, whose types need Node's
// fetch, not the DOM's that this app's tsconfig checks against.
import { markMockTransport } from "../../../packages/gateway/src/request-policy.js";
import { classifyRun, type RunObservation } from "../spikes/tool-calling/classify.js";
import type { LoopRecord } from "../spikes/tool-calling/protocol.js";
import { parseTaggedCalls, templateMessages } from "../spikes/tool-calling/transformers-bridge.js";
import { chunksOf, createLocalFetch } from "../src/playground/local-model/fetch-shim.js";
import {
  envelopeSchema,
  manualBridge,
  manualMessages,
  parseManualReply,
} from "../src/playground/local-model/manual-bridge.js";
import { splitReasoning } from "../src/playground/local-model/reasoning.js";
import type {
  BridgeResult,
  ChatBridge,
  ChatRequest,
  ChatResponseFormat,
  ChatTool,
  EngineRequest,
  EngineResponse,
} from "../src/playground/local-model/types.js";
import { engineMessagesOf, webllmToolsBridge } from "../src/playground/local-model/webllm-tools-bridge.js";

const BASE = "http://local-model.invalid/v1";
const ENDPOINT = `${BASE}/chat/completions`;

const weather: ChatTool = {
  type: "function",
  function: {
    name: "weather",
    description: "Get the weather for a city",
    parameters: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    },
  },
};

/** A bridge that answers every request with `result` and keeps the requests it received. */
function fixedBridge(result: BridgeResult): ChatBridge & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    name: "fixed",
    requests,
    async complete(request) {
      requests.push(request);
      return result;
    },
  };
}

const toolCallResult: BridgeResult = {
  reply: {
    content: null,
    toolCalls: [{ id: "call_1", type: "function", function: { name: "weather", arguments: '{"city":"Lisbon"}' } }],
    finishReason: "tool_calls",
    usage: { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 },
  },
  diagnostics: { raw: '{"type":"tool_call","name":"weather","arguments":{"city":"Lisbon"}}' },
};

/** An engine that answers with `content` and keeps the requests it received. */
function fakeEngine(content: string, finish = "stop") {
  const requests: EngineRequest[] = [];
  const call = async (request: EngineRequest): Promise<EngineResponse> => {
    requests.push(request);
    return {
      choices: [{ message: { content }, finish_reason: finish }],
      usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
    };
  };
  return { call, requests };
}

const post = (body: unknown) =>
  new Request(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** The `data:` payloads of a server-sent event stream. */
const events = (text: string) =>
  text
    .split("\n\n")
    .filter((block) => block.startsWith("data: "))
    .map((block) => block.slice("data: ".length));

describe("the fetch shim", () => {
  it("answers only POST to {baseURL}/chat/completions", async () => {
    const fetch = createLocalFetch({ bridge: fixedBridge(toolCallResult), baseURL: `${BASE}/` });
    expect((await fetch(`${BASE}/models`)).status).toBe(404);
    expect((await fetch(ENDPOINT)).status).toBe(404);
    expect((await fetch(post({ messages: [] }))).status).toBe(200);
  });

  it("refuses a body that is not a chat completion request with 400", async () => {
    const fetch = createLocalFetch({ bridge: fixedBridge(toolCallResult), baseURL: BASE });
    const response = await fetch(new Request(ENDPOINT, { method: "POST", body: "not json" }));
    expect(response.status).toBe(400);
    expect((await fetch(post({ model: "m" }))).status).toBe(400);
  });

  it("streams a tool call as OpenAI chunks, with usage when asked, then [DONE]", async () => {
    const fetch = createLocalFetch({ bridge: fixedBridge(toolCallResult), baseURL: BASE });
    const response = await fetch(
      post({
        model: "m",
        messages: [{ role: "user", content: "hi" }],
        stream: true,
        stream_options: { include_usage: true },
      }),
    );
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const payloads = events(await response.text());
    expect(payloads.at(-1)).toBe("[DONE]");
    const [first, second, usage] = payloads.slice(0, -1).map((data) => JSON.parse(data));
    expect(first.object).toBe("chat.completion.chunk");
    expect(first.choices[0].delta.tool_calls).toEqual([
      { index: 0, id: "call_1", type: "function", function: { name: "weather", arguments: '{"city":"Lisbon"}' } },
    ]);
    expect(second.choices[0].finish_reason).toBe("tool_calls");
    expect(usage.choices).toEqual([]);
    expect(usage.usage.total_tokens).toBe(138);
  });

  it("leaves the usage chunk out when the request does not ask for it", () => {
    const chunks = chunksOf({ model: "m", messages: [], stream: true }, toolCallResult.reply, 0);
    expect(chunks).toHaveLength(2);
  });

  it("answers a request that does not stream with one chat.completion", async () => {
    const answer: BridgeResult = {
      reply: { content: "It is 21C.", reasoning: "The tool said 21.", toolCalls: [], finishReason: "stop" },
      diagnostics: { raw: "It is 21C." },
    };
    const fetch = createLocalFetch({ bridge: fixedBridge(answer), baseURL: BASE });
    const body = await (await fetch(post({ model: "m", messages: [{ role: "user", content: "hi" }] }))).json();
    expect(body.object).toBe("chat.completion");
    expect(body.choices[0].message).toEqual({
      role: "assistant",
      content: "It is 21C.",
      reasoning_content: "The tool said 21.",
    });
    expect(body.choices[0].finish_reason).toBe("stop");
  });

  it("turns an engine failure into a 400 with an OpenAI error body, and reports it", async () => {
    const exchanges: unknown[] = [];
    const bridge: ChatBridge = {
      name: "failing",
      complete: async () => {
        throw new RangeError("the context window is full");
      },
    };
    const fetch = createLocalFetch({ bridge, baseURL: BASE, onExchange: (exchange) => exchanges.push(exchange) });
    const response = await fetch(post({ model: "m", messages: [{ role: "user", content: "hi" }] }));
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe("RangeError: the context window is full");
    expect(exchanges).toMatchObject([{ error: "RangeError: the context window is full" }]);
  });

  it("stamps each answer's created from the injected clock", async () => {
    const fetch = createLocalFetch({
      bridge: fixedBridge(toolCallResult),
      baseURL: BASE,
      now: () => 1_700_000_000_500,
    });
    const body = await (await fetch(post({ model: "m", messages: [{ role: "user", content: "hi" }] }))).json();
    expect(body.created).toBe(1_700_000_000);
    const streamed = await fetch(post({ model: "m", messages: [{ role: "user", content: "hi" }], stream: true }));
    const [first] = events(await streamed.text()).map((data) => (data === "[DONE]" ? data : JSON.parse(data)));
    expect(first.created).toBe(1_700_000_000);
  });

  it("throws on an aborted request instead of answering 400, so the gateway reports it as aborted", async () => {
    const controller = new AbortController();
    const bridge: ChatBridge = {
      name: "aborting",
      complete: async (_request, signal) => {
        controller.abort();
        throw signal?.reason ?? new DOMException("The operation was aborted.", "AbortError");
      },
    };
    const fetch = createLocalFetch({ bridge, baseURL: BASE });
    const request = new Request(ENDPOINT, {
      method: "POST",
      body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }] }),
      signal: controller.signal,
    });
    await expect(fetch(request)).rejects.toMatchObject({ name: "AbortError" });
    const named: ChatBridge = {
      name: "abort-error",
      complete: async () => {
        throw new DOMException("stopped", "AbortError");
      },
    };
    await expect(
      createLocalFetch({ bridge: named, baseURL: BASE })(post({ model: "m", messages: [] })),
    ).rejects.toThrow("stopped");
  });

  it("reports an aborted call through our gateway as aborted, not as an error", async () => {
    const controller = new AbortController();
    const bridge: ChatBridge = {
      name: "aborting",
      complete: async () => {
        controller.abort();
        throw new DOMException("The operation was aborted.", "AbortError");
      },
    };
    const transport = markMockTransport(createLocalFetch({ bridge, baseURL: BASE }));
    const model = createModel({ adapter: openaiChat({ apiKey: "local-model", baseURL: BASE, transport }), id: "qwen" });
    const message = await model
      .complete(
        { system: "", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], tools: [] },
        { signal: controller.signal },
      )
      .catch((error: unknown) => error);
    expect(message).toMatchObject({ stopReason: "aborted" });
  });

  it("serves our gateway's OpenAI-compatible adapter: the request it sends and the tool call it reads", async () => {
    const bridge = fixedBridge(toolCallResult);
    const transport = markMockTransport(createLocalFetch({ bridge, baseURL: BASE }));
    const model = createModel({ adapter: openaiChat({ apiKey: "local-model", baseURL: BASE, transport }), id: "qwen" });
    const message = await model.complete({
      system: "You report the weather.",
      messages: [{ role: "user", content: [{ type: "text", text: "Weather in Lisbon?" }] }],
      tools: [
        {
          name: "weather",
          description: "Get the weather for a city",
          inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
        },
      ],
    });
    const [request] = bridge.requests;
    expect(request?.stream).toBe(true);
    expect(request?.messages).toEqual([
      { role: "system", content: "You report the weather." },
      { role: "user", content: "Weather in Lisbon?" },
    ]);
    expect(request?.tools?.[0]?.function.name).toBe("weather");
    expect(message.stopReason).toBe("tool_calls");
    expect(message.content).toEqual([
      { type: "tool_call", callId: "call_1", name: "weather", input: { city: "Lisbon" } },
    ]);
    expect(message.usage.output).toBe(18);
  });
});

describe("the WebLLM tools bridge", () => {
  it("sends the tools and the messages with string content", async () => {
    const engine = fakeEngine("It is 21C.");
    const bridge = webllmToolsBridge(engine.call, { maxTokens: 512 });
    const request: ChatRequest = {
      model: "m",
      messages: [
        { role: "system", content: "S" },
        { role: "user", content: [{ type: "text", text: "Weather?" }] },
        { role: "assistant", content: null, tool_calls: toolCallResult.reply.toolCalls },
        { role: "tool", tool_call_id: "call_1", content: "21C" },
      ],
      tools: [weather],
      max_completion_tokens: 16_384,
    };
    const result = await bridge.complete(request);
    expect(engine.requests[0]).toMatchObject({ tools: [weather], max_tokens: 512, stream: false });
    expect(engineMessagesOf(request)).toEqual([
      { role: "system", content: "S" },
      { role: "user", content: "Weather?" },
      { role: "assistant", content: "", tool_calls: toolCallResult.reply.toolCalls },
      { role: "tool", tool_call_id: "call_1", content: "21C" },
    ]);
    expect(result.reply).toMatchObject({ content: "It is 21C.", finishReason: "stop" });
  });

  it("reads an assistant message's text parts as one string, and drops a refusal part", () => {
    const request: ChatRequest = {
      model: "m",
      messages: [
        { role: "user", content: "Weather?" },
        { role: "assistant", content: [{ type: "text", text: "It is 21C." }, { type: "refusal" }] },
      ],
    };
    expect(engineMessagesOf(request)).toEqual([
      { role: "user", content: "Weather?" },
      { role: "assistant", content: "It is 21C." },
    ]);
  });

  it("reports WebLLM's tool-call parse error as unparseable output, not an engine error", async () => {
    const error = Object.assign(new Error("not JSON"), { name: "ToolCallOutputParseError" });
    const bridge = webllmToolsBridge(
      async () => {
        throw error;
      },
      { maxTokens: 512 },
    );
    const result = await bridge.complete({ model: "m", messages: [{ role: "user", content: "hi" }], tools: [weather] });
    expect(result.diagnostics.parseError).toBe("ToolCallOutputParseError: not JSON");
  });

  it("lets any other engine error through", async () => {
    const error = Object.assign(new Error("Qwen3 is not supported"), { name: "UnsupportedModelIdError" });
    const bridge = webllmToolsBridge(
      async () => {
        throw error;
      },
      { maxTokens: 512 },
    );
    await expect(bridge.complete({ model: "m", messages: [{ role: "user", content: "hi" }] })).rejects.toBe(error);
  });
});

describe("the manual bridge's parser", () => {
  it("reads a tool call", () => {
    expect(parseManualReply('{"type": "tool_call", "name": "weather", "arguments": {"city": "Lisbon"}}')).toEqual({
      kind: "tool_call",
      name: "weather",
      arguments: { city: "Lisbon" },
    });
  });

  it("reads an answer, after an empty think block and inside a code fence", () => {
    expect(parseManualReply('<think>\n\n</think>\n\n```json\n{"type": "answer", "text": "21C"}\n```')).toEqual({
      kind: "answer",
      text: "21C",
    });
  });

  it("passes an unknown tool name on, for the SDK to refuse", () => {
    expect(parseManualReply('{"type":"tool_call","name":"forecast","arguments":{}}')).toMatchObject({
      kind: "tool_call",
      name: "forecast",
    });
  });

  it.each([
    ["an empty reply", "", "the reply is empty"],
    ["text that is not JSON", "The weather is fine.", "the reply is not JSON"],
    ["JSON cut off by the output limit", '{"type": "tool_call", "name": "weath', "the reply is not JSON"],
    ["a JSON array", "[1, 2]", "the reply is not a JSON object"],
    ["an envelope of another type", '{"type": "search", "q": "x"}', 'neither "tool_call" nor "answer"'],
    ["a call without a name", '{"type": "tool_call", "arguments": {}}', 'a string "name"'],
    [
      "a call with string arguments",
      '{"type": "tool_call", "name": "weather", "arguments": "Lisbon"}',
      'an object "arguments"',
    ],
    ["an answer without text", '{"type": "answer", "answer": "21C"}', 'a string "text"'],
  ])("flags %s as unparseable", (_case, output, reason) => {
    const parsed = parseManualReply(output);
    expect(parsed.kind).toBe("unparseable");
    expect(parsed.kind === "unparseable" ? parsed.reason : "").toContain(reason);
  });
});

describe("the manual bridge", () => {
  const request: ChatRequest = {
    model: "m",
    messages: [
      { role: "system", content: "You report the weather." },
      { role: "user", content: "Weather in Lisbon?" },
      { role: "assistant", content: null, tool_calls: toolCallResult.reply.toolCalls },
      { role: "tool", tool_call_id: "call_1", content: '{"temperature":21}' },
    ],
    tools: [weather],
    max_completion_tokens: 16_384,
  };

  it("writes the tools into the system prompt and replays earlier turns in its protocol", () => {
    const [system, user, assistant, result] = manualMessages(request);
    expect(system?.role).toBe("system");
    expect(system?.content.startsWith("You report the weather.\n\nYou can call tools.")).toBe(true);
    expect(system?.content).toContain('- weather: Get the weather for a city\n  parameters: {"type":"object"');
    expect(system?.content).not.toContain("$schema");
    expect(user).toEqual({ role: "user", content: "Weather in Lisbon?" });
    expect(assistant).toEqual({
      role: "assistant",
      content: '{"type":"tool_call","name":"weather","arguments":{"city":"Lisbon"}}',
    });
    expect(result).toEqual({
      role: "user",
      content: '<tool_response name="weather">\n{"temperature":21}\n</tool_response>',
    });
  });

  it("constrains the output to one envelope per tool or an answer", () => {
    const schema = envelopeSchema([weather]) as { anyOf: { properties: Record<string, unknown> }[] };
    expect(schema.anyOf).toHaveLength(2);
    expect(schema.anyOf[0]?.properties.name).toEqual({ type: "string", enum: ["weather"] });
    expect(schema.anyOf[0]?.properties.arguments).toEqual({
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    });
    expect(schema.anyOf[1]?.properties.type).toEqual({ type: "string", enum: ["answer"] });
  });

  it("asks the engine for JSON mode with thinking off, and maps a tool call to tool_calls", async () => {
    const engine = fakeEngine('{"type":"tool_call","name":"weather","arguments":{"city":"Porto"}}');
    const result = await manualBridge(engine.call, { maxTokens: 256 }).complete(request);
    const sent = engine.requests[0];
    expect(sent?.response_format?.type).toBe("json_object");
    expect(JSON.parse(sent?.response_format?.schema ?? "{}")).toEqual(envelopeSchema([weather]));
    expect(sent).toMatchObject({ max_tokens: 256, extra_body: { enable_thinking: false }, stream: false });
    expect(result.reply.finishReason).toBe("tool_calls");
    expect(result.reply.toolCalls[0]?.function).toEqual({ name: "weather", arguments: '{"city":"Porto"}' });
    expect(result.reply.usage?.completion_tokens).toBe(10);
    expect(result.diagnostics.parseError).toBeUndefined();
  });

  it("sends no thinking switch for a model whose template has none", async () => {
    const engine = fakeEngine('{"type":"answer","text":"It is 21C in Lisbon."}');
    await manualBridge(engine.call, { maxTokens: 256, thinkingSwitch: false }).complete(request);
    expect(engine.requests[0]?.extra_body).toBeUndefined();
    expect(engine.requests[0]?.response_format?.type).toBe("json_object");
  });

  it("maps an answer to text", async () => {
    const engine = fakeEngine('{"type":"answer","text":"It is 21C in Lisbon."}');
    const result = await manualBridge(engine.call, { maxTokens: 256 }).complete(request);
    expect(result.reply).toMatchObject({ content: "It is 21C in Lisbon.", toolCalls: [], finishReason: "stop" });
  });

  it("returns malformed output as text, flagged unparseable", async () => {
    const engine = fakeEngine('{"type": "tool_call", "name": "weather", "argu', "length");
    const result = await manualBridge(engine.call, { maxTokens: 256 }).complete(request);
    expect(result.reply).toMatchObject({ toolCalls: [], finishReason: "length" });
    expect(result.diagnostics.parseError).toContain("not JSON");
  });

  it("returns unparseable output without its think block, and keeps the raw output in the diagnostics", async () => {
    const raw = "<think>The user wants weather.</think>\nIt is sunny.";
    const result = await manualBridge(fakeEngine(raw).call, { maxTokens: 256 }).complete(request);
    expect(result.reply.content).toBe("It is sunny.");
    expect(result.diagnostics).toMatchObject({ raw, parseError: expect.stringContaining("not JSON") });
  });

  it("answers a request with no tools in plain text, without JSON mode", async () => {
    const engine = fakeEngine("Hello.");
    const result = await manualBridge(engine.call, { maxTokens: 256 }).complete({
      model: "m",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(engine.requests[0]?.response_format).toBeUndefined();
    expect(result.reply.content).toBe("Hello.");
  });
});

// T81d's real-model run of verify/vercel-ai-sdk/examples/04-prepare-step.ts: Qwen3 1.7B's reply to the last step,
// which offers no tools, as the run recorded it.
const RECORDED_NO_TOOLS_REPLY =
  '{"type":"answer","text":"Pi (π) is a mathematical constant representing the ratio of a circle\'s circumference to its diameter. It is an irrational number, meaning it cannot be expressed as a simple fraction, and it has a value of approximately 3.14159."}';

const orderParameters = (properties: string[]) => ({
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  properties: Object.fromEntries(properties.map((name) => [name, { type: "string" }])),
  required: properties,
  additionalProperties: false,
});

const triageSchema = {
  type: "object",
  properties: {
    category: { type: "string", enum: ["billing", "shipping", "bug", "other"] },
    action: { type: "string", enum: ["refunded", "escalated", "answered"] },
    summary: { type: "string" },
  },
  required: ["category", "action", "summary"],
  additionalProperties: false,
};

// The third request of verify/vercel-ai-sdk/examples/09-triage-agent.ts, as @ai-sdk/openai 4.0.118 sends it in a local
// run: both tools and, as on every step of the agent, the triage schema in `response_format`.
const triageFormat: ChatResponseFormat = {
  type: "json_schema",
  json_schema: {
    schema: { $schema: "http://json-schema.org/draft-07/schema#", ...triageSchema },
    strict: true,
    name: "triage",
  },
};

const triageRequest: ChatRequest = {
  model: "qwen3-1.7b",
  response_format: triageFormat,
  messages: [
    {
      role: "system",
      content: "You triage support tickets. Look up the order first. Refund with issueRefund; a person approves it.",
    },
    { role: "user", content: "I was charged twice for order A-1. Please refund it." },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "call_7", type: "function", function: { name: "lookupOrder", arguments: '{"orderId":"A-1"}' } },
      ],
    },
    { role: "tool", tool_call_id: "call_7", content: '{"status":"delivered","amount":40}' },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call_8",
          type: "function",
          function: { name: "issueRefund", arguments: '{"orderId":"A-1","reason":"charged twice"}' },
        },
      ],
    },
    { role: "tool", tool_call_id: "call_8", content: '{"refunded":"A-1"}' },
  ],
  tools: [
    {
      type: "function",
      function: {
        name: "lookupOrder",
        description: "Look up an order by id",
        parameters: orderParameters(["orderId"]),
      },
    },
    {
      type: "function",
      function: {
        name: "issueRefund",
        description: "Refund an order in full",
        parameters: orderParameters(["orderId", "reason"]),
      },
    },
  ],
  tool_choice: "auto",
};

const triage = { category: "billing", action: "refunded", summary: "Refunded A-1 after a double charge." };

describe("the manual bridge without tools", () => {
  it("unwraps the answer envelope the model wrote anyway, as on 04-prepare-step's last step", async () => {
    const engine = fakeEngine(RECORDED_NO_TOOLS_REPLY);
    const result = await manualBridge(engine.call, { maxTokens: 256 }).complete({
      model: "m",
      messages: [
        { role: "user", content: "What is pi?" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call_1", type: "function", function: { name: "search", arguments: '{"q":"pi"}' } }],
        },
        { role: "tool", tool_call_id: "call_1", content: '"results for pi"' },
      ],
    });
    expect(engine.requests[0]?.response_format).toBeUndefined();
    expect(result.reply.content).toMatch(/^Pi \(π\) is a mathematical constant/);
    expect(result.reply.content).not.toContain('"type"');
    expect(result.diagnostics).toEqual({ raw: RECORDED_NO_TOOLS_REPLY });
  });

  it("keeps plain text, and any JSON that is not an answer envelope, as it is", async () => {
    for (const raw of ["<think>\n\n</think>\n\nPi is about 3.14.", '{"pi": 3.14}']) {
      const result = await manualBridge(fakeEngine(raw).call, { maxTokens: 256 }).complete({
        model: "m",
        messages: [{ role: "user", content: "What is pi?" }],
      });
      expect(result.reply.content).toBe(splitReasoning(raw).text);
    }
  });

  it("holds a json_schema answer to the schema in JSON mode and returns the object's JSON", async () => {
    const engine = fakeEngine(`\`\`\`json\n${JSON.stringify(triage)}\n\`\`\``);
    const result = await manualBridge(engine.call, { maxTokens: 256 }).complete({
      model: "m",
      messages: [{ role: "user", content: "Triage: charged twice for A-1." }],
      response_format: triageFormat,
    });
    const sent = engine.requests[0];
    expect(sent?.response_format?.type).toBe("json_object");
    expect(JSON.parse(sent?.response_format?.schema ?? "{}")).toEqual(triageSchema);
    expect(sent?.messages[0]?.content).toBe(
      `Reply with exactly one JSON object and nothing else.\n\nAnswer schema: ${JSON.stringify(triageSchema)}`,
    );
    expect(JSON.parse(result.reply.content ?? "")).toEqual(triage);
    expect(result.reply.finishReason).toBe("stop");
  });

  it("asks for any JSON object for json_object, and flags a reply that is not one", async () => {
    const engine = fakeEngine("The order was refunded.");
    const result = await manualBridge(engine.call, { maxTokens: 256 }).complete({
      model: "m",
      messages: [{ role: "user", content: "Triage: charged twice for A-1." }],
      response_format: { type: "json_object" },
    });
    expect(engine.requests[0]?.response_format).toEqual({ type: "json_object" });
    expect(result.reply.content).toBe("The order was refunded.");
    expect(result.diagnostics.parseError).toContain("not a JSON object");
  });

  it("treats a text response_format as no format at all", async () => {
    const engine = fakeEngine("Hello.");
    await manualBridge(engine.call, { maxTokens: 256 }).complete({
      model: "m",
      messages: [{ role: "user", content: "hi" }],
      response_format: { type: "text" },
    });
    expect(engine.requests[0]?.response_format).toBeUndefined();
  });
});

describe("the manual bridge with tools and a response_format", () => {
  it("keeps the envelope for tool calls and puts the triage schema in the answer branch", () => {
    const schema = envelopeSchema(triageRequest.tools ?? [], triageSchema) as {
      anyOf: { properties: Record<string, unknown>; required: string[] }[];
    };
    expect(schema.anyOf.map((branch) => branch.properties.name)).toEqual([
      { type: "string", enum: ["lookupOrder"] },
      { type: "string", enum: ["issueRefund"] },
      undefined,
    ]);
    expect(schema.anyOf[2]?.properties).toEqual({ type: { type: "string", enum: ["answer"] }, output: triageSchema });
    expect(schema.anyOf[2]?.required).toEqual(["type", "output"]);
  });

  it("sends the recorded triage request with that schema and the structured protocol", async () => {
    const engine = fakeEngine(JSON.stringify({ type: "answer", output: triage }));
    const result = await manualBridge(engine.call, { maxTokens: 256 }).complete(triageRequest);
    const sent = engine.requests[0];
    expect(JSON.parse(sent?.response_format?.schema ?? "{}")).toEqual(
      envelopeSchema(triageRequest.tools ?? [], triageSchema),
    );
    const system = sent?.messages[0]?.content ?? "";
    expect(system).toContain('{"type": "answer", "output": <a JSON object that matches the answer schema below>}');
    expect(system.endsWith(`Answer schema: ${JSON.stringify(triageSchema)}`)).toBe(true);
    expect(system).not.toContain("$schema");
    expect(sent?.messages.at(-1)).toEqual({
      role: "user",
      content: '<tool_response name="issueRefund">\n{"refunded":"A-1"}\n</tool_response>',
    });
    expect(result.reply).toMatchObject({ toolCalls: [], finishReason: "stop" });
    expect(JSON.parse(result.reply.content ?? "")).toEqual(triage);
  });

  it("still maps a tool call, and flags an answer in text instead of output", async () => {
    const call = '{"type":"tool_call","name":"lookupOrder","arguments":{"orderId":"A-1"}}';
    const called = await manualBridge(fakeEngine(call).call, { maxTokens: 256 }).complete(triageRequest);
    expect(called.reply.toolCalls[0]?.function).toEqual({ name: "lookupOrder", arguments: '{"orderId":"A-1"}' });
    const prose = '{"type":"answer","text":"The refund for order A-1 has been processed."}';
    const answered = await manualBridge(fakeEngine(prose).call, { maxTokens: 256 }).complete(triageRequest);
    expect(answered.diagnostics.parseError).toContain('an object "output"');
  });

  it("replays an earlier structured answer as an output envelope", () => {
    const messages = manualMessages({
      ...triageRequest,
      messages: [...triageRequest.messages, { role: "assistant", content: JSON.stringify(triage) }],
    });
    expect(messages.at(-1)).toEqual({ role: "assistant", content: JSON.stringify({ type: "answer", output: triage }) });
  });
});

describe("splitReasoning", () => {
  it("splits a think block off the answer, and treats an unclosed one as all reasoning", () => {
    expect(splitReasoning("<think>\nIt is 21.\n</think>\n\nIt is 21C.")).toEqual({
      reasoning: "It is 21.",
      text: "It is 21C.",
    });
    expect(splitReasoning("<think>still thinking")).toEqual({ reasoning: "still thinking", text: "" });
    expect(splitReasoning("  plain  ")).toEqual({ reasoning: "", text: "plain" });
  });
});

describe("the Transformers.js bridge's parser", () => {
  it("reads Qwen3's tool-call blocks and the text around them", () => {
    expect(
      parseTaggedCalls('Checking.\n<tool_call>\n{"name": "weather", "arguments": {"city": "Lisbon"}}\n</tool_call>'),
    ).toEqual({
      content: "Checking.",
      calls: [{ name: "weather", arguments: { city: "Lisbon" } }],
    });
  });

  it("flags a block that is not JSON", () => {
    expect(parseTaggedCalls('<tool_call>{"name": "weather", </tool_call>').parseError).toContain("not JSON");
  });

  it("gives the chat template the assistant's calls with their arguments as objects", () => {
    expect(
      templateMessages({
        model: "m",
        messages: [
          { role: "user", content: "Weather?" },
          { role: "assistant", content: null, tool_calls: toolCallResult.reply.toolCalls },
          { role: "tool", tool_call_id: "call_1", content: "21C" },
        ],
      }),
    ).toEqual([
      { role: "user", content: "Weather?" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ type: "function", function: { name: "weather", arguments: { city: "Lisbon" } } }],
      },
      { role: "tool", content: "21C" },
    ]);
  });
});

describe("the run classifier", () => {
  const loop = (end: Partial<LoopRecord>): LoopRecord => ({
    kind: "run",
    maxSteps: 5,
    tools: ["weather"],
    nested: false,
    toolResults: [],
    ...end,
  });
  const observe = (loops: LoopRecord[], extra: Partial<RunObservation> = {}): RunObservation => ({
    timedOut: false,
    loops,
    exchanges: [{ ms: 10, toolCalls: 1 }],
    ...extra,
  });
  const ok = { name: "weather", isError: false, text: "21C" };

  it("fails a run in which the model answered without calling a tool", () => {
    const answered = observe([loop({ stopReason: "done", finalText: "It is sunny." })], {
      exchanges: [{ ms: 10, toolCalls: 0 }],
    });
    expect(classifyRun(answered)).toMatchObject({ outcome: "no-tool-call", modes: ["no-tool-call"] });
  });

  it("finishes a run whose calls ran and whose model answered", () => {
    expect(classifyRun(observe([loop({ stopReason: "done", finalText: "21C", toolResults: [ok] })]))).toEqual({
      outcome: "finished",
      modes: [],
      detail: "",
    });
  });

  it("finishes a run that ends on an output tool's answer", () => {
    expect(classifyRun(observe([loop({ stopReason: "done", hasOutput: true })])).outcome).toBe("finished");
  });

  it("fails a run with a schema mismatch even when the retry and the answer succeeded", () => {
    const bad = { name: "weather", isError: true, text: 'The arguments for tool "weather" are invalid:\n- /city: x' };
    const result = classifyRun(observe([loop({ stopReason: "done", finalText: "21C", toolResults: [bad, ok] })]));
    expect(result.outcome).toBe("schema-mismatch");
    expect(result.detail).toBe('weather: The arguments for tool "weather" are invalid:');
  });

  it("names an unknown tool before a schema mismatch", () => {
    const unknown = { name: "forecast", isError: true, text: 'There is no tool named "forecast". The available…' };
    const bad = { name: "weather", isError: true, text: 'The arguments for tool "weather" are invalid:' };
    const result = classifyRun(observe([loop({ stopReason: "done", finalText: "x", toolResults: [bad, unknown] })]));
    expect(result).toMatchObject({ outcome: "unknown-tool", modes: ["unknown-tool", "schema-mismatch"] });
  });

  it("does not fail a call the example's own gate denied", () => {
    const denied = { name: "close_ticket", isError: true, text: 'Tool call "close_ticket" was denied: Closing…' };
    expect(classifyRun(observe([loop({ stopReason: "done", finalText: "x", toolResults: [denied] })])).outcome).toBe(
      "finished",
    );
  });

  it("fails a tool that threw", () => {
    const threw = { name: "weather", isError: true, text: "fetch failed" };
    expect(classifyRun(observe([loop({ stopReason: "done", finalText: "x", toolResults: [threw] })])).outcome).toBe(
      "tool-error",
    );
  });

  it("fails an unparseable call first among the model's mistakes", () => {
    const result = classifyRun(
      observe([loop({ stopReason: "max_steps" })], { exchanges: [{ ms: 1, toolCalls: 0, parseError: "not JSON" }] }),
    );
    expect(result).toMatchObject({ outcome: "unparseable-call", modes: ["unparseable-call", "step-cap"] });
  });

  it("fails a loop stopped by its step cap", () => {
    expect(classifyRun(observe([loop({ stopReason: "max_steps" })])).detail).toBe("stopped at the cap of 5 steps");
  });

  it("fails a chain whose earlier top-level loop hit its step cap, even when a later one ends done", () => {
    const capped = loop({ stopReason: "max_steps", toolResults: [ok] });
    const resumed = loop({ kind: "continue", stopReason: "done", finalText: "21C" });
    expect(classifyRun(observe([capped, resumed]))).toMatchObject({
      outcome: "step-cap",
      modes: ["step-cap"],
      detail: "stopped at the cap of 5 steps",
    });
  });

  it("judges the end of the chain: a resumed approval that ends done finishes", () => {
    const paused = loop({ stopReason: "awaiting_approval" });
    const resumed = loop({ kind: "continue", stopReason: "done", finalText: "Refunded." });
    expect(classifyRun(observe([paused, resumed])).outcome).toBe("finished");
    expect(classifyRun(observe([paused])).outcome).toBe("no-final-answer");
  });

  it("ignores a nested loop's end but counts its tool results", () => {
    const outer = loop({ stopReason: "done", finalText: "x" });
    const inner = loop({
      nested: true,
      stopReason: "max_steps",
      toolResults: [{ name: "read", isError: true, text: 'There is no tool named "read_all".' }],
    });
    expect(classifyRun(observe([outer, inner])).outcome).toBe("unknown-tool");
  });

  it("fails an answer with no text and no output", () => {
    expect(classifyRun(observe([loop({ stopReason: "done", finalText: " " })])).outcome).toBe("no-final-answer");
  });

  it("reports an engine error, an example that threw and a missing loop as runtime errors", () => {
    expect(
      classifyRun(
        observe([loop({ stopReason: "error", error: "x" })], { exchanges: [{ ms: 1, toolCalls: 0, error: "x" }] }),
      ).outcome,
    ).toBe("runtime-error");
    expect(classifyRun(observe([], { exampleError: "TypeError: boom" })).detail).toContain("TypeError: boom");
    expect(classifyRun(observe([])).detail).toBe("the example started no loop");
  });

  it("reports a timeout first, whatever the loop had done", () => {
    const result = classifyRun(observe([loop({ toolResults: [ok] })], { timedOut: true }));
    expect(result).toMatchObject({ outcome: "timeout", modes: ["timeout"] });
  });
});
