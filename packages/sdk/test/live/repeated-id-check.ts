// Asks a model for two tool calls in one message, gives the second the first one's id as a faulty provider would, and
// lets the run go on. The SDK then replaces the second id, so the next request carries an id the provider never gave.
// `call-ids-live.ts` runs it against real providers, and `test/repeated-id-check.test.ts` runs it offline.
import { createModel, type ModelAdapter, type ModelMiddleware } from "@buildanagent/gateway";
import { defineTool, run } from "@buildanagent/sdk";

/**
 * `accepted`: the provider answered the request with the new id. `refused`: it failed that request, and answered one
 * with its own ids. `unclear`: something else may be the cause, because the error was a passing one (429 or 5xx), or
 * the control run with the provider's own ids didn't succeed either.
 * `not_tried`: the model's first message didn't fit.
 */
export type RepeatedIdResult =
  | { readonly status: "accepted"; readonly callIds: readonly string[] }
  | { readonly status: "not_tried" | "refused" | "unclear"; readonly detail: string };

/** Gives every call of a message the id of its first one. */
const oneIdPerMessage: ModelMiddleware = {
  async *wrapStream({ next }) {
    let first: string | undefined;
    for await (const event of next()) {
      if (event.type === "tool_input_end" && event.block.type === "tool_call") {
        first ??= event.block.callId;
        yield { ...event, block: { ...event.block, callId: first } };
      } else if (event.type === "done") {
        const { message } = event;
        const callId = message.content.find((block) => block.type === "tool_call")?.callId ?? "";
        const content = message.content.map((block) => (block.type === "tool_call" ? { ...block, callId } : block));
        yield { ...event, message: { ...message, content } };
      } else {
        yield event;
      }
    }
  },
};

const weather = defineTool({
  name: "weather",
  description: "Returns the weather in one city.",
  inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  execute: async ({ city }: { city: string }) => ({ content: [{ type: "text", text: `${city}: sunny` }] }),
});

/** What to check, and with which model. */
export interface RepeatedIdCheck {
  readonly adapter: ModelAdapter;
  readonly modelId: string;
  /** Whether the first message must hold thinking too, which the next request then sends back beside the ids. */
  readonly thinks: boolean;
}

type AnsweredCalls =
  | Exclude<RepeatedIdResult, { status: "unclear" }>
  | { readonly status: "passing_error"; readonly detail: string };

/** Whether the provider was busy or broken, which says nothing about the request it got. */
const isPassingError = (status: number | undefined): boolean =>
  status !== undefined && (status === 429 || status >= 500);

/** Makes one run of two requests, with no retries. The second one answers two calls, with the ids `middleware` left. */
async function answerTwoCalls(
  { adapter, modelId, thinks }: RepeatedIdCheck,
  middleware: readonly ModelMiddleware[],
): Promise<AnsweredCalls> {
  const model = createModel({
    adapter,
    id: modelId,
    retries: 0,
    middleware: [...middleware],
    // Without a catalog entry, the adapter asks for no thinking.
    ...(thinks ? {} : { catalog: { models: [] } }),
  });
  const { result } = run({
    model,
    system:
      "Call the weather tool once for each city, with all calls in one message. Then answer in one short sentence.",
    input: "What is the weather in Oslo and in Lima?",
    tools: [weather],
    maxSteps: 2,
    modelOptions: { maxOutputTokens: 2000 },
  });
  const { messages, ...ended } = await result;
  const callIds = messages.flatMap((message) => (message.role === "tool" ? [message.callId] : []));
  if (callIds.length < 2) {
    const why = ended.stopReason === "error" ? ended.error.message : `it ended with ${ended.stopReason}`;
    return { status: "not_tried", detail: `the model made ${callIds.length} calls in its first message; ${why}` };
  }
  const hasThinking = messages.some((m) => m.role === "assistant" && m.content.some((b) => b.type === "reasoning"));
  if (thinks && !hasThinking)
    return { status: "not_tried", detail: "the model answered without thinking; run it again" };
  if (ended.stopReason === "error") {
    const { status, message } = ended.error;
    return {
      status: isPassingError(status) ? "passing_error" : "refused",
      detail: `${status ?? "no status"}: ${message}`,
    };
  }
  return { status: "accepted", callIds };
}

/**
 * Checks whether the provider takes an id that the SDK made. When it refuses that request, a control run with the
 * provider's own ids shows whether the id was the cause. A check costs at most four short answers.
 */
export async function checkRepeatedId(check: RepeatedIdCheck): Promise<RepeatedIdResult> {
  const result = await answerTwoCalls(check, [oneIdPerMessage]);
  if (result.status === "passing_error") return { status: "unclear", detail: `${result.detail}; run it again` };
  if (result.status !== "refused") return result;
  const control = await answerTwoCalls(check, []);
  if (control.status === "accepted") return result;
  return { status: "unclear", detail: `${result.detail}; with the provider's own ids: ${control.detail}` };
}
