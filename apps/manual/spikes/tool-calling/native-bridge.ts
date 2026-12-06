// The native bridge: tool calling in each model's own trained format, for the families whose official chat templates
// the spike checks offline: Qwen3.5 (Qwen/Qwen3.5-2B), MiniCPM5 (openbmb/MiniCPM5-2B), Qwen3 (Qwen/Qwen3-0.6B) and
// SmolLM3 (HuggingFaceTB/SmolLM3-3B). The manual bridge asks every model for one JSON envelope; this one writes the
// tools, the past calls and the tool results exactly as the family's chat template renders them, constrains the reply
// with WebLLM's structural_tag response format, and reads back the call format the template teaches:
//
//   Qwen3.5          <tool_call>\n<function=NAME>\n<parameter=P>\nVALUE\n</parameter>\n</function>\n</tool_call>
//   MiniCPM5         <function name="NAME"><param name="P">VALUE</param></function>, VALUE in <![CDATA[...]]> when it
//                    holds <, & or a newline
//   Qwen3, SmolLM3   <tool_call>\n{"name": NAME, "arguments": {...}}\n</tool_call>, the Hermes format
//
// Each family is one entry of FAMILIES below, which holds everything the bridge does differently for it. Qwen3 and
// SmolLM3 share the Hermes reply format (HERMES_REPLY) but are two entries, because their templates write the prompt
// differently in every other way: the system turn, the tools' spelling, past calls, tool results and the think block.
//
// Each family's reply can be held to either of two choices. The forced choice: a reply is either one or more calls with
// only whitespace around them, or a plain answer that never holds the call's trigger (forcedChoice). The lazy one: free
// text until the trigger, then a constrained call (triggered). A cell that names no choice runs the family's own
// (`nativeChoice()`): forced for the Hermes families and lazy for the other two, so that earlier results files and
// their run keys still describe the cells they name.
//
// WebLLM 0.2.89 does not run the Jinja template; it wraps each message with the build's `conv_template`
// (webllm-conversation.ts). So the bridge writes each message's content to be what the template puts between the
// role header and `<|im_end|>`, and test/native-formats.test.ts checks that the wrapped prompt equals the template's
// render, character for character. Four consequences follow from the wrapping:
//
// - Tool results go in a user message. Three templates write them in a user turn as `<tool_response>` blocks, merging
//   consecutive results; SmolLM3's instead writes each result as its own user turn. Qwen3.5 2B's `conv_template` has
//   no tool role, so WebLLM would refuse a `tool` message.
// - Thinking is off: the bridge sends `enable_thinking: false`, and WebLLM then writes the empty think block that
//   three templates write for it into the reply header. SmolLM3's template writes that block with one newline after
//   it, not two, so for SmolLM3 the bridge sends no `enable_thinking` and the engine overrides the build's
//   `conv_template` instead (nativeEngineSettings): the reply header's separator carries the block, and the system
//   turn's template, which in the build writes a fixed `Reasoning Mode: /think` header without the date, becomes a
//   plain system turn whose content the bridge writes in full.
// - Every `$` in a content is doubled, because WebLLM inserts a content into its role's entry in the conv_template's
//   `role_templates` (or into `system_template`) with `String.replace` and a string replacement, which reads `$$` as
//   one `$` and `$&` as a pattern. The doubling suits only a role with an entry: for a role without one WebLLM uses the
//   content as it is, and the doubled `$` would reach the model doubled. Every pinned conv_template has entries for
//   user and assistant, which the test checks.
// - A user or assistant content may not hold `{function_string}`: WebLLM deletes the first one after the insert, so
//   the bridge refuses it rather than send the model a prompt the template never wrote.
//
// Past assistant turns carry what the template writes for them: Qwen3.5 an empty think block after the last user
// query only, MiniCPM5 an empty think block on every assistant turn, Qwen3 a think block only where the turn had
// reasoning, and SmolLM3 an empty think block, with one newline after it, on every assistant turn. An argument value
// is written as Python's Jinja prints it, because transformers runs the template under Python (python-values.ts).
// Qwen3.5's template applies `tojson` to an object or array and `| string` to anything else (`True`, `None`, `1e-05`).
// MiniCPM5's prints every value with `str()` (a repr such as `['a', True]` for an array). Qwen3's writes the whole
// arguments object with `tojson`. SmolLM3's template drops a message's `tool_calls`: it writes only the content, so
// the bridge writes past calls into the content as Qwen3's template writes them, in the format SmolLM3's tools block
// asks for. SmolLM3's template also prints each tool with `| string`, Python's repr of the dict, and writes the date.
//
// The reply's arguments are typed by the tool's JSON schema the way the template serialised them: a string-typed
// parameter keeps its text, anything else is read as JSON (with Python's True, False and None accepted). A Hermes
// call is JSON already, so its arguments are read as they are.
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
import type { ConvTemplate } from "./webllm-conversation.js";

