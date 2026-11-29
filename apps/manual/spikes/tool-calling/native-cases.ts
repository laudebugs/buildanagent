// The conversations the native bridge is checked on, and the two prompts compared for each: the official chat template
// rendered with @huggingface/jinja, and the bridge's messages wrapped as WebLLM wraps them. test/native-formats.test.ts
// compares them as text, and scripts/native-tokens-check.mjs as token ids. Both read the pinned upstream files in
// native-formats/upstream/, so neither needs the network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Template } from "@huggingface/jinja";
import { argumentsOf } from "../../src/playground/local-model/messages.js";
import type { ChatRequest, ChatTool, ChatToolCall } from "../../src/playground/local-model/types.js";
import { type NativeFamily, nativeMessages } from "./native-bridge.js";
import { type ConvTemplate, webllmPromptArray } from "./webllm-conversation.js";

const DIR = join(import.meta.dirname, "native-formats");

/** One pinned upstream file, as native-formats/pins.json records it. */
export interface PinnedFile {
  readonly repo: string;
  readonly revision: string;
  readonly path: string;
  readonly sha256: string;
  readonly file?: string;
  readonly bytes?: number;
}

/** A model's pins: its official template, its mlc build's chat config and that build's tokenizer. */
export interface ModelPins {
  readonly template: PinnedFile;
  readonly mlcConfig: PinnedFile;
  readonly tokenizer: PinnedFile;
}

/** The two models, by the runner's key, with the family the bridge speaks to each. */
export const NATIVE_MODELS = {
  "qwen3.5-2b": { family: "qwen3.5" },
  "minicpm5-2b": { family: "minicpm5" },
} as const satisfies Record<string, { family: NativeFamily }>;

export type NativeModelKey = keyof typeof NATIVE_MODELS;

/** native-formats/pins.json. */
export function pins(): Record<NativeModelKey, ModelPins> {
  return JSON.parse(readFileSync(join(DIR, "pins.json"), "utf8")).models;
}

/** A pinned file's text, after checking its bytes against the pinned SHA-256. */
export function pinnedText(file: PinnedFile): string {
  if (file.file === undefined) throw new Error(`${file.repo}/${file.path} is not committed`);
  const bytes = readFileSync(join(DIR, file.file));
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== file.sha256) throw new Error(`${file.file} has SHA-256 ${digest}, not the pinned ${file.sha256}`);
  return bytes.toString("utf8");
}

/** What a model's two prompts are built from. */
export interface ModelSources {
  readonly key: NativeModelKey;
  readonly family: NativeFamily;
  readonly template: string;
  readonly config: { readonly conv_template: ConvTemplate; readonly bos_token_id?: number };
}

/** The pinned template and chat config of `key`. */
export function sourcesOf(key: NativeModelKey): ModelSources {
  const pinned = pins()[key];
  return {
    key,
    family: NATIVE_MODELS[key].family,
    template: pinnedText(pinned.template),
    config: JSON.parse(pinnedText(pinned.mlcConfig)),
  };
}

/**
 * Per call id, then per parameter, a past call's non-string argument as Python's Jinja prints it for one template.
 * The templates run under Python in transformers and print such a value with `str()` or `tojson`, which spell
 * `True`, `None`, a repr or a float differently from @huggingface/jinja. So the render is given these strings in
 * place of the values, which both templates write unchanged, and the strings are written by hand from Python's rules,
 * apart from the bridge's own python-values.ts.
 */
export type PythonArguments = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** An argument value both Jinjas print alike: a string, or an integer that JSON.stringify writes as digits. */
const printsAlike = (value: unknown) =>
  typeof value === "string" || (typeof value === "number" && Number.isInteger(value) && Math.abs(value) < 1e21);

/** A call's arguments with each value Python's Jinja would print otherwise replaced by the case's Python string. */
function pythonArguments(call: ChatToolCall, family: NativeFamily, python: PythonArguments | undefined) {
  const args = argumentsOf(call);
  if (typeof args !== "object" || args === null || Array.isArray(args)) return args;
  return Object.fromEntries(
    Object.entries(args).map(([name, value]) => {
      if (printsAlike(value)) return [name, value];
      const printed = python?.[call.id]?.[name];
      if (printed === undefined) throw new Error(`the case gives no Python spelling of ${call.id}'s ${name}`);
      // MiniCPM5's template puts a string with <, & or a newline in CDATA, which it never does for the value itself.
      if (family === "minicpm5" && /[<&\n]/.test(printed)) throw new Error(`${call.id}'s ${name} cannot stand in`);
      return [name, printed];
    }),
  );
}

