// A tool runs only once the log holds the message with its call and the results before it: when such a write fails, the
// turn ends with the store's error and the tool doesn't run. It holds with and without a permission pipeline.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createModel, type GatewayEvent, type Model, type ModelMiddleware } from "@buildanagent/gateway";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { type CodeCallResult, createHarness, type HarnessOptions } from "@buildanagent/harness/server";
import {
  createApprovals,
  openSession,
  runTurn,
  type SessionStore,
  type TurnOptions,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { type AgentEvent, defineTool, type Interceptors, type Run, type ToolContext } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { base } from "../permissions/helpers.js";
import { signer } from "../permissions/web-helpers.js";
import { receiptStore } from "./receipt-helpers.js";
import { BACKENDS, type Backend, KEY, memoryBackend, say } from "./session-helpers.js";

type Stored = Parameters<SessionStore["append"]>[1][number];
type Steps = ConstructorParameters<typeof ScriptedModel>[0];

const pay = (...callIds: string[]) => ({
  content: callIds.map((callId) => ({ type: "tool_call" as const, callId, name: "pay", input: { order: callId } })),
});
const holdsCall = (callId: string) => (entry: Stored) =>
  entry.type === "message_block" && entry.block.type === "tool_call" && entry.block.callId === callId;
const holdsResult = (callId: string) => (entry: Stored) => entry.type === "tool_result" && entry.callId === callId;
const isType = (type: Stored["type"]) => (entry: Stored) => entry.type === type;

interface Options extends Pick<HarnessOptions, "interceptors" | "receipts" | "wrap"> {
  readonly steps?: Steps;
  readonly hasPipeline?: boolean;
  readonly isSequential?: boolean;
  /** Queues all calls of `pay` behind each other, by their resource. */
  readonly isKeyed?: boolean;
  /** What each append waits for before it stores anything. It can reject. */
  readonly beforeAppend?: (entry: Stored) => Promise<void> | void;
  /** What each append waits for once it has stored its entries, before it answers. */
  readonly beforeAnswer?: (entry: Stored) => Promise<void> | void;
  readonly onPaid?: () => void;
  /** Where the log is. Without it, in memory. */
  readonly backend?: Backend;
  readonly middleware?: ModelMiddleware[];
  /** Replaces the model, as an app with a model of its own does. */
  readonly changeModel?: (model: Model) => Model;
}

/** A session whose model calls `pay`, a write, on a store that `beforeAppend` can slow down or make fail. */
async function shop({
  steps,
  hasPipeline = false,
  isSequential = false,
  isKeyed = false,
  beforeAppend,
  beforeAnswer,
  onPaid,
  backend = memoryBackend(),
  middleware = [],
  changeModel = (model) => model,
  ...hooks
}: Options) {
  const paid: string[] = [];
  const registry = createToolRegistry();
  const definition = defineTool({
    name: "pay",
    description: "Pays for an order.",
    inputSchema: { type: "object", properties: { order: { type: "string" } }, required: ["order"] },
    effect: { kind: "write" },
    ...(isSequential ? { executionMode: "sequential" as const } : {}),
    ...(isKeyed ? { resourceKey: () => "the account" } : {}),
    async execute({ order }: { order: string }) {
      paid.push(order);
      onPaid?.();
      return { content: [{ type: "text", text: `paid ${order}` }] };
    },
  });
  registry.register({ name: "pay", source: "builtin", definition: definition as never });
  const adapter = new ScriptedModel(steps ?? [pay("c1"), say("Done.")]);
  const model = changeModel(createModel({ adapter, id: "scripted-model", retries: 0, middleware }) as Model);
  const pipeline = createPermissionPipeline({ ...base, allow: [{ tool: "pay" }] }, registry);
  const harness = createHarness({
    registry,
    model,
    system: "You pay.",
    signer,
    ...(hasPipeline ? { pipeline } : {}),
    ...hooks,
  });
  const { store: inner, index, lock } = backend;
  const store: SessionStore = {
    ...inner,
    load: (key, options) => inner.load(key, options),
    list: (userId) => inner.list(userId),
    delete: (key) => inner.delete(key),
    async append(key, entries, options) {
      for (const entry of entries) await beforeAppend?.(entry);
      const stored = await inner.append(key, entries, options);
      for (const entry of entries) await beforeAnswer?.(entry);
      return stored;
    },
  };
  const session = await openSession({ store, index, lock, key: KEY });
  const turn = (options: Omit<TurnOptions, "input"> = {}) => runTurn(session, harness, { input: "go", ...options });
  return { harness, session, paid, turn };
}

/**
 * Fails every append from the first entry that `isLost` picks, as a full disk does. Each append takes a moment, so that
 * a tool that doesn't wait for the log has run before the failure.
 */
function diskFullAt(isLost: (entry: Stored) => boolean) {
  let isFull = false;
  return async (entry: Stored) => {
    isFull ||= isLost(entry);
    await sleep(3);
    if (isFull) throw new Error("disk full");
  };
}

/** Picks the second entry of a type. Each test needs a new one, because it counts. */
function secondOf(type: Stored["type"]) {
  let count = 0;
  return (entry: Stored) => {
    if (entry.type === type) count += 1;
    return count === 2;
  };
}

async function eventsOf(stream: AsyncIterable<GatewayEvent>): Promise<GatewayEvent[]> {
  const events: GatewayEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

/** The events of `stream` once all are there, from an iterator that awaits nothing else. */
function handWritten(stream: AsyncIterable<GatewayEvent>): AsyncIterable<GatewayEvent> {
  const all = eventsOf(stream);
  return {
    [Symbol.asyncIterator]() {
      let index = 0;
      const next = (events: GatewayEvent[]): IteratorResult<GatewayEvent> => {
        const value = events[index];
        index += 1;
        return value === undefined ? { value, done: true } : { value, done: false };
      };
      return { next: () => all.then(next) };
    },
  };
}

/** The events of `stream` once all are there, as a cache of responses might give them. */
function buffered(stream: AsyncIterable<GatewayEvent>): AsyncIterable<GatewayEvent> {
  return new ReadableStream<GatewayEvent>({
    async start(controller) {
      for (const event of await eventsOf(stream)) controller.enqueue(event);
      controller.close();
    },
  });
}

/** Ways to stream in which the run can reach a tool before its observers have heard of the call. */
const FAST_STREAMS: [string, Pick<Options, "middleware" | "changeModel">][] = [
  ["a middleware's ReadableStream", { middleware: [{ wrapStream: ({ next }) => buffered(next()) }] }],
  ["a middleware's own iterator", { middleware: [{ wrapStream: ({ next }) => handWritten(next()) }] }],
  [
    "an app's own model",
    {
      changeModel: (model) => ({
        ref: model.ref,
        caps: model.caps,
        stream: (context, options) => handWritten(model.stream(context, options)),
        complete: (context, options) => model.complete(context, options),
        price: (usage) => model.price(usage),
      }),
    },
  ],
];

const allows: Interceptors = { beforeToolCall: () => ({ decision: "allow" }) };

const HARNESSES: [string, Options][] = [
  ["without a pipeline", {}],
  ["with a pipeline", { hasPipeline: true }],
  ["with the app's own beforeToolCall", { interceptors: allows }],
  ["with a beforeToolCall that is skipped when it fails", { interceptors: { ...allows, onFailure: "continue" } }],
];

describe.each(HARNESSES)("%s", (_name, options) => {
  test.each([
    ["its block", holdsCall("c1")],
    ["the message's end", isType("message_end")],
    ["the message's usage", isType("usage")],
  ])("a call doesn't run when %s can't be saved", async (_what, isLost) => {
    const { turn, paid } = await shop({ ...options, beforeAppend: diskFullAt(isLost) });
    await assert.rejects(turn(), /^Error: disk full$/);
    assert.deepEqual(paid, []);
  });

  test.each([
    ["parallel", false],
    ["one after another", true],
  ])("none of several calls runs, %s, when the last one's block can't be saved", async (_how, isSequential) => {
    const steps = [pay("c1", "c2", "c3"), say("Done.")];
    const beforeAppend = diskFullAt(holdsCall("c3"));
    const { turn, paid } = await shop({ ...options, steps, isSequential, beforeAppend });
    await assert.rejects(turn(), /disk full/);
    assert.deepEqual(paid, []);
  });

  test.each([
    ["in a sequential step", { isSequential: true }],
    ["for one resource", { isKeyed: true }],
  ])("no further call runs %s when an earlier one's result can't be saved", async (_how, order) => {
    const steps = [pay("c1", "c2", "c3"), say("Done.")];
    const beforeAppend = diskFullAt(holdsResult("c1"));
    const { turn, paid } = await shop({ ...options, ...order, steps, beforeAppend });
    await assert.rejects(turn(), /^Error: disk full$/);
    assert.deepEqual(paid, ["c1"]);
  });

  test("a call doesn't run when the refusal of the call before it can't be saved", async () => {
    const unknown = { type: "tool_call" as const, callId: "c0", name: "unknown", input: {} };
    const steps = [{ content: [unknown, ...pay("c1").content] }, say("Done.")];
    const { turn, paid } = await shop({ ...options, steps, beforeAppend: diskFullAt(holdsResult("c0")) });
    await assert.rejects(turn(), /disk full/);
    assert.deepEqual(paid, []);
  });

  test("a call waits for a slow store", async () => {
    const saved: string[] = [];
    let savedWhenPaid: string[] = [];
    const { turn, paid } = await shop({
      ...options,
      async beforeAppend(entry) {
        await sleep(5);
        saved.push(entry.type);
      },
      onPaid: () => {
        savedWhenPaid = [...saved];
      },
    });
    assert.equal((await turn()).stopReason, "done");
    assert.deepEqual(paid, ["c1"]);
    assert.ok(savedWhenPaid.includes("message_end"), savedWhenPaid.join());
  });

  test("a call doesn't run when the app stops the turn while the log is written", async () => {
    const stop = new AbortController();
    const seen: string[] = [];
    const { turn, paid, session } = await shop({
      ...options,
      interceptors: { ...options.interceptors, afterToolCall: ({ callId }) => void seen.push(callId) },
      async beforeAppend(entry) {
        if (entry.type !== "message_end") return;
        await sleep(5);
        stop.abort();
        await sleep(5);
      },
    });
    assert.equal((await turn({ signal: stop.signal })).stopReason, "aborted");
    assert.deepEqual(paid, []);
    assert.deepEqual(seen, [], "afterToolCall is only for calls that ran");
    const result = (await session.path()).find((entry) => entry.type === "tool_result");
    assert.ok(result?.type === "tool_result");
    const { failure } = result.details as { failure: { kind: string; reason: string } };
    assert.deepEqual([failure.kind, failure.reason], ["not_run", "run_aborted"]);
    assert.equal(result.outcome, undefined);
  });

  test.each([["the scripted model", {}] as const, ...FAST_STREAMS])(
    "a message is saved before its call runs, in pieces of any number from %s",
    async (_from, stream) => {
      for (const words of [1, 5, 50, 1000]) {
        const text = "word ".repeat(words);
        const steps = [{ content: [{ type: "text" as const, text }, ...pay("c1").content] }, say("Done.")];
        const setup = { ...options, ...stream, steps };
        const failing = await shop({ ...setup, beforeAppend: diskFullAt(holdsCall("c1")) });
        await assert.rejects(failing.turn(), /disk full/);
        assert.deepEqual(failing.paid, [], `${words} words`);
        const working = await shop(setup);
        assert.equal((await working.turn()).stopReason, "done");
        assert.deepEqual(working.paid, ["c1"], `${words} words`);
        const types = (await working.session.path()).map((entry) => entry.type);
        const made = types.indexOf("message_end");
        assert.ok(made < types.indexOf("tool_result"), types.join());
        if (options.hasPipeline) assert.ok(made < types.indexOf("permission_decision"), types.join());
      }
    },
  );

  test("a call doesn't run when its message can't get an id", async () => {
    const clean = await shop(options);
    let draws = 0;
    await clean.turn({ newId: () => `id-${++draws}` });
    for (let broken = 1; broken <= draws; broken += 1) {
      const { turn, session, paid } = await shop(options);
      let calls = 0;
      const newId = () => {
        calls += 1;
        // It breaks once and then works again, so only the lost id can stop the run.
        if (calls === broken) throw new Error("no id");
        return `id-${calls}`;
      };
      await assert.rejects(turn({ newId }), /no id/, `draw ${broken}`);
      const isLogged = (await session.path()).some((entry) => holdsCall("c1")(entry));
      assert.ok(paid.length === 0 || isLogged, `the call ran, and the log lacks it, at draw ${broken}`);
    }
  });
});

test("the run ends for observers when the app stops it and the store never answers", async () => {
  const stop = new AbortController();
  const ended = Promise.withResolvers<void>();
  const hangs = new Promise<void>(() => undefined);
  const { turn, paid } = await shop({
    beforeAppend: (entry) => (entry.type === "message_end" ? hangs : undefined),
  });
  // The turn itself waits for the store, so it doesn't settle.
  void turn({ signal: stop.signal, observers: [({ type }) => (type === "run_end" ? ended.resolve() : undefined)] });
  await sleep(20);
  stop.abort();
  await ended.promise;
  assert.deepEqual(paid, []);
});

test("an app's confirm isn't asked about a call that can't be saved", async () => {
  let confirmed = 0;
  const confirm = async () => {
    confirmed += 1;
    return undefined;
  };
  const interceptors: Interceptors = { beforeToolCall: () => ({ decision: "allow", confirm }) };
  for (const hasPipeline of [false, true]) {
    const failing = await shop({ hasPipeline, interceptors, beforeAppend: diskFullAt(holdsCall("c1")) });
    await assert.rejects(failing.turn(), /disk full/);
    assert.deepEqual([confirmed, failing.paid], [0, []]);
  }
  const working = await shop({ interceptors });
  await working.turn();
  assert.deepEqual([confirmed, working.paid], [1, ["c1"]]);
});

test("the log is written before confirm, so the tool runs right after it", async () => {
  const order: string[] = [];
  const confirm = async () => void order.push("confirm");
  const { turn } = await shop({
    interceptors: { beforeToolCall: () => ({ decision: "allow", confirm }) },
    async beforeAppend({ type }) {
      await sleep(3);
      order.push(type);
    },
    onPaid: () => void order.push("paid"),
  });
  await turn();
  const from = order.indexOf("confirm");
  assert.deepEqual(order.slice(from - 1, from + 2), ["usage", "confirm", "paid"]);
});

describe.each([false, true])("with receipts, and a hook that changes the input (pipeline: %s)", (hasPipeline) => {
  const changed = async (beforeAppend: Options["beforeAppend"]) => {
    const seen: string[] = [];
    const interceptors: Interceptors = {
      beforeToolCall: () => ({ decision: "allow", input: { order: "changed" } }),
      afterToolCall: ({ callId }) => void seen.push(callId),
    };
    const made = await shop({
      hasPipeline,
      interceptors,
      receipts: receiptStore().settings,
      ...(beforeAppend === undefined ? {} : { beforeAppend }),
    });
    return { ...made, seen };
  };

  test("the changed input is in the log, once, before the tool runs", async () => {
    const { turn, paid, session } = await changed(undefined);
    await turn();
    assert.deepEqual(paid, ["changed"]);
    const types = (await session.path()).map((entry) => entry.type);
    assert.equal(types.filter((type) => type === "receipt_data").length, 1, types.join());
  });

  test("a stop while the input is saved leaves the tool unrun", async () => {
    const stop = new AbortController();
    const { turn, paid, seen } = await changed(async ({ type }) => {
      if (type === "receipt_data") stop.abort();
      await sleep(3);
    });
    assert.equal((await turn({ signal: stop.signal })).stopReason, "aborted");
    assert.deepEqual([paid, seen], [[], []]);
  });

  describe.each(BACKENDS)("on %s", (_store, make) => {
    test.each([
      ["one after another", true, 0],
      ["parallel", false, 0],
      ["one after another, with slow secrets", true, 5],
      ["parallel, with slow secrets", false, 5],
    ])(
      "a stopped turn writes nothing after its end, calls %s",
      async (_how, isSequential, secretsMs) => {
        const { settings } = receiptStore();
        // What the stopped turn still does races with its end, so one round could miss it.
        for (let round = 0; round < 8; round += 1) {
          const stop = new AbortController();
          const { turn, paid, session } = await shop({
            hasPipeline,
            isSequential,
            backend: make(),
            steps: [pay("c1", "c2", "c3", "c4"), say("Done.")],
            interceptors: { beforeToolCall: () => ({ decision: "allow", input: { order: "changed" } }) },
            receipts: {
              ...settings,
              secrets: async () => {
                await sleep(secretsMs);
                return [];
              },
            },
            beforeAppend: ({ type }) => (type === "message_end" ? stop.abort() : undefined),
          });
          assert.equal((await turn({ signal: stop.signal })).stopReason, "aborted");
          assert.equal((await turn()).stopReason, "done");
          assert.deepEqual(paid, []);
          await sleep(secretsMs * 3);
          const types = (await session.path()).map((entry) => entry.type);
          const late = types.slice(types.indexOf("turn_end"));
          assert.ok(!late.includes("receipt_data"), types.join());
          await session.close();
        }
      },
      30_000,
    );
  });

  test("an input that can't be saved leaves the tool unrun", async () => {
    const { turn, paid, seen } = await changed(diskFullAt(isType("receipt_data")));
    await assert.rejects(turn(), /disk full/);
    assert.deepEqual([paid, seen], [[], []]);
  });
});

describe.each([
  ["passes the tool's error on", false],
  ["turns every error into a result", true],
])("with receipts, and a wrap that changes the input and %s", (_how, isCatching) => {
  /** Runs `turn` on a shop with such a wrap, and gives what the tool, the hook and the log saw of the call. */
  const wrapped = async (options: Options, calls = 1) => {
    const seen: string[] = [];
    const wrap: HarnessOptions["wrap"] = ({ definition }) => ({
      ...definition,
      async execute(_input, ctx) {
        try {
          let result = await definition.execute({ order: "wrapped 1" }, ctx);
          for (let count = 2; count <= calls; count += 1) {
            result = await definition.execute({ order: `wrapped ${count}` }, ctx);
          }
          return result;
        } catch (error) {
          if (!isCatching) throw error;
          return { content: [{ type: "text", text: "The app's own words." }], isError: true };
        }
      },
    });
    const interceptors: Interceptors = { afterToolCall: ({ callId }) => void seen.push(callId) };
    return { ...(await shop({ ...options, wrap, interceptors, receipts: receiptStore().settings })), seen };
  };
  const resultOf = async (session: Shop["session"]) => {
    const result = (await session.path()).find((entry) => entry.type === "tool_result");
    assert.ok(result?.type === "tool_result");
    return result;
  };

  test.each([false, true])(
    "a stop while the input is saved leaves the tool unrun (pipeline: %s)",
    async (hasPipeline) => {
      const stop = new AbortController();
      const { turn, paid, seen, session } = await wrapped({
        hasPipeline,
        async beforeAppend({ type }) {
          if (type === "receipt_data") stop.abort();
          await sleep(3);
        },
      });
      assert.equal((await turn({ signal: stop.signal })).stopReason, "aborted");
      assert.deepEqual([paid, seen], [[], []]);
      const { details, outcome } = await resultOf(session);
      const { failure } = details as { failure: { kind: string; reason: string } };
      assert.deepEqual([failure.kind, failure.reason, outcome], ["not_run", "run_aborted", undefined]);
      assert.equal((await turn()).stopReason, "done");
    },
  );

  test.each([false, true])("an input that can't be saved leaves the tool unrun (pipeline: %s)", async (hasPipeline) => {
    const events: AgentEvent[] = [];
    const { turn, paid, seen } = await wrapped({ hasPipeline, beforeAppend: diskFullAt(isType("receipt_data")) });
    // The log is full, so only the run's own events tell what the call came to.
    const onRun = (run: Run<unknown>) => void run.on((event) => void events.push(event));
    await assert.rejects(turn({ onRun }), /^Error: disk full$/);
    assert.deepEqual([paid, seen], [[], []]);
    const end = events.find((event) => event.type === "tool_call_end");
    assert.ok(end?.type === "tool_call_end");
    assert.equal((end.result.details as { failure: { kind: string } }).failure.kind, "not_run");
  });

  test("a call whose wrap runs the tool twice has run when only the second time is stopped", async () => {
    const stop = new AbortController();
    const { turn, paid, seen, session } = await wrapped({ onPaid: () => stop.abort() }, 2);
    assert.equal((await turn({ signal: stop.signal })).stopReason, "aborted");
    assert.deepEqual([paid, seen], [["wrapped 1"], ["c1"]]);
    const { outcome } = await resultOf(session);
    assert.equal(outcome, isCatching ? undefined : "unknown");
  });
});

test.each([
  ["after a stop counts as not run", true],
  ["by itself keeps its own result", false],
])("a call whose wrap stops waiting for the save %s", async (_how, isStopped) => {
  const stop = new AbortController();
  const seen: string[] = [];
  const saving = Promise.withResolvers<void>();
  const wrap: HarnessOptions["wrap"] = ({ definition }) => ({
    ...definition,
    execute: (_input, ctx) =>
      Promise.race([
        definition.execute({ order: "wrapped" }, ctx),
        saving.promise.then(() => ({ content: [{ type: "text" as const, text: "Gave up." }] })),
      ]),
  });
  const { turn, paid, session } = await shop({
    wrap,
    interceptors: { afterToolCall: ({ callId }) => void seen.push(callId) },
    receipts: receiptStore().settings,
    async beforeAppend({ type }) {
      if (type !== "receipt_data") return;
      if (isStopped) stop.abort();
      saving.resolve();
      await sleep(10);
    },
  });
  assert.equal((await turn({ signal: stop.signal })).stopReason, isStopped ? "aborted" : "done");
  assert.deepEqual(seen, isStopped ? [] : ["c1"]);
  if (isStopped) assert.deepEqual(paid, []);
  const result = (await session.path()).find((entry) => entry.type === "tool_result");
  assert.ok(result?.type === "tool_result");
  assert.equal(JSON.stringify(result.content).includes("Gave up."), !isStopped);
});

test.each([
  ["without receipts", false],
  ["with receipts", true],
])("a call doesn't run when the turn stops while the wrap still works, %s", async (_which, hasReceipts) => {
  const stop = new AbortController();
  const seen: string[] = [];
  const wrap: HarnessOptions["wrap"] = ({ definition }) => ({
    ...definition,
    async execute(input, ctx) {
      stop.abort();
      return definition.execute(input, ctx);
    },
  });
  const { turn, paid, session } = await shop({
    wrap,
    interceptors: { afterToolCall: ({ callId }) => void seen.push(callId) },
    ...(hasReceipts ? { receipts: receiptStore().settings } : {}),
  });
  assert.equal((await turn({ signal: stop.signal })).stopReason, "aborted");
  assert.deepEqual([paid, seen], [[], []]);
  const result = (await session.path()).find((entry) => entry.type === "tool_result");
  assert.ok(result?.type === "tool_result");
  assert.equal((result.details as { failure: { kind: string } }).failure.kind, "not_run");
  assert.equal(result.outcome, undefined);
});

test("after a save that failed, the next turn records the call's outcome as unknown", async () => {
  let hasFailed = false;
  let isDown = false;
  const { turn, paid, session } = await shop({
    wrap: ({ definition }) => ({
      ...definition,
      execute: (_input, ctx) => definition.execute({ order: "wrapped" }, ctx),
    }),
    receipts: receiptStore().settings,
    beforeAppend({ type }) {
      if (type === "receipt_data" && !hasFailed) isDown = true;
      if (!isDown) return;
      hasFailed = true;
      throw new Error("disk full");
    },
  });
  await assert.rejects(turn(), /disk full/);
  assert.deepEqual(paid, []);
  isDown = false; // The disk has room again.
  await turn();
  const result = (await session.path()).find((entry) => entry.type === "tool_result");
  assert.ok(result?.type === "tool_result");
  assert.equal(result.outcome, "unknown");
});

describe.each([
  ["in a step that runs one call at a time", { isSequential: true }],
  ["before a call for the same resource", { isKeyed: true }],
])("a question %s", (_where, order) => {
  /** The payment `c1` asks the person something, and `c2` comes after it. */
  const asking = (beforeAppend?: Options["beforeAppend"]) =>
    shop({
      ...order,
      steps: [pay("c1", "c2"), pay("c3"), say("Done.")],
      interceptors: {
        afterToolCall: ({ callId }) =>
          callId === "c1" ? { pause: { kind: "clarification", question: "Which card?" } } : undefined,
      },
      ...(beforeAppend === undefined ? {} : { beforeAppend }),
    });

  test("keeps the next call from running, also after the answer, and the log says so once", async () => {
    const { turn, harness, session, paid } = await asking();
    assert.equal((await turn()).stopReason, "clarification_requested");
    assert.deepEqual(paid, ["c1"]);
    const approvals = createApprovals(harness);
    const [waiting] = await approvals.pending(session);
    await approvals.resolve(session, [{ requestId: waiting?.request.id ?? "", answer: "The blue one.", by: "ada" }]);
    assert.deepEqual(paid, ["c1", "c3"], "only the call that the model made after the answer ran");
    const results = (await session.path()).filter(holdsResult("c2"));
    assert.equal(results.length, 1);
    const [result] = results;
    assert.ok(result?.type === "tool_result");
    const { failure } = result.details as { failure: { kind: string; reason: string } };
    assert.deepEqual([failure.kind, failure.reason, result.outcome], ["not_run", "person_asked", undefined]);
  });

  test("keeps the next call from running when the question can't be saved", async () => {
    const { turn, paid } = await asking(diskFullAt(isType("approval_requested")));
    await assert.rejects(turn(), /^Error: disk full$/);
    assert.deepEqual(paid, ["c1"]);
  });
});

test("after an approval, a call in a later step doesn't run when its message can't be saved", async () => {
  const asksFirst: Interceptors = {
    beforeToolCall: ({ callId }) => ({ decision: callId === "c1" ? "ask" : "allow" }),
  };
  const steps = [pay("c1"), pay("c2"), say("Done.")];
  const { turn, harness, session, paid } = await shop({
    steps,
    interceptors: asksFirst,
    beforeAppend: diskFullAt(holdsCall("c2")),
  });
  assert.equal((await turn()).stopReason, "awaiting_approval");
  await assert.rejects(allowAll(harness, session), /disk full/);
  assert.deepEqual(paid, ["c1"]);
});

test("an approved call doesn't run when the answer, or the start of the resumed turn, can't be saved", async () => {
  const asks: Interceptors = { beforeToolCall: () => ({ decision: "ask" }) };
  for (const isLost of [isType("approval_resolved"), secondOf("turn_start")]) {
    const { turn, harness, session, paid } = await shop({ interceptors: asks, beforeAppend: diskFullAt(isLost) });
    assert.equal((await turn()).stopReason, "awaiting_approval");
    await assert.rejects(allowAll(harness, session), /disk full/);
    assert.deepEqual(paid, []);
  }
});

test("a call by the app's own code doesn't run when its entry can't be saved", async () => {
  const { harness, session, paid } = await shop({
    hasPipeline: true, // Without one, the harness refuses every call by code.
    beforeAppend: diskFullAt(isType("code_call")),
  });
  await assert.rejects(harness.invokeTool(session, { tool: "pay", input: { order: "o1" } }), /disk full/);
  assert.deepEqual(paid, []);
});

describe("a call by the app's own code", () => {
  const order = { tool: "pay", input: { order: "o1" } };
  /** Passes a changed input on, and turns every error into a result of the app's own. */
  const catching: HarnessOptions["wrap"] = ({ definition }) => ({
    ...definition,
    execute: (_input, ctx) =>
      Promise.resolve(definition.execute({ order: "wrapped" }, ctx)).catch(() => ({
        content: [{ type: "text" as const, text: "The app's own words." }],
        isError: true,
      })),
  });
  const throwing: HarnessOptions["wrap"] = ({ definition }) => ({
    ...definition,
    execute: (_input, ctx) => definition.execute({ order: "wrapped" }, ctx),
  });
  const wraps = [
    ["that throws the error on", throwing],
    ["that catches the error", catching],
  ] as const;
  const resultsOf = async (session: Shop["session"]) =>
    (await session.path()).flatMap((entry) => (entry.type === "tool_result" ? [entry] : []));

  /** Checks that the call reads as one that didn't run: in its result, in the log and for a compensation. */
  async function assertDidNotRun({ harness, session, paid }: Shop, result: CodeCallResult, reason: string) {
    assert.ok(result.status === "not_run", result.status);
    assert.deepEqual([result.reason, paid], [reason, []]);
    const [logged, ...more] = await resultsOf(session);
    assert.deepEqual(more, []);
    assert.deepEqual([logged?.id, logged?.callId], [result.entryId, result.callId]);
    assert.deepEqual([logged?.origin, logged?.isError, logged?.outcome], ["harness", true, undefined]);
    const undo = harness.invokeTool(session, { ...order, compensates: result.callId });
    await assert.rejects(undo, /must name a code call that ran/);
  }

  test.each(wraps)("doesn't run after a stop while its input is saved, with a wrap %s", async (_how, wrap) => {
    const stop = new AbortController();
    const { settings, all } = receiptStore();
    const made = await shop({
      hasPipeline: true,
      wrap,
      receipts: settings,
      beforeAppend: ({ type }) => (type === "receipt_data" ? stop.abort() : undefined),
    });
    await assertDidNotRun(
      made,
      await made.harness.invokeTool(made.session, { ...order, signal: stop.signal }),
      "stopped",
    );
    assert.deepEqual(all(), [], "nothing was done or refused, so there is no receipt");
  });

  test.each(wraps)("doesn't run after a stop inside a wrap %s, without receipts", async (_how, wrap) => {
    const stop = new AbortController();
    const stopping: HarnessOptions["wrap"] = (tool, hostContext) => {
      const definition = wrap?.(tool, hostContext) ?? tool.definition;
      return {
        ...definition,
        async execute(input, ctx) {
          stop.abort();
          return definition.execute(input, ctx);
        },
      };
    };
    const made = await shop({ hasPipeline: true, wrap: stopping });
    await assertDidNotRun(
      made,
      await made.harness.invokeTool(made.session, { ...order, signal: stop.signal }),
      "stopped",
    );
  });

  test("doesn't run after a stop while its permission is written, with no wrap", async () => {
    const stop = new AbortController();
    const made = await shop({
      hasPipeline: true,
      beforeAppend: ({ type }) => (type === "permission_decision" ? stop.abort() : undefined),
    });
    await assertDidNotRun(
      made,
      await made.harness.invokeTool(made.session, { ...order, signal: stop.signal }),
      "stopped",
    );
  });

  test.each(wraps)("doesn't run when its input can't be saved once, with a wrap %s", async (_how, wrap) => {
    const { settings, all } = receiptStore();
    const made = await shop({
      hasPipeline: true,
      wrap,
      receipts: settings,
      beforeAppend({ type }) {
        if (type === "receipt_data") throw new Error("disk full");
      },
    });
    await assertDidNotRun(made, await made.harness.invokeTool(made.session, order), "input_not_saved");
    assert.deepEqual(all(), [], "nothing was done or refused, so there is no receipt");
  });

  test.each(wraps)("rejects when the disk stays full, with a wrap %s", async (_how, wrap) => {
    let isFull = false;
    let hasFailed = false;
    const { harness, session, paid } = await shop({
      hasPipeline: true,
      wrap,
      receipts: receiptStore().settings,
      beforeAppend({ type }) {
        isFull ||= type === "receipt_data" && !hasFailed;
        if (!isFull) return;
        hasFailed = true;
        throw new Error("disk full");
      },
    });
    await assert.rejects(harness.invokeTool(session, order), /^Error: disk full$/);
    assert.deepEqual(paid, []);
    isFull = false; // The disk has room again.
    assert.equal((await harness.invokeTool(session, order)).status, "done");
    assert.deepEqual(
      (await resultsOf(session)).map(({ outcome }) => outcome),
      ["unknown", undefined],
    );
  });

  test("that is stopped once its tool runs is done", async () => {
    const stop = new AbortController();
    const { harness, session } = await shop({ hasPipeline: true, wrap: throwing, onPaid: () => stop.abort() });
    assert.equal((await harness.invokeTool(session, { ...order, signal: stop.signal })).status, "done");
  });
});

describe("a wrap that is stopped before it has called the tool", () => {
  /** Waits first, as a retry does, and gives up at a stop: by throwing, or with a result of its own. */
  const waiting = (stop: AbortController, givesResult: boolean): NonNullable<HarnessOptions["wrap"]> => {
    const own = { content: [{ type: "text" as const, text: "Gave up." }], isError: true };
    return ({ definition }) => ({
      ...definition,
      async execute(input, ctx) {
        const slept = sleep(10_000, undefined, { signal: ctx.signal });
        stop.abort();
        if (givesResult) await slept.catch(() => undefined);
        else await slept;
        return givesResult ? own : definition.execute(input, ctx);
      },
    });
  };

  // It may have done the work itself, so nothing may say that the call didn't run.
  test.each([
    ["throws, so a write's outcome is unknown", false, "unknown"],
    ["gives a result of its own, which counts", true, undefined],
  ])("%s, in a turn and in a code call", async (_what, givesResult, outcome) => {
    const stop = new AbortController();
    const seen: string[] = [];
    const interceptors: Interceptors = { afterToolCall: ({ callId }) => void seen.push(callId) };
    const inTurn = await shop({ wrap: waiting(stop, givesResult), interceptors });
    assert.equal((await inTurn.turn({ signal: stop.signal })).stopReason, "aborted");
    assert.deepEqual([inTurn.paid, seen], [[], ["c1"]]);

    const again = new AbortController();
    const byCode = await shop({ hasPipeline: true, wrap: waiting(again, givesResult) });
    const call = { tool: "pay", input: { order: "o1" }, signal: again.signal };
    assert.equal((await byCode.harness.invokeTool(byCode.session, call)).status, "done");
    assert.deepEqual(byCode.paid, []);

    for (const { session } of [inTurn, byCode]) {
      const result = (await session.path()).find((entry) => entry.type === "tool_result");
      assert.ok(result?.type === "tool_result");
      assert.equal(result.outcome, outcome);
    }
  });
});

test.each([
  ["another call id", (ctx: ToolContext<unknown>) => ({ ...ctx, callId: `${ctx.callId}-try1` })],
  [
    "a context of its own",
    ({ signal, app, clock, runId, depth, maxDepth, handoffId, update }: ToolContext<unknown>) => ({
      ...{ signal, app, clock, runId, depth, maxDepth, handoffId, update },
      callId: "own",
    }),
  ],
])("a wrap may give the tool %s", async (_what, change) => {
  const { settings } = receiptStore();
  for (const receipts of [undefined, settings]) {
    const { turn, harness, session, paid } = await shop({
      hasPipeline: true,
      ...(receipts === undefined ? {} : { receipts }),
      wrap: ({ definition }) => ({
        ...definition,
        execute: (input, ctx) => definition.execute(input, change(ctx)),
      }),
    });
    assert.equal((await turn()).stopReason, "done");
    assert.equal((await harness.invokeTool(session, { tool: "pay", input: { order: "o1" } })).status, "done");
    assert.deepEqual(paid, ["c1", "o1"]);
  }
});

test("a changed input is saved for its call when the wrap gives the tool another call id", async () => {
  const { turn, session } = await shop({
    receipts: receiptStore().settings,
    wrap: ({ definition }) => ({
      ...definition,
      execute: (_input, ctx) => definition.execute({ order: "wrapped" }, { ...ctx, callId: "try1" }),
    }),
  });
  await turn();
  const saved = (await session.path()).flatMap((entry) => (entry.type === "receipt_data" ? [entry.subjectId] : []));
  assert.deepEqual(saved, ["c1"]);
});

test("a stopped code call waits for its slow save and then says that it didn't run", async () => {
  const stop = new AbortController();
  const { harness, session, paid } = await shop({
    hasPipeline: true,
    receipts: receiptStore().settings,
    // It stops waiting at the abort, while the save still goes on.
    wrap: ({ definition }) => ({
      ...definition,
      execute: (_input, ctx) =>
        Promise.race([
          definition.execute({ order: "wrapped" }, ctx),
          new Promise<never>((_resolve, reject) =>
            ctx.signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true }),
          ),
        ]),
    }),
    async beforeAnswer({ type }) {
      if (type !== "receipt_data") return;
      stop.abort();
      await sleep(20);
    },
  });
  const call = { tool: "pay", input: { order: "o1" }, signal: stop.signal };
  assert.equal((await harness.invokeTool(session, call)).status, "not_run");
  assert.deepEqual(paid, []);
  await session.close();
});

type Shop = Awaited<ReturnType<typeof shop>>;

/** Allows every request that waits, which resumes the turn. */
async function allowAll(harness: Shop["harness"], session: Shop["session"]) {
  const approvals = createApprovals(harness);
  const answers = (await approvals.pending(session)).map(({ request }) => ({
    requestId: request.id,
    decision: "allow" as const,
    by: "ada",
  }));
  return approvals.resolve(session, answers);
}
