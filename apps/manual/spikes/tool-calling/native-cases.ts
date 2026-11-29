// The conversations the native bridge is checked on, and the two prompts compared for each: the official chat template
// rendered with @huggingface/jinja, and the bridge's messages wrapped as WebLLM wraps them. test/native-formats.test.ts
// compares them as text, and scripts/native-tokens-check.mjs as token ids. Both read the pinned upstream files in
// native-formats/upstream/, so neither needs the network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Template } from "@huggingface/jinja";
import { argumentsOf } from "../../src/playground/local-model/messages.js";
import type { ChatRequest, ChatTool } from "../../src/playground/local-model/types.js";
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
 * The request's messages as transformers' `apply_chat_template` takes them: tool calls with their arguments as
 * objects, tool results as `tool` messages and text content as strings.
 */
function templateMessages(request: ChatRequest) {
  return request.messages.map((message) => {
    if (message.role === "tool") return { role: "tool", tool_call_id: message.tool_call_id, content: message.content };
    if (message.role === "assistant") {
      const calls = (message.tool_calls ?? []).map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.function.name, arguments: argumentsOf(call) },
      }));
      return { role: "assistant", content: message.content ?? "", ...(calls.length > 0 ? { tool_calls: calls } : {}) };
    }
    return { role: message.role === "developer" ? "system" : message.role, content: message.content };
  });
}

/**
 * The official template's render of `request`, with the variables the bridge's request fixes: the generation prompt
 * on and thinking off. `bosToken` is the text of the beginning-of-sequence token, which MiniCPM5's template writes
 * first; the text comparison passes "", because WebLLM adds that token as an id (`system_prefix_token_ids`).
 */
export function officialRender(sources: ModelSources, request: ChatRequest, bosToken = ""): string {
  return new Template(sources.template).render({
    messages: templateMessages(request),
    tools: request.tools ?? [],
    add_generation_prompt: true,
    enable_thinking: false,
    bos_token: bosToken,
  });
}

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
