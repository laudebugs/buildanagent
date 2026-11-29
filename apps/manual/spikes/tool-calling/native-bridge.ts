// The native bridge: tool calling in each model's own trained format, for the two families whose official chat
// templates the spike checks offline, Qwen3.5 (Qwen/Qwen3.5-2B) and MiniCPM5 (openbmb/MiniCPM5-2B). The manual bridge
// asks every model for one JSON envelope; this one writes the tools, the past calls and the tool results exactly as the
// family's chat_template.jinja renders them, constrains the reply with WebLLM's structural_tag response format, and
// reads back the call format the template teaches:
//
//   Qwen3.5    <tool_call>\n<function=NAME>\n<parameter=P>\nVALUE\n</parameter>\n</function>\n</tool_call>
//   MiniCPM5   <function name="NAME"><param name="P">VALUE</param></function>, VALUE in <![CDATA[...]]> when it holds
//              <, & or a newline
//
// WebLLM 0.2.89 does not run the Jinja template; it wraps each message with the build's `conv_template`
// (webllm-conversation.ts). So the bridge writes each message's content to be what the template puts between the
// role header and `<|im_end|>`, and test/native-formats.test.ts checks that the wrapped prompt equals the template's
// render, character for character. Three consequences follow from the wrapping:
//
// - Tool results go in a user message. Both templates write them in a user turn as `<tool_response>` blocks, merging
//   consecutive results, and Qwen3.5 2B's `conv_template` has no tool role, so WebLLM would refuse a `tool` message.
// - Thinking is off: the bridge sends `enable_thinking: false`, and WebLLM then writes the empty think block that
//   both templates write for it into the reply header.
// - Every `$` in a content is doubled, because WebLLM inserts contents with `String.replace` and a string
//   replacement, which reads `$$` as one `$` and `$&` as a pattern.
//
// Past assistant turns carry what the template writes for them: Qwen3.5 an empty think block after the last user
// query only, MiniCPM5 an empty think block on every assistant turn. An argument value is written as
// @huggingface/jinja renders it: a string as itself, an object or array as Python-style JSON, a number or boolean as
// JavaScript prints it (`true`). Python's Jinja, which transformers uses, writes `True` for a boolean, and for
// MiniCPM5 a Python repr for an object; the parser accepts both spellings.
//
// The reply's arguments are typed by the tool's JSON schema the way the template serialised them: a string-typed
// parameter keeps its text, anything else is read as JSON (with Python's True, False and None accepted).
import type { StructuralTag, StructuralTagFormat, TagFormat } from "@mlc-ai/web-xgrammar";
import {
  argumentsOf,
  conversationOf,
  finishOf,
  idFactory,
  maxTokensOf,
  systemOf,
  textOf,
  usageOf,
} from "../../src/playground/local-model/messages.js";
import { splitReasoning } from "../../src/playground/local-model/reasoning.js";
import type {
  BridgeResult,
  ChatBridge,
  ChatMessage,
  ChatRequest,
  ChatTool,
  ChatToolCall,
  EngineMessage,
  EngineRequest,
  EngineResponse,
  JsonObject,
} from "../../src/playground/local-model/types.js";

/** The model families whose own formats the bridge speaks. */
export type NativeFamily = "qwen3.5" | "minicpm5";

/** What `nativeBridge()` takes besides the engine. */
export interface NativeBridgeOptions {
  readonly family: NativeFamily;
  /** The most output tokens one answer may use. */
  readonly maxTokens: number;
}

/** The engine request the bridge sends: the shared one, with WebLLM's structural_tag response format. */
export type NativeEngineRequest = Omit<EngineRequest, "response_format"> & {
  readonly response_format?: { readonly type: "structural_tag"; readonly structural_tag: StructuralTag };
};

/** Sends one request to the engine, as `EngineCall` does for the other bridges. */
export type NativeEngineCall = (request: NativeEngineRequest, signal?: AbortSignal) => Promise<EngineResponse>;

/** One tool call read from a reply. */
export interface NativeCall {
  readonly name: string;
  readonly arguments: JsonObject;
}

/** What the model's reply reads as. */
export type NativeReply =
  | { readonly kind: "tool_calls"; readonly text: string; readonly calls: readonly NativeCall[] }
  | { readonly kind: "answer"; readonly text: string }
  | { readonly kind: "unparseable"; readonly text: string; readonly reason: string };