/**
 * The request's messages as transformers' `apply_chat_template` takes them: tool calls with their arguments as
 * objects, tool results as `tool` messages and text content as strings.
 */
function templateMessages(request: ChatRequest, family: NativeFamily, python: PythonArguments | undefined) {
  return request.messages.map((message) => {
    if (message.role === "tool") return { role: "tool", tool_call_id: message.tool_call_id, content: message.content };
    if (message.role === "assistant") {
      const calls = (message.tool_calls ?? []).map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.function.name, arguments: pythonArguments(call, family, python) },
      }));
      return { role: "assistant", content: message.content ?? "", ...(calls.length > 0 ? { tool_calls: calls } : {}) };
    }
    return { role: message.role === "developer" ? "system" : message.role, content: message.content };
  });
}

/** What the render takes besides the request. */
export interface RenderOptions {
  /**
   * The text of the beginning-of-sequence token, which MiniCPM5's template writes first; the text comparison leaves
   * it "", because WebLLM adds that token as an id (`system_prefix_token_ids`).
   */
  readonly bosToken?: string;
  /** The case's Python spellings for this template's family. */
  readonly python?: PythonArguments | undefined;
}

/**
 * The official template's render of `request`, with the variables the bridge's request fixes: the generation prompt
 * on and thinking off.
 */
export function officialRender(sources: ModelSources, request: ChatRequest, options: RenderOptions = {}): string {
  return new Template(sources.template).render({
    messages: templateMessages(request, sources.family, options.python),
    tools: request.tools ?? [],
    add_generation_prompt: true,
    enable_thinking: false,
    bos_token: options.bosToken ?? "",
  });
}

/** A case's render for `sources`, with the case's Python spellings for that family. */
export const caseRender = (sources: ModelSources, item: NativeCase, bosToken = "") =>
  officialRender(sources, item.request, { bosToken, python: item.python?.[sources.family] });

/** The prompt pieces WebLLM builds from the bridge's messages for `request`. */
export function bridgePieces(sources: ModelSources, request: ChatRequest): string[] {
  return webllmPromptArray(sources.config.conv_template, nativeMessages(request, sources.family), {
    enableThinking: false,
  });
}

const tool = (name: string, description: string, parameters: Record<string, unknown>): ChatTool => ({
  type: "function",
  function: { name, description, parameters },
});

/** The tools every case offers, shaped as our gateway's adapter sends them (zod's JSON schema). */
export const TOOLS: readonly ChatTool[] = [
  tool("get_order_status", "Look up an order's status by its id, such as A-1.", {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: { orderId: { type: "string", description: "The order id" } },
    required: ["orderId"],
    additionalProperties: false,
  }),
  tool("refund", "Refund part of an order, in cents. Costs $$ — use with care.", {
    type: "object",
    properties: { orderId: { type: "string" }, cents: { type: "integer" }, notify: { type: "boolean" } },
    required: ["orderId", "cents"],
  }),
  tool("save_note", "Save a note about the customer; the note may span lines.", {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  }),
  tool("current_time", "The time now, in UTC.", { type: "object", properties: {} }),
  tool("flag_order", "Flag an order for a person to review.", {
    type: "object",
    properties: {
      orderId: { type: "string" },
      urgent: { type: "boolean" },
      assignee: { anyOf: [{ type: "string" }, { type: "null" }] },
      tags: { type: "array", items: { type: "string" } },
      window: {
        type: "object",
        properties: { from: { type: "integer" }, to: { type: "number" }, open: { type: "boolean" } },
      },
      weight: { type: "number" },
    },
    required: ["orderId", "urgent"],
  }),
];

const SYSTEM = {
  role: "system",
  content: "You help with orders. Prices are in US$, and `$&` is literal text.",
} as const;
const ASK = { role: "user", content: "Where is order A-1? Refund it 250 cents if it is late." } as const;
const call = (id: string, name: string, args: Record<string, unknown>) => ({
  id,
  type: "function" as const,
  function: { name, arguments: JSON.stringify(args) },
});

