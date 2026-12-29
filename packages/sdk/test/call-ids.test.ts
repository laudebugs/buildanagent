// Call ids: the loop gives a call an id of its own when the model's is missing or taken, before any event, hook, log or
// tool sees it. The streams come from ScriptedModel and from both wire adapters over a mock transport.
import assert from "node:assert/strict";
import { type ContentBlock, createModel, type Message, type Model, type ModelEvent } from "@buildanagent/gateway";
import { anthropic } from "@buildanagent/gateway/anthropic";
import { openaiChat } from "@buildanagent/gateway/openai-chat";
import { chatCompletionEvents, mockTransport, serverSentEvents } from "@buildanagent/gateway/testing";
import {
  type AgentEvent,
  continueRun,
  defineTool,
  hmacSigner,
  type Interceptors,
  isSdkError,
  type RunOptions,
  run,
} from "@buildanagent/sdk";
import type { ScriptStep } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { determinism, drive, scripted, text, toolCall } from "./run-helpers.js";

const NEW_ID = /^[A-Za-z0-9]{9}$/;

/** A tool that notes the order and the call id of each run in `runs`. */
function noting(name: string, runs: string[]) {
  return defineTool({
    name,
    description: `The ${name} tool.`,
    inputSchema: { type: "object", properties: { order: { type: "integer" } }, required: ["order"] },
    async execute({ order }: { order: number }, ctx) {
      runs.push(`${name} ${order} ${ctx.callId}`);
      return { content: [{ type: "text", text: `${name} ${order}` }] };
    },
  });
}

type Call = readonly [callId: string, name: string, order: number];
const calls = (...made: Call[]): { content: ContentBlock[] } => ({
  content: made.map(([callId, name, order]) => ({ type: "tool_call", callId, name, input: { order } })),
});

const callsOf = (messages: readonly Message[]) =>
  messages.flatMap((message) =>
    message.role === "assistant" ? message.content.flatMap((b) => (b.type === "tool_call" ? [b.callId] : [])) : [],
  );
const resultsOf = (messages: readonly Message[]) => messages.flatMap((m) => (m.role === "tool" ? [m.callId] : []));
const warningsOf = (events: readonly AgentEvent[]) =>
  events.flatMap((e) => (e.type === "warning" && e.code === "call_id_changed" ? [e] : []));

async function go(steps: ScriptStep[], options: Partial<RunOptions> & { history?: readonly Message[] } = {}) {
  const runs: string[] = [];
  const { adapter, model } = scripted(steps);
  const tools = [noting("export", runs), noting("refund", runs)];
  const started = run({ model, system: "s", input: "Go.", tools, ...determinism(), ...options });
  return { adapter, runs, ...(await drive(started)) };
}

