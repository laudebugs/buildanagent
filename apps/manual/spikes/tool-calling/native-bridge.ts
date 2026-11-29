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
// Each family is one entry of FAMILIES below, which holds everything the bridge does differently for it.
//
// WebLLM 0.2.89 does not run the Jinja template; it wraps each message with the build's `conv_template`
// (webllm-conversation.ts). So the bridge writes each message's content to be what the template puts between the
// role header and `<|im_end|>`, and test/native-formats.test.ts checks that the wrapped prompt equals the template's
// render, character for character. Four consequences follow from the wrapping:
//
// - Tool results go in a user message. Both templates write them in a user turn as `<tool_response>` blocks, merging
//   consecutive results, and Qwen3.5 2B's `conv_template` has no tool role, so WebLLM would refuse a `tool` message.
// - Thinking is off: the bridge sends `enable_thinking: false`, and WebLLM then writes the empty think block that
//   both templates write for it into the reply header.
// - Every `$` in a content is doubled, because WebLLM inserts a content into its role's entry in the conv_template's
//   `role_templates` (or into `system_template`) with `String.replace` and a string replacement, which reads `$$` as
//   one `$` and `$&` as a pattern. The doubling suits only a role with an entry: for a role without one WebLLM uses the
//   content as it is, and the doubled `$` would reach the model doubled. Both pinned conv_templates have entries for
//   user and assistant, which the test checks.
// - A user or assistant content may not hold `{function_string}`: WebLLM deletes the first one after the insert, so
//   the bridge refuses it rather than send the model a prompt the template never wrote.
//
// Past assistant turns carry what the template writes for them: Qwen3.5 an empty think block after the last user
// query only, MiniCPM5 an empty think block on every assistant turn. An argument value is written as Python's Jinja
// prints it, because transformers runs the template under Python (python-values.ts). Qwen3.5's template applies
// `tojson` to an object or array and `| string` to anything else (`True`, `None`, `1e-05`). MiniCPM5's prints every
// value with `str()` (a repr such as `['a', True]` for an array).
//
// The reply's arguments are typed by the tool's JSON schema the way the template serialised them: a string-typed
// parameter keeps its text, anything else is read as JSON (with Python's True, False and None accepted).
import type { StructuralTag, StructuralTagFormat, TagFormat } from "@mlc-ai/web-xgrammar";
import {
  argumentsOf,
  bridgeResultOf,
  conversationOf,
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
import { pythonJson, pythonStr } from "./python-values.js";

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

/**
 * What the model's reply reads as. `text` is the reply's text outside every call: before, between and after them,
 * each stretch trimmed and the stretches joined by a blank line.
 */
export type NativeReply =
  | { readonly kind: "tool_calls"; readonly text: string; readonly calls: readonly NativeCall[] }
  | { readonly kind: "answer"; readonly text: string }
  | { readonly kind: "unparseable"; readonly text: string; readonly reason: string };

/** How a reply's calls are read: where a call opens, where each parameter opens, where its value ends, the close. */
interface CallSyntax {
  /** A call's opening, with the tool's name in group 1. Global. */
  readonly open: RegExp;
  /** A parameter's opening at the position, with its name in group 1. Sticky. */
  readonly parameter: RegExp;
  /** The call's close at the position. Sticky. */
  readonly close: RegExp;
  /** The value that starts at `from`, and the index just past the parameter's end tag; undefined when it is cut off. */
  value(text: string, from: number, schema: JsonObject | undefined): { raw: string; end: number } | undefined;
}

/** Everything the bridge does differently for one family. */
interface Family {
  /** The template's text before and after the tools' JSON lines, verbatim. */
  readonly toolsHead: string;
  readonly toolsTail: string;
  /** The system turn's content from the tools' block (undefined without tools), or undefined when it writes none. */
  system(tools: string | undefined, system: string, hasSystem: boolean): string | undefined;
  /** A user message's or tool result's text as the template writes it. */
  userText(text: string): string;
  /**
   * Whether the template needs the last user query that is not only tool results: Qwen3.5's writes a think block
   * only on the assistant turns after it, and refuses a conversation without one.
   */
  readonly needsLastQuery: boolean;
  /** A past assistant turn's text before its calls, and the text the calls' writer reads. */
  assistant(content: string, afterQuery: boolean): { head: string; text: string };
  /** One past call as the template writes it, after the turn's `text`; `index` counts the turn's calls. */
  writeCall(call: ChatToolCall, index: number, text: string): string;
  /** The structural tag for one tool's call. */
  tag(tool: ChatTool): TagFormat;
  /** The text that opens a call, which triggers the tags. */
  readonly trigger: string;
  /** The shortest text that shows the reply began a call, so a reply without a complete one is unparseable. */
  readonly opener: string;
  readonly syntax: CallSyntax;
}

const EMPTY_THINK = "<think>\n\n</think>\n\n";

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Python's str.lstrip("\n") and rstrip("\n"), which the templates apply around a think block.
const lstripNewlines = (text: string) => text.replace(/^\n+/, "");
const rstripNewlines = (text: string) => text.replace(/\n+$/, "");

/** A past assistant turn's text split from a think block it carries, as both templates split it. */
function splitThink(content: string): { reasoning: string; text: string } {
  if (!content.includes("</think>")) return { reasoning: "", text: content };
  const before = content.split("</think>")[0] ?? "";
  return {
    reasoning: lstripNewlines(rstripNewlines(before).split("<think>").at(-1) ?? ""),
    text: lstripNewlines(content.split("</think>").at(-1) ?? ""),
  };
}

/** A past call's arguments as the template iterates them. */
const argumentEntries = (call: ChatToolCall) => {
  const args = argumentsOf(call);
  return Object.entries(isObject(args) ? args : {});
};

// ---- Reading a reply ----

const NOT_LITERAL = Symbol("not a literal");

/** A JSON text, or Python's spelling of a literal, as a value; NOT_LITERAL when it is neither. */
function literalOf(text: string): unknown {
  const trimmed = text.trim();
  const python: Record<string, unknown> = { True: true, False: false, None: null };
  if (Object.hasOwn(python, trimmed)) return python[trimmed];
  try {
    return JSON.parse(trimmed);
  } catch {
    return NOT_LITERAL;
  }
}

/**
 * Whether the template writes the parameter's value as raw text: a string, a schema that names no type, or an untyped
 * `enum` or `const` whose values are all strings.
 */
function isTextSchema(schema: JsonObject): boolean {
  const type = schema.type;
  if (type === undefined) {
    if (Array.isArray(schema.enum)) return schema.enum.every((value) => typeof value === "string");
    if ("const" in schema) return typeof schema.const === "string";
    return !("anyOf" in schema || "oneOf" in schema);
  }
  return type === "string" || (Array.isArray(type) && type.includes("string"));
}

/** A parameter's text as the value its schema asks for: text for a string, else JSON, else the text itself. */
function typedValue(text: string, schema: JsonObject | undefined): unknown {
  if (schema === undefined || isTextSchema(schema)) return text;
  const value = literalOf(text);
  return value === NOT_LITERAL ? text : value;
}

/** The value from `from` to the first `end`, and the index past `end`; undefined when `end` never comes. */
function valueUntil(text: string, from: number, end: string) {
  const at = text.indexOf(end, from);
  return at < 0 ? undefined : { raw: text.slice(from, at), end: at + end.length };
}

// Qwen3.5's grammar ends a value at the first "\n</parameter>". A text value may hold any other text, `</parameter>`
// and `</function>` included, and a JSON value cannot hold that newline, which JSON escapes inside a string.
const QWEN_SYNTAX: CallSyntax = {
  open: /<tool_call>\s*<function=([^>\n]+)>/g,
  parameter: /\s*<parameter=([^>\n]+)>\n/y,
  close: /\s*<\/function>\s*<\/tool_call>/y,
  value: (text, from) => valueUntil(text, from, "\n</parameter>"),
};

const CDATA_OPEN = "<![CDATA[";
const MINICPM_PARAM_END = "</param>";

// MiniCPM5's grammar allows three values: a CDATA section, which ends only at `]]>` and may hold `</param>` or
// `</function>`; plain text without `<`, which ends at the first `<`; and JSON, whose strings may hold `</param>`, so
// a JSON value ends at the first `</param>` before which the text parses.
const MINICPM_SYNTAX: CallSyntax = {
  open: /<function name="([^"]+)">/g,
  parameter: /\s*<param name="([^"]+)">/y,
  close: /\s*<\/function>/y,
  value(text, from, schema) {
    if (text.startsWith(CDATA_OPEN, from)) {
      const section = valueUntil(text, from + CDATA_OPEN.length, "]]>");
      if (section === undefined || !text.startsWith(MINICPM_PARAM_END, section.end)) return undefined;
      return { raw: section.raw, end: section.end + MINICPM_PARAM_END.length };
    }
    const first = valueUntil(text, from, MINICPM_PARAM_END);
    if (first === undefined || schema === undefined || isTextSchema(schema)) return first;
    for (let next: typeof first | undefined = first; next !== undefined; ) {
      const raw = text.slice(from, next.end - MINICPM_PARAM_END.length);
      if (literalOf(raw) !== NOT_LITERAL) return { raw, end: next.end };
      next = valueUntil(text, next.end, MINICPM_PARAM_END);
    }
    return first;
  },
};

