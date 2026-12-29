// A tool runs only once the log holds the message with its call: when that write fails, the turn ends with the store's
// error and no tool has run. It holds with and without a permission pipeline.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { createHarness, type HarnessOptions } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn, type SessionStore } from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { defineTool, type Interceptors } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { base } from "../permissions/helpers.js";
import { signer } from "../permissions/web-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

type Stored = Parameters<SessionStore["append"]>[1][number];
type Steps = ConstructorParameters<typeof ScriptedModel>[0];

const pay = (...callIds: string[]) => ({
  content: callIds.map((callId) => ({ type: "tool_call" as const, callId, name: "pay", input: { order: callId } })),
});
const holdsCall = (callId: string) => (entry: Stored) =>
  entry.type === "message_block" && entry.block.type === "tool_call" && entry.block.callId === callId;
const isType = (type: Stored["type"]) => (entry: Stored) => entry.type === type;

interface Options extends Pick<HarnessOptions, "interceptors"> {
  readonly steps?: Steps;
  readonly hasPipeline?: boolean;
  readonly isSequential?: boolean;
  /** What each append waits for before it stores anything. It can reject. */
  readonly beforeAppend?: (entry: Stored) => Promise<void> | void;
  readonly onPaid?: () => void;
}

/** A session whose model calls `pay`, a write, on a store that `beforeAppend` can slow down or make fail. */
async function shop({ steps, hasPipeline = false, isSequential = false, beforeAppend, onPaid, ...hooks }: Options) {
  const paid: string[] = [];
  const registry = createToolRegistry();
  const definition = defineTool({
    name: "pay",
    description: "Pays for an order.",
    inputSchema: { type: "object", properties: { order: { type: "string" } }, required: ["order"] },
    effect: { kind: "write" },
    ...(isSequential ? { executionMode: "sequential" as const } : {}),
    async execute({ order }: { order: string }) {
      paid.push(order);
      onPaid?.();
      return { content: [{ type: "text", text: `paid ${order}` }] };
    },
  });
  registry.register({ name: "pay", source: "builtin", definition: definition as never });
  const adapter = new ScriptedModel(steps ?? [pay("c1"), say("Done.")]);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const pipeline = createPermissionPipeline({ ...base, allow: [{ tool: "pay" }] }, registry);
  const harness = createHarness({
    registry,
    model,
    system: "You pay.",
    signer,
    ...(hasPipeline ? { pipeline } : {}),
    ...hooks,
  });
  const { store: memory, index, lock } = memoryBackend();
  const store: SessionStore = {
    ...memory,
    async append(key, entries, options) {
      for (const entry of entries) await beforeAppend?.(entry);
      return memory.append(key, entries, options);
    },
  };
  const session = await openSession({ store, index, lock, key: KEY });
  return { harness, session, paid, turn: (signal?: AbortSignal) => runTurn(session, harness, turnOptions(signal)) };
}

const turnOptions = (signal: AbortSignal | undefined) => ({ input: "go", ...(signal === undefined ? {} : { signal }) });

/** Fails every append from the first entry that `isLost` picks, as a full disk does. */
function diskFullAt(isLost: (entry: Stored) => boolean) {
  let isFull = false;
  return (entry: Stored) => {
    isFull ||= isLost(entry);
    if (isFull) throw new Error("disk full");
  };
}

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
        stop.abort();
        await sleep(5);
      },
    });
    assert.equal((await turn(stop.signal)).stopReason, "aborted");
    assert.deepEqual(paid, []);
    assert.deepEqual(seen, [], "afterToolCall is only for calls that ran");
    const result = (await session.path()).find((entry) => entry.type === "tool_result");
    assert.ok(result?.type === "tool_result");
    const { failure } = result.details as { failure: { kind: string; reason: string } };
    assert.deepEqual([failure.kind, failure.reason], ["not_run", "run_aborted"]);
    assert.equal(result.outcome, undefined);
  });

  test("a message that streams in many pieces is saved before its call runs", async () => {
    const text = "word ".repeat(2000);
    const steps = [{ content: [{ type: "text" as const, text }, ...pay("c1").content] }, say("Done.")];
    const { turn, paid } = await shop({ ...options, steps, beforeAppend: diskFullAt(holdsCall("c1")) });
    await assert.rejects(turn(), /disk full/);
    assert.deepEqual(paid, []);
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
  let starts = 0;
  const isSecondStart = (entry: Stored) => {
    if (entry.type === "turn_start") starts += 1;
    return starts === 2;
  };
  for (const isLost of [isType("approval_resolved"), isSecondStart]) {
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
