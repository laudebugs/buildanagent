// The playground's stand-in for verify/vercel-ai-sdk/examples/lib/check.ts, which the playground's bundler puts in its
// place. It keeps every export the examples import, check(), scripted(), systemText() and toolNames(), and leaves out
// what only a Node run needs: the live mode and the transcript recorder. scripted() builds the same MockLanguageModelV4
// from ai/test, so the model enters through the AI SDK's own seam, a LanguageModelV4 object, as it does in Node.
//
// In a run against a local model (book plan BK25), scripted() ignores its turns and returns the frame's model as a
// chat-completions model of @ai-sdk/openai (ai-sdk-local.ts), at the point where the Node module hands a live run to a
// real provider. check() then reports without throwing, as our SDK's stand-in does (local-frame.ts).
//
// The Node module's scripted() is a listing of the book, so it stays in that module rather than in one both import.
// Its code is copied here instead, and test/playground.test.ts fails when a copy differs from it, apart from comments,
// the line that hands the run to another model (a live provider there, the local model here) and the placeholder()
// mark on the default usage.
import type { LanguageModelV4CallOptions, LanguageModelV4Content, LanguageModelV4Usage } from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { localModel } from "./ai-sdk-local.js";
import { frameModel } from "./local-frame.js";

export { check } from "./local-frame.js";

/** One scripted model turn: plain text, or tool calls (input given as an object). */
export type Turn = string | { tools: { name: string; input: unknown; id?: string }[] };

// The Node module marks this object as a placeholder for its transcript recorder, which the browser leaves out.
const defaultUsage: LanguageModelV4Usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

let ids = 0;
const content = (turn: Turn): LanguageModelV4Content[] =>
  typeof turn === "string"
    ? [{ type: "text", text: turn }]
    : turn.tools.map((t) => ({
        type: "tool-call",
        toolCallId: t.id ?? `call_${++ids}`,
        toolName: t.name,
        input: JSON.stringify(t.input),
      }));

/**
 * A MockLanguageModelV4 that plays `turns` in order, for both generate and stream calls, and records every request in
 * `requests`. Running past the script throws. Each turn reports `options.usage` (10 input and 5 output tokens by
 * default), and the model reports `options.modelId` as its id.
 */
export function scripted(
  turns: Turn[] | ((n: number) => Turn),
  options: { usage?: LanguageModelV4Usage; modelId?: string } = {},
) {
  const usage = options.usage ?? defaultUsage;
  const requests: LanguageModelV4CallOptions[] = [];
  const local = frameModel();
  if (local !== undefined) return { model: localModel(local, requests), requests };
  const next = (options: LanguageModelV4CallOptions) => {
    requests.push(options);
    const n = requests.length - 1;
    const turn = typeof turns === "function" ? turns(n) : turns[n];
    if (turn === undefined) throw new Error(`scripted model: no turn ${n + 1}`);
    return turn;
  };
  const finish = (turn: Turn) =>
    ({ unified: typeof turn === "string" ? "stop" : "tool-calls", raw: undefined }) as const;
  const model = new MockLanguageModelV4({
    ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
    doGenerate: async (options) => {
      const turn = next(options);
      return { content: content(turn), finishReason: finish(turn), usage, warnings: [] };
    },
    doStream: async (options) => {
      const turn = next(options);
      // biome-ignore lint/suspicious/noExplicitAny: kept as the Node module has it (test/playground.test.ts)
      const parts: any[] =
        typeof turn === "string"
          ? [
              { type: "text-start", id: "t1" },
              ...turn.split(/(?<= )/).map((delta) => ({ type: "text-delta", id: "t1", delta })),
              { type: "text-end", id: "t1" },
            ]
          : content(turn);
      return {
        stream: simulateReadableStream({ chunks: [...parts, { type: "finish", finishReason: finish(turn), usage }] }),
      };
    },
  });
  return { model, requests };
}

/** Text of every system message in a request. */
export const systemText = (req: LanguageModelV4CallOptions) =>
  req.prompt
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n");

/** Names of the function tools offered in a request. */
export const toolNames = (req: LanguageModelV4CallOptions) => (req.tools ?? []).map((t) => t.name).sort();
