// The native bridge (spikes/tool-calling/native-bridge.ts) against each model's official chat template. For every
// case, the template rendered with @huggingface/jinja must equal, character for character, the prompt that WebLLM
// 0.2.89 builds from the bridge's messages, through the copy of WebLLM's wrapping in webllm-conversation.ts (WebLLM's
// own functions are not exported). The upstream files are the pinned copies in spikes/tool-calling/native-formats/,
// so nothing leaves the process and no model runs. The token ids are checked by hand with
// scripts/native-tokens-check.mjs, because the tokenizers are not committed. The parser and grammar tests read
// hand-written replies in each format.
import type { Grammar, Testings } from "@mlc-ai/web-xgrammar";
import { describe, expect, it } from "vitest";
import {
  type NativeEngineCall,
  type NativeEngineRequest,
  type NativeFamily,
  nativeBridge,
  nativeMessages,
  nativeStructuralTag,
  parseNativeReply,
} from "../spikes/tool-calling/native-bridge.js";
import {
  bridgePieces,
  CASES,
  type ModelSources,
  NATIVE_MODELS,
  type NativeModelKey,
  officialRender,
  pins,
  sourcesOf,
  TOOLS,
} from "../spikes/tool-calling/native-cases.js";
import { loadUmd } from "../spikes/tool-calling/umd.js";
import { webllmPromptArray } from "../spikes/tool-calling/webllm-conversation.js";
import { manualBridge } from "../src/playground/local-model/manual-bridge.js";
import type { BridgeResult, ChatRequest, EngineCall } from "../src/playground/local-model/types.js";

const KEYS = Object.keys(NATIVE_MODELS) as NativeModelKey[];