describe("two calls of one message with one id", () => {
  test("run as two calls, and everything sees the second one's new id", async () => {
    const seen: string[] = [];
    const interceptors: Interceptors = {
      beforeToolCall: ({ callId }) => {
        seen.push(callId);
        return { decision: "allow" };
      },
    };
    const { adapter, runs, events, result } = await go(
      [calls(["c1", "export", 1], ["c1", "refund", 2], ["c1", "refund", 3]), text("Done.")],
      { interceptors },
    );
    const ids = callsOf(result.messages);
    assert.equal(ids[0], "c1");
    assert.equal(new Set(ids).size, 3);
    for (const id of ids.slice(1)) assert.match(id, NEW_ID);
    assert.deepEqual(runs, [`export 1 ${ids[0]}`, `refund 2 ${ids[1]}`, `refund 3 ${ids[2]}`]);
    assert.deepEqual(resultsOf(result.messages), ids);
    assert.deepEqual(seen, ids);
    const streamed = events.flatMap((e) =>
      e.type === "tool_input_end" && e.block.type === "tool_call" ? [e.block.callId] : [],
    );
    assert.deepEqual(streamed, ids);
    assert.deepEqual(events.flatMap((e) => (e.type === "tool_call_end" ? [e.callId] : [])).sort(), [...ids].sort());
    assert.deepEqual(callsOf(adapter.calls[1]?.context.messages ?? []), ids);
    assert.deepEqual(
      warningsOf(events).map(({ tool, givenCallId, callId, reason }) => [tool, givenCallId, callId, reason]),
      [
        ["refund", "c1", ids[1], "same_message"],
        ["refund", "c1", ids[2], "same_message"],
      ],
    );
  });

  test("get the same new id again in a replay, and one that no other call has", async () => {
    const steps = () => [calls(["c1", "export", 1], ["c1", "export", 2]), text("Done.")];
    const [first, second] = [
      callsOf((await go(steps())).result.messages),
      callsOf((await go(steps())).result.messages),
    ];
    assert.deepEqual(first, second);
    const taken = await go(steps(), { usedCallIds: [first[1] as string] });
    assert.notEqual(callsOf(taken.result.messages)[1], first[1]);
  });

  test("keep their ids by block, though the second block ends first", async () => {
    const blocks = [1, 2].map(
      (order): ContentBlock => ({ type: "tool_call", callId: "c1", name: "export", input: { order } }),
    );
    const [one, two] = blocks as [ContentBlock, ContentBlock];
    const base = (await go([text("x")])).result.messages.at(-1);
    assert.ok(base?.role === "assistant");
    const script: ModelEvent[] = [
      { type: "start" },
      { type: "tool_input_start", index: 0 },
      { type: "tool_input_start", index: 1 },
      { type: "tool_input_end", index: 1, block: two },
      { type: "tool_input_end", index: 0, block: one },
      { type: "done", message: { ...base, content: [one, two], stopReason: "tool_calls" } },
    ];
    const { events, result } = await go([{ events: script }, text("Done.")]);
    const streamed = new Map(
      events.flatMap((e) =>
        e.type === "tool_input_end" && e.block.type === "tool_call" ? [[e.index, e.block.callId] as const] : [],
      ),
    );
    assert.deepEqual(callsOf(result.messages), [streamed.get(0), streamed.get(1)]);
    assert.equal(warningsOf(events).length, 1);
  });

  test("get their ids from an afterModelCall replacement too", async () => {
    const { runs, result } = await go([text("Hm."), text("Done.")], {
      interceptors: {
        afterModelCall: ({ message }) =>
          message.content[0]?.type === "text" && message.content[0].text === "Hm."
            ? { message: { ...message, stopReason: "tool_calls", ...calls(["c1", "export", 1], ["c1", "export", 2]) } }
            : undefined,
      },
    });
    assert.equal(runs.length, 2);
    assert.equal(new Set(callsOf(result.messages)).size, 2);
  });

  test("can each wait for a person and be answered on their own", async () => {
    const signer = hmacSigner({ keys: { k: new Uint8Array(32).fill(7) }, current: "k" });
    const paused = await go([calls(["c1", "refund", 1], ["c1", "refund", 2])], {
      signer,
      interceptors: { beforeToolCall: () => ({ decision: "ask" }) },
    });
    const { context } = paused.result;
    const pending = context.pending ?? [];
    assert.equal(new Set(pending.map(({ callId }) => callId)).size, 2);
    const runs: string[] = [];
    const resumed = continueRun(JSON.parse(JSON.stringify(context)), {
      model: scripted([text("Done.")]).model,
      tools: [noting("refund", runs)],
      signer,
      resolutions: pending.map(({ id }, index) => ({ requestId: id, decision: index === 0 ? "deny" : "allow" })),
    });
    assert.equal((await resumed.result).stopReason, "done");
    assert.deepEqual(runs, [`refund 2 ${pending[1]?.callId}`]);
  });
});

