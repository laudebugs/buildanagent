// Google ADK's local model (book plan BK25): what google-adk-check.ts's ScriptedLlm asks in a run against the model on
// the reader's device. The other harnesses reach the local model through an OpenAI-compatible client and the frame's
// fetch shim. ADK has no such client: its own models speak Gemini's format, and a custom model enters only as a
// BaseLlm subclass. LocalLlm is that subclass, written by hand. It turns ADK's request into the Chat Completions
// request the frame's model answers, and turns the answer back into ADK's response. With no client to hand a `fetch`,
// it calls the frame's model directly, the bridge the fetch shim calls for the other harnesses.
//
// The translation covers what the listed examples send: a system instruction, text, function calls and their results,
// and function tools whose parameters ADK writes as a Gemini Schema (types in capitals, such as OBJECT). ADK's other
// request fields, such as generation settings or a response schema, are not sent. No listed example sets generation
// settings. ADK sets a response schema for an agent with an output schema only when the agent has no tools or its model
// is Gemini 2 or later on Vertex AI (canUseOutputSchemaWithTools). The one listed agent with an output schema, in
// 08-triage-agent.ts, has tools and a ScriptedLlm, so ADK offers it a set_model_response tool instead.
// test/google-adk-local.test.ts checks each part of the translation and runs a listing over recorded model output.
import { BaseLlm, type BaseLlmConnection, type LlmRequest, type LlmResponse } from "@google/adk";
import type { Content, FunctionDeclaration, Part } from "@google/genai";
import type { ChatMessage, ChatReply, ChatRequest, ChatTool, ChatToolCall, JsonObject } from "../local-model/types.js";
import { type FrameModel, frameModel } from "./local-frame.js";

/**
 * A ScriptedLlm script: a function from the request and the call's number to the model's answer. It restates
 * google-adk-check.ts's `Script` instead of importing it, because that module is checked under looser flags
 * (tsconfig.google-adk-check.json) and an import would bring it under this module's stricter ones.
 */
type Script = (req: LlmRequest, call: number) => LlmResponse | Promise<LlmResponse>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A Gemini Schema as JSON Schema: Gemini writes each `type` in capitals (`OBJECT`, `STRING`), JSON Schema in lower
 * case. Every other field keeps its name, because the two formats share the ones a function's parameters use
 * (`properties`, `required`, `items`, `enum`, `description`, `anyOf`).
 */
export function jsonSchemaOf(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(jsonSchemaOf);
  if (!isObject(schema)) return schema;
  const out: JsonObject = {};
  for (const [key, value] of Object.entries(schema)) {
    if (value === undefined) continue;
    if (key === "type" && typeof value === "string") out[key] = value.toLowerCase();
    else if (key === "properties" && isObject(value)) {
      out[key] = Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, jsonSchemaOf(inner)]));
    } else if (key === "items" || key === "anyOf") out[key] = jsonSchemaOf(value);
    else out[key] = value;
  }
  return out;
}

/** One function declaration as a Chat Completions tool; ADK writes either form of its parameters. */
function toolOf(declaration: FunctionDeclaration): ChatTool {
  const parameters = declaration.parametersJsonSchema ?? jsonSchemaOf(declaration.parameters);
  return {
    type: "function",
    function: {
      name: declaration.name ?? "",
      ...(declaration.description === undefined ? {} : { description: declaration.description }),
      parameters: isObject(parameters) ? parameters : { type: "object", properties: {} },
    },
  };
}

/** The text of a system instruction, which ADK may give as a string, a part, parts or a content. */
function instructionText(instruction: unknown): string {
  if (typeof instruction === "string") return instruction;
  if (Array.isArray(instruction)) return instruction.map(instructionText).join("");
  if (!isObject(instruction)) return "";
  if (Array.isArray(instruction.parts)) return instructionText(instruction.parts);
  return typeof instruction.text === "string" ? instruction.text : "";
}

/** The text of a content's parts, without the model's thoughts. */
const textOf = (parts: readonly Part[]) =>
  parts
    .filter((part) => typeof part.text === "string" && part.thought !== true)
    .map((part) => part.text)
    .join("");

/**
 * Ids for the function calls and results that reach the model without one. ADK strips the ids it made itself (those
 * starting `adk-`, removeClientFunctionCallId) from every request, while a Chat Completions request pairs each tool
 * message with its call by id. Each id-less call gets `local-call-<n>`, and the next id-less result of the same function
 * takes the oldest such id, as ADK answers a turn's calls in order. The prefix keeps a made-up id apart from the ids the
 * request already carries, such as ScriptedLlm's `call-<n>`.
 */