/** How a reply that may call a tool is constrained: calls or an answer, or free text until a call opens. */
export type Choice = "forced" | "lazy";

/** What `nativeBridge()` takes besides the engine. */
export interface NativeBridgeOptions {
  readonly family: NativeFamily;
  /** The reply's choice; the family's own (`nativeChoice()`) by default. */
  readonly choice?: Choice;
  /** The most output tokens one answer may use. */
  readonly maxTokens: number;
  /** The date SmolLM3's system turn names, as its template's `strftime_now` would; the clock's by default. */
  readonly today?: () => Date;
}

/** What `nativeMessages()` takes besides the request and the family. */
export interface NativeMessageOptions {
  /** The date SmolLM3's system turn names; now by default. */
  readonly today?: Date;
}

/**
 * How the engine must be set up for a family: the request's `extra_body`, and the fields of the build's
 * `conv_template` that the cell overrides through WebLLM's `conv_config`, which WebLLM merges over the template.
 */
export interface NativeEngineSettings {
  readonly extraBody?: { readonly enable_thinking: false };
  readonly convConfig?: Readonly<Partial<Pick<ConvTemplate, "system_template" | "role_empty_sep">>>;
}

/** The engine request the bridge sends: the shared one, with WebLLM's structural_tag response format. */
export type NativeEngineRequest = Omit<EngineRequest, "response_format"> & {
  readonly response_format?: { readonly type: "structural_tag"; readonly structural_tag: StructuralTag };
  readonly extra_body?: { readonly enable_thinking?: boolean };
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

/** The constraint on a reply that may call `tools`. */
type Constraint = (tools: readonly ChatTool[]) => StructuralTagFormat;

/** A reply's calls, read with the family's syntax, and its text outside them. */
type ReadCalls = { readonly calls: NativeCall[]; readonly text: string };

/** Everything the bridge does differently for one family. */
interface Family {
  /** The template's text before and after the tools' lines, verbatim. */
  readonly toolsHead: string;
  readonly toolsTail: string;
  /** One tool's line in the tools block, with the newline the template writes beside it. */
  toolLine(tool: ChatTool): string;
  /** The system turn's content from the tools' block (undefined without tools), or undefined when it writes none. */
  system(tools: string | undefined, system: string, hasSystem: boolean, today: Date): string | undefined;
  /** A user message's or tool result's text as the template writes it. */
  userText(text: string): string;
  /** The user turns a run of consecutive tool results becomes, from each result's text. */
  toolResults(texts: readonly string[]): string[];
  /**
   * Whether the template needs the last user query that is not only tool results: Qwen3.5's writes a think block
   * only on the assistant turns after it, and refuses a conversation without one.
   */
  readonly needsLastQuery: boolean;
  /** A past assistant turn's text before its calls, and the text the calls' writer reads. */
  assistant(content: string, afterQuery: boolean): { head: string; text: string };
  /** One past call as the template writes it, after the turn's `text`; `index` counts the turn's calls. */
  writeCall(call: ChatToolCall, index: number, text: string): string;
  /** The constraint on a reply that may call `tools`, for each choice. */
  readonly constraint: Readonly<Record<Choice, Constraint>>;
  /** The choice a cell that names none runs with. */
  readonly choice: Choice;
  /** The shortest text that shows the reply began a call, so a reply without a complete one is unparseable. */
  readonly opener: string;
  /** The calls a reply makes, and its text outside them. */
  read(text: string, tools: readonly ChatTool[]): ReadCalls;
  /** How the engine is set up for the family. */
  readonly engine: NativeEngineSettings;
}

const EMPTY_THINK = "<think>\n\n</think>\n\n";
/** SmolLM3's empty think block, with one newline after it where WebLLM writes two. */
const SMOLLM3_EMPTY_THINK = "<think>\n\n</think>\n";
const THINKING_OFF: NativeEngineSettings = { extraBody: { enable_thinking: false } };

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
  return { calls, text: outsideText(outside) };
}