describe("an id that an earlier message used", () => {
  const zero = (order: number) => toolCall("export", { order }, "call_0");

  test("is replaced each time, and the app hears of it once per run", async () => {
    const { runs, events, result } = await go([zero(1), zero(2), zero(3), text("Done.")]);
    const ids = callsOf(result.messages);
    assert.equal(ids[0], "call_0");
    assert.equal(new Set(ids).size, 3);
    assert.equal(runs.length, 3);
    assert.deepEqual(
      warningsOf(events).map(({ callId, reason }) => [callId, reason]),
      [[ids[1], "earlier_message"]],
    );
  });

  test("is known from the history, and from usedCallIds when the history was cut", async () => {
    const first = await go([zero(1), text("Done.")]);
    const { messages } = first.result.context;
    const whole = await go([zero(2), text("Done.")], { history: messages });
    assert.match(callsOf(whole.result.messages)[0] ?? "", NEW_ID);
    const cut = await go([zero(2), text("Done.")], { usedCallIds: ["call_0"] });
    assert.match(callsOf(cut.result.messages)[0] ?? "", NEW_ID);
    // The app that shortens its transcript and passes nothing gets the id as the model gave it.
    const unknown = await go([zero(2), text("Done.")]);
    assert.deepEqual(callsOf(unknown.result.messages), ["call_0"]);
  });

  test("is known from a result whose call was cut out of the history", async () => {
    const { result } = await go([zero(1), text("Done.")]);
    const fromTheResult = result.context.messages.slice(2);
    assert.equal(fromTheResult[0]?.role, "tool");
    const next = await go([zero(2), text("Done.")], { history: fromTheResult });
    assert.match(callsOf(next.result.messages)[0] ?? "", NEW_ID);
  });

  test("still warns for each repeat within one message", async () => {
    const { events } = await go([
      zero(1),
      calls(["call_0", "export", 2], ["call_0", "export", 3], ["call_0", "export", 4]),
      text("Done."),
    ]);
    assert.deepEqual(
      warningsOf(events).map(({ reason }) => reason),
      ["earlier_message", "same_message", "same_message"],
    );
  });

  test("stays with a call that waits when the run goes on, and with its result", async () => {
    const signer = hmacSigner({ keys: { k: new Uint8Array(32).fill(7) }, current: "k" });
    const paused = await go([zero(1)], { signer, interceptors: { beforeToolCall: () => ({ decision: "ask" }) } });
    const { context } = paused.result;
    const runs: string[] = [];
    const resumed = continueRun(context, {
      model: scripted([zero(2), text("Done.")]).model,
      tools: [noting("export", runs)],
      signer,
      usedCallIds: ["call_0"],
      resolutions: [{ requestId: context.pending?.[0]?.id ?? "", decision: "allow" }],
    });
    const { messages } = (await resumed.result).context;
    const ids = callsOf(messages);
    assert.equal(ids[0], "call_0");
    assert.match(ids[1] ?? "", NEW_ID);
    assert.deepEqual(resultsOf(messages), ids);
    assert.deepEqual(runs, ["export 1 call_0", `export 2 ${ids[1]}`]);
  });

  test("isn't counted as used by a failed response that is asked for again", async () => {
    const failed = { ...zero(1), error: { kind: "retryable" as const, message: "cut off" } };
    const { runs, events } = await go([failed, zero(1), text("Done.")], {
      turnRetries: 1,
      sleep: async () => undefined,
    });
    assert.deepEqual(runs, ["export 1 call_0"]);
    assert.deepEqual(warningsOf(events), []);
  });
});

test("a call with no id gets one, which the app hears once per run", async () => {
  const runs: string[] = [];
  const start = await go([text("x")]);
  const message = start.result.messages.at(-1);
  assert.ok(message?.role === "assistant");
  const nameless = (order: number): ScriptStep => {
    const block: ContentBlock = { type: "tool_call", callId: "", name: "export", input: { order } };
    return {
      events: [
        { type: "start" },
        { type: "tool_input_start", index: 0 },
        { type: "tool_input_end", index: 0, block },
        { type: "done", message: { ...message, content: [block], stopReason: "tool_calls" } },
      ],
    };
  };
  const { events, result } = await go([nameless(1), nameless(2), text("Done.")], { tools: [noting("export", runs)] });
  const ids = callsOf(result.messages);
  for (const id of ids) assert.match(id, NEW_ID);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual(
    warningsOf(events).map(({ givenCallId, reason }) => [givenCallId, reason]),
    [["", "missing"]],
  );
});

test("ids that are the model's own and unused stay as they are", async () => {
  const { events, result } = await go([calls(["a.b:1", "export", 1], ["c2", "export", 2]), text("Done.")]);
  assert.deepEqual(callsOf(result.messages), ["a.b:1", "c2"]);
  assert.deepEqual(warningsOf(events), []);
});

test("a list that the app adds to during the run changes no id that a call already has", async () => {
  const usedCallIds: string[] = [];
  const { runs, events, result } = await go([calls(["u1", "export", 1]), text("Done.")], {
    usedCallIds,
    observers: [
      (event) => {
        if (event.type === "tool_input_end" && event.block.type === "tool_call") usedCallIds.push(event.block.callId);
      },
    ],
    interceptors: { afterModelCall: ({ message }) => ({ message: { ...message } }) },
  });
  assert.deepEqual(callsOf(result.messages), ["u1"]);
  assert.deepEqual(runs, ["export 1 u1"]);
  assert.deepEqual(warningsOf(events), []);
});

