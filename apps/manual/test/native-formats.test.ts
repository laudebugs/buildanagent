// The native bridge (spikes/tool-calling/native-bridge.ts) against each model's official chat template. For every
// case, the template rendered with @huggingface/jinja must equal, character for character, the prompt that WebLLM
// 0.2.89 builds from the bridge's messages, through the copy of WebLLM's wrapping in webllm-conversation.ts (WebLLM's
// own functions are not exported), with the build's conv_template as the cell overrides it. The upstream files are
// the pinned copies in spikes/tool-calling/native-formats/, so nothing leaves the process and no model runs. The token
// ids are checked by hand with scripts/native-tokens-check.mjs, because the tokenizers are not committed. The parser
// and grammar tests read hand-written replies in each format.
import type { Grammar, Testings } from "@mlc-ai/web-xgrammar";
import { describe, expect, it } from "vitest";
import { NATIVE_CHOICES, NATIVE_FAMILIES } from "../scripts/tool-calling-spike.mjs";
import { lazyEnvelopeMessages } from "../spikes/tool-calling/lazy-envelope-bridge.js";
import {
  answerWithout,
  type Choice,
  type NativeEngineCall,
  type NativeEngineRequest,
  type NativeFamily,
  nativeBridge,
  nativeChoice,
  nativeEngineSettings,
  nativeMessages,
  nativeStructuralTag,
  parseNativeReply,
  smolLm3Framed,
} from "../spikes/tool-calling/native-bridge.js";
import {
  bridgePieces,
  CASES,
  caseRender,
  type ModelSources,
  NATIVE_MODELS,
  type NativeCase,
  type NativeModelKey,
  officialRender,
  pinnedText,
  pins,
  sourcesOf,
  TODAY,
  TOOLS,
} from "../spikes/tool-calling/native-cases.js";
import { loadUmd } from "../spikes/tool-calling/umd.js";
import { webllmPromptArray } from "../spikes/tool-calling/webllm-conversation.js";
import { manualBridge, manualMessages } from "../src/playground/local-model/manual-bridge.js";
import type {
  BridgeResult,
  ChatRequest,
  ChatTool,
  EngineCall,
  EngineMessage,
} from "../src/playground/local-model/types.js";

const KEYS = Object.keys(NATIVE_MODELS) as NativeModelKey[];

describe.each(KEYS)("the native bridge's prompt for %s", (key) => {
  const sources = sourcesOf(key);

  it.each(CASES.map((item) => [item.name, item] as const))("equals the template's render: %s", (_, item) => {
    expect(bridgePieces(sources, item.request).join("")).toBe(caseRender(sources, item));
  });

  it("differs from a template changed by one newline", () => {
    const request = CASES[1]?.request as ChatRequest;
    // Every end of turn the template writes gains a second newline.
    const changed: ModelSources = {
      ...sources,
      template: sources.template.replaceAll("<|im_end|>\\n", "<|im_end|>\\n\\n"),
    };
    expect(changed.template).not.toBe(sources.template);
    expect(bridgePieces(sources, request).join("")).not.toBe(officialRender(changed, request));
  });

  it("differs from a conv_template changed by one newline", () => {
    const request = CASES[0]?.request as ChatRequest;
    const template = sources.config.conv_template;
    const changed = { ...template, seps: template.seps.map((sep) => `${sep}\n`) };
    const messages = nativeMessages(request, sources.family, { today: TODAY });
    const pieces = webllmPromptArray(changed, messages, { enableThinking: false });
    expect(pieces.join("")).not.toBe(officialRender(sources, request));
  });

  it("sends tool results as user messages and ends the prompt in the template's empty think block", () => {
    const request = CASES[2]?.request as ChatRequest;
    const messages = nativeMessages(request, sources.family, { today: TODAY });
    // SmolLM3's template gives each result its own user turn, and its think block one newline after it.
    const smolLm3 = sources.family === "smollm3";
    const roles = ["system", "user", "assistant", "user", ...(smolLm3 ? ["user"] : [])];
    expect(messages.map((message) => message.role)).toEqual(roles);
    const think = smolLm3 ? "<think>\n\n</think>\n" : "<think>\n\n</think>\n\n";
    expect(bridgePieces(sources, request).at(-1)).toBe(`<|im_start|>assistant\n${think}`);
  });
});