/** The call that opens with `opening`, read to its close, or undefined when it is cut off or malformed. */
function readCall(
  text: string,
  opening: RegExpExecArray,
  syntax: CallSyntax,
  properties: ReadonlyMap<string, JsonObject> | undefined,
): { call: NativeCall; end: number } | undefined {
  const name = (opening[1] ?? "").trim();
  const args: JsonObject = {};
  let position = opening.index + opening[0].length;
  for (;;) {
    syntax.close.lastIndex = position;
    const close = syntax.close.exec(text);
    if (close !== null) return { call: { name, arguments: args }, end: position + close[0].length };
    syntax.parameter.lastIndex = position;
    const parameter = syntax.parameter.exec(text);
    if (parameter === null) return undefined;
    const key = (parameter[1] ?? "").trim();
    const schema = properties?.get(key);
    const value = syntax.value(text, position + parameter[0].length, schema);
    if (value === undefined) return undefined;
    args[key] = typedValue(value.raw, schema);
    position = value.end;
  }
}

/** The calls a reply makes, read with the family's syntax, and its text outside them. */
function callsIn(text: string, tools: readonly ChatTool[], syntax: CallSyntax) {
  const schemas = new Map(tools.map((tool) => [tool.function.name, new Map(propertiesOf(tool))]));
  const calls: NativeCall[] = [];
  const outside: string[] = [];
  let last = 0;
  const open = new RegExp(syntax.open);
  for (let opening = open.exec(text); opening !== null; opening = open.exec(text)) {
    const read = readCall(text, opening, syntax, schemas.get((opening[1] ?? "").trim()));
    if (read === undefined) continue;
    outside.push(text.slice(last, opening.index));
    calls.push(read.call);
    last = read.end;
    open.lastIndex = read.end;
  }
  outside.push(text.slice(last));
  const rest = outside.map((stretch) => stretch.trim()).filter((stretch) => stretch !== "");
  return { calls, text: rest.join("\n\n") };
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

// Qwen3.5's value: free text for a string, which ends at the parameter's end tag, and JSON for anything else. The
// grammar is built from tags rather than xgrammar's `qwen_xml_parameter` format, for two reasons in 0.1.27. That
// format's string (its `xml_string` rule, printed by Grammar.toString()) refuses a raw newline, `<`, `>` and `&`,
// which Qwen3.5's template writes inside a value as they are. It also fixes the parameters to the schema's order.
const qwenValue = (schema: JsonObject): StructuralTagFormat =>
  isTextSchema(schema) ? textValue(schema, { type: "any_text" }) : jsonValue(schema);

/** An untyped enum's or const's strings, which the template writes as raw text; undefined for any other schema. */
function textChoicesOf(schema: JsonObject): string[] | undefined {
  if (schema.type !== undefined) return undefined;
  const choices = Array.isArray(schema.enum) ? schema.enum : "const" in schema ? [schema.const] : undefined;
  return choices?.every((choice) => typeof choice === "string") ? (choices as string[]) : undefined;
}

/**
 * A text value's grammar: one of its choices, written as raw text, when the schema is an untyped enum or const of
 * strings, so the grammar still holds the call to them; `free` otherwise, or when a choice cannot be written as it
 * is (xgrammar refuses an empty const_string, and `plain` says which characters the family can write unwrapped).
 */
function textValue(schema: JsonObject, free: StructuralTagFormat, plain = (_: string) => true): StructuralTagFormat {
  const choices = textChoicesOf(schema);
  if (choices === undefined || choices.length === 0 || !choices.every((c) => c !== "" && plain(c))) return free;
  const elements = choices.map((value): StructuralTagFormat => ({ type: "const_string", value }));
  return elements.length === 1 ? (elements[0] as StructuralTagFormat) : { type: "or", elements };
}

/** The Python spellings of the booleans and the null a schema allows, as both templates print them in past calls. */
function pythonLiteralsOf(schema: JsonObject): string[] {
  const types = [schema.type].flat();
  const literals = [
    ...(types.includes("boolean") ? ["True", "False"] : []),
    ...(types.includes("null") ? ["None"] : []),
    ...[schema.const, ...(Array.isArray(schema.enum) ? schema.enum : [])].flatMap((value) =>
      value === true ? ["True"] : value === false ? ["False"] : value === null ? ["None"] : [],
    ),
  ];
  const branches = [schema.anyOf, schema.oneOf].flatMap((list) => (Array.isArray(list) ? list : []));
  return [...new Set([...literals, ...branches.filter(isObject).flatMap(pythonLiteralsOf)])];
}

/**
 * A value of a non-string schema: JSON, or the Python spelling of a boolean or null the schema allows, since the
 * template writes `True` and `None` in past calls and the parser reads them back. MiniCPM5's template also writes an
 * object or array as a Python repr (`['a', True]`), which this grammar does not allow: the reply's value must be JSON.
 */
function jsonValue(schema: JsonObject): StructuralTagFormat {
  const json: StructuralTagFormat = { type: "json_schema", json_schema: schema };
  const literals = pythonLiteralsOf(schema);
  return literals.length === 0
    ? json
    : { type: "or", elements: [json, { type: "regex", pattern: literals.join("|") }] };
}

// MiniCPM5's string value: plain text without <, & or a newline, or any text in a CDATA section.
const MINICPM_TEXT: StructuralTagFormat = {
  type: "or",
  elements: [
    { type: "regex", pattern: "[^<&\\n]*" },
    { type: "tag", begin: CDATA_OPEN, content: { type: "any_text" }, end: "]]>" },
  ],
};

// xgrammar 0.1.27 refuses an empty const_string and an empty separator (both compile errors, checked in Node). So a
// tool without parameters closes its call inside the tag's content. MiniCPM5's parameters, which the template writes
// with nothing between them, end their tags one character early and take the `>` as the separator.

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
        content: isTextSchema(schema) ? textValue(schema, MINICPM_TEXT, (c) => !/[<&\n]/.test(c)) : jsonValue(schema),
        end: "</param",
      })),
    },
    end: "></function>",
  };
}

