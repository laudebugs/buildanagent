// The lazy envelope bridge (spikes/tool-calling/lazy-envelope-bridge.ts): its prompt beside the manual bridge's, its
// constraint compiled by the grammar engine WebLLM uses, its parser, and the bridge end to end against a stand-in
// engine. Nothing leaves the process and no model runs.
import type { Grammar, Testings } from "@mlc-ai/web-xgrammar";
import { describe, expect, it } from "vitest";
import {
  CALL_TRIGGER,
  LAZY_PROTOCOL,
  lazyEnvelopeBridge,
  lazyEnvelopeMessages,
  lazyEnvelopeStructuralTag,
  lazyEnvelopeSystemPrompt,
  parseLazyEnvelopeReply,
} from "../spikes/tool-calling/lazy-envelope-bridge.js";
import type { NativeEngineCall, NativeEngineRequest } from "../spikes/tool-calling/native-bridge.js";
import { TOOLS } from "../spikes/tool-calling/native-cases.js";
import { loadUmd } from "../spikes/tool-calling/umd.js";
import {
  manualBridge,
  manualMessages,
  manualSystemPrompt,
  PROTOCOL,
} from "../src/playground/local-model/manual-bridge.js";
import type { ChatRequest, ChatTool, EngineCall } from "../src/playground/local-model/types.js";

const ASK: ChatRequest = {
  model: "local",
  tools: TOOLS,
  messages: [
    { role: "system", content: "You help with orders." },
    { role: "user", content: "Where is order A-1?" },
  ],
};

const CONVERSATION: ChatRequest = {
  ...ASK,
  messages: [
    ...ASK.messages,
    {
      role: "assistant",
      content: "I'll look it up.",
      tool_calls: [
        { id: "c1", type: "function", function: { name: "refund", arguments: '{"orderId":"A-1","cents":250}' } },
      ],
    },
    { role: "tool", tool_call_id: "c1", content: "refunded" },
    { role: "assistant", content: "Refunded 250 cents." },
    { role: "user", content: "Thanks." },
  ],
};

const call = (name: string, args: string) => `{"type": "tool_call", "name": "${name}", "arguments": ${args}}`;
const REFUND = call("refund", '{"orderId": "A-1", "cents": 250}');

describe("the lazy envelope's prompt", () => {
  it("changes only the protocol's first and third lines, which move the answer out of JSON", () => {
    const forced = PROTOCOL.split("\n");
    const lazy = LAZY_PROTOCOL.split("\n");
    expect(lazy.length).toBe(forced.length);
    const changed = lazy.flatMap((line, index) => (line === forced[index] ? [] : [index + 1]));
    expect(changed).toEqual([1, 3]);
    expect(lazy[2]).toContain("plain text");
  });

  it("is the manual bridge's system prompt with the lazy protocol in place of its own", () => {
    const prompt = lazyEnvelopeSystemPrompt("Be brief.", TOOLS);
    expect(prompt).toBe(manualSystemPrompt("Be brief.", TOOLS).replace(PROTOCOL, LAZY_PROTOCOL));
    expect(prompt).toContain(LAZY_PROTOCOL);
    expect(prompt).not.toContain(PROTOCOL);
    expect(prompt).toContain("- refund: Refund part of an order");
  });

  it("writes a past call as the constraint spells it, a past answer as text, and results as the manual bridge", () => {
    const lazy = lazyEnvelopeMessages(CONVERSATION);
    const manual = manualMessages(CONVERSATION);
    expect(lazy.map((message) => message.role)).toEqual(manual.map((message) => message.role));
    expect(lazy[2]?.content).toBe(`I'll look it up.\n${call("refund", '{"orderId":"A-1","cents":250}')}`);
    expect(lazy[3]).toEqual(manual[3]);
    expect(lazy[4]?.content).toBe("Refunded 250 cents.");
  });
});

interface XGrammar {
  readonly Grammar: typeof Grammar;
  readonly Testings: typeof Testings;
}