describe.each(KEYS)("the native bridge's prompt for %s", (key) => {
  const sources = sourcesOf(key);

  it.each(CASES.map((item) => [item.name, item.request] as const))("equals the template's render: %s", (_, request) => {
    expect(bridgePieces(sources, request).join("")).toBe(officialRender(sources, request));
  });

  it("differs from a template changed by one newline", () => {
    const request = CASES[1]?.request as ChatRequest;
    // The first end of turn the template writes, after the system turn, gains a second newline.
    const changed: ModelSources = {
      ...sources,
      template: sources.template.replace("'<|im_end|>\\n'", "'<|im_end|>\\n\\n'"),
    };
    expect(changed.template).not.toBe(sources.template);
    expect(bridgePieces(sources, request).join("")).not.toBe(officialRender(changed, request));
  });

  it("differs from a conv_template changed by one newline", () => {
    const request = CASES[0]?.request as ChatRequest;
    const template = sources.config.conv_template;
    const changed = { ...template, seps: template.seps.map((sep) => `${sep}\n`) };
    const pieces = webllmPromptArray(changed, nativeMessages(request, sources.family), { enableThinking: false });
    expect(pieces.join("")).not.toBe(officialRender(sources, request));
  });

  it("sends tool results as user messages and ends the prompt in the template's empty think block", () => {
    const request = CASES[2]?.request as ChatRequest;
    const messages = nativeMessages(request, sources.family);
    expect(messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(bridgePieces(sources, request).at(-1)).toBe("<|im_start|>assistant\n<think>\n\n</think>\n\n");
  });
});

describe("the pinned upstream files", () => {
  it("match their pinned SHA-256 and revisions", () => {
    for (const key of KEYS) {
      const pinned = pins()[key];
      for (const file of [pinned.template, pinned.mlcConfig, pinned.tokenizer]) {
        expect(file.revision).toMatch(/^[0-9a-f]{40}$/);
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
      // sourcesOf() reads every committed file through its hash check.
      expect(() => sourcesOf(key)).not.toThrow();
    }
  });

  it("give Qwen3.5 2B's conv_template no tool role, which is why tool results go in user turns", () => {
    const sources = sourcesOf("qwen3.5-2b");
    expect(Object.keys(sources.config.conv_template.roles)).toEqual(["user", "assistant"]);
    expect(() =>
      webllmPromptArray(sources.config.conv_template, [{ role: "tool", tool_call_id: "c1", content: "x" }]),
    ).toThrow(/Role is not supported: tool/);
  });
});

// ---- The structural_tag constraint, compiled by the grammar engine WebLLM uses ----

interface XGrammar {
  readonly Grammar: typeof Grammar;
  readonly Testings: typeof Testings;
}

const xgrammar = () => loadUmd<XGrammar>("@mlc-ai/web-xgrammar", "xgrammar");

async function accepts(family: NativeFamily, text: string): Promise<boolean> {
  const { Grammar, Testings } = await xgrammar();
  const grammar = await Grammar.fromStructuralTag(nativeStructuralTag(TOOLS, family));
  try {
    return await Testings.isGrammarAcceptString(grammar, text);
  } finally {
    grammar.dispose();
  }
}

/** The past calls the official template writes in a case, cut from its render between the think block and the end. */
function renderedCalls(key: NativeModelKey, caseIndex: number): string {
  const render = officialRender(sourcesOf(key), CASES[caseIndex]?.request as ChatRequest);
  const turn = render.split("<|im_start|>assistant\n<think>\n\n</think>\n\n")[1] ?? "";
  return turn.slice(0, turn.indexOf("<|im_end|>"));
}

describe("the structural_tag constraint", () => {
  it.each([
    ["qwen3.5", "qwen3.5-2b"],
    ["minicpm5", "minicpm5-2b"],
  ] as const)(
    "compiles for %s and accepts the calls its template writes",
    async (family, key) => {
      for (const index of [1, 2, 3]) {
        const calls = renderedCalls(key, index);
        expect(calls).not.toBe("");
        expect(await accepts(family, calls)).toBe(true);
      }
      expect(await accepts(family, "Order A-1 has shipped.")).toBe(true);
    },
    30_000,
  );

  it("holds an opened Qwen3.5 call to a known tool and its parameters' types", async () => {
    const call = (name: string, body: string) => `<tool_call>\n<function=${name}>\n${body}</function>\n</tool_call>`;
    expect(await accepts("qwen3.5", call("delete_everything", ""))).toBe(false);
    expect(await accepts("qwen3.5", call("refund", "<parameter=cents>\nmany\n</parameter>\n"))).toBe(false);
    expect(await accepts("qwen3.5", call("refund", "<parameter=cents>\n250\n</parameter>\n"))).toBe(true);
    expect(await accepts("qwen3.5", call("save_note", "<parameter=text>\ntwo\nlines < & ok\n</parameter>\n"))).toBe(
      true,
    );
  }, 30_000);

  it("holds an opened MiniCPM5 call to a known tool, and a string with <, & or a newline to CDATA", async () => {
    const call = (name: string, body: string) => `<function name="${name}">${body}</function>`;
    expect(await accepts("minicpm5", call("delete_everything", ""))).toBe(false);
    expect(await accepts("minicpm5", call("refund", '<param name="cents">many</param>'))).toBe(false);
    expect(await accepts("minicpm5", call("save_note", '<param name="text">a < b</param>'))).toBe(false);
    expect(await accepts("minicpm5", call("save_note", '<param name="text"><![CDATA[a < b\nc]]></param>'))).toBe(true);
    expect(await accepts("minicpm5", call("current_time", ""))).toBe(true);
  }, 30_000);
});

// ---- The parser ----

const QWEN_REPLY =
  "<think>\n\n</think>\n\nI'll look the order up.\n\n<tool_call>\n<function=refund>\n<parameter=orderId>\nA-1\n" +
  "</parameter>\n<parameter=cents>\n250\n</parameter>\n<parameter=notify>\nTrue\n</parameter>\n" +
  "</function>\n</tool_call>";
const MINICPM_REPLY =
  '<function name="save_note"><param name="text"><![CDATA[Late order.\nRefund < 300 & sorry.]]></param></function>\n' +
  '<function name="refund"><param name="orderId">A-1</param><param name="cents">250</param>' +
  '<param name="notify">true</param></function>';

describe("parseNativeReply", () => {
  it("reads Qwen3.5's format, typing each value by the tool's schema", () => {
    expect(parseNativeReply(QWEN_REPLY, TOOLS, "qwen3.5")).toEqual({
      kind: "tool_calls",
      text: "I'll look the order up.",
      calls: [{ name: "refund", arguments: { orderId: "A-1", cents: 250, notify: true } }],
    });
  });

  it("keeps a multi-line Qwen3.5 string as it is", () => {
    const reply =
      "<tool_call>\n<function=save_note>\n<parameter=text>\nline one\n  line two\n</parameter>\n" +
      "</function>\n</tool_call>";
    const parsed = parseNativeReply(reply, TOOLS, "qwen3.5");
    expect(parsed).toMatchObject({ calls: [{ name: "save_note", arguments: { text: "line one\n  line two" } }] });
  });

  it("reads MiniCPM5's format, unwrapping CDATA, and reads two calls", () => {
    expect(parseNativeReply(MINICPM_REPLY, TOOLS, "minicpm5")).toEqual({
      kind: "tool_calls",
      text: "",
      calls: [
        { name: "save_note", arguments: { text: "Late order.\nRefund < 300 & sorry." } },
        { name: "refund", arguments: { orderId: "A-1", cents: 250, notify: true } },
      ],
    });
  });

  it("reads a reply with no call as the answer, and a cut-off call as unparseable", () => {
    expect(parseNativeReply("<think>\n\n</think>\n\nIt shipped.", TOOLS, "qwen3.5")).toEqual({
      kind: "answer",
      text: "It shipped.",
    });
    expect(parseNativeReply('<function name="refund"><param name="cents">2', TOOLS, "minicpm5")).toMatchObject({
      kind: "unparseable",
    });
    expect(parseNativeReply("<tool_call>\n<function=refund>\n", TOOLS, "qwen3.5")).toMatchObject({
      kind: "unparseable",
    });
  });
});

// ---- The bridge end to end, against a stand-in engine ----

function engineAnswering(content: string) {
  const sent: NativeEngineRequest[] = [];
  const call: NativeEngineCall = async (request) => {
    sent.push(request);
    return { choices: [{ message: { content }, finish_reason: "stop" }] };
  };
  return { call, sent };
}

/** The reply without the call ids, which each bridge numbers on its own. */
const withoutIds = (result: BridgeResult) => ({
  ...result.reply,
  toolCalls: result.reply.toolCalls.map(({ id: _id, ...call }) => call),
});

describe("nativeBridge", () => {
  const request = CASES[0]?.request as ChatRequest;

  it.each([
    [
      "qwen3.5",
      "<think>\n\n</think>\n\n<tool_call>\n<function=refund>\n<parameter=orderId>\nA-1\n</parameter>\n" +
        "<parameter=cents>\n250\n</parameter>\n</function>\n</tool_call>",
    ],
    ["minicpm5", '<function name="refund"><param name="orderId">A-1</param><param name="cents">250</param></function>'],
  ] as const)("gives %s's call the shape the manual bridge gives the same call", async (family, reply) => {
    const native = engineAnswering(reply);
    const result = await nativeBridge(native.call, { family, maxTokens: 256 }).complete(request);
    const envelope = JSON.stringify({ type: "tool_call", name: "refund", arguments: { orderId: "A-1", cents: 250 } });
    const manualCall: EngineCall = async () => ({
      choices: [{ message: { content: envelope }, finish_reason: "stop" }],
    });
    const manual = await manualBridge(manualCall, { maxTokens: 256 }).complete(request);
    expect(withoutIds(result)).toEqual(withoutIds(manual));
    expect(result.reply.toolCalls[0]?.id).toMatch(/^call_native_\d+$/);
    const sent = native.sent[0];
    expect(sent?.extra_body).toEqual({ enable_thinking: false });
    expect(sent?.response_format).toEqual({
      type: "structural_tag",
      structural_tag: nativeStructuralTag(TOOLS, family),
    });
    expect(sent?.messages).toEqual(nativeMessages(request, family));
  });

  it("sends no constraint without tools and answers in plain text", async () => {
    const engine = engineAnswering("<think>\n\n</think>\n\nHello.");
    const plain: ChatRequest = {
      model: "local",
      messages: [
        { role: "system", content: "Hi." },
        { role: "user", content: "Hi" },
      ],
    };
    const result = await nativeBridge(engine.call, { family: "minicpm5", maxTokens: 64 }).complete(plain);
    expect(engine.sent[0]?.response_format).toBeUndefined();
    expect(result.reply).toEqual({ content: "Hello.", toolCalls: [], finishReason: "stop" });
  });

  it("refuses a response_format, which the book's gateway never sends", async () => {
    const engine = engineAnswering("{}");
    const structured: ChatRequest = { ...request, response_format: { type: "json_object" } };
    await expect(nativeBridge(engine.call, { family: "qwen3.5", maxTokens: 64 }).complete(structured)).rejects.toThrow(
      /response_format/,
    );
  });
});