// ---- The families ----

/** The tools' JSON lines, as both templates write them with `tojson`. */
const toolLines = (tools: readonly ChatTool[]) => tools.map((tool) => `\n${pythonJson(tool)}`).join("");

const FAMILIES = {
  "qwen3.5": {
    toolsHead: "# Tools\n\nYou have access to the following functions:\n\n<tools>",
    toolsTail:
      "\n</tools>\n\nIf you choose to call a function ONLY reply in the following format with NO suffix:\n\n" +
      "<tool_call>\n<function=example_function_name>\n<parameter=example_parameter_1>\nvalue_1\n</parameter>\n" +
      "<parameter=example_parameter_2>\nThis is the value for the second parameter\nthat can span\nmultiple lines\n" +
      "</parameter>\n</function>\n</tool_call>\n\n<IMPORTANT>\nReminder:\n- Function calls MUST follow the specified " +
      "format: an inner <function=...></function> block must be nested within <tool_call></tool_call> XML tags\n" +
      "- Required parameters MUST be specified\n- You may provide optional reasoning for your function call in " +
      "natural language BEFORE the function call, but NOT after\n- If there is no function call available, answer " +
      "the question like normal with your current knowledge and do not tell the user about function calls\n" +
      "</IMPORTANT>",
    system(tools, system, hasSystem) {
      const trimmed = system.trim();
      if (tools !== undefined) return tools + (hasSystem && trimmed !== "" ? `\n\n${trimmed}` : "");
      return hasSystem ? trimmed : undefined;
    },
    userText: (text) => text.trim(),
    needsLastQuery: true,
    assistant(content, afterQuery) {
      const { reasoning, text } = splitThink(content.trim());
      return { head: afterQuery ? `<think>\n${reasoning.trim()}\n</think>\n\n${text}` : text, text };
    },
    writeCall(call, index, text) {
      const lead = index > 0 ? "\n" : text.trim() !== "" ? "\n\n" : "";
      const parameters = argumentEntries(call)
        .map(([name, value]) => {
          const printed = Array.isArray(value) || isObject(value) ? pythonJson(value) : pythonStr(value);
          return `<parameter=${name}>\n${printed}\n</parameter>\n`;
        })
        .join("");
      return `${lead}<tool_call>\n<function=${call.function.name}>\n${parameters}</function>\n</tool_call>`;
    },
    tag: qwenTag,
    trigger: "<tool_call>",
    opener: "<tool_call>",
    syntax: QWEN_SYNTAX,
  },
  minicpm5: {
    toolsHead: "# Tools\n\nYou are provided with function signatures within <tools></tools> XML tags:\n<tools>",
    toolsTail:
      "\n</tools>\n\nTool usage guidelines:\n- You may call zero or more functions. If no function calls are needed, " +
      "just answer normally and do not include any <function ... </function>.\n- When calling a function, return an " +
      'XML object within <function ... </function> using:\n<function name="function-name"><param name="param-name">' +
      "param-value</param></function>\n- param-value may be multi-line. If it contains <, & or newline characters, " +
      'wrap it in a CDATA block: <param name="param-name"><![CDATA[...multi-line value...]]></param>',
    system(tools, system, hasSystem) {
      if (tools === undefined) return hasSystem && system !== "" ? system : undefined;
      if (!hasSystem) return tools.trimStart();
      return system.includes("<tool_def_sep>") ? system.replaceAll("<tool_def_sep>", tools) : `${system}\n\n${tools}`;
    },
    userText: (text) => text,
    needsLastQuery: false,
    assistant(content) {
      const { reasoning, text } = splitThink(content);
      if (reasoning !== "") {
        return { head: `<think>\n${reasoning.replace(/^\n+|\n+$/g, "")}\n</think>\n\n${lstripNewlines(text)}`, text };
      }
      if (!text.includes("<think>") && !text.includes("</think>"))
        return { head: EMPTY_THINK + lstripNewlines(text), text };
      return { head: text, text };
    },
    writeCall(call, index, text) {
      const lead = index > 0 || text !== "" ? "\n" : "";
      const parameters = argumentEntries(call)
        .map(([name, value]) => {
          // Only a string gets CDATA: the template tests `is string` before it looks for <, & or a newline.
          const raw = typeof value === "string" && /[<&\n]/.test(value) ? `${CDATA_OPEN}${value}]]>` : pythonStr(value);
          return `<param name="${name}">${raw}</param>`;
        })
        .join("");
      return `${lead}<function name="${call.function.name}">${parameters}</function>`;
    },
    tag: miniCpmTag,
    trigger: '<function name="',
    opener: "<function name=",
    syntax: MINICPM_SYNTAX,
  },
} satisfies Record<string, Family>;