async function accepts(text: string, tools: readonly ChatTool[] = TOOLS): Promise<boolean> {
  const { Grammar, Testings } = await loadUmd<XGrammar>("@mlc-ai/web-xgrammar", "xgrammar");
  const grammar = await Grammar.fromStructuralTag(lazyEnvelopeStructuralTag(tools));
  try {
    return await Testings.isGrammarAcceptString(grammar, text);
  } finally {
    grammar.dispose();
  }
}

describe("the lazy envelope's constraint", () => {
  it("accepts a plain answer, a call, and text before a call", async () => {
    expect(await accepts("Order A-1 has shipped.")).toBe(true);
    expect(await accepts('It said {"type": "answer"} and shipped.')).toBe(true);
    expect(await accepts(REFUND)).toBe(true);
    expect(await accepts(`I'll refund it.\n${REFUND}`)).toBe(true);
    expect(await accepts(call("current_time", "{}"))).toBe(true);
  }, 30_000);

  it("accepts the past calls the prompt writes", async () => {
    const past = lazyEnvelopeMessages(CONVERSATION)[2]?.content ?? "";
    expect(await accepts(past)).toBe(true);
  });

  it("holds an opened call to a known tool and its schema, and ends the reply after it", async () => {
    expect(await accepts(call("delete_everything", "{}"))).toBe(false);
    expect(await accepts(call("refund", '{"orderId": "A-1", "cents": "many"}'))).toBe(false);
    expect(await accepts(call("get_order_status", '{"orderId": "A-1", "extra": 1}'))).toBe(false);
    expect(await accepts(`${REFUND}\nDone.`)).toBe(false);
    expect(await accepts(`${REFUND}\n${call("current_time", "{}")}`)).toBe(false);
  }, 30_000);

  it("compiles for a single tool", async () => {
    const single = TOOLS.filter((tool) => tool.function.name === "current_time");
    expect(await accepts(call("current_time", "{}"), single)).toBe(true);
    expect(await accepts(REFUND, single)).toBe(false);
  });
});

describe("parseLazyEnvelopeReply", () => {
  it("reads a compact or reordered envelope, which the trigger misses, as a call, never as the answer", () => {
    const refund = { name: "refund", arguments: { orderId: "A-1", cents: 250 } };
    const compact = '{"type":"tool_call","name":"refund","arguments":{"orderId":"A-1","cents":250}}';
    expect(parseLazyEnvelopeReply(compact)).toEqual({ kind: "tool_calls", text: "", calls: [refund] });
    const reordered =
      'Refunding.\n{"name": "refund", "arguments": {"orderId": "A-1", "cents": 250}, "type": "tool_call"}';
    expect(parseLazyEnvelopeReply(reordered)).toEqual({ kind: "tool_calls", text: "Refunding.", calls: [refund] });
    expect(parseLazyEnvelopeReply('{"type":"tool_call","name":"refund","arguments":"x"}')).toMatchObject({
      kind: "unparseable",
    });
    expect(parseLazyEnvelopeReply('{"type" : "tool_call", "name": "ref')).toMatchObject({ kind: "unparseable" });
  });

  it("reads a reply holding a call as that call, with the text around it", () => {
    expect(parseLazyEnvelopeReply(REFUND)).toEqual({
      kind: "tool_calls",
      text: "",
      calls: [{ name: "refund", arguments: { orderId: "A-1", cents: 250 } }],
    });
    const nested = call("flag_order", '{"orderId": "A-1", "urgent": true, "window": {"from": 9}, "tags": ["}"]}');
    expect(parseLazyEnvelopeReply(`<think>\n\n</think>\n\nI'll flag it.\n${nested}\n`)).toEqual({
      kind: "tool_calls",
      text: "I'll flag it.",
      calls: [{ name: "flag_order", arguments: { orderId: "A-1", urgent: true, window: { from: 9 }, tags: ["}"] } }],
    });
  });

  it("reads any other reply as the answer, and a call cut off by the output limit as unparseable", () => {
    expect(parseLazyEnvelopeReply("It shipped.")).toEqual({ kind: "answer", text: "It shipped." });
    expect(parseLazyEnvelopeReply('{"type": "answer", "text": "x"}')).toMatchObject({ kind: "answer" });
    expect(parseLazyEnvelopeReply(`${CALL_TRIGGER}, "name": "refund", "argu`)).toMatchObject({ kind: "unparseable" });
    expect(parseLazyEnvelopeReply(`${CALL_TRIGGER}, "name": 1, "arguments": {}}`)).toMatchObject({
      kind: "unparseable",
    });
  });
});