// The text both templates write between the tools' JSON lines and the end of the system turn, verbatim.
const QWEN_TOOLS_HEAD = "# Tools\n\nYou have access to the following functions:\n\n<tools>";
const QWEN_TOOLS_TAIL =
  "\n</tools>\n\nIf you choose to call a function ONLY reply in the following format with NO suffix:\n\n<tool_call>\n" +
  "<function=example_function_name>\n<parameter=example_parameter_1>\nvalue_1\n</parameter>\n" +
  "<parameter=example_parameter_2>\nThis is the value for the second parameter\nthat can span\nmultiple lines\n" +
  "</parameter>\n</function>\n</tool_call>\n\n<IMPORTANT>\nReminder:\n- Function calls MUST follow the specified " +
  "format: an inner <function=...></function> block must be nested within <tool_call></tool_call> XML tags\n" +
  "- Required parameters MUST be specified\n- You may provide optional reasoning for your function call in natural " +
  "language BEFORE the function call, but NOT after\n- If there is no function call available, answer the question " +
  "like normal with your current knowledge and do not tell the user about function calls\n</IMPORTANT>";
const MINICPM_TOOLS_HEAD =
  "# Tools\n\nYou are provided with function signatures within <tools></tools> XML tags:\n<tools>";
const MINICPM_TOOLS_TAIL =
  "\n</tools>\n\nTool usage guidelines:\n- You may call zero or more functions. If no function calls are needed, " +
  "just answer normally and do not include any <function ... </function>.\n- When calling a function, return an XML " +
  'object within <function ... </function> using:\n<function name="function-name"><param name="param-name">' +
  "param-value</param></function>\n- param-value may be multi-line. If it contains <, & or newline characters, wrap " +
  'it in a CDATA block: <param name="param-name"><![CDATA[...multi-line value...]]></param>';
const EMPTY_THINK = "<think>\n\n</think>\n\n";

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A value as Jinja's `tojson` writes it: JSON with Python's `", "` and `": "` separators, non-ASCII kept. */
function pythonJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(", ")}]`;
  if (isObject(value)) {
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => `${JSON.stringify(key)}: ${pythonJson(item)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** An argument value as the template prints it outside `tojson`: see the header for the spelling. */
function printed(value: unknown, family: NativeFamily): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) || isObject(value)) return pythonJson(value);
  // @huggingface/jinja prints none as "" and refuses `none|string`, which Qwen3.5's template applies; Python prints
  // "None" for both, so Qwen3.5 takes Python's spelling.
  if (value === null || value === undefined) return family === "qwen3.5" ? "None" : "";
  return String(value);
}

// Python's str.lstrip("\n") and rstrip("\n"), which the templates apply around a think block.
const lstripNewlines = (text: string) => text.replace(/^\n+/, "");
const rstripNewlines = (text: string) => text.replace(/\n+$/, "");

/** WebLLM reads `$$` as `$` when it inserts a content, so each `$` is doubled to arrive as itself. */
const escapedForWebLLM = (text: string) => text.replaceAll("$", "$$$$");

/** The tools' block of the system turn, as the family's template writes it. */
function toolsBlock(tools: readonly ChatTool[], family: NativeFamily): string {
  const lines = tools.map((tool) => `\n${pythonJson(tool)}`).join("");
  return family === "qwen3.5"
    ? `${QWEN_TOOLS_HEAD}${lines}${QWEN_TOOLS_TAIL}`
    : `${MINICPM_TOOLS_HEAD}${lines}${MINICPM_TOOLS_TAIL}`;
}

/**
 * The system turn's content, or undefined when the template writes none. With no tools and no system message,
 * Qwen3.5's template writes no system turn, but WebLLM then sends the build's default system message: the one case
 * the bridge cannot match, which the book's tool loops never send.
 */
function systemContent(request: ChatRequest, family: NativeFamily): string | undefined {
  const tools = request.tools ?? [];
  const first = request.messages[0];
  const hasSystem = first !== undefined && (first.role === "system" || first.role === "developer");
  const system = systemOf(request);
  if (family === "qwen3.5") {
    const trimmed = system.trim();
    if (tools.length > 0) return toolsBlock(tools, family) + (hasSystem && trimmed !== "" ? `\n\n${trimmed}` : "");
    return hasSystem ? trimmed : undefined;
  }
  if (tools.length === 0) return hasSystem && system !== "" ? system : undefined;
  const definitions = toolsBlock(tools, family);
  if (!hasSystem) return definitions.trimStart();
  return system.includes("<tool_def_sep>")
    ? system.replaceAll("<tool_def_sep>", definitions)
    : `${system}\n\n${definitions}`;
}