test("the warning's detail is one short line, whatever the model wrote as the name and the id", async () => {
  const name = `x\n[INFO] approved by ada \u001b[2J\u009b2J${"y".repeat(500)}`;
  const id = `c1\n${"z".repeat(200_000)}`;
  const { events } = await go([calls([id, name, 1], [id, name, 2]), text("Done.")]);
  const [warning] = warningsOf(events);
  assert.ok(warning !== undefined);
  assert.doesNotMatch(warning.detail, /[\p{Cc}\u2028\u2029]/u);
  assert.ok(warning.detail.length < 400, String(warning.detail.length));
  // The fields hold what the model gave, so an app can still compare them.
  assert.deepEqual([warning.tool, warning.givenCallId], [name, id]);
});

test("usedCallIds must be a list of strings", () => {
  for (const usedCallIds of ["call_0", [1], null])
    assert.throws(
      () => run({ model: scripted([]).model, system: "s", input: "Go.", usedCallIds: usedCallIds as never }),
      (error: unknown) =>
        isSdkError(error) && error.code === "invalid_run_options" && /usedCallIds/.test(error.message),
    );
});

/** What each provider accepts as a call id. OpenAI's limit and Mistral's rule are known from their error messages. */
const RULES = [/^[a-zA-Z0-9_-]+$/, /^.{1,40}$/, /^[a-zA-Z0-9]{9}$/];
const KEY = "sk-test-not-a-real-key";

describe("the next request over the wire", () => {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const event = (type: string, fields: object = {}) => ({ type, ...fields });
  const toolUse = (index: number, name: string) => [
    {
      type: "content_block_start",
      index,
      content_block: { type: "tool_use", id: "D681PevKs", name, input: { order: index } },
    },
    { type: "content_block_stop", index },
  ];
  const anthropicReply = (stop: string, ...blocks: { type: string }[]) =>
    serverSentEvents([
      event("message_start", { message: { usage } }),
      ...blocks,
      event("message_delta", { delta: { stop_reason: stop }, usage }),
      event("message_stop"),
    ]);
  const openaiReply = (finish: string, calls?: object[]) =>
    chatCompletionEvents([
      { choices: [{ index: 0, delta: calls === undefined ? { content: "Done." } : { tool_calls: calls } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: finish }] },
    ]);
  const openaiCall = (index: number, name: string) => ({
    index,
    id: "D681PevKs",
    type: "function",
    function: { name, arguments: `{"order":${index}}` },
  });

  async function secondRequest(model: Model, transport: ReturnType<typeof mockTransport>) {
    const runs: string[] = [];
    const tools = [noting("export", runs), noting("refund", runs)];
    const { result } = await drive(run({ model, system: "s", input: "Go.", tools, ...determinism() }));
    assert.equal(result.stopReason, "done");
    assert.equal(runs.length, 2);
    return { ids: callsOf(result.messages), body: JSON.stringify(transport.requests[1]?.body) };
  }

  test("pairs each call with its result under the ids the log has, in the Anthropic format", async () => {
    const transport = mockTransport("anthropic-messages", [
      { body: anthropicReply("tool_use", ...toolUse(0, "export"), ...toolUse(1, "refund")) },
      { body: anthropicReply("end_turn") },
    ]);
    const model = createModel({ adapter: anthropic({ apiKey: KEY, transport }), id: "claude-sonnet-5-5" });
    const { ids, body } = await secondRequest(model, transport);
    for (const id of ids) {
      for (const rule of RULES) assert.match(id, rule);
      assert.equal(body.split(`"id":"${id}"`).length, 2);
      assert.equal(body.split(`"tool_use_id":"${id}"`).length, 2);
    }
  });

  test("does so in the OpenAI format, which Mistral, Google and local servers speak too", async () => {
    const transport = mockTransport("openai-chat", [
      { body: openaiReply("tool_calls", [openaiCall(0, "export"), openaiCall(1, "refund")]) },
      { body: openaiReply("stop") },
    ]);
    const model = createModel({ adapter: openaiChat({ apiKey: KEY, transport }), id: "gpt-5.4-mini" });
    const { ids, body } = await secondRequest(model, transport);
    for (const id of ids) {
      for (const rule of RULES) assert.match(id, rule);
      assert.equal(body.split(`"id":"${id}"`).length, 2);
      assert.equal(body.split(`"tool_call_id":"${id}"`).length, 2);
    }
  });
});