/** The stretches of a reply outside its calls, each trimmed, the empty ones dropped and the rest joined. */
const outsideText = (stretches: readonly string[]) =>
  stretches
    .map((stretch) => stretch.trim())
    .filter((stretch) => stretch !== "")
    .join("\n\n");

const HERMES_OPEN = "<tool_call>";
const HERMES_CLOSE = "</tool_call>";

/** A JSON text as an object, or undefined when it is not one. */
function jsonObjectOf(text: string): JsonObject | undefined {
  const value = literalOf(text);
  return isObject(value) ? value : undefined;
}

/**
 * The Hermes call whose JSON starts at `from`, and the index past its close; undefined when it is cut off or holds no
 * `name`. A string may hold `</tool_call>`, so the JSON ends at the first close before which the text parses.
 */
function readHermesCall(text: string, from: number): { call: NativeCall; end: number } | undefined {
  for (let close = text.indexOf(HERMES_CLOSE, from); close >= 0; close = text.indexOf(HERMES_CLOSE, close + 1)) {
    const value = jsonObjectOf(text.slice(from, close));
    if (value === undefined || typeof value.name !== "string") continue;
    const raw = value.arguments ?? {};
    const args = typeof raw === "string" ? jsonObjectOf(raw) : isObject(raw) ? raw : undefined;
    if (args !== undefined)
      return { call: { name: value.name.trim(), arguments: args }, end: close + HERMES_CLOSE.length };
  }
  return undefined;
}