/** Qwen3.5's tool calls after an assistant's text: each a `<tool_call>` block, the first after a blank line. */
function qwenCalls(text: string, calls: readonly ChatToolCall[]): string {
  return calls
    .map((call, index) => {
      const lead = index > 0 ? "\n" : text.trim() !== "" ? "\n\n" : "";
      const args = argumentsOf(call);
      const parameters = Object.entries(isObject(args) ? args : {})
        .map(([name, value]) => `<parameter=${name}>\n${printed(value, "qwen3.5")}\n</parameter>\n`)
        .join("");
      return `${lead}<tool_call>\n<function=${call.function.name}>\n${parameters}</function>\n</tool_call>`;
    })
    .join("");
}

/** MiniCPM5's tool calls: each a `<function>` element on its own line, CDATA around a string with <, & or newline. */
function miniCpmCalls(text: string, calls: readonly ChatToolCall[]): string {
  return calls
    .map((call, index) => {
      const lead = index > 0 || text !== "" ? "\n" : "";
      const args = argumentsOf(call);
      const parameters = Object.entries(isObject(args) ? args : {})
        .map(([name, value]) => {
          const raw =
            typeof value === "string" && /[<&\n]/.test(value) ? `<![CDATA[${value}]]>` : printed(value, "minicpm5");
          return `<param name="${name}">${raw}</param>`;
        })
        .join("");
      return `${lead}<function name="${call.function.name}">${parameters}</function>`;
    })
    .join("");
}

/** A past assistant turn's text split from a think block it carries, as both templates split it. */
function splitThink(content: string): { reasoning: string; text: string } {
  if (!content.includes("</think>")) return { reasoning: "", text: content };
  const before = content.split("</think>")[0] ?? "";
  return {
    reasoning: lstripNewlines(rstripNewlines(before).split("<think>").at(-1) ?? ""),
    text: lstripNewlines(content.split("</think>").at(-1) ?? ""),
  };
}

/** An assistant turn's content as the family's template writes it; `afterQuery`: it follows the last user query. */
function assistantContent(
  message: Extract<ChatMessage, { role: "assistant" }>,
  family: NativeFamily,
  afterQuery: boolean,
): string {
  const calls = message.tool_calls ?? [];
  if (family === "qwen3.5") {
    const { reasoning, text } = splitThink(textOf(message.content).trim());
    const head = afterQuery ? `<think>\n${reasoning.trim()}\n</think>\n\n${text}` : text;
    return head + qwenCalls(text, calls);
  }
  const content = textOf(message.content);
  const { reasoning, text } = splitThink(content);
  let head: string;
  if (reasoning !== "") head = `<think>\n${reasoning.replace(/^\n+|\n+$/g, "")}\n</think>\n\n${lstripNewlines(text)}`;
  else if (!text.includes("<think>") && !text.includes("</think>")) head = EMPTY_THINK + lstripNewlines(text);
  else head = text;
  return head + miniCpmCalls(text, calls);
}

/** Whether a user turn's text is only tool results, which Qwen3.5's template does not count as a query. */
const isToolResponses = (text: string) => text.startsWith("<tool_response>") && text.endsWith("</tool_response>");

/** The conversation as engine messages whose wrapped prompt is the family's template render. */
export function nativeMessages(request: ChatRequest, family: NativeFamily): EngineMessage[] {
  const plain: EngineMessage[] = [];
  const system = systemContent(request, family);
  if (system !== undefined) plain.push({ role: "system", content: system });
  const conversation = conversationOf(request);
  const userText = (content: string) => (family === "qwen3.5" ? content.trim() : content);
  let lastQuery = -1;
  conversation.forEach((message, index) => {
    if (message.role === "user" && !isToolResponses(userText(textOf(message.content)))) lastQuery = index;
  });
  if (lastQuery < 0 && family === "qwen3.5") throw new Error("Qwen3.5's template needs a user query in messages");
  let results: string[] = [];
  const flush = () => {
    if (results.length > 0) plain.push({ role: "user", content: results.join("\n") });
    results = [];
  };
  conversation.forEach((message, index) => {
    if (message.role === "tool") {
      results.push(`<tool_response>\n${userText(message.content)}\n</tool_response>`);
      return;
    }
    flush();
    if (message.role === "assistant") {
      plain.push({ role: "assistant", content: assistantContent(message, family, index > lastQuery) });
    } else if (message.role === "user") {
      plain.push({ role: "user", content: userText(textOf(message.content)) });
    } else {
      throw new Error("a system message must come first");
    }
  });
  flush();
  return plain.map((message) => ({ ...message, content: escapedForWebLLM(message.content) }) as EngineMessage);
}

// ---- The constraint ----