/** The model families whose own formats the bridge speaks. */
export type NativeFamily = keyof typeof FAMILIES;

// ---- Writing the prompt ----

/**
 * The system turn's content, or undefined when the template writes none. With no tools and no system message,
 * Qwen3.5's template writes no system turn, but WebLLM then sends the build's default system message: the one case
 * the bridge cannot match. The book's tool loops never make that request.
 */
function systemContent(request: ChatRequest, family: Family): string | undefined {
  const tools = request.tools ?? [];
  const first = request.messages[0];
  const hasSystem = first !== undefined && (first.role === "system" || first.role === "developer");
  const block = tools.length > 0 ? `${family.toolsHead}${toolLines(tools)}${family.toolsTail}` : undefined;
  return family.system(block, systemOf(request), hasSystem);
}

/** An assistant turn's content as the family's template writes it; `afterQuery`: it follows the last user query. */
function assistantContent(message: Extract<ChatMessage, { role: "assistant" }>, family: Family, afterQuery: boolean) {
  const { head, text } = family.assistant(textOf(message.content), afterQuery);
  return head + (message.tool_calls ?? []).map((call, index) => family.writeCall(call, index, text)).join("");
}

/** Whether a user turn's text is only tool results, which Qwen3.5's template does not count as a query. */
const isToolResponses = (text: string) => text.startsWith("<tool_response>") && text.endsWith("</tool_response>");