/** The Hermes calls a reply makes, and its text outside them. */
function hermesCalls(text: string): ReadCalls {
  const calls: NativeCall[] = [];
  const outside: string[] = [];
  let last = 0;
  for (let open = text.indexOf(HERMES_OPEN); open >= 0; ) {
    const read = readHermesCall(text, open + HERMES_OPEN.length);
    if (read === undefined) {
      open = text.indexOf(HERMES_OPEN, open + 1);
      continue;
    }
    outside.push(text.slice(last, open));
    calls.push(read.call);
    last = read.end;
    open = text.indexOf(HERMES_OPEN, read.end);
  }
  outside.push(text.slice(last));
  return { calls, text: outsideText(outside) };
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

/** The lazy choice: free text, until the call's trigger opens one of the tools' tags, each of which begins with it. */
const triggered =
  (trigger: string, tag: (tool: ChatTool) => TagFormat): Constraint =>
  (tools) => ({
    type: "triggered_tags",
    triggers: [trigger],
    tags: tools.map(tag),
  });

/** One format, or a choice of several. */
const oneOf = (formats: readonly StructuralTagFormat[]): StructuralTagFormat =>
  formats.length === 1 ? (formats[0] as StructuralTagFormat) : { type: "or", elements: [...formats] };

/**
 * The regex for any text that never holds `word`, written from the matcher for `word`. Its states are how much of
 * `word` the text ends in: `word`'s first character returns to the first state, and any other mismatch to none.
 * That holds only when the first character occurs nowhere else in `word`, so no partial match can restart midway;
 * `<tool_call>` and `<function name="` both qualify. `prefix` matches a prefix of the rest of `word`, its last
 * character left out, and `mismatch` a prefix followed by a character that neither continues it nor opens a new match.
 *
 * @returns The regex's source text, for a structural_tag `regex` format; not a RegExp.
 */
export function answerWithout(word: string): string {
  const [first = "", ...rest] = [...word];
  if (rest.length === 0 || rest.includes(first) || word.includes("\n")) {
    throw new Error(`${JSON.stringify(word)} needs a first character that occurs nowhere else, and no newline`);
  }
  const escapeRegex = (char: string) => (/[\\^$.|?*+()[\]{}/-]/.test(char) ? `\\${char}` : char);
  const open = escapeRegex(first);
  const prefix = rest.slice(0, -1).reduceRight((inner, char) => `(${escapeRegex(char)}${inner})?`, "");
  const mismatches = rest.map((char, index) => {
    const matched = rest.slice(0, index).map(escapeRegex).join("");
    return `${matched}[^${open}${escapeRegex(char)}]`;
  });
  const mismatch = `(${mismatches.join("|")})`;
  return `([^${open}]|${open}(${prefix}${open})*${mismatch})*(${open}(${prefix}${open})*${prefix})?`;
}

const WHITESPACE: StructuralTagFormat = { type: "regex", pattern: "[ \\t\\r\\n]*" };

/**
 * The forced choice: a plain answer that never holds `forbidden`, or one or more calls with only whitespace between
 * and around them, each call opening with `opening` and going on as `call` gives it. xgrammar 0.1.27 fixes the
 * shape, its rules checked in Node. A `tags_with_separator` needs a non-empty separator, and inside an `or` its
 * branches must all run to the reply's end, as `tags_with_separator` does and a regex does not. So the calls are tags
 * with an empty begin, separated by the next call's opening, each taking the whitespace after its close; and the
 * answer is a `tags_with_separator` of answer regexes joined by a newline, which accepts exactly the texts the regex
 * does, since `forbidden` holds no newline.
 */
const forcedChoice =
  (forbidden: string, opening: string, call: (tools: readonly ChatTool[]) => StructuralTagFormat[]): Constraint =>
  (tools) => {
    const calls: TagFormat = {
      type: "tag",
      begin: "",
      content: { type: "sequence", elements: [...call(tools), WHITESPACE] },
      end: "",
    };
    const answer: TagFormat = {
      type: "tag",
      begin: "",
      content: { type: "regex", pattern: answerWithout(forbidden) },
      end: "",
    };
    return {
      type: "or",
      elements: [
        { type: "tags_with_separator", tags: [answer], separator: "\n", at_least_one: true },
        {
          type: "sequence",
          elements: [
            WHITESPACE,
            { type: "const_string", value: opening },
            { type: "tags_with_separator", tags: [calls], separator: opening, at_least_one: true },
          ],
        },
      ],
    };
  };

/**
 * A tool's tag without its `opening`, for the forced choice, which writes the opening itself. It stays a tag, with the
 * rest of its begin: xgrammar 0.1.27 refuses a `tags_with_separator`, such as the XML families' parameters, as an
 * element of a sequence, but takes it as a tag's content (checked in Node).
 */
function afterOpening(tag: TagFormat, opening: string): TagFormat {
  const rest = tag.begin.slice(opening.length);
  // An empty begin would leave the tags of several tools nothing to tell them apart by.
  if (!tag.begin.startsWith(opening) || rest === "") {
    throw new Error(`the tag ${JSON.stringify(tag.begin)} does not go on from ${JSON.stringify(opening)}`);
  }
  return { ...tag, begin: rest };
}

/**
 * Both choices for a family whose calls are the tools' tags. `trigger` is the text that starts a call: the lazy choice
 * waits for it, and the forced choice's answer may never hold it. `opening` is the text every tool's tag begins with,
 * which the forced choice writes once per call and which may run past the trigger, as Qwen3.5's newline does. The
 * family's `opener`, which the parser looks for, may be shorter than the trigger, as MiniCPM5's is (it lacks the
 * quote): a reply that holds no complete call but begins one in a looser form then reads as unparseable rather than
 * as the answer.
 */
const tagChoices = (trigger: string, opening: string, tag: (tool: ChatTool) => TagFormat) => ({
  lazy: triggered(trigger, tag),
  forced: forcedChoice(trigger, opening, (tools) => [oneOf(tools.map((tool) => afterOpening(tag(tool), opening)))]),
});

const HERMES_CALL_OPENING = `${HERMES_OPEN}\n`;

/** The start of a Hermes call's JSON for one tool: the name as the template writes it. */
const hermesHead = (tool: ChatTool) => `{"name": "${tool.function.name}", "arguments": `;

/** A Hermes call's arguments: JSON of the tool's schema. */
function hermesArguments(tool: ChatTool): StructuralTagFormat {
  const parameters = parametersOf(tool);
  return { type: "json_schema", json_schema: Object.keys(parameters).length > 0 ? parameters : { type: "object" } };
}

/** A Hermes call's JSON for one tool, for the forced choice. */
const hermesBody = (tool: ChatTool): StructuralTagFormat => ({
  type: "sequence",
  elements: [
    { type: "const_string", value: hermesHead(tool) },
    hermesArguments(tool),
    { type: "const_string", value: "}" },
  ],
});

/** A Hermes call for one tool as a tag, for the lazy choice: the same JSON between the call's opening and close. */
const hermesTag = (tool: ChatTool): TagFormat => ({
  type: "tag",
  begin: HERMES_CALL_OPENING + hermesHead(tool),
  content: hermesArguments(tool),
  end: `}\n${HERMES_CLOSE}`,
});

/**
 * Both choices for the Hermes families. The forced one keeps the close outside the tools' bodies, so its constraint is
 * byte for byte the one the earlier Hermes results were measured with, which a test checks.
 */
const HERMES_CHOICES = {
  lazy: triggered(HERMES_OPEN, hermesTag),
  forced: forcedChoice(HERMES_OPEN, HERMES_CALL_OPENING, (tools) => [
    oneOf(tools.map(hermesBody)),
    { type: "const_string", value: `\n${HERMES_CLOSE}` },
  ]),
};

// ---- The families ----

/** Whether Python's str.isspace() counts a character: JavaScript's \s without U+FEFF, plus U+001C-001F and U+0085. */
function isPythonSpace(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 0x1c && code <= 0x1f) || code === 0x85 || (/\s/.test(char) && code !== 0xfeff);
}