/** A tool's parameters schema without `$schema`, which a grammar compiler need not read. */
function parametersOf(tool: ChatTool): JsonObject {
  const { $schema: _ignored, ...rest } = tool.function.parameters ?? {};
  return rest;
}

/** The tool's parameters, by name, with their schemas. */
function propertiesOf(tool: ChatTool): [string, JsonObject][] {
  const properties = parametersOf(tool).properties;
  if (!isObject(properties)) return [];
  return Object.entries(properties).map(([name, schema]) => [name, isObject(schema) ? schema : {}]);
}

/** Whether the template writes the parameter's value as raw text: a string, or a schema that names no type. */
function isTextSchema(schema: JsonObject): boolean {
  const type = schema.type;
  if (type === undefined) return !("anyOf" in schema || "oneOf" in schema || "enum" in schema || "const" in schema);
  return type === "string" || (Array.isArray(type) && type.includes("string"));
}

/** A value's format: free text for a string, which ends at the parameter's end tag, and JSON for anything else. */
function qwenValue(schema: JsonObject): StructuralTagFormat {
  return isTextSchema(schema) ? { type: "any_text" } : { type: "json_schema", json_schema: schema };
}

// MiniCPM5's string value: plain text without <, & or a newline, or any text in a CDATA section.
const MINICPM_TEXT: StructuralTagFormat = {
  type: "or",
  elements: [
    { type: "regex", pattern: "[^<&\\n]*" },
    { type: "tag", begin: "<![CDATA[", content: { type: "any_text" }, end: "]]>" },
  ],
};

// xgrammar 0.1.27 refuses an empty const_string and an empty separator (both compile errors, checked in Node), so a
// tool without parameters closes its call inside the tag's content, and MiniCPM5's parameters, which the template
// writes with nothing between them, end their tags one character early and take the `>` as the separator.

/** Qwen3.5's tag for one tool. */
function qwenTag(tool: ChatTool): TagFormat {
  const name = tool.function.name;
  const properties = propertiesOf(tool);
  if (properties.length === 0) {
    return {
      type: "tag",
      begin: `<tool_call>\n<function=${name}>\n`,
      content: { type: "const_string", value: "</function>" },
      end: "\n</tool_call>",
    };
  }
  return {
    type: "tag",
    begin: `<tool_call>\n<function=${name}>\n`,
    content: {
      type: "tags_with_separator",
      separator: "\n",
      at_least_one: true,
      tags: properties.map(([parameter, schema]) => ({
        type: "tag",
        begin: `<parameter=${parameter}>\n`,
        content: qwenValue(schema),
        end: "\n</parameter>",
      })),
    },
    end: "\n</function>\n</tool_call>",
  };
}

/** MiniCPM5's tag for one tool. */
function miniCpmTag(tool: ChatTool): TagFormat {
  const name = tool.function.name;
  const properties = propertiesOf(tool);
  if (properties.length === 0) {
    return {
      type: "tag",
      begin: `<function name="${name}"`,
      content: { type: "const_string", value: ">" },
      end: "</function>",
    };
  }
  return {
    type: "tag",
    begin: `<function name="${name}">`,
    content: {
      type: "tags_with_separator",
      separator: ">",
      at_least_one: true,
      tags: properties.map(([parameter, schema]) => ({
        type: "tag",
        begin: `<param name="${parameter}">`,
        content: isTextSchema(schema) ? MINICPM_TEXT : { type: "json_schema", json_schema: schema },
        end: "</param",
      })),
    },
    end: "></function>",
  };
}

/**
 * The structural_tag constraint for a request's tools: free text, until the model opens the family's call tag; from
 * there the call must name a known tool and give that tool's parameters, each value of its schema's type. A tool with
 * parameters must be given at least one, and a required parameter left out is left to the SDK's own check.
 */
export function nativeStructuralTag(tools: readonly ChatTool[], family: NativeFamily): StructuralTag {
  return {
    type: "structural_tag",
    format: {
      type: "triggered_tags",
      triggers: [family === "qwen3.5" ? "<tool_call>" : '<function name="'],
      tags: tools.map(family === "qwen3.5" ? qwenTag : miniCpmTag),
    },
  };
}

// ---- The parser ----

const QWEN_CALL = /<tool_call>\s*<function=([^>\n]+)>\n?([\s\S]*?)<\/function>\s*<\/tool_call>/g;
const QWEN_PARAMETER = /<parameter=([^>\n]+)>\n?([\s\S]*?)\n?<\/parameter>/g;
const MINICPM_CALL = /<function name="([^"]+)">([\s\S]*?)<\/function>/g;
const MINICPM_PARAMETER = /<param name="([^"]+)">([\s\S]*?)<\/param>/g;
const CDATA = /^<!\[CDATA\[([\s\S]*)\]\]>$/;

