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
import { defineTool, hmacSigner, type ToolResult } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { codeCallHarness, FIXTURE_KEYS } from "../permissions/code-call-fixture.js";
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

test("a write that threw leaves no trace on a later call with the same id", async () => {
  const registry = createToolRegistry();
  const answers = [failure, () => text("OK")];
  const execute = () => (answers.shift() ?? failure)();
  registry.register({ name: "order", source: "builtin", definition: orderTool({ execute }) as never });
  const call = { content: [{ type: "tool_call" as const, callId: "c1", name: "order", input: INPUT }] };
  const model = createModel({ adapter: new ScriptedModel([call, call, say("Done.")]), id: "m", retries: 0 }) as Model;
  const backend = memoryBackend();
  const session = await open(backend);
  await runTurn(session, createHarness({ registry, model, system: "s" }), { input: "Order it." });
  await session.close();
  const [threw, returned, ...others] = await resultsOf(backend);
  assert.ok(threw !== undefined && returned !== undefined && others.length === 0);
  assert.equal(threw.outcome, "unknown");
  assert.ok(!("outcome" in returned));
});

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