/** The index of the last user message that is not only tool results, or -1 when there is none. */
function lastQueryOf(conversation: readonly ChatMessage[], family: Family): number {
  return conversation.findLastIndex(
    (message) => message.role === "user" && !isToolResponses(family.userText(textOf(message.content))),
  );
}

/** A content as WebLLM must receive it to insert it as itself: see the header for both rules. */
function escapedForWebLLM(message: EngineMessage, index: number): EngineMessage {
  if (message.role !== "system" && message.content.includes("{function_string}")) {
    throw new Error(
      `message ${index} (${message.role}) holds \`{function_string}\`, which WebLLM deletes from a user or assistant ` +
        "message, so the native bridge cannot send it; a tool result counts, since it goes as a user message",
    );
  }
  return { ...message, content: message.content.replaceAll("$", "$$$$") } as EngineMessage;
}

/** The conversation as engine messages whose wrapped prompt is the family's template render. */
export function nativeMessages(request: ChatRequest, familyName: NativeFamily): EngineMessage[] {
  const family: Family = FAMILIES[familyName];
  const plain: EngineMessage[] = [];
  const system = systemContent(request, family);
  if (system !== undefined) plain.push({ role: "system", content: system });
  const conversation = conversationOf(request);
  const lastQuery = family.needsLastQuery ? lastQueryOf(conversation, family) : -1;
  if (family.needsLastQuery && lastQuery < 0) throw new Error(`${familyName}'s template needs a user query`);
  let results: string[] = [];
  const flush = () => {
    if (results.length > 0) plain.push({ role: "user", content: results.join("\n") });
    results = [];
  };
  conversation.forEach((message, index) => {
    if (message.role === "tool") {
      results.push(`<tool_response>\n${family.userText(message.content)}\n</tool_response>`);
      return;
    }
    flush();
    if (message.role === "assistant") {
      plain.push({ role: "assistant", content: assistantContent(message, family, index > lastQuery) });
    } else if (message.role === "user") {
      plain.push({ role: "user", content: family.userText(textOf(message.content)) });
    } else {
      throw new Error("a system message must come first");
    }
  });
  flush();
  return plain.map(escapedForWebLLM);
}