/** Python's str.rstrip(). */
function rstripPython(text: string): string {
  let end = text.length;
  while (end > 0 && isPythonSpace(text[end - 1] as string)) end -= 1;
  return text.slice(0, end);
}

/** Consecutive tool results as one user turn of `<tool_response>` blocks, each result's text as `userText` gives it. */
const toolResponses = (userText: (text: string) => string) => (texts: readonly string[]) => [
  texts.map((text) => `<tool_response>\n${userText(text)}\n</tool_response>`).join("\n"),
];

/**
 * A past Hermes call, as both Hermes templates write it, Qwen3's and SmolLM3's: the arguments with `tojson`, and a
 * newline before every call but a first one with no text before it.
 */
function writeHermesCall(call: ChatToolCall, index: number, text: string): string {
  const lead = index > 0 || text !== "" ? "\n" : "";
  const args = argumentsOf(call);
  const json = `{"name": "${call.function.name}", "arguments": ${pythonJson(isObject(args) ? args : {})}}`;
  return `${lead}${HERMES_OPEN}\n${json}\n${HERMES_CLOSE}`;
}

/** The reply side the Hermes families share. */
const HERMES_REPLY = {
  writeCall: writeHermesCall,
  constraint: HERMES_CHOICES,
  choice: "forced",
  opener: HERMES_OPEN,
  read: (text: string) => hermesCalls(text),
} as const;

/** The format line both Hermes templates end their tools block with. */
const HERMES_INSTRUCTION =
  "For each function call, return a json object with function name and arguments within <tool_call></tool_call> " +
  'XML tags:\n<tool_call>\n{"name": <function-name>, "arguments": <args-json-object>}\n</tool_call>';

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** A date as SmolLM3's template prints it with `strftime_now("%d %B %Y")` under Python's default locale. */
const smolLm3Date = (date: Date) =>
  `${String(date.getDate()).padStart(2, "0")} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;

/** SmolLM3's system turn without the end of turn, which the overridden system template writes. */
function smolLm3System(tools: string | undefined, system: string, today: Date): string {
  if (system.includes("/system_override")) {
    throw new Error("SmolLM3's `/system_override` drops the tools block, so the native bridge refuses it");
  }
  if (system.includes("/think") && !system.includes("/no_think")) {
    throw new Error("a system message holding `/think` turns SmolLM3's thinking on, which the native bridge keeps off");
  }
  const custom = rstripPython(system.replaceAll("/no_think", "").replaceAll("/think", ""));
  const instructions = custom !== "" ? custom : "You are a helpful AI assistant named SmolLM, trained by Hugging Face.";
  const head =
    "## Metadata\n\nKnowledge Cutoff Date: June 2025\n" +
    `Today Date: ${smolLm3Date(today)}\nReasoning Mode: /no_think\n\n## Custom Instructions\n\n${instructions}\n\n`;
  return tools === undefined ? head : `${head}### Tools\n\n${tools}\n\n`;
}

/**
 * Messages another bridge wrote, framed as SmolLM3's template frames a conversation with thinking off, for a cell whose
 * engine is set up as `nativeEngineSettings("smollm3")` says. The system message becomes the custom instructions under
 * the template's metadata header, and each assistant turn gets the empty think block the template writes before it;
 * user turns stay as they are. The system turn holds no tools block, since the other bridge lists its tools in its own
 * words, so the template's render would leave the turn unended; the overridden system template ends it, as the render
 * does whenever tools are given.
 */
