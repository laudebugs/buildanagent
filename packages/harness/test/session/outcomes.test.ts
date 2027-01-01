// The outcome a `tool_result` entry records: what the tool returned as its write outcome, `unknown` for a write that
// may have taken effect, and nothing in any other case. No text can set it.
import assert from "node:assert/strict";
import { OUTCOME_KINDS, type OutcomeKind, writeOutcome } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { createContextPolicy } from "@buildanagent/harness/context";
import { createHarness, type HarnessOptions } from "@buildanagent/harness/server";
import {
  createApprovals,
  type EntryInput,
  openSession,
  purgeSession,
  runTurn,
  type SessionEntry,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { type ApprovalSigner, defineTool, hmacSigner, type ToolResult } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { codeCallHarness, FIXTURE_KEYS } from "../permissions/code-call-fixture.js";
import { withSharedIds } from "./receipt-harness.js";
import { type Backend, KEY, memoryBackend, say } from "./session-helpers.js";

type ResultEntry = Extract<SessionEntry, { type: "tool_result" }>;

const INPUT = { orderId: "o1" };
const text = (value: string): ToolResult => ({ content: [{ type: "text", text: value }] });
const outcomeOf = (kind: OutcomeKind) => writeOutcome({ kind, operation: "order", next: "Tell the user." });

const open = (backend: Backend) =>
  openSession({ store: backend.store, index: backend.index, lock: backend.lock, key: KEY });

async function entriesOf(backend: Backend): Promise<SessionEntry[]> {
  const found: SessionEntry[] = [];
  for await (const entry of backend.store.load(KEY)) found.push(entry);
  return found;
}

const resultsOf = async (backend: Backend): Promise<ResultEntry[]> =>
  (await entriesOf(backend)).filter((entry) => entry.type === "tool_result");

/** The log's only tool result. */
async function resultOf(backend: Backend): Promise<ResultEntry> {
  const [only, ...others] = await resultsOf(backend);
  assert.ok(only !== undefined && others.length === 0);
  return only;
}

interface Tool {
  readonly effect?: "write" | "none";
  readonly execute: () => ToolResult | Promise<ToolResult>;
}

/** The `order` tool, which is a write unless `effect` is `"none"`. */
function orderTool({ effect = "write", execute }: Tool) {
  return defineTool({
    name: "order",
    description: "Places an order.",
    inputSchema: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
    ...(effect === "none" ? {} : { effect: { kind: "write" as const } }),
    execute: async () => execute(),
  });
}

/** Runs one turn in which the model calls the `order` tool with `input`, and returns the log. */
async function turnWith(tool: Tool, options: Partial<HarnessOptions> = {}, input: unknown = INPUT): Promise<Backend> {
  const backend = memoryBackend();
  const registry = createToolRegistry();
  registry.register({ name: "order", source: "builtin", definition: orderTool(tool) as never });
  const adapter = new ScriptedModel([
    { content: [{ type: "tool_call", callId: "c1", name: "order", input }] },
    say("Done."),
  ]);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const session = await open(backend);
  await runTurn(session, createHarness({ registry, model, system: "s", ...options }), { input: "Order it." });
  await session.close();
  return backend;
}

/** A log that ends where the process died: after the call was made and before its result was written. */
async function crashedLog(source: Backend): Promise<Backend> {
  const all = await entriesOf(source);
  const cut = all.findIndex((entry) => entry.type === "tool_result");
  const crashed = memoryBackend();
  await crashed.store.append(
    KEY,
    all.slice(0, cut).map(({ seq: _seq, ...entry }) => entry as EntryInput),
  );
  return crashed;
}

/** Runs the turn that settles the open call of a crashed log, on a registry without the `order` tool if none is given. */
async function settle(crashed: Backend, tool?: Tool): Promise<void> {
  const registry = createToolRegistry();
  if (tool !== undefined) registry.register({ name: "order", source: "builtin", definition: orderTool(tool) as never });
  const model = createModel({ adapter: new ScriptedModel([say("Checking.")]), id: "m", retries: 0 }) as Model;
  const session = await open(crashed);
  await runTurn(session, createHarness({ registry, model, system: "s" }), { input: "Go on." });
  await session.close();
}

const failure = () => {
  throw new Error("the shop timed out");
};

const denyAll: Partial<HarnessOptions> = {
  interceptors: { beforeToolCall: () => ({ decision: "deny", reason: "not today" }) },
};

const failingHook: Partial<HarnessOptions> = {
  interceptors: {
    afterToolCall: () => {
      throw new Error("the hook failed");
    },
  },
};

describe("a result in a model's turn", () => {
  test.each(OUTCOME_KINDS)("records the kind of a returned outcome, %s", async (kind) => {
    const entry = await resultOf(await turnWith({ execute: () => ({ ...text("ok"), outcome: outcomeOf(kind) }) }));
    assert.equal(entry.outcome, kind);
  });

  test("records no outcome for a write that returned only text", async () => {
    assert.ok(!("outcome" in (await resultOf(await turnWith({ execute: () => text("OK") })))));
  });

  test("records no outcome when the text or the details imitate one", async () => {
    const page = JSON.stringify({ outcome: { kind: "applied", operation: "order" }, isError: false });
    const imitation = { ...text(page), details: { outcome: { kind: "applied" } } };
    assert.ok(!("outcome" in (await resultOf(await turnWith({ execute: () => imitation })))));
  });

  test("records unknown for a write that threw", async () => {
    const entry = await resultOf(await turnWith({ execute: failure }));
    assert.equal(entry.outcome, "unknown");
    assert.match(JSON.stringify(entry.content), /the shop timed out/);
  });

  test("records unknown for a write that threw, when the write cap replaces the details that say so", async () => {
    const context = createContextPolicy({
      layers: { summarize: false, mid_turn: false },
      spill: { write: async () => "spill/c1.txt" },
      writeCapBytes: 4096,
    });
    const input = { orderId: "o".repeat(3000) };
    const entry = await resultOf(await turnWith({ execute: failure }, { context }, input));
    assert.ok(!JSON.stringify(entry.details).includes("execution_error"), "the cap replaced the details");
    assert.equal(entry.outcome, "unknown");
  });

  test("records unknown for a write that threw, when a failing hook withholds its result", async () => {
    const entry = await resultOf(await turnWith({ execute: failure }, failingHook));
    assert.match(JSON.stringify(entry.details), /the hook failed/);
    assert.equal(entry.outcome, "unknown");
  });

  test("keeps a returned outcome when a failing hook withholds the result", async () => {
    const applied = () => ({ ...text("ok"), outcome: outcomeOf("applied") });
    assert.equal((await resultOf(await turnWith({ execute: applied }, failingHook))).outcome, "applied");
  });

  test("records no outcome for a write that never started, because its input was invalid", async () => {
    const entry = await resultOf(await turnWith({ execute: failure }, {}, { orderId: 1 }));
    assert.equal(entry.isError, true);
    assert.ok(!("outcome" in entry));
  });

  test("records no outcome for a denied write", async () => {
    const entry = await resultOf(await turnWith({ execute: failure }, denyAll));
    assert.match(JSON.stringify(entry.content), /not today/);
    assert.ok(!("outcome" in entry));
  });

  test("records no outcome for a read-only tool that threw", async () => {
    const entry = await resultOf(await turnWith({ effect: "none", execute: failure }));
    assert.equal(entry.isError, true);
    assert.ok(!("outcome" in entry));
  });
});

test.each([
  ["runs", INPUT],
  ["never runs, because its input is invalid", { orderId: 1 }],
])(
  "a write that threw leaves no trace on a later call that the model gives the same id and that %s",
  async (_how, input) => {
    const registry = createToolRegistry();
    const answers = [failure, () => text("OK")];
    const execute = () => (answers.shift() ?? failure)();
    registry.register({ name: "order", source: "builtin", definition: orderTool({ execute }) as never });
    const callWith = (given: unknown) => ({
      content: [{ type: "tool_call" as const, callId: "c1", name: "order", input: given }],
    });
    const steps = [callWith(INPUT), callWith(input), say("Done.")];
    const model = createModel({ adapter: new ScriptedModel(steps), id: "m", retries: 0 }) as Model;
    const backend = memoryBackend();
    const session = await open(backend);
    await runTurn(session, createHarness({ registry, model, system: "s" }), { input: "Order it." });
    await session.close();
    const [threw, returned, ...others] = await resultsOf(backend);
    assert.ok(threw !== undefined && returned !== undefined && others.length === 0);
    assert.equal(threw.outcome, "unknown");
    assert.ok(!("outcome" in returned));
  },
);

test("a write that throws in the retry after an overflow records unknown", async () => {
  const registry = createToolRegistry();
  registry.register({ name: "order", source: "builtin", definition: orderTool({ execute: failure }) as never });
  const scripted = (steps: ConstructorParameters<typeof ScriptedModel>[0]) =>
    createModel({ adapter: new ScriptedModel(steps), id: "m", retries: 0 }) as Model;
  const model = scripted([
    say("Hello."),
    { content: [], error: { kind: "overflow", message: "prompt is too long" } },
    { content: [{ type: "tool_call", callId: "c1", name: "order", input: INPUT }] },
    say("Done."),
  ]);
  const context = createContextPolicy({
    layers: { mask: false, write_cap: false },
    budgetTokens: 1_000_000,
    summarize: { tailTokens: 15, model: scripted([say("## Goal\nOrder o1")]) },
  });
  const harness = createHarness({ registry, model, system: "s", context });
  const backend = memoryBackend();
  const session = await open(backend);
  await runTurn(session, harness, { input: "Background detail. ".repeat(60) });
  const result = await runTurn(session, harness, { input: "Order it." });
  await session.close();
  assert.equal(result.stopReason, "done");
  assert.ok((await entriesOf(backend)).some((entry) => entry.type === "compaction"));
  assert.equal((await resultOf(backend)).outcome, "unknown");
});

test("a write that throws after a person approved it records unknown", async () => {
  const backend = memoryBackend();
  const registry = createToolRegistry();
  registry.register({ name: "order", source: "builtin", definition: orderTool({ execute: failure }) as never });
  const adapter = new ScriptedModel([
    { content: [{ type: "tool_call", callId: "c1", name: "order", input: INPUT }] },
    say("Done."),
  ]);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const harness = createHarness({
    registry,
    model,
    system: "s",
    signer: hmacSigner(FIXTURE_KEYS),
    interceptors: { beforeToolCall: () => ({ decision: "ask", reason: "a purchase" }) },
  });
  const session = await open(backend);
  const paused = await runTurn(session, harness, { input: "Order it." });
  assert.ok(paused.stopReason === "awaiting_approval");
  const [request] = paused.pending;
  assert.ok(request);
  await createApprovals(harness).resolve(session, [{ requestId: request.id, decision: "allow", by: "ada" }]);
  await session.close();
  assert.equal((await resultOf(backend)).outcome, "unknown");
});

describe("a tool that returns an outcome and also asks a question", () => {
  type RequestEntry = Extract<SessionEntry, { type: "approval_requested" }>;

  const orderCall = (callId = "c1") => ({ type: "tool_call" as const, callId, name: "order", input: INPUT });
  const askOnly = (question = "Gift wrap?"): ToolResult => ({
    ...text("ok"),
    pause: { kind: "clarification", question },
  });
  const askAfter = (kind: OutcomeKind, question?: string): ToolResult => ({
    ...askOnly(question),
    outcome: outcomeOf(kind),
  });
  /** The signer after its host replaced the key ring, so it can't check a request that the first one signed. */
  const otherSigner = hmacSigner({ keys: { k2: FIXTURE_KEYS.keys.k1 }, current: "k2" });

  interface Asking {
    readonly execute?: () => ToolResult;
    readonly steps?: ConstructorParameters<typeof ScriptedModel>[0];
    readonly signer?: ApprovalSigner;
    readonly interceptors?: HarnessOptions["interceptors"];
    readonly wrap?: HarnessOptions["wrap"];
    /** Stops the turn that the answer resumes. */
    readonly signal?: AbortSignal;
  }

  /** A harness of its own, as each process has. By default its tool must not run, and its model ends the turn. */
  function harnessFor({
    execute = failure,
    steps = [say("Done.")],
    signer = hmacSigner(FIXTURE_KEYS),
    interceptors = {},
    wrap,
  }: Asking = {}) {
    const registry = createToolRegistry();
    registry.register({ name: "order", source: "builtin", definition: orderTool({ execute }) as never });
    const adapter = new ScriptedModel(steps);
    const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
    return createHarness({
      registry,
      model,
      system: "s",
      signer,
      interceptors,
      ...(wrap === undefined ? {} : { wrap }),
    });
  }

  /** Runs the turn whose calls each run `execute` once. */
  async function askingTurn(execute: () => ToolResult, callIds = ["c1"], signer?: ApprovalSigner): Promise<Backend> {
    const backend = memoryBackend();
    const session = await open(backend);
    const steps = [{ content: callIds.map(orderCall) }, say("Done.")];
    const harness = harnessFor({ execute, steps, ...(signer === undefined ? {} : { signer }) });
    await runTurn(session, harness, { input: "Order it." });
    await session.close();
    return backend;
  }

  const requestsIn = async (backend: Backend): Promise<RequestEntry[]> =>
    (await entriesOf(backend)).filter((entry) => entry.type === "approval_requested");

  /** Answers the log's latest question, or request, as another process would: on a session and a harness of its own. */
  async function answerLatest(backend: Backend, answer: "Yes" | "allow" | "deny", asking?: Asking): Promise<void> {
    const requestId = (await requestsIn(backend)).at(-1)?.request.id;
    assert.ok(requestId !== undefined);
    const session = await open(backend);
    const by = "ada";
    const resolution = answer === "Yes" ? { requestId, answer, by } : { requestId, decision: answer, by };
    const { signal } = asking ?? {};
    await createApprovals(harnessFor(asking)).resolve(session, [resolution], signal === undefined ? {} : { signal });
    await session.close();
  }

  /** The log up to its first entry of `type`, that entry included, as a crash right after it leaves it. */
  async function crashedAfter(source: Backend, type: SessionEntry["type"], count = 1): Promise<Backend> {
    const all = await entriesOf(source);
    const ends = all.flatMap((entry, index) => (entry.type === type ? [index] : []));
    const crashed = memoryBackend();
    const kept = all.slice(0, (ends[count - 1] as number) + 1);
    await crashed.store.append(
      KEY,
      kept.map(({ seq: _seq, ...entry }) => entry as EntryInput),
    );
    return crashed;
  }

  test("has the outcome beside the question, also when nobody answers", async () => {
    const backend = await askingTurn(() => askAfter("applied"));
    const [asked, ...others] = await requestsIn(backend);
    assert.ok(asked !== undefined && others.length === 0);
    assert.equal(asked.outcome, "applied");
    assert.deepEqual(await resultsOf(backend), []);
  });

  test("keeps the outcome on the result once another process answers, and the model reads only the answer", async () => {
    const backend = await askingTurn(() => askAfter("applied"));
    await answerLatest(backend, "Yes");
    const entry = await resultOf(backend);
    assert.equal(entry.outcome, "applied");
    assert.deepEqual(entry.content, [{ type: "text", text: "Yes" }]);
    assert.equal(entry.isError, false);
  });

  test("puts the outcome on the error result when the question can't be signed", async () => {
    const failing: ApprovalSigner = {
      ...hmacSigner(FIXTURE_KEYS),
      sign: () => Promise.reject(new Error("the key store is down")),
    };
    const backend = await askingTurn(() => askAfter("applied"), ["c1"], failing);
    assert.deepEqual(await requestsIn(backend), []);
    const entry = await resultOf(backend);
    assert.equal(entry.isError, true);
    assert.equal(entry.outcome, "applied");
    assert.ok(!JSON.stringify(entry.content).includes("applied"), "the model's text does not change");
  });

  test("asks nothing after any other outcome, which reaches the result with the tool's own text", async () => {
    // The SDK asks only for a call that succeeded, and every kind except `applied` makes the result an error. An
    // `afterToolCall` hook that clears `isError` lets such a kind stand next to a question after all.
    const backend = await askingTurn(() => askAfter("partial"));
    assert.deepEqual(await requestsIn(backend), []);
    assert.equal((await resultOf(backend)).outcome, "partial");
  });

  test("keeps each call's outcome apart when one of two questions is answered first", async () => {
    const results = [askAfter("applied"), askOnly()];
    const backend = await askingTurn(() => results.shift() as ToolResult, ["c1", "c2"]);
    const [first, second] = await requestsIn(backend);
    assert.equal(first?.outcome, "applied");
    assert.ok(second !== undefined && !("outcome" in second));
    await answerLatest(backend, "Yes");
    assert.ok(!("outcome" in (await resultOf(backend))));
    const session = await open(backend);
    const answer = { requestId: first?.request.id as string, answer: "Yes", by: "ada" };
    await createApprovals(harnessFor()).resolve(session, [answer]);
    await session.close();
    assert.equal((await resultsOf(backend)).find((entry) => entry.callId === "c1")?.outcome, "applied");
  });

  test("keeps the outcome when a crash comes between the answer and the result", async () => {
    const answered = await askingTurn(() => askAfter("applied"));
    await answerLatest(answered, "Yes");
    const beforeResume = await crashedAfter(answered, "approval_resolved");
    const inResume = await crashedAfter(answered, "turn_start", 2);
    for (const crashed of [beforeResume, inResume]) {
      assert.deepEqual(await resultsOf(crashed), []);
      await answerLatest(crashed, "Yes");
      assert.equal((await resultOf(crashed)).outcome, "applied");
    }
  });

  test("keeps the outcome when a crash comes right after the question and the next turn repairs the call", async () => {
    const crashed = await crashedAfter(await askingTurn(() => askAfter("applied")), "approval_requested");
    await settle(crashed, { execute: failure });
    const entry = await resultOf(crashed);
    assert.equal(entry.outcome, "applied");
    assert.match(JSON.stringify(entry.content), /may have taken effect/);
  });

  test("carries the outcome to the request that asks again, and to the result when a person refuses it", async () => {
    // The key that signed the question is gone, so the resume asks again with a request of its own.
    const backend = await askingTurn(() => askAfter("applied"));
    await answerLatest(backend, "Yes", { signer: otherSigner });
    assert.deepEqual(await resultsOf(backend), []);
    assert.deepEqual(
      (await requestsIn(backend)).map((entry) => [entry.request.kind, entry.outcome]),
      [
        ["clarification", "applied"],
        ["approval", "applied"],
      ],
    );
    await answerLatest(backend, "deny", { signer: otherSigner });
    assert.equal((await resultOf(backend)).outcome, "applied");
  });

  test("records what the second run did when the same call runs again and asks a second question", async () => {
    const backend = await askingTurn(() => askOnly());
    await answerLatest(backend, "Yes", { signer: otherSigner });
    await answerLatest(backend, "allow", { signer: otherSigner, execute: () => askAfter("applied", "Send a card?") });
    const asked = await requestsIn(backend);
    assert.deepEqual(
      asked.map((entry) => entry.outcome),
      [undefined, undefined, "applied"],
    );
    assert.equal(asked.at(-1)?.request.question, "Send a card?");
    await answerLatest(backend, "Yes", { signer: otherSigner });
    assert.equal((await resultOf(backend)).outcome, "applied");
  });

  test("is unknown when a crash cuts off the second run, whatever the first one did", async () => {
    const source = await askingTurn(() => askAfter("applied"));
    await answerLatest(source, "Yes", { signer: otherSigner });
    await answerLatest(source, "allow", { signer: otherSigner, execute: () => text("OK") });
    // The third turn is the one that ran the call again.
    const crashed = await crashedAfter(source, "turn_start", 3);
    await settle(crashed, { execute: failure });
    assert.equal((await resultOf(crashed)).outcome, "unknown");
  });

  test("leaves no trace on the call's next run when that run returns only text", async () => {
    const backend = await askingTurn(() => askAfter("applied"));
    await answerLatest(backend, "Yes", { signer: otherSigner });
    await answerLatest(backend, "allow", { signer: otherSigner, execute: () => text("OK") });
    assert.ok(!("outcome" in (await resultOf(backend))));
  });

  /** Allows the call anew after its question, or its last request, no longer verifies, so the call runs once more. */
  async function runAgain(backend: Backend, execute: () => ToolResult, asking: Asking = {}): Promise<void> {
    await answerLatest(backend, "Yes", { signer: otherSigner });
    await answerLatest(backend, "allow", { signer: otherSigner, execute, ...asking });
  }
  const returning = (kind: OutcomeKind) => (): ToolResult => ({ ...text("ok"), outcome: outcomeOf(kind) });
  /** An `afterToolCall` hook that turns an error result into a success, so the SDK asks the tool's question. */
  const clearError: Asking["interceptors"] = { afterToolCall: () => ({ isError: false }) };

  test.each(["not_applied", "compensated"] as const)(
    "is unknown when an earlier run applied and the last one says %s, and the questions keep applied",
    async (kind) => {
      const backend = await askingTurn(() => askAfter("applied"));
      await runAgain(backend, returning(kind));
      assert.equal((await resultOf(backend)).outcome, "unknown");
      assert.deepEqual(
        (await requestsIn(backend)).map((entry) => entry.outcome),
        ["applied", "applied"],
      );
    },
  );

  test.each(["applied", "partial", "unknown"] as const)("is %s when the last run says so", async (kind) => {
    const backend = await askingTurn(() => askAfter("applied"));
    await runAgain(backend, returning(kind));
    assert.equal((await resultOf(backend)).outcome, kind);
  });

  test("stays that of the first run when a stop keeps the second from starting", async () => {
    const backend = await askingTurn(() => askAfter("applied"));
    const stop = new AbortController();
    const wrap: HarnessOptions["wrap"] = ({ definition }) => ({
      ...definition,
      async execute(input, ctx) {
        stop.abort();
        return definition.execute(input, ctx);
      },
    });
    await runAgain(backend, failure, { wrap, signal: stop.signal });
    const { outcome, details } = await resultOf(backend);
    assert.equal(outcome, "applied");
    assert.equal((details as { failure: { kind: string } }).failure.kind, "not_run");
  });

  test("is not_applied when the last run says so and no earlier run applied", async () => {
    const backend = await askingTurn(() => askOnly());
    await runAgain(backend, returning("not_applied"));
    assert.equal((await resultOf(backend)).outcome, "not_applied");
  });

  test("is unknown when a failing hook withholds the last run's not_applied", async () => {
    const backend = await askingTurn(() => askAfter("applied"));
    await runAgain(backend, returning("not_applied"), failingHook as Asking);
    const entry = await resultOf(backend);
    assert.match(JSON.stringify(entry.details), /the hook failed/);
    assert.equal(entry.outcome, "unknown");
  });

  test("is unknown when the first of three runs applied, the second asked again and the third did nothing", async () => {
    const backend = await askingTurn(() => askAfter("applied"));
    await runAgain(backend, () => askOnly("Send a card?"));
    // The key changes back, so the second question can't be checked either, and the call runs a third time.
    await answerLatest(backend, "Yes");
    await answerLatest(backend, "allow", { execute: returning("not_applied") });
    assert.deepEqual(
      (await requestsIn(backend)).map((entry) => entry.outcome),
      ["applied", "applied", undefined, undefined],
    );
    assert.equal((await resultOf(backend)).outcome, "unknown");
  });

  test("is unknown after a second question that not_applied stands next to, also when a crash follows it", async () => {
    const answered = await askingTurn(() => askAfter("applied"));
    await runAgain(answered, () => askAfter("not_applied", "Try later?"), { interceptors: clearError });
    const asked = await requestsIn(answered);
    assert.deepEqual(
      asked.map((entry) => entry.outcome),
      ["applied", "applied", "not_applied"],
    );
    const crashed = await crashedAfter(answered, "approval_requested", 3);
    for (const waiting of [answered, crashed]) {
      await answerLatest(waiting, "Yes", { signer: otherSigner });
      assert.equal((await resultOf(waiting)).outcome, "unknown");
    }
  });

  test("an applied run doesn't count for a later call that the model gives the same id", async () => {
    const backend = await askingTurn(() => askAfter("applied"));
    // The turn that resumes c1 calls it again, and so does the later turn that resumes c2.
    const callAgain: Asking = {
      execute: returning("not_applied"),
      steps: [{ content: [orderCall("c1")] }, say("Done.")],
    };
    await answerLatest(backend, "Yes", callAgain);
    const session = await open(backend);
    const other = harnessFor({ execute: () => askOnly(), steps: [{ content: [orderCall("c2")] }] });
    await runTurn(session, other, { input: "Order another." });
    await session.close();
    await answerLatest(backend, "Yes", callAgain);
    const results = await resultsOf(backend);
    assert.deepEqual(
      results.map((entry) => entry.outcome),
      ["applied", "not_applied", undefined, "not_applied"],
    );
    assert.equal(new Set(results.map((entry) => entry.callId)).size, 4);
  });

  test("leaves no trace on a later question with the same id, in a log of an earlier version", async () => {
    const asked = await askingTurn(() => askAfter("applied"));
    await answerLatest(asked, "Yes");
    const session = await open(asked);
    const again = harnessFor({ execute: () => askOnly(), steps: [{ content: [orderCall("c2")] }] });
    await runTurn(session, again, { input: "Order another." });
    await session.close();
    const older = await withSharedIds(asked, { c2: "c1" });
    await answerLatest(older, "Yes");
    assert.deepEqual(
      (await resultsOf(older)).map((entry) => [entry.callId, entry.outcome]),
      [
        ["c1", "applied"],
        ["c1", undefined],
      ],
    );
  });

  test("has no outcome on an answer when the tool returned none", async () => {
    const backend = await askingTurn(() => askOnly());
    await answerLatest(backend, "Yes");
    assert.ok((await requestsIn(backend)).every((entry) => !("outcome" in entry)));
    assert.ok(!("outcome" in (await resultOf(backend))));
  });

  test("has no outcome on an answer to a question from a log written before the field existed", async () => {
    const older = memoryBackend();
    await older.store.append(
      KEY,
      (await entriesOf(await askingTurn(() => askAfter("applied")))).map(({ seq: _seq, ...entry }) => {
        const { outcome: _outcome, ...rest } = entry as RequestEntry;
        return rest as EntryInput;
      }),
    );
    await answerLatest(older, "Yes");
    assert.ok(!("outcome" in (await resultOf(older))));
  });
});

test("a code call has no outcome on its approval request, and keeps the tool's outcome when the tool asks", async () => {
  const backend = memoryBackend();
  const { harness } = await codeCallHarness();
  // The fixture's pipeline has no rule for `order`, so it asks a person before the tool runs.
  const execute = (): ToolResult => ({
    ...text("ok"),
    outcome: outcomeOf("applied"),
    pause: { kind: "clarification", question: "Gift wrap?" },
  });
  harness.registry.register({ name: "order", source: "builtin", definition: orderTool({ execute }) as never });
  const session = await open(backend);
  const asked = await harness.invokeTool(session, { tool: "order", input: INPUT });
  assert.ok(asked.status === "awaiting_approval");
  const request = (await entriesOf(backend)).find((entry) => entry.type === "approval_requested");
  assert.ok(request !== undefined && !("outcome" in request));
  await createApprovals(harness).resolve(session, [{ requestId: asked.pending.id, decision: "allow", by: "ada" }]);
  await session.close();
  assert.equal((await resultOf(backend)).outcome, "applied");
});

describe("a call that a crash cut off", () => {
  test("is repaired with unknown for a write", async () => {
    const tool: Tool = { execute: () => text("OK") };
    const crashed = await crashedLog(await turnWith(tool));
    await settle(crashed, tool);
    assert.equal((await resultOf(crashed)).outcome, "unknown");
  });

  test("is repaired with no outcome for a read-only tool", async () => {
    const tool: Tool = { effect: "none", execute: () => text("OK") };
    const crashed = await crashedLog(await turnWith(tool));
    await settle(crashed, tool);
    assert.ok(!("outcome" in (await resultOf(crashed))));
  });

  test("is repaired with unknown for a tool the registry no longer has, because it may have been a write", async () => {
    const crashed = await crashedLog(await turnWith({ effect: "none", execute: () => text("OK") }));
    await settle(crashed);
    assert.equal((await resultOf(crashed)).outcome, "unknown");
  });
});

test("a denied write whose result a crash lost is repaired with unknown, although the log holds the denial", async () => {
  const cancel = { content: [{ type: "tool_call" as const, callId: "c1", name: "cancel", input: INPUT }] };
  const denied = memoryBackend();
  const session = await open(denied);
  const first = await codeCallHarness({ steps: [cancel, say("It was refused.")] });
  await runTurn(session, first.harness, { input: "Cancel it." });
  await session.close();
  assert.ok(!("outcome" in (await resultOf(denied))));

  const crashed = await crashedLog(denied);
  assert.ok(
    (await entriesOf(crashed)).some((entry) => entry.type === "permission_decision" && entry.decision === "deny"),
  );
  const reopened = await open(crashed);
  const second = await codeCallHarness({ steps: [say("Checking.")] });
  await runTurn(reopened, second.harness, { input: "Go on." });
  await reopened.close();
  assert.equal((await resultOf(crashed)).outcome, "unknown");
});

describe("a code call's result", () => {
  /** The result entry of one code call to a tool of the fixture. */
  async function codeCall(tool: string, input: unknown = INPUT, backend = memoryBackend()): Promise<ResultEntry> {
    const { harness } = await codeCallHarness();
    const session = await open(backend);
    await harness.invokeTool(session, { tool, input });
    await session.close();
    return resultOf(backend);
  }

  test("records a returned outcome, also when the result is cut to fit the entry", async () => {
    assert.equal((await codeCall("export")).outcome, "applied");
  });

  test("records unknown for a write that threw", async () => {
    assert.equal((await codeCall("charge")).outcome, "unknown");
  });

  test("records no outcome for a read-only tool that threw", async () => {
    // A code call's input is not validated, so `lookup` runs with `null` and throws when it reads the order's id.
    const entry = await codeCall("lookup", null);
    assert.match(JSON.stringify(entry.content), /The tool failed/);
    assert.ok(!("outcome" in entry));
  });

  test("records no outcome for a tool that returned only text", async () => {
    assert.ok(!("outcome" in (await codeCall("lookup"))));
  });

  test("records no outcome when a rule denied it, and the log holds the denial", async () => {
    const backend = memoryBackend();
    const entry = await codeCall("cancel", INPUT, backend);
    assert.equal(entry.isError, true);
    assert.ok(!("outcome" in entry));
    const decision = (await entriesOf(backend)).find((logged) => logged.type === "permission_decision");
    assert.ok(decision?.type === "permission_decision" && decision.decision === "deny");
  });

  test("records no outcome when a person denied it, and the log holds the denial", async () => {
    const backend = memoryBackend();
    const { harness } = await codeCallHarness();
    const session = await open(backend);
    const asked = await harness.invokeTool(session, { tool: "refund", input: INPUT });
    assert.ok(asked.status === "awaiting_approval");
    const resolution = { requestId: asked.pending.id, decision: "deny" as const, by: "ada" };
    await createApprovals(harness).resolve(session, [resolution]);
    await session.close();
    assert.ok(!("outcome" in (await resultOf(backend))));
    assert.ok((await entriesOf(backend)).some((entry) => entry.type === "approval_resolved"));
  });
});

test("a log written before the field existed loads, and its results still have no outcome", async () => {
  const written = await turnWith({ execute: () => ({ ...text("ok"), outcome: outcomeOf("applied") }) });
  const older = memoryBackend();
  await older.store.append(
    KEY,
    (await entriesOf(written)).map(({ seq: _seq, ...entry }) => {
      const { outcome: _outcome, ...rest } = entry as ResultEntry;
      return rest as EntryInput;
    }),
  );
  const session = await open(older);
  assert.equal((await session.toContext()).messages.length, 4);
  await session.close();
  assert.ok(!("outcome" in (await resultOf(older))));
});

test("a purged result keeps its outcome, and loses its content and details", async () => {
  const backend = await turnWith({
    execute: () => ({ ...text("Ordered for Ada."), details: { buyer: "Ada" }, outcome: outcomeOf("applied") }),
  });
  const start = (await entriesOf(backend)).find((entry) => entry.type === "turn_start");
  assert.ok(start?.type === "turn_start");
  const marks = [{ runId: start.runId, callId: "c1", tool: "order" }];
  const purged = await purgeSession({
    store: backend.store,
    index: backend.index,
    lock: backend.lock,
    key: KEY,
    marks,
  });
  assert.ok(purged.purged);
  const session = await open(backend);
  const entry = (await session.path()).find((candidate) => candidate.type === "tool_result");
  await session.close();
  assert.ok(entry?.type === "tool_result");
  assert.ok(!JSON.stringify(entry).includes("Ada"));
  assert.equal(entry.outcome, "applied");
});