/**
 * The structural_tag constraint for a request's tools: free text, until the model opens the family's call tag; from
 * there the call must name a known tool and give that tool's parameters, each value of its schema's type. A call to a
 * tool with parameters must give at least one, and a required parameter left out is left to the SDK's own check.
 */
export function nativeStructuralTag(tools: readonly ChatTool[], familyName: NativeFamily): StructuralTag {
  const family: Family = FAMILIES[familyName];
  return {
    type: "structural_tag",
    format: { type: "triggered_tags", triggers: [family.trigger], tags: tools.map(family.tag) },
  };
}

/** Reads a reply in the family's format as tool calls, an answer, or neither, with the reason. */
export function parseNativeReply(output: string, tools: readonly ChatTool[], familyName: NativeFamily): NativeReply {
  const family: Family = FAMILIES[familyName];
  const text = splitReasoning(output).text;
  const read = callsIn(text, tools, family.syntax);
  if (read.calls.length > 0) return { kind: "tool_calls", text: read.text, calls: read.calls };
  if (tools.length > 0 && text.includes(family.opener)) {
    return { kind: "unparseable", text, reason: `the reply opens ${family.opener} but holds no complete call` };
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
  const calls = parsed.kind === "tool_calls" ? parsed.calls : [];
  const content = parsed.kind === "tool_calls" && parsed.text === "" ? null : parsed.text;
  const parseError = parsed.kind === "unparseable" ? { parseError: parsed.reason } : {};
  return bridgeResultOf({ calls, content, ...parseError }, raw, finish, extra, nextCallId);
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