export function smolLm3Framed(messages: readonly EngineMessage[], today: Date): EngineMessage[] {
  if (messages[0]?.role !== "system") {
    throw new Error("SmolLM3's framing needs a system message first, or WebLLM sends the build's thinking prompt");
  }
  return messages.map((message) => {
    if (message.role === "system") {
      return { ...message, content: smolLm3System(undefined, message.content, today) };
    }
    if (message.role === "assistant") {
      return { ...message, content: SMOLLM3_EMPTY_THINK + lstripNewlines(message.content) };
    }
    return message;
  });
}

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
    toolLine: (tool) => `\n${pythonJson(tool)}`,
    system(tools, system, hasSystem) {
      const trimmed = system.trim();
      if (tools !== undefined) return tools + (hasSystem && trimmed !== "" ? `\n\n${trimmed}` : "");
      return hasSystem ? trimmed : undefined;
    },
    userText: (text) => text.trim(),
    toolResults: toolResponses((text) => text.trim()),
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
    constraint: tagChoices("<tool_call>", "<tool_call>\n", qwenTag),
    choice: "lazy",
    opener: "<tool_call>",
    read: (text, tools) => callsIn(text, tools, QWEN_SYNTAX),
    engine: THINKING_OFF,
  },
  minicpm5: {
    toolsHead: "# Tools\n\nYou are provided with function signatures within <tools></tools> XML tags:\n<tools>",
    toolsTail:
      "\n</tools>\n\nTool usage guidelines:\n- You may call zero or more functions. If no function calls are needed, " +
      "just answer normally and do not include any <function ... </function>.\n- When calling a function, return an " +
      'XML object within <function ... </function> using:\n<function name="function-name"><param name="param-name">' +
      "param-value</param></function>\n- param-value may be multi-line. If it contains <, & or newline characters, " +
      'wrap it in a CDATA block: <param name="param-name"><![CDATA[...multi-line value...]]></param>',
    toolLine: (tool) => `\n${pythonJson(tool)}`,
    system(tools, system, hasSystem) {
      if (tools === undefined) return hasSystem && system !== "" ? system : undefined;
      if (!hasSystem) return tools.trimStart();
      return system.includes("<tool_def_sep>") ? system.replaceAll("<tool_def_sep>", tools) : `${system}\n\n${tools}`;
    },
    userText: (text) => text,
    toolResults: toolResponses((text) => text),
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
    constraint: tagChoices('<function name="', '<function name="', miniCpmTag),
    choice: "lazy",
    opener: "<function name=",
    read: (text, tools) => callsIn(text, tools, MINICPM_SYNTAX),
    engine: THINKING_OFF,
  },
  qwen3: {
    toolsHead:
      "# Tools\n\nYou may call one or more functions to assist with the user query.\n\n" +
      "You are provided with function " +
      "signatures within <tools></tools> XML tags:\n<tools>",
    toolsTail: `\n</tools>\n\n${HERMES_INSTRUCTION}`,
    toolLine: (tool) => `\n${pythonJson(tool)}`,
    system(tools, system, hasSystem) {
      if (tools !== undefined) return (hasSystem ? `${system}\n\n` : "") + tools;
      return hasSystem ? system : undefined;
    },
    userText: (text) => text,
    toolResults: toolResponses((text) => text),
    // The template finds the last query too, but without one it writes no think block rather than failing.
    needsLastQuery: false,
    assistant(content, afterQuery) {
      const { reasoning, text } = splitThink(content);
      if (!afterQuery || reasoning === "") return { head: text, text };
      return {
        head: `<think>\n${rstripNewlines(lstripNewlines(reasoning))}\n</think>\n\n${lstripNewlines(text)}`,
        text,
      };
    },
    ...HERMES_REPLY,
    engine: THINKING_OFF,
  },
  smollm3: {
    toolsHead:
      "You may call one or more functions to assist with the user query.\nYou are provided with function signatures " +
      "within <tools></tools> XML tags:\n\n<tools>\n",
    toolsTail: `</tools>\n\n${HERMES_INSTRUCTION}`,
    toolLine: (tool) => `${pythonStr(tool)}\n`,
    system: (tools, system, _hasSystem, today) => smolLm3System(tools, system, today),
    userText: (text) => text,
    toolResults: (texts) => [...texts],
    needsLastQuery: false,
    assistant(content) {
      const text = lstripNewlines(content);
      return { head: SMOLLM3_EMPTY_THINK + text, text };
    },
    ...HERMES_REPLY,
    engine: {
      convConfig: {
        system_template: "<|im_start|>system\n{system_message}<|im_end|>\n",
        role_empty_sep: `\n${SMOLLM3_EMPTY_THINK}`,
      },
    },
  },
} satisfies Record<string, Family>;

