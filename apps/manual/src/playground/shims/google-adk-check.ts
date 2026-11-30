// The playground's stand-in for verify/google-adk/examples/lib/check.ts, which the playground's bundler puts in its
// place. It keeps every export the examples import and leaves out the transcript recorder, which only a Node run
// needs. ADK ships no fake model, so the examples build their model as `new ScriptedLlm(script)`, a BaseLlm subclass
// that ADK accepts as any model: the scripted model enters through ADK's own seam, as it does in Node.
//
// In a run against a local model (book plan BK25), ScriptedLlm's constructor swaps its script for one that asks the
// frame's model (google-adk-local.ts). The class still records every request, so an example that reads what the model
// was sent still can. check() then reports without throwing, as every stand-in's does (local-frame.ts).
//
// The Node module's ScriptedLlm is a listing of the book, so it stays in that module rather than in one both import.
// Its code is copied here instead, and test/playground.test.ts fails when a copy differs from it, apart from comments
// and the constructor's line that swaps in the local model.
import type { BaseLlmConnection, Event, LlmRequest, LlmResponse, Runner } from "@google/adk";
import { BaseLlm } from "@google/adk";
import type { Content, Part } from "@google/genai";
import { localScript } from "./google-adk-local.js";

export { check } from "./local-frame.js";

export type Script = (req: LlmRequest, call: number) => LlmResponse | Promise<LlmResponse>;

export class ScriptedLlm extends BaseLlm {
  readonly requests: LlmRequest[] = [];
  constructor(private readonly script: Script) {
    super({ model: "scripted" });
    this.script = localScript(script);
  }
  override async *generateContentAsync(req: LlmRequest): AsyncGenerator<LlmResponse, void> {
    // Keep a copy: ADK reuses and mutates request objects between steps.
    const copy = structuredClone({ contents: req.contents, config: { ...req.config, abortSignal: undefined } });
    this.requests.push(copy as LlmRequest);
    yield await this.script(req, this.requests.length);
  }
  override async connect(): Promise<BaseLlmConnection> {
    throw new Error("live connections are not scripted");
  }
}

let seq = 0;
/** A model turn that calls one function. */
export const callTool = (name: string, args: Record<string, unknown> = {}): LlmResponse => ({
  content: { role: "model", parts: [{ functionCall: { id: `call-${++seq}`, name, args } }] },
});
/** A model turn that answers with text. */
export const say = (text: string): LlmResponse => ({
  content: { role: "model", parts: [{ text }] },
  turnComplete: true,
});

/** The parts of a request's last content (what the model is answering). */
export const lastParts = (req: LlmRequest): Part[] => req.contents.at(-1)?.parts ?? [];
/** True when the request's last content is a tool result. */
export const afterTool = (req: LlmRequest) => lastParts(req).some((p) => p.functionResponse);
/** The function names a request offers the model. */
export const offered = (req: LlmRequest) =>
  (req.config?.tools ?? [])
    .flatMap((t) => ("functionDeclarations" in t ? (t.functionDeclarations ?? []) : []))
    .map((d) => d.name);

export const userText = (text: string): Content => ({ role: "user", parts: [{ text }] });

/** Run one turn and collect its events. */
export async function turn(runner: Runner, sessionId: string, message: string | Content, userId = "u1") {
  const events: Event[] = [];
  for await (const e of runner.runAsync({
    userId,
    sessionId,
    newMessage: typeof message === "string" ? userText(message) : message,
  })) {
    events.push(e);
  }
  return events;
}

/** The text of every event's content, joined. */
export const texts = (events: Event[]) =>
  events.flatMap((e) => e.content?.parts ?? []).flatMap((p) => (p.text ? [p.text] : []));
/** Function calls in the events, by name. */
export const calls = (events: Event[]) =>
  events.flatMap((e) => e.content?.parts ?? []).flatMap((p) => (p.functionCall ? [p.functionCall] : []));
/** Function responses in the events. */
export const responses = (events: Event[]) =>
  events.flatMap((e) => e.content?.parts ?? []).flatMap((p) => (p.functionResponse ? [p.functionResponse] : []));