/** A JSON text, or Python's spelling of a literal, as a value; undefined when it is neither. */
function literalOf(text: string): unknown {
  const trimmed = text.trim();
  const python: Record<string, unknown> = { True: true, False: false, None: null };
  if (trimmed in python) return python[trimmed];
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/** A parameter's text as the value its schema asks for: text for a string, else JSON, else the text itself. */
function typedValue(text: string, schema: JsonObject | undefined): unknown {
  if (schema === undefined || isTextSchema(schema)) return text;
  return literalOf(text) ?? text;
}

/** The calls a reply makes, read with the family's patterns, and the text before the first. */
function callsIn(text: string, tools: readonly ChatTool[], family: NativeFamily) {
  const schemas = new Map(tools.map((tool) => [tool.function.name, new Map(propertiesOf(tool))]));
  const [call, parameter] = family === "qwen3.5" ? [QWEN_CALL, QWEN_PARAMETER] : [MINICPM_CALL, MINICPM_PARAMETER];
  const calls: NativeCall[] = [];
  let first: number | undefined;
  for (const match of text.matchAll(call)) {
    first ??= match.index;
    const name = (match[1] ?? "").trim();
    const properties = schemas.get(name);
    const args: JsonObject = {};
    for (const [, key = "", raw = ""] of (match[2] ?? "").matchAll(parameter)) {
      const value = family === "minicpm5" ? (CDATA.exec(raw)?.[1] ?? raw) : raw;
      args[key.trim()] = typedValue(value, properties?.get(key.trim()));
    }
    calls.push({ name, arguments: args });
  }
  return { calls, before: text.slice(0, first ?? text.length).trim() };
}

/** Reads a reply in the family's format as tool calls, an answer, or neither, with the reason. */
export function parseNativeReply(output: string, tools: readonly ChatTool[], family: NativeFamily): NativeReply {
  const text = splitReasoning(output).text;
  const { calls, before } = callsIn(text, tools, family);
  if (calls.length > 0) return { kind: "tool_calls", text: before, calls };
  const opener = family === "qwen3.5" ? "<tool_call>" : "<function name=";
  if (tools.length > 0 && text.includes(opener)) {
    return { kind: "unparseable", text, reason: `the reply opens ${opener} but holds no complete call` };
  }
  return { kind: "answer", text };
}

const nextCallId = idFactory("call_native_");

/** The parsed reply as the bridge's answer: tool calls in the shape the manual bridge gives them. */
function resultOf(
  parsed: NativeReply,
  raw: string,
  finish: string | null | undefined,
  usage: ReturnType<typeof usageOf>,
): BridgeResult {
  const reasoning = splitReasoning(raw).reasoning;
  const extra = { ...(usage ? { usage } : {}), ...(reasoning !== "" ? { reasoning } : {}) };
  if (parsed.kind === "tool_calls") {
    const toolCalls: ChatToolCall[] = parsed.calls.map((call) => ({
      id: nextCallId(),
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    }));
    const content = parsed.text === "" ? null : parsed.text;
    return { reply: { content, toolCalls, finishReason: "tool_calls", ...extra }, diagnostics: { raw } };
  }
  const finishReason = finishOf(finish, false);
  const diagnostics = parsed.kind === "unparseable" ? { raw, parseError: parsed.reason } : { raw };
  return { reply: { content: parsed.text, toolCalls: [], finishReason, ...extra }, diagnostics };
}

/** Creates the native bridge for `options.family`. `call` is the engine's `chat.completions.create`, bound. */
export function nativeBridge(call: NativeEngineCall, options: NativeBridgeOptions): ChatBridge {
  return {
    name: `webllm-native-${options.family}`,
    async complete(request, signal) {
      if (request.response_format !== undefined && request.response_format.type !== "text") {
        throw new Error("the native bridge does not take response_format; the book's gateway never sends one");
      }
      const tools = request.tools ?? [];
      const response = await call(
        {
          messages: nativeMessages(request, options.family),
          ...(tools.length > 0
            ? {
                response_format: { type: "structural_tag", structural_tag: nativeStructuralTag(tools, options.family) },
              }
            : {}),
          max_tokens: maxTokensOf(request, options.maxTokens),
          extra_body: { enable_thinking: false },
          stream: false,
        },
        signal,
      );
      const choice = response.choices[0];
      const raw = choice?.message.content ?? "";
      return resultOf(parseNativeReply(raw, tools, options.family), raw, choice?.finish_reason, usageOf(response));
    },
  };
}