/** The model families whose own formats the bridge speaks. */
export type NativeFamily = keyof typeof FAMILIES;

// ---- Writing the prompt ----

/**
 * The system turn's content, or undefined when the template writes none. Without tools and without a system message,
 * Qwen3.5's and Qwen3's templates write no system turn, but WebLLM then sends the build's default system message.
 * SmolLM3's template never ends its system turn without tools (its `<|im_end|>` sits inside the tools branch), and
 * WebLLM always ends it. The bridge cannot match either request, and the book's tool loops make neither.
 */
function systemContent(request: ChatRequest, family: Family, today: Date): string | undefined {
  const tools = request.tools ?? [];
  const first = request.messages[0];
  const hasSystem = first !== undefined && (first.role === "system" || first.role === "developer");
  const lines = tools.map((tool) => family.toolLine(tool)).join("");
  const block = tools.length > 0 ? `${family.toolsHead}${lines}${family.toolsTail}` : undefined;
  return family.system(block, systemOf(request), hasSystem, today);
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

/**
 * The conversation as engine messages whose wrapped prompt is the family's template render, once the engine is set
 * up as `nativeEngineSettings()` says.
 */
export function nativeMessages(
  request: ChatRequest,
  familyName: NativeFamily,
  options: NativeMessageOptions = {},
): EngineMessage[] {
  const family: Family = FAMILIES[familyName];
  const plain: EngineMessage[] = [];
  const system = systemContent(request, family, options.today ?? new Date());
  if (system !== undefined) plain.push({ role: "system", content: system });
  const conversation = conversationOf(request);
  const found = lastQueryOf(conversation, family);
  if (family.needsLastQuery && found < 0) throw new Error(`${familyName}'s template needs a user query`);
  // Without a query, no assistant turn follows one.
  const lastQuery = found < 0 ? conversation.length : found;
  let results: string[] = [];
  const flush = () => {
    for (const content of results.length > 0 ? family.toolResults(results) : []) plain.push({ role: "user", content });
    results = [];
  };
  conversation.forEach((message, index) => {
    if (message.role === "tool") {
      results.push(message.content);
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
 * The structural_tag constraint for a request's tools, for the choice, the family's own by default. Lazy: free text,
 * until the model opens the family's call; from there the call must name a known tool and give that tool's
 * parameters, each value of its schema's type. Forced: calls only, or an answer that never opens a call, each call
 * held as the lazy choice holds it. A call to a tool with parameters must give at least one in the XML families'
 * formats, and a required parameter left out is left to the SDK's own check.
 */
export function nativeStructuralTag(
  tools: readonly ChatTool[],
  familyName: NativeFamily,
  choice: Choice = nativeChoice(familyName),
): StructuralTag {
  const family: Family = FAMILIES[familyName];
  return { type: "structural_tag", format: family.constraint[choice](tools) };
}

/** The choice a family's reply is held to when the cell names none. */
export function nativeChoice(familyName: NativeFamily): Choice {
  return FAMILIES[familyName].choice;
}

/** How the engine must be set up for the family: the `extra_body` to send and the `conv_config` to load with. */
export function nativeEngineSettings(familyName: NativeFamily): NativeEngineSettings {
  return FAMILIES[familyName].engine;
}

/** Reads a reply in the family's format as tool calls, an answer, or neither, with the reason. */
export function parseNativeReply(output: string, tools: readonly ChatTool[], familyName: NativeFamily): NativeReply {
  const family: Family = FAMILIES[familyName];
  const text = splitReasoning(output).text;
  const read = family.read(text, tools);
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
      const { extraBody } = nativeEngineSettings(options.family);
      const response = await call(
        {
          messages: nativeMessages(request, options.family, { today: (options.today ?? (() => new Date()))() }),
          ...(tools.length > 0
            ? {
                response_format: {
                  type: "structural_tag",
                  structural_tag: nativeStructuralTag(tools, options.family, options.choice),
                },
              }
            : {}),
          max_tokens: maxTokensOf(request, options.maxTokens),
          ...(extraBody === undefined ? {} : { extra_body: extraBody }),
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