function idPairer() {
  let made = 0;
  const open = new Map<string, string[]>();
  return {
    call(id: string | undefined, name: string): string {
      if (id !== undefined && id !== "") return id;
      const next = `local-call-${++made}`;
      open.set(name, [...(open.get(name) ?? []), next]);
      return next;
    },
    result(id: string | undefined, name: string): string {
      if (id !== undefined && id !== "") return id;
      return open.get(name)?.shift() ?? `local-call-${++made}`;
    },
  };
}

/**
 * One ADK content as Chat Completions messages. A model content is one assistant message with its function calls. A
 * user content is one tool message for each function result, in order, then one user message with its text, if any.
 */
function messagesOf(content: Content, ids: ReturnType<typeof idPairer>): ChatMessage[] {
  const parts = content.parts ?? [];
  if (content.role === "model") {
    const toolCalls: ChatToolCall[] = parts.flatMap((part) =>
      part.functionCall === undefined
        ? []
        : [
            {
              id: ids.call(part.functionCall.id, part.functionCall.name ?? ""),
              type: "function" as const,
              function: { name: part.functionCall.name ?? "", arguments: JSON.stringify(part.functionCall.args ?? {}) },
            },
          ],
    );
    const text = textOf(parts);
    // A turn of only thoughts says nothing the model can read back, and an empty assistant message can be rejected.
    if (text === "" && toolCalls.length === 0) return [];
    return [
      {
        role: "assistant",
        content: text === "" ? null : text,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      },
    ];
  }
  const messages: ChatMessage[] = parts.flatMap((part) =>
    part.functionResponse === undefined
      ? []
      : [
          {
            role: "tool" as const,
            tool_call_id: ids.result(part.functionResponse.id, part.functionResponse.name ?? ""),
            content: JSON.stringify(part.functionResponse.response ?? {}),
          },
        ],
  );
  const text = textOf(parts);
  return text === "" ? messages : [...messages, { role: "user", content: text }];
}

/** ADK's request as the Chat Completions request the frame's model answers. */
export function chatRequestOf(model: string, req: LlmRequest): ChatRequest {
  const system = instructionText(req.config?.systemInstruction);
  const declarations = (req.config?.tools ?? []).flatMap((tool) =>
    "functionDeclarations" in tool ? (tool.functionDeclarations ?? []).filter((declaration) => declaration.name) : [],
  );
  const ids = idPairer();
  return {
    model,
    messages: [
      ...(system === "" ? [] : [{ role: "system" as const, content: system }]),
      ...req.contents.flatMap((content) => messagesOf(content, ids)),
    ],
    ...(declarations.length > 0 ? { tools: declarations.map(toolOf) } : {}),
  };
}

/** The arguments of a tool call, which the model writes as JSON text; text that is not a JSON object passes as `{}`. */
function argsOf(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

/** The frame model's answer as ADK's response: one model content, with the text first and then the calls. */
export function llmResponseOf(reply: ChatReply): LlmResponse {
  const parts: Part[] = [
    ...(reply.content === null || reply.content === "" ? [] : [{ text: reply.content }]),
    ...reply.toolCalls.map((call) => ({
      functionCall: { id: call.id, name: call.function.name, args: argsOf(call.function.arguments) },
    })),
  ];
  return {
    content: { role: "model", parts },
    ...(parts.some((part) => part.functionCall) ? {} : { turnComplete: true }),
    ...(reply.usage === undefined
      ? {}
      : {
          usageMetadata: {
            promptTokenCount: reply.usage.prompt_tokens,
            candidatesTokenCount: reply.usage.completion_tokens,
            totalTokenCount: reply.usage.total_tokens,
          },
        }),
  };
}

/** The frame's local model as an ADK model: each call is one request to that model, answered whole. */
export class LocalLlm extends BaseLlm {
  readonly #local: FrameModel;

  constructor(local: FrameModel) {
    super({ model: local.id });
    this.#local = local;
  }

  override async *generateContentAsync(
    req: LlmRequest,
    _stream?: boolean,
    abortSignal?: AbortSignal,
  ): AsyncGenerator<LlmResponse, void> {
    const signal = abortSignal ?? req.config?.abortSignal;
    const result = await this.#local.complete(chatRequestOf(this.model, req), signal);
    yield llmResponseOf(result.reply);
  }

  override async connect(): Promise<BaseLlmConnection> {
    throw new Error("the local model has no live connection");
  }
}

/**
 * `script` itself, or, in a run against a local model, a script that asks that model instead. ScriptedLlm calls it once
 * for each model call and keeps its own record of the requests.
 */
export function localScript(script: Script, local: FrameModel | undefined = frameModel()): Script {
  if (local === undefined) return script;
  const llm = new LocalLlm(local);
  return async (req) => {
    for await (const response of llm.generateContentAsync(req)) return response;
    throw new Error("local model: the model returned no answer");
  };
}