function engineAnswering(content: string) {
  const sent: NativeEngineRequest[] = [];
  const engine: NativeEngineCall = async (request) => {
    sent.push(request);
    return { choices: [{ message: { content }, finish_reason: "stop" }] };
  };
  return { engine, sent };
}

describe("lazyEnvelopeBridge", () => {
  it("gives a call the shape the manual bridge gives the same call, and sends the lazy constraint", async () => {
    const { engine, sent } = engineAnswering(REFUND);
    const lazy = await lazyEnvelopeBridge(engine, { maxTokens: 256 }).complete(ASK);
    const envelope = JSON.stringify({ type: "tool_call", name: "refund", arguments: { orderId: "A-1", cents: 250 } });
    const manualCall: EngineCall = async () => ({
      choices: [{ message: { content: envelope }, finish_reason: "stop" }],
    });
    const manual = await manualBridge(manualCall, { maxTokens: 256 }).complete(ASK);
    const withoutIds = (reply: typeof lazy.reply) => ({
      ...reply,
      toolCalls: reply.toolCalls.map(({ id: _id, ...rest }) => rest),
    });
    expect(withoutIds(lazy.reply)).toEqual(withoutIds(manual.reply));
    expect(sent[0]?.response_format).toEqual({
      type: "structural_tag",
      structural_tag: lazyEnvelopeStructuralTag(TOOLS),
    });
    expect(sent[0]?.messages).toEqual(lazyEnvelopeMessages(ASK));
    expect(sent[0]?.extra_body).toEqual({ enable_thinking: false });
  });

  it("keeps the text before a call as the content, and answers in plain text", async () => {
    const before = await lazyEnvelopeBridge(engineAnswering(`Checking.\n${REFUND}`).engine, {
      maxTokens: 64,
    }).complete(ASK);
    expect(before.reply.content).toBe("Checking.");
    expect(before.reply.toolCalls).toHaveLength(1);
    const answer = await lazyEnvelopeBridge(engineAnswering("It shipped.").engine, { maxTokens: 64 }).complete(ASK);
    expect(answer.reply).toEqual({ content: "It shipped.", toolCalls: [], finishReason: "stop" });
  });

  it("sends no thinking switch for a model without one, and no constraint without tools", async () => {
    const { engine, sent } = engineAnswering("Hello.");
    const plain: ChatRequest = { model: "local", messages: ASK.messages };
    const result = await lazyEnvelopeBridge(engine, { maxTokens: 64, thinkingSwitch: false }).complete(plain);
    expect(sent[0]?.extra_body).toBeUndefined();
    expect(sent[0]?.response_format).toBeUndefined();
    expect(result.reply.content).toBe("Hello.");
  });

  it("flags a cut-off call as a parse error and refuses a response_format", async () => {
    const cut = await lazyEnvelopeBridge(engineAnswering(`${CALL_TRIGGER}, "na`).engine, { maxTokens: 64 }).complete(
      ASK,
    );
    expect(cut.diagnostics.parseError).toMatch(/opens a tool call but holds no complete one/);
    const structured: ChatRequest = { ...ASK, response_format: { type: "json_object" } };
    await expect(
      lazyEnvelopeBridge(engineAnswering("{}").engine, { maxTokens: 64 }).complete(structured),
    ).rejects.toThrow(/response_format/);
  });
});