/** One conversation the comparison runs on. */
export interface NativeCase {
  readonly name: string;
  readonly request: ChatRequest;
  /** Each family's Python spellings of the past calls' non-string, non-integer arguments. */
  readonly python?: Readonly<Record<NativeFamily, PythonArguments>>;
}

/** The conversations: the brief's four kinds, and a second query, which moves Qwen3.5's think blocks. */
export const CASES: readonly NativeCase[] = [
  {
    name: "a system prompt, tools and a user message",
    request: { model: "local", tools: TOOLS, messages: [SYSTEM, ASK] },
  },
  {
    name: "one call and its result",
    request: {
      model: "local",
      tools: TOOLS,
      messages: [
        SYSTEM,
        ASK,
        { role: "assistant", content: null, tool_calls: [call("c1", "get_order_status", { orderId: "A-1" })] },
        { role: "tool", tool_call_id: "c1", content: "order A-1 is late: due 2026-11-20" },
      ],
    },
  },
  {
    name: "two results in a row, after text and two calls",
    request: {
      model: "local",
      tools: TOOLS,
      messages: [
        SYSTEM,
        ASK,
        {
          role: "assistant",
          content: "I'll check the order and the time.",
          tool_calls: [call("c1", "get_order_status", { orderId: "A-1" }), call("c2", "current_time", {})],
        },
        { role: "tool", tool_call_id: "c1", content: "  order A-1 is late\n(due 2026-11-20)\n" },
        { role: "tool", tool_call_id: "c2", content: "2026-11-29T10:00:00Z" },
      ],
    },
  },
  {
    name: "a value with a newline, < and &, which MiniCPM5 wraps in CDATA, and typed values",
    request: {
      model: "local",
      tools: TOOLS,
      messages: [
        SYSTEM,
        ASK,
        {
          role: "assistant",
          content: "",
          tool_calls: [
            call("c1", "save_note", { text: "Late order A-1.\nRefund < 300 cents & say sorry." }),
            call("c2", "refund", { orderId: "A-1", cents: 250, notify: true }),
          ],
        },
        { role: "tool", tool_call_id: "c1", content: "saved" },
        { role: "tool", tool_call_id: "c2", content: "refunded 250 cents" },
      ],
    },
    python: { "qwen3.5": { c2: { notify: "True" } }, minicpm5: { c2: { notify: "True" } } },
  },
  {
    name: "a boolean, a null, an array, an object and a float, as Python prints them",
    request: {
      model: "local",
      tools: TOOLS,
      messages: [
        SYSTEM,
        ASK,
        {
          role: "assistant",
          content: null,
          tool_calls: [
            call("c1", "flag_order", {
              orderId: "A-1",
              urgent: true,
              assignee: null,
              tags: ["late", "vip's"],
              window: { from: 9, to: 17.5, open: false },
              weight: 0.00001,
            }),
          ],
        },
        { role: "tool", tool_call_id: "c1", content: "flagged" },
      ],
    },
    // Qwen3.5's template applies `tojson` to the array and the object and `| string` to the rest; MiniCPM5's prints
    // every value with str(), a repr for the array and the object. Python writes 0.00001 as 1e-05.
    python: {
      "qwen3.5": {
        c1: {
          urgent: "True",
          assignee: "None",
          tags: '["late", "vip\'s"]',
          window: '{"from": 9, "to": 17.5, "open": false}',
          weight: "1e-05",
        },
      },
      minicpm5: {
        c1: {
          urgent: "True",
          assignee: "None",
          tags: `['late', "vip's"]`,
          window: "{'from': 9, 'to': 17.5, 'open': False}",
          weight: "1e-05",
        },
      },
    },
  },
  {
    name: "a second query after an answer",
    request: {
      model: "local",
      tools: TOOLS,
      messages: [
        SYSTEM,
        ASK,
        { role: "assistant", content: null, tool_calls: [call("c1", "get_order_status", { orderId: "A-1" })] },
        { role: "tool", tool_call_id: "c1", content: "order A-1 shipped" },
        { role: "assistant", content: "Order A-1 has shipped, so no refund is due." },
        { role: "user", content: "  And order B-2?  " },
        { role: "assistant", content: null, tool_calls: [call("c2", "get_order_status", { orderId: "B-2" })] },
        { role: "tool", tool_call_id: "c2", content: "order B-2 is packed" },
      ],
    },
  },
];