describe("the Hermes families' prompts", () => {
  it("writes Qwen3's think block only on a turn with reasoning after the last query", () => {
    const sources = sourcesOf("0.6b");
    const request: ChatRequest = {
      model: "local",
      tools: TOOLS,
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "Time?" },
        {
          role: "assistant",
          content: "<think>\nThe clock tool.\n</think>\n\nChecking.",
          tool_calls: [{ id: "c1", type: "function", function: { name: "current_time", arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: "c1", content: "10:00" },
      ],
    };
    const prompt = bridgePieces(sources, request).join("");
    expect(prompt).toBe(officialRender(sources, request));
    expect(prompt).toContain("<think>\nThe clock tool.\n</think>\n\nChecking.\n<tool_call>");
  });

  it("refuses a SmolLM3 system message that turns thinking on or drops the tools", () => {
    const ask = (content: string): ChatRequest => ({
      model: "local",
      tools: TOOLS,
      messages: [
        { role: "system", content },
        { role: "user", content: "Hi" },
      ],
    });
    expect(() => nativeMessages(ask("Think hard. /think"), "smollm3")).toThrow(/turns SmolLM3's thinking on/);
    expect(() => nativeMessages(ask("/system_override Be brief."), "smollm3")).toThrow(/system_override/);
    const allowed = nativeMessages(ask("Be brief. /no_think"), "smollm3", { today: TODAY });
    expect(allowed[0]?.content).toContain("## Custom Instructions\n\nBe brief.\n\n### Tools");
  });

  it("names the date as SmolLM3's template prints it", () => {
    const system = nativeMessages(CASES[0]?.request as ChatRequest, "smollm3", { today: new Date(2027, 0, 5) })[0];
    expect(system?.content).toContain("Today Date: 05 January 2027\nReasoning Mode: /no_think\n");
  });

  it("has SmolLM3's cell override the build's system template and reply header, as the render needs", () => {
    expect(nativeEngineSettings("smollm3")).toEqual({
      convConfig: {
        system_template: "<|im_start|>system\n{system_message}<|im_end|>\n",
        role_empty_sep: "\n<think>\n\n</think>\n",
      },
    });
    for (const family of ["qwen3.5", "minicpm5", "qwen3"] as const) {
      expect(nativeEngineSettings(family)).toEqual({ extraBody: { enable_thinking: false } });
    }
    // The build's own system template names a fixed reasoning mode and no date.
    const pinned = JSON.parse(pinnedText(pins()["smollm3-3b"].mlcConfig)).conv_template;
    expect(pinned.system_template).toContain("Reasoning Mode: /think");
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

  // The bridge doubles every `$` because WebLLM inserts a content with `replace` into the role's template; for a role
  // without one, WebLLM would insert the content as it is and the doubled `$` would reach the model.
  it.each(KEYS)("give %s's conv_template a template for the system, user and assistant", (key) => {
    const template = sourcesOf(key).config.conv_template;
    expect(template.system_template).toContain("{system_message}");
    expect(template.role_templates?.user).toContain("{user_message}");
    expect(template.role_templates?.assistant).toContain("{assistant_message}");
  });

  it("agree with the runner's NATIVE_FAMILIES", () => {
    const families = Object.fromEntries(KEYS.map((key) => [key, NATIVE_MODELS[key].family]));
    expect(NATIVE_FAMILIES).toEqual(families);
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

/** A tool whose parameters are an untyped enum of strings, a const and an enum of numbers. */
const PICK: readonly ChatTool[] = [
  {
    type: "function",
    function: {
      name: "pick",
      description: "Pick.",
      parameters: {
        type: "object",
        properties: { word: { enum: ["1", "null"] }, mode: { const: "fast" }, count: { enum: [1, 2] } },
      },
    },
  },
];

async function accepts(
  family: NativeFamily,
  text: string,
  tools: readonly ChatTool[] = TOOLS,
  choice: Choice = nativeChoice(family),
): Promise<boolean> {
  const { Grammar, Testings } = await xgrammar();
  const grammar = await Grammar.fromStructuralTag(nativeStructuralTag(tools, family, choice));
  try {
    return await Testings.isGrammarAcceptString(grammar, text);
  } finally {
    grammar.dispose();
  }
}

/** The past calls the official template writes in a case, cut from its render between the think block and the end. */
function renderedCalls(key: NativeModelKey, caseIndex: number): string {
  const render = caseRender(sourcesOf(key), CASES[caseIndex] as NativeCase);
  const turn = render.split("<|im_start|>assistant\n<think>\n\n</think>\n\n")[1] ?? "";
  return turn.slice(0, turn.indexOf("<|im_end|>"));
}

describe("the structural_tag constraint", () => {
  // Case 4's past call holds an array and an object, which MiniCPM5's template writes as Python reprs; the grammar
  // holds a reply's to JSON, so that case is checked for Qwen3.5 only and MiniCPM5's repr is shown refused below.
  it.each([
    ["qwen3.5", "qwen3.5-2b", [1, 2, 3, 4]],
    ["minicpm5", "minicpm5-2b", [1, 2, 3]],
  ] as const)(
    "compiles for %s and accepts the calls its template writes",
    async (family, key, indices) => {
      for (const index of indices) {
        const calls = renderedCalls(key, index);
        expect(calls).not.toBe("");
        expect(await accepts(family, calls)).toBe(true);
      }
      expect(await accepts(family, "Order A-1 has shipped.")).toBe(true);
    },
    30_000,
  );

  it("holds a value of an untyped enum or const of strings to its choices, written as raw text", async () => {
    const qwen = (word: string) =>
      `<tool_call>\n<function=pick>\n<parameter=word>\n${word}\n</parameter>\n</function>\n</tool_call>`;
    expect(await accepts("qwen3.5", qwen("null"), PICK)).toBe(true);
    expect(await accepts("qwen3.5", qwen("maybe"), PICK)).toBe(false);
    const miniCpm = (mode: string) => `<function name="pick"><param name="mode">${mode}</param></function>`;
    expect(await accepts("minicpm5", miniCpm("fast"), PICK)).toBe(true);
    expect(await accepts("minicpm5", miniCpm("slow"), PICK)).toBe(false);
  });

  it("holds an opened Qwen3.5 call to a known tool and its parameters' types", async () => {
    const call = (name: string, body: string) => `<tool_call>\n<function=${name}>\n${body}</function>\n</tool_call>`;
    expect(await accepts("qwen3.5", call("delete_everything", ""))).toBe(false);
    expect(await accepts("qwen3.5", call("refund", "<parameter=cents>\nmany\n</parameter>\n"))).toBe(false);
    expect(await accepts("qwen3.5", call("refund", "<parameter=cents>\n250\n</parameter>\n"))).toBe(true);
    expect(await accepts("qwen3.5", call("save_note", "<parameter=text>\ntwo\nlines < & ok\n</parameter>\n"))).toBe(
      true,
    );
    // A text value may hold the end tags, unless the parameter's own follows a newline.
    const tags = "<parameter=text>\nsee </parameter> and </function>\n</tool_call> here\n</parameter>\n";
    expect(await accepts("qwen3.5", call("save_note", tags))).toBe(true);
    expect(await accepts("qwen3.5", call("flag_order", "<parameter=urgent>\nTrue\n</parameter>\n"))).toBe(true);
    expect(await accepts("qwen3.5", call("flag_order", "<parameter=assignee>\nNone\n</parameter>\n"))).toBe(true);
    expect(await accepts("qwen3.5", call("flag_order", "<parameter=urgent>\nNone\n</parameter>\n"))).toBe(false);
  }, 30_000);

  it("holds an opened MiniCPM5 call to a known tool, and a string with <, & or a newline to CDATA", async () => {
    const call = (name: string, body: string) => `<function name="${name}">${body}</function>`;
    expect(await accepts("minicpm5", call("delete_everything", ""))).toBe(false);
    expect(await accepts("minicpm5", call("refund", '<param name="cents">many</param>'))).toBe(false);
    expect(await accepts("minicpm5", call("save_note", '<param name="text">a < b</param>'))).toBe(false);
    expect(await accepts("minicpm5", call("save_note", '<param name="text"><![CDATA[a < b\nc]]></param>'))).toBe(true);
    expect(await accepts("minicpm5", call("current_time", ""))).toBe(true);
    const cdata = '<param name="text"><![CDATA[a </param> b </function> c]]></param>';
    expect(await accepts("minicpm5", call("save_note", cdata))).toBe(true);
    expect(await accepts("minicpm5", call("flag_order", '<param name="tags">["a</param>"]</param>'))).toBe(true);
    expect(await accepts("minicpm5", call("flag_order", '<param name="urgent">True</param>'))).toBe(true);
    expect(await accepts("minicpm5", call("flag_order", `<param name="tags">['late']</param>`))).toBe(false);
  }, 30_000);
});

/** A Hermes call as both templates ask for it. */
const hermes = (name: string, args: string) => `<tool_call>\n{"name": "${name}", "arguments": ${args}}\n</tool_call>`;
const REFUND = hermes("refund", '{"orderId": "A-1", "cents": 250}');

/** The first past assistant turn of a case's render, after the reply header and its think block. */
function hermesTurn(key: "smollm3-3b" | "0.6b", caseIndex: number): string {
  const render = caseRender(sourcesOf(key), CASES[caseIndex] as NativeCase);
  const turn = render.split("<|im_start|>assistant\n")[1] ?? "";
  return turn.slice(0, turn.indexOf("<|im_end|>")).replace("<think>\n\n</think>\n", "");
}

describe("the Hermes forced choice", () => {
  it.each(["qwen3", "smollm3"] as const)(
    "compiles for %s and accepts the call-only turns its template writes",
    async (family) => {
      const key = family === "qwen3" ? "0.6b" : "smollm3-3b";
      for (const index of [1, 3, 4]) {
        const calls = hermesTurn(key, index);
        expect(calls.startsWith("<tool_call>\n")).toBe(true);
        expect(await accepts(family, calls)).toBe(true);
      }
      // Case 2's turn has text before its calls, which the choice refuses.
      expect(hermesTurn(key, 2)).toMatch(/^I'll check/);
      expect(await accepts(family, hermesTurn(key, 2))).toBe(false);
    },
    30_000,
  );

  it("accepts one call, two calls with whitespace around them, and a plain answer", async () => {
    expect(await accepts("qwen3", REFUND)).toBe(true);
    expect(await accepts("qwen3", `\n ${REFUND}\n\n\t${hermes("current_time", "{}")}\n`)).toBe(true);
    expect(await accepts("qwen3", "Order A-1 has shipped.\nNo refund is due; see <tools> or <tool_cal")).toBe(true);
    expect(await accepts("qwen3", "")).toBe(true);
  }, 30_000);

  it("refuses text before a call, text after one, an unknown tool and a wrongly typed argument", async () => {
    expect(await accepts("qwen3", `I'll refund it. ${REFUND}`)).toBe(false);
    expect(await accepts("qwen3", `${REFUND}\nDone.`)).toBe(false);
    expect(await accepts("qwen3", "An answer <tool_call> that opens a call partway")).toBe(false);
    expect(await accepts("qwen3", hermes("delete_everything", "{}"))).toBe(false);
    expect(await accepts("qwen3", hermes("refund", '{"orderId": "A-1", "cents": "many"}'))).toBe(false);
    expect(await accepts("smollm3", hermes("flag_order", '{"orderId": "A-1", "urgent": "yes"}'))).toBe(false);
    expect(await accepts("smollm3", hermes("flag_order", '{"orderId": "A-1", "urgent": true}'))).toBe(true);
  }, 30_000);

  it("compiles for a single tool", async () => {
    const single = TOOLS.filter((tool) => tool.function.name === "current_time");
    expect(await accepts("qwen3", hermes("current_time", "{}"), single)).toBe(true);
    expect(await accepts("qwen3", REFUND, single)).toBe(false);
  });
});

describe("the choice", () => {
  const families = ["qwen3.5", "minicpm5", "qwen3", "smollm3"] as const;

  it("keeps each family's own choice when a cell names none, and the runner agrees", () => {
    expect(Object.fromEntries(families.map((family) => [family, nativeChoice(family)]))).toEqual({
      "qwen3.5": "lazy",
      minicpm5: "lazy",
      qwen3: "forced",
      smollm3: "forced",
    });
    expect(NATIVE_CHOICES).toEqual(Object.fromEntries(families.map((family) => [family, nativeChoice(family)])));
    for (const family of families) {
      expect(nativeStructuralTag(TOOLS, family)).toEqual(nativeStructuralTag(TOOLS, family, nativeChoice(family)));
    }
  });

  it("leaves the Hermes forced choice exactly as T81i and T93 measured it", () => {
    const single = TOOLS.filter((tool) => tool.function.name === "current_time");
    const whitespace = { type: "regex", pattern: "[ \\t\\r\\n]*" };
    // The answer regex as it was written by hand before answerWithout() wrote it.
    const answer =
      "([^<]|<((t(o(o(l(_(c(a(l(l)?)?)?)?)?)?)?)?)?<)*([^<t]|t[^<o]|to[^<o]|too[^<l]|tool[^<_]|tool_[^<c]|" +
      "tool_c[^<a]|tool_ca[^<l]|tool_cal[^<l]|tool_call[^<>]))*(<((t(o(o(l(_(c(a(l(l)?)?)?)?)?)?)?)?)?<)*" +
      "(t(o(o(l(_(c(a(l(l)?)?)?)?)?)?)?)?)?)?";
    expect(answerWithout("<tool_call>")).toBe(answer);
    expect(nativeStructuralTag(single, "qwen3")).toEqual({
      type: "structural_tag",
      format: {
        type: "or",
        elements: [
          {
            type: "tags_with_separator",
            tags: [{ type: "tag", begin: "", content: { type: "regex", pattern: answer }, end: "" }],
            separator: "\n",
            at_least_one: true,
          },
          {
            type: "sequence",
            elements: [
              whitespace,
              { type: "const_string", value: "<tool_call>\n" },
              {
                type: "tags_with_separator",
                tags: [
                  {
                    type: "tag",
                    begin: "",
                    content: {
                      type: "sequence",
                      elements: [
                        {
                          type: "sequence",
                          elements: [
                            { type: "const_string", value: '{"name": "current_time", "arguments": ' },
                            { type: "json_schema", json_schema: { type: "object", properties: {} } },
                            { type: "const_string", value: "}" },
                          ],
                        },
                        { type: "const_string", value: "\n</tool_call>" },
                        whitespace,
                      ],
                    },
                    end: "",
                  },
                ],
                separator: "<tool_call>\n",
                at_least_one: true,
              },
            ],
          },
        ],
      },
    });
  });

  it("writes an answer regex only for a word whose first character occurs once and that holds no newline", () => {
    expect(answerWithout('<function name="')).toContain('[^<"]');
    expect(() => answerWithout("<a<")).toThrow(/occurs nowhere else/);
    expect(() => answerWithout("<a\nb")).toThrow(/no newline/);
  });

  it("sends the cell's choice, and reads the reply as the family's own choice would", async () => {
    const engine = engineAnswering('<function name="current_time"></function>');
    const bridge = nativeBridge(engine.call, { family: "minicpm5", choice: "forced", maxTokens: 64 });
    const result = await bridge.complete(CASES[0]?.request as ChatRequest);
    const forced = nativeStructuralTag(TOOLS, "minicpm5", "forced");
    expect(engine.sent[0]?.response_format).toEqual({ type: "structural_tag", structural_tag: forced });
    expect(forced).not.toEqual(nativeStructuralTag(TOOLS, "minicpm5"));
    expect(result.reply.toolCalls.map((call) => call.function.name)).toEqual(["current_time"]);
  });
});

describe("the forced choice for Qwen3.5 and MiniCPM5", () => {
  const qwenCall = (orderId: string) =>
    "<tool_call>\n<function=get_order_status>\n<parameter=orderId>\n" +
    `${orderId}\n</parameter>\n</function>\n</tool_call>`;
  const miniCpmCall = (orderId: string) =>
    `<function name="get_order_status"><param name="orderId">${orderId}</param></function>`;

  it.each([
    ["qwen3.5", "qwen3.5-2b", [1, 3, 4]],
    ["minicpm5", "minicpm5-2b", [1, 3]],
  ] as const)(
    "compiles for %s and accepts the call-only turns its template writes, but not text before a call",
    async (family, key, indices) => {
      for (const index of indices) {
        const calls = renderedCalls(key, index);
        expect(calls).not.toBe("");
        expect(await accepts(family, calls, TOOLS, "forced")).toBe(true);
      }
      expect(renderedCalls(key, 2)).toMatch(/^I'll check/);
      expect(await accepts(family, renderedCalls(key, 2), TOOLS, "forced")).toBe(false);
      expect(await accepts(family, renderedCalls(key, 2), TOOLS, "lazy")).toBe(true);
    },
    30_000,
  );

  it.each([
    ["qwen3.5", qwenCall, "see <tool_call", "see <tool_call> here"],
    ["minicpm5", miniCpmCall, 'see <function name=x or <function name"', 'see <function name="x"> here'],
  ] as const)(
    "holds %s to calls only or an answer that never opens a call",
    async (family, call, near, opened) => {
      expect(await accepts(family, call("A-1"), TOOLS, "forced")).toBe(true);
      expect(await accepts(family, `\n ${call("A-1")}\n\n\t${call("B-2")}\n`, TOOLS, "forced")).toBe(true);
      expect(await accepts(family, "Order A-1 has shipped.", TOOLS, "forced")).toBe(true);
      expect(await accepts(family, `It shipped; ${near}`, TOOLS, "forced")).toBe(true);
      expect(await accepts(family, opened, TOOLS, "forced")).toBe(false);
      expect(await accepts(family, `${call("A-1")}\nDone.`, TOOLS, "forced")).toBe(false);
      expect(await accepts(family, `I'll check. ${call("A-1")}`, TOOLS, "forced")).toBe(false);
    },
    30_000,
  );

  it("holds a forced call to a known tool and its parameters' types, as the lazy choice does", async () => {
    const qwen = (name: string, body: string) => `<tool_call>\n<function=${name}>\n${body}</function>\n</tool_call>`;
    expect(await accepts("qwen3.5", qwen("delete_everything", ""), TOOLS, "forced")).toBe(false);
    expect(await accepts("qwen3.5", qwen("refund", "<parameter=cents>\nmany\n</parameter>\n"), TOOLS, "forced")).toBe(
      false,
    );
    expect(await accepts("qwen3.5", qwen("current_time", ""), TOOLS, "forced")).toBe(true);
    const miniCpm = (name: string, body: string) => `<function name="${name}">${body}</function>`;
    expect(await accepts("minicpm5", miniCpm("refund", '<param name="cents">many</param>'), TOOLS, "forced")).toBe(
      false,
    );
    expect(await accepts("minicpm5", miniCpm("current_time", ""), TOOLS, "forced")).toBe(true);
  }, 30_000);

  it.each(["qwen3.5", "minicpm5"] as const)("compiles the forced choice for %s with a single tool", async (family) => {
    const single = TOOLS.filter((tool) => tool.function.name === "get_order_status");
    const call = family === "qwen3.5" ? qwenCall("A-1") : miniCpmCall("A-1");
    expect(await accepts(family, call, single, "forced")).toBe(true);
    expect(await accepts(family, "Shipped.", single, "forced")).toBe(true);
  });
});

describe("the lazy choice for SmolLM3", () => {
  it("lets text come before and after a Hermes call, and still holds the call to a known tool", async () => {
    expect(await accepts("smollm3", `I'll refund it.\n${REFUND}`, TOOLS, "lazy")).toBe(true);
    expect(await accepts("smollm3", `${REFUND}\nDone.`, TOOLS, "lazy")).toBe(true);
    expect(await accepts("smollm3", "It shipped.", TOOLS, "lazy")).toBe(true);
    expect(await accepts("smollm3", `First ${hermes("delete_everything", "{}")}`, TOOLS, "lazy")).toBe(false);
    expect(await accepts("smollm3", hermes("refund", '{"orderId": "A-1", "cents": "many"}'), TOOLS, "lazy")).toBe(
      false,
    );
    // Case 2's turn has text before its calls, which the forced choice refuses and the lazy one takes.
    expect(await accepts("smollm3", hermesTurn("smollm3-3b", 2), TOOLS, "lazy")).toBe(true);
  }, 30_000);

  it("reads the calls a lazy reply makes, with the text around them", () => {
    expect(parseNativeReply(`I'll refund it.\n${REFUND}\nDone.`, TOOLS, "smollm3")).toEqual({
      kind: "tool_calls",
      text: "I'll refund it.\n\nDone.",
      calls: [{ name: "refund", arguments: { orderId: "A-1", cents: 250 } }],
    });
  });
});

describe("SmolLM3's framing of the envelope", () => {
  const sources = sourcesOf("smollm3-3b");
  // WebLLM reads `$` in a content as a replacement pattern, and the envelope bridges, like the manual bridge on every
  // model, send it unescaped; so these requests hold no `$`, which TOOLS' refund and the cases' system prompt do.
  const tools = TOOLS.filter((tool) => tool.function.name !== "refund");
  const request: ChatRequest = {
    model: "local",
    tools,
    messages: [
      { role: "system", content: "You help with orders." },
      { role: "user", content: "Where is order A-1?" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "c1", type: "function", function: { name: "get_order_status", arguments: '{"orderId":"A-1"}' } },
        ],
      },
      { role: "tool", tool_call_id: "c1", content: "order A-1 shipped" },
      { role: "assistant", content: "Order A-1 has shipped." },
      { role: "user", content: "And B-2?" },
    ],
  };

  /** The official template's render of the envelope's messages, which list the tools in their own system prompt. */
  const render = (messages: readonly EngineMessage[]) =>
    officialRender(sources, { model: "local", messages: messages as ChatRequest["messages"] });

  it.each([
    ["forced", manualMessages],
    ["lazy", lazyEnvelopeMessages],
  ] as const)("frames the %s envelope as the template does, with the system turn ended", (_, write) => {
    const messages = write(request);
    const prompt = webllmPromptArray(sources.config.conv_template, smolLm3Framed(messages, TODAY)).join("");
    // Without tools the template never ends its system turn: its `<|im_end|>` sits inside the tools branch.
    const official = render(messages);
    const systemEnd = official.indexOf("<|im_start|>user\n");
    expect(official.slice(0, systemEnd)).not.toContain("<|im_end|>");
    expect(prompt).toBe(`${official.slice(0, systemEnd)}<|im_end|>\n${official.slice(systemEnd)}`);
    expect(prompt).toContain("Reasoning Mode: /no_think\n\n## Custom Instructions\n\nYou help with orders.\n\n");
    expect(prompt.endsWith("<|im_start|>assistant\n<think>\n\n</think>\n")).toBe(true);
  });

  it("is needed: the build's own conv_template thinks, names no date and writes WebLLM's think block", () => {
    const build = JSON.parse(pinnedText(pins()["smollm3-3b"].mlcConfig)).conv_template;
    const prompt = webllmPromptArray(build, manualMessages(request), { enableThinking: false }).join("");
    expect(prompt).toContain("Reasoning Mode: /think\n");
    expect(prompt).not.toContain("Today Date:");
    expect(prompt).toContain("<|im_start|>assistant\n{");
    expect(prompt.endsWith("<|im_start|>assistant\n<think>\n\n</think>\n\n")).toBe(true);
    expect(prompt).not.toBe(render(manualMessages(request)));
  });

  it("refuses messages without a system message first", () => {
    expect(() => smolLm3Framed([{ role: "user", content: "Hi" }], TODAY)).toThrow(/system message first/);
  });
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

  it("reads None and null as null for a parameter that is not a string", () => {
    const qwen =
      "<tool_call>\n<function=flag_order>\n<parameter=orderId>\nNone\n</parameter>\n" +
      "<parameter=assignee>\nNone\n</parameter>\n<parameter=urgent>\nnull\n</parameter>\n</function>\n</tool_call>";
    expect(parseNativeReply(qwen, TOOLS, "qwen3.5")).toMatchObject({
      calls: [{ name: "flag_order", arguments: { orderId: "None", assignee: null, urgent: null } }],
    });
    const miniCpm =
      '<function name="flag_order"><param name="assignee">null</param><param name="weight">None</param></function>';
    expect(parseNativeReply(miniCpm, TOOLS, "minicpm5")).toMatchObject({
      calls: [{ name: "flag_order", arguments: { assignee: null, weight: null } }],
    });
  });

  it("keeps a name of Object's prototype, such as constructor, as text rather than a value", () => {
    const reply =
      "<tool_call>\n<function=flag_order>\n<parameter=assignee>\nconstructor\n</parameter>\n" +
      "<parameter=urgent>\ntoString\n</parameter>\n</function>\n</tool_call>";
    expect(parseNativeReply(reply, TOOLS, "qwen3.5")).toMatchObject({
      calls: [{ name: "flag_order", arguments: { assignee: "constructor", urgent: "toString" } }],
    });
  });

  it("reads an untyped enum or const of strings as text, and one of numbers as a number", () => {
    const tools = PICK;
    const reply =
      '<function name="pick"><param name="word">1</param><param name="mode">fast</param>' +
      '<param name="count">2</param></function>';
    expect(parseNativeReply(reply, tools, "minicpm5")).toMatchObject({
      calls: [{ name: "pick", arguments: { word: "1", mode: "fast", count: 2 } }],
    });
  });

  it("reads end tags inside a value as the value's text", () => {
    const qwen =
      "<tool_call>\n<function=save_note>\n<parameter=text>\nsee </parameter> and </function>\n</tool_call> here\n" +
      "</parameter>\n</function>\n</tool_call>";
    expect(parseNativeReply(qwen, TOOLS, "qwen3.5")).toMatchObject({
      calls: [{ name: "save_note", arguments: { text: "see </parameter> and </function>\n</tool_call> here" } }],
    });
    const miniCpm =
      '<function name="save_note"><param name="text"><![CDATA[a </param> b </function> c]]></param></function>' +
      '<function name="flag_order"><param name="tags">["x</param>", "y"]</param></function>';
    expect(parseNativeReply(miniCpm, TOOLS, "minicpm5")).toEqual({
      kind: "tool_calls",
      text: "",
      calls: [
        { name: "save_note", arguments: { text: "a </param> b </function> c" } },
        { name: "flag_order", arguments: { tags: ["x</param>", "y"] } },
      ],
    });
  });

  it("keeps the text before, between and after the calls", () => {
    const call = (orderId: string) =>
      `<tool_call>\n<function=get_order_status>\n<parameter=orderId>\n${orderId}\n</parameter>\n` +
      "</function>\n</tool_call>";
    const reply = `First A-1.\n\n${call("A-1")}\nThen B-2.\n${call("B-2")}\nDone.`;
    expect(parseNativeReply(reply, TOOLS, "qwen3.5")).toEqual({
      kind: "tool_calls",
      text: "First A-1.\n\nThen B-2.\n\nDone.",
      calls: [
        { name: "get_order_status", arguments: { orderId: "A-1" } },
        { name: "get_order_status", arguments: { orderId: "B-2" } },
      ],
    });
  });

  it("reads Hermes calls as JSON, two in a row, with text outside them kept", () => {
    const reply = `${REFUND}\n${hermes("flag_order", '{"orderId": "A-1", "urgent": true, "tags": ["</tool_call>"]}')}`;
    expect(parseNativeReply(reply, TOOLS, "qwen3")).toEqual({
      kind: "tool_calls",
      text: "",
      calls: [
        { name: "refund", arguments: { orderId: "A-1", cents: 250 } },
        { name: "flag_order", arguments: { orderId: "A-1", urgent: true, tags: ["</tool_call>"] } },
      ],
    });
    expect(parseNativeReply(`First.\n${REFUND}\nThen.`, TOOLS, "smollm3")).toMatchObject({
      kind: "tool_calls",
      text: "First.\n\nThen.",
    });
    const encoded = '<tool_call>\n{"name": "refund", "arguments": "{\\"cents\\": 1}"}\n</tool_call>';
    expect(parseNativeReply(encoded, TOOLS, "qwen3")).toMatchObject({
      calls: [{ name: "refund", arguments: { cents: 1 } }],
    });
  });

  it("reads a Hermes reply without a call as the answer, and a broken call as unparseable", () => {
    expect(parseNativeReply("It shipped.", TOOLS, "smollm3")).toEqual({ kind: "answer", text: "It shipped." });
    expect(parseNativeReply('<tool_call>\n{"name": "refund", "argu', TOOLS, "qwen3")).toMatchObject({
      kind: "unparseable",
    });
    expect(parseNativeReply("<tool_call>\n[1]\n</tool_call>", TOOLS, "qwen3")).toMatchObject({ kind: "unparseable" });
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
    ["qwen3", REFUND],
    ["smollm3", REFUND],
  ] as const)("gives %s's call the shape the manual bridge gives the same call", async (family, reply) => {
    const native = engineAnswering(reply);
    const result = await nativeBridge(native.call, { family, maxTokens: 256, today: () => TODAY }).complete(request);
    const envelope = JSON.stringify({ type: "tool_call", name: "refund", arguments: { orderId: "A-1", cents: 250 } });
    const manualCall: EngineCall = async () => ({
      choices: [{ message: { content: envelope }, finish_reason: "stop" }],
    });
    const manual = await manualBridge(manualCall, { maxTokens: 256 }).complete(request);
    expect(withoutIds(result)).toEqual(withoutIds(manual));
    expect(result.reply.toolCalls[0]?.id).toMatch(/^call_native_\d+$/);
    const sent = native.sent[0];
    expect(sent?.extra_body).toEqual(nativeEngineSettings(family).extraBody);
    expect(sent?.response_format).toEqual({
      type: "structural_tag",
      structural_tag: nativeStructuralTag(TOOLS, family),
    });
    expect(sent?.messages).toEqual(nativeMessages(request, family, { today: TODAY }));
  });

  /** The calls the manual bridge gives for `calls`, one envelope per reply, as it would over successive turns. */
  async function manualCalls(calls: readonly { name: string; arguments: Record<string, unknown> }[]) {
    const results = [];
    for (const item of calls) {
      const envelope = JSON.stringify({ type: "tool_call", ...item });
      const manualCall: EngineCall = async () => ({
        choices: [{ message: { content: envelope }, finish_reason: "stop" }],
      });
      results.push(withoutIds(await manualBridge(manualCall, { maxTokens: 256 }).complete(request)));
    }
    return { toolCalls: results.flatMap((result) => result.toolCalls), finishReason: results[0]?.finishReason };
  }

  const status = (orderId: string) => ({ name: "get_order_status", arguments: { orderId } });
  const flag = { name: "flag_order", arguments: { orderId: "A-1", urgent: true, tags: ["late"] } };

  it.each([
    [
      "qwen3.5",
      "two calls",
      "<tool_call>\n<function=get_order_status>\n<parameter=orderId>\nA-1\n</parameter>\n</function>\n</tool_call>\n" +
        "<tool_call>\n<function=flag_order>\n<parameter=orderId>\nA-1\n</parameter>\n<parameter=urgent>\nTrue\n" +
        '</parameter>\n<parameter=tags>\n["late"]\n</parameter>\n</function>\n</tool_call>',
      [status("A-1"), flag],
      null,
    ],
    [
      "qwen3.5",
      "text before a call",
      "I'll check.\n\n<tool_call>\n<function=get_order_status>\n<parameter=orderId>\nB-2\n</parameter>\n" +
        "</function>\n</tool_call>",
      [status("B-2")],
      "I'll check.",
    ],
    [
      "minicpm5",
      "two calls",
      '<function name="get_order_status"><param name="orderId">A-1</param></function>\n<function name="flag_order">' +
        '<param name="orderId">A-1</param><param name="urgent">True</param>' +
        '<param name="tags">["late"]</param></function>',
      [status("A-1"), flag],
      null,
    ],
    [
      "minicpm5",
      "text before a call",
      'I\'ll check.\n<function name="get_order_status"><param name="orderId">B-2</param></function>',
      [status("B-2")],
      "I'll check.",
    ],
    [
      "qwen3",
      "two calls",
      `${hermes("get_order_status", '{"orderId": "A-1"}')}\n` +
        hermes("flag_order", '{"orderId": "A-1", "urgent": true, "tags": ["late"]}'),
      [status("A-1"), flag],
      null,
    ],
  ] as const)("gives %s's %s the tool calls the manual bridge gives them", async (family, _, reply, calls, content) => {
    const native = withoutIds(
      await nativeBridge(engineAnswering(reply).call, { family, maxTokens: 256 }).complete(request),
    );
    expect({ toolCalls: native.toolCalls, finishReason: native.finishReason }).toEqual(await manualCalls(calls));
    expect(native.content).toBe(content);
  });

  it("refuses a message holding {function_string}, which WebLLM would delete", () => {
    const sneaky: ChatRequest = {
      ...request,
      messages: [...request.messages, { role: "user", content: "{function_string}" }],
    };
    expect(() => nativeMessages(sneaky, "qwen3.5")).toThrow(/function_string/);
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
