// A write without a business key goes by its call id, so a call must not get one that the session used before. The write
// here goes through `guardedWrite()`, which skips a call whose id it knows. The model counts its calls from zero.
import assert from "node:assert/strict";
import {
  type EffectStore,
  guardedWrite,
  memoryEffectStore,
  type WriteOutcome,
  writeOutcome,
} from "@buildanagent/agent-safety";
import { createModel, emptyUsage, type Model } from "@buildanagent/gateway";
import { createContextPolicy, memorySpillStore } from "@buildanagent/harness/context";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { createHarness, type Harness } from "@buildanagent/harness/server";
import {
  createApprovals,
  effectScope,
  openSession,
  rerunFrom,
  runTurn,
  type Session,
  type SessionEntry,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { type AgentEvent, defineTool, hmacSigner } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { codeCallHarness, FIXTURE_KEYS } from "../permissions/code-call-fixture.js";
import { cutBefore, loadAll, movedTo } from "./receipt-harness.js";
import { type Backend, KEY, memoryBackend, say } from "./session-helpers.js";

type Steps = ConstructorParameters<typeof ScriptedModel>[0];
type Input = { to: string; asks?: boolean };

const send = (to: string, more: { id?: string; asks?: boolean } = {}) => {
  const { id = "call_0", ...input } = more;
  return {
    usage: {},
    content: [{ type: "tool_call" as const, callId: id, name: "send_note", input: { to, ...input } }],
  };
};
const overflow = { usage: {}, content: [], error: { kind: "overflow" as const, message: "prompt is too long" } };
const LONG = `Please remember this. ${"Background detail. ".repeat(60)}`;

/** What outlives one process: the notes that went out, and the records of the writes. */
interface World {
  readonly sent: string[];
  readonly store: EffectStore;
}
const world = (): World => ({ sent: [], store: memoryEffectStore() });

interface ProcessOptions {
  /** Whether a person is asked before each write. */
  readonly asks?: boolean;
  /** The key that signs the requests. */
  readonly keyId?: string;
  /** The session to go on with, instead of the one on the backend. */
  readonly session?: Session;
  /** Runs once a note went out, with the key it went out under. What it throws is an error of the write. */
  readonly afterSending?: (key: string) => void;
  /** What the tool makes of an error of the write. */
  readonly onError?: (error: unknown, key: string) => WriteOutcome;
}

/** One process: a session on `backend`, and a harness whose `send_note` goes out at most once per effect key. */
async function processOn(
  backend: Backend,
  { sent, store }: World,
  steps: Steps,
  { asks = false, keyId = "k1", session: given, afterSending, onError }: ProcessOptions = {},
) {
  const current: { session?: Session; harness?: Harness } = {};
  const note = defineTool({
    name: "send_note",
    description: "Sends a note.",
    inputSchema: {
      type: "object",
      properties: { to: { type: "string" }, asks: { type: "boolean" } },
      required: ["to"],
    },
    effect: { kind: "write" },
    async execute(input: Input, ctx: { callId: string }) {
      const outcome = await guardedWrite({
        store,
        scope: effectScope(current.session as Session, current.harness as Harness, ctx.callId),
        operation: "send_note",
        input,
        dedupe: "idempotency_key",
        async run(key) {
          sent.push(input.to);
          afterSending?.(key);
          return "ok";
        },
        toOutcome: () => writeOutcome({ kind: "applied", operation: "send_note", retry: "never", next: "Go on." }),
        ...(onError === undefined ? {} : { onError }),
      });
      const pause = { kind: "clarification" as const, question: "Was that right?" };
      return {
        content: [{ type: "text", text: outcome.kind }],
        outcome,
        ...(input.asks === true ? { pause } : {}),
      };
    },
  } as never);
  const registry = createToolRegistry();
  registry.register({ name: "send_note", source: "builtin", definition: note as never });
  const summary = new ScriptedModel(Array.from({ length: 4 }, () => say("## Goal\nSend notes")));
  const adapter = new ScriptedModel(steps);
  const modelOf = (scripted: ScriptedModel, id: string) => createModel({ adapter: scripted, id, retries: 0 }) as Model;
  const harness = createHarness({
    registry,
    model: modelOf(adapter, "main-model"),
    system: "You send notes.",
    signer: hmacSigner({ keys: { [keyId]: FIXTURE_KEYS.keys.k1 }, current: keyId }),
    pipeline: createPermissionPipeline(
      { mode: "default", interactive: true, policyVersion: "p1", [asks ? "ask" : "allow"]: [{ tool: "send_note" }] },
      registry,
    ),
    context: createContextPolicy({
      spill: memorySpillStore(),
      layers: { mask: false },
      budgetTokens: 1_000_000,
      summarize: { tailTokens: 15, model: modelOf(summary, "summary-model") },
    }),
  });
  const session = given ?? (await openSession({ ...backend, key: KEY }));
  Object.assign(current, { session, harness });
  const warnings: string[] = [];
  const observer = (event: AgentEvent) => {
    if (event.type === "warning" && event.code === "call_id_changed") warnings.push(event.reason);
  };
  const go = (input = "Go.", options: { signal?: AbortSignal } = {}) =>
    runTurn(session, harness, { input, observers: [observer], ...options });
  return { session, harness, adapter, go, warnings };
}

const callsIn = (entries: readonly SessionEntry[]) =>
  entries.flatMap((e) => (e.type === "message_block" && e.block.type === "tool_call" ? [e.block.callId] : []));
const resultsIn = (entries: readonly SessionEntry[]) =>
  entries.flatMap((e) => (e.type === "tool_result" ? [e.callId] : []));

const outcomesIn = (entries: readonly SessionEntry[]) =>
  entries.flatMap((e) => (e.type === "tool_result" ? [e.outcome] : []));

const allow = (requestId: string) => ({ requestId, decision: "allow", by: "ada" }) as const;

test("a repeated write whose call has an id of its own goes out, and no warning comes", async () => {
  const there = world();
  const steps = [send("bob"), say("Done."), send("bob", { id: "call_1" }), say("Done.")];
  const { session, go, warnings } = await processOn(memoryBackend(), there, steps);
  await go();
  await go();
  assert.deepEqual(there.sent, ["bob", "bob"]);
  assert.deepEqual(callsIn(await session.path()), ["call_0", "call_1"]);
  assert.deepEqual(warnings, []);
});

describe("a write whose call id the session used before", () => {
  test.each([
    ["in a later step with the same input", [send("bob"), send("bob"), say("Done.")], 1, ["bob", "bob"]],
    ["in a later turn with the same input", [send("bob"), say("Done."), send("bob"), say("Done.")], 2, ["bob", "bob"]],
    ["in a later turn with another input", [send("bob"), say("Done."), send("eve"), say("Done.")], 2, ["bob", "eve"]],
  ] as [string, Steps, number, string[]][])("goes out %s", async (_name, steps, turns, expected) => {
    const there = world();
    const { session, go } = await processOn(memoryBackend(), there, steps);
    for (let turn = 0; turn < turns; turn += 1) await go();
    assert.deepEqual(there.sent, expected);
    const path = await session.path();
    assert.equal(new Set(callsIn(path)).size, 2);
    assert.deepEqual(resultsIn(path), callsIn(path));
  });

  test("goes out after a compaction took the first call out of the context, and one warning tells the app", async () => {
    const there = world();
    const steps = [send("bob"), say("Done."), say("Fine."), overflow, send("eve"), send("eve"), say("Done.")];
    const { session, adapter, go, warnings } = await processOn(memoryBackend(), there, steps);
    await go();
    await go(LONG);
    await go("And now?");
    assert.equal((await session.path()).filter((entry) => entry.type === "compaction").length, 1);
    assert.ok(!JSON.stringify(adapter.calls[4]?.context.messages).includes("call_0"));
    assert.deepEqual(there.sent, ["bob", "eve", "eve"]);
    assert.deepEqual(warnings, ["earlier_message"]);
  });

  test("goes out when the turn passes a shortened history of its own", async () => {
    const there = world();
    const { session, harness, go } = await processOn(memoryBackend(), there, [
      send("bob"),
      say("Done."),
      send("eve"),
      say("Done."),
    ]);
    await go();
    await runTurn(session, harness, { input: "Go.", history: [] });
    assert.deepEqual(there.sent, ["bob", "eve"]);
  });

  test("goes out in a fork whose turn passes a history of its own", async () => {
    const there = world();
    const backend = memoryBackend();
    const { session, go } = await processOn(backend, there, [send("bob"), say("Done.")]);
    await go();
    const fork = await session.fork(session.head() as string);
    const forked = await processOn(backend, there, [send("bob"), say("Done.")], { session: fork });
    await runTurn(fork, forked.harness, { input: "Go.", history: [] });
    assert.deepEqual(there.sent, ["bob", "bob"]);
    assert.equal(new Set(callsIn(await fork.path())).size, 2);
  });

  test("gets a question under its own id while the earlier call still has no answer", async () => {
    const there = world();
    const { session, harness, go } = await processOn(memoryBackend(), there, [send("bob"), send("eve")], {
      asks: true,
    });
    await go();
    await runTurn(session, harness, { input: "Go.", history: [] });
    const [first, second] = callsIn(await session.path());
    assert.equal(first, "call_0");
    const [waiting] = await createApprovals(harness).pending(session);
    assert.equal(waiting?.request.callId, second);
    assert.notEqual(second, first);
  });

  test("goes out in another process, and in one that took over the session", async () => {
    const there = world();
    const backend = memoryBackend();
    const first = await processOn(backend, there, [send("bob"), say("Done.")]);
    await first.go();
    await first.session.close();
    const second = await processOn(backend, there, [send("bob"), say("Done.")]);
    await second.go();
    await second.session.close();
    const third = await processOn(await movedTo(backend), there, [send("bob"), say("Done.")]);
    await third.go();
    assert.deepEqual(there.sent, ["bob", "bob", "bob"]);
    assert.equal(new Set(callsIn(await third.session.path())).size, 3);
  });

  test("goes out after a checkout, a fork and a revert", async () => {
    const there = world();
    const backend = memoryBackend();
    const steps = [send("bob"), say("Done."), send("bob"), say("Done."), send("bob"), say("Done.")];
    const { session, harness, go } = await processOn(backend, there, steps);
    await go();
    const end = session.head() as string;
    await go();
    await rerunFrom(session, harness, end, { input: "Go." });
    assert.equal(there.sent.length, 3);
    // The other branch's id is taken too, so all three calls of the file differ.
    assert.equal(new Set(callsIn(await loadAll(backend))).size, 3);
    for (const branched of [await session.fork(end), await session.revert(end)]) {
      const { go: goOn } = await processOn(backend, there, [send("bob"), say("Done.")], { session: branched });
      await goOn();
      assert.equal(new Set(callsIn(await branched.path())).size, 2);
    }
    assert.equal(there.sent.length, 5);
  });
});

describe("a call that waits keeps its id", () => {
  test("when a person allows it, here or in another process, and goes out once", async () => {
    for (const moves of [false, true]) {
      const there = world();
      const backend = memoryBackend();
      const first = await processOn(backend, there, [send("bob"), send("eve")], { asks: true });
      await first.go();
      const after = moves ? await processOn(await movedTo(backend), there, [send("eve")], { asks: true }) : first;
      const approvals = createApprovals(after.harness);
      const [waiting] = await approvals.pending(after.session);
      assert.equal(waiting?.request.callId, "call_0");
      await approvals.resolve(after.session, [allow(waiting.request.id)]);
      assert.deepEqual(there.sent, ["bob"]);
      const [next] = await approvals.pending(after.session);
      assert.notEqual(next?.request.callId, "call_0");
      await assert.rejects(approvals.resolve(after.session, [allow(waiting.request.id)]));
      assert.deepEqual(there.sent, ["bob"]);
    }
  });

  test("when its tool wrote and then asked, and when it runs again because the answer can't be checked", async () => {
    const there = world();
    const backend = memoryBackend();
    const first = await processOn(backend, there, [send("bob", { asks: true })]);
    assert.equal((await first.go()).stopReason, "clarification_requested");
    // The next process has another key, so it can't check the question and asks about the call as a whole.
    const second = await processOn(await movedTo(backend), there, [say("Done.")], { keyId: "k2" });
    const approvals = createApprovals(second.harness);
    const [question] = await approvals.pending(second.session);
    await approvals.resolve(second.session, [{ requestId: question?.request.id ?? "", answer: "Yes" }]);
    const [again] = await approvals.pending(second.session);
    assert.deepEqual([again?.request.kind, again?.request.callId], ["approval", "call_0"]);
    await approvals.resolve(second.session, [allow(again?.request.id ?? "")]);
    // The tool ran a second time under its id, so the effect store knew the write.
    assert.deepEqual(there.sent, ["bob"]);
  });

  test("when the turn is asked again after an overflow, so no finished write goes out again", async () => {
    const there = world();
    const steps = [say("Fine."), send("bob"), overflow, say("Done.")];
    const { session, go } = await processOn(memoryBackend(), there, steps);
    await go(LONG);
    assert.equal((await go()).stopReason, "done");
    assert.deepEqual(there.sent, ["bob"]);
    assert.deepEqual(callsIn(await session.path()), ["call_0"]);
  });
});

test("an old log whose calls share ids reads as before, and a new call gets an id that none of them has", async () => {
  const there = world();
  const backend = memoryBackend();
  const first = await processOn(backend, there, [
    send("bob"),
    say("Done."),
    send("eve", { id: "call_1" }),
    say("Done."),
  ]);
  await first.go();
  await first.go();
  const old = memoryBackend();
  const renamed = JSON.parse(JSON.stringify(await loadAll(backend)).replaceAll('"call_1"', '"call_0"'));
  await old.store.append(
    KEY,
    renamed.map(({ seq: _seq, ...entry }: SessionEntry) => entry),
  );
  const { session, go } = await processOn(old, there, [send("mia"), say("Done.")]);
  await go();
  const ids = callsIn(await session.path());
  assert.deepEqual(ids.slice(0, 2), ["call_0", "call_0"]);
  assert.notEqual(ids[2], "call_0");
  assert.deepEqual(there.sent, ["bob", "eve", "mia"]);
});

// Only a business key makes one write of the two calls. The model has read that it must check first.
describe("a write with an unknown outcome goes out again when the model repeats it", () => {
  test("when a crash cut the first call off", async () => {
    const there = world();
    const backend = memoryBackend();
    const first = await processOn(backend, there, [send("bob"), say("Done.")]);
    await first.go();
    const crashed = await cutBefore(backend, (entry) => entry.type === "tool_result");
    const { session, adapter, go } = await processOn(crashed, there, [send("bob"), say("Done.")]);
    await go();
    assert.ok(JSON.stringify(adapter.calls[0]?.context.messages).includes("reconcile"));
    assert.equal(new Set(callsIn(await session.path())).size, 2);
    assert.deepEqual(there.sent, ["bob", "bob"]);
  });

  test("when the write threw after it went out, as on a timeout", async () => {
    const there = world();
    const afterSending = () => {
      if (there.sent.length === 1) throw new Error("the request timed out");
    };
    const steps = [send("bob"), send("bob"), say("Done.")];
    const { session, adapter, go } = await processOn(memoryBackend(), there, steps, { afterSending });
    await go();
    assert.ok(JSON.stringify(adapter.calls[1]?.context.messages).includes("Check whether it took effect"));
    assert.deepEqual(outcomesIn(await session.path()), ["unknown", "applied"]);
    assert.deepEqual(there.sent, ["bob", "bob"]);
  });

  test("when the user stopped the turn while the write was under way", async () => {
    const there = world();
    const stop = new AbortController();
    const afterSending = () => {
      if (stop.signal.aborted) return;
      stop.abort();
      throw new Error("the request was cancelled");
    };
    const steps = [send("bob"), send("bob"), say("Done.")];
    const { session, go } = await processOn(memoryBackend(), there, steps, { afterSending });
    assert.equal((await go("Go.", { signal: stop.signal })).stopReason, "aborted");
    await go();
    assert.deepEqual(outcomesIn(await session.path()), ["unknown", "applied"]);
    assert.deepEqual(there.sent, ["bob", "bob"]);
  });

  test("when the outcome allows a retry with the same key, because the new call has another key", async () => {
    const there = world();
    const keys: string[] = [];
    const steps = [send("bob"), send("bob"), say("Done.")];
    const { adapter, go } = await processOn(memoryBackend(), there, steps, {
      afterSending: (key) => {
        keys.push(key);
        if (keys.length === 1) throw new Error("the request timed out");
      },
      onError: (_error, effectKey) =>
        writeOutcome({ kind: "unknown", operation: "send_note", effectKey, retry: "same_key", next: "Call it again." }),
    });
    await go();
    assert.ok(JSON.stringify(adapter.calls[1]?.context.messages).includes("Retrying this same call is safe"));
    assert.deepEqual(there.sent, ["bob", "bob"]);
    assert.equal(new Set(keys).size, 2);
  });
});

test("a call that the model gave no id goes out, and so does the next one", async () => {
  const there = world();
  const nameless = (to: string) => {
    const block = { type: "tool_call" as const, callId: "", name: "send_note", input: { to } };
    const message = {
      role: "assistant" as const,
      content: [block],
      usage: emptyUsage(),
      cost: { total: null, basis: "unknown" as const, currency: "USD" as const },
      stopReason: "tool_calls" as const,
      model: { api: "scripted", provider: "scripted", id: "main-model" },
    };
    return {
      events: [
        { type: "start" as const },
        { type: "tool_input_start" as const, index: 0 },
        { type: "tool_input_end" as const, index: 0, block },
        { type: "done" as const, message },
      ],
    };
  };
  const steps: Steps = [nameless("bob"), nameless("bob"), say("Done.")];
  const { session, go, warnings } = await processOn(memoryBackend(), there, steps);
  await go();
  assert.deepEqual(there.sent, ["bob", "bob"]);
  assert.equal(new Set(callsIn(await session.path())).size, 2);
  assert.deepEqual(warnings, ["missing"]);
});

describe("two calls that one message gives one id", () => {
  const message = (...names: string[]) => ({
    usage: {},
    content: names.map((name, index) => ({
      type: "tool_call" as const,
      callId: "c1",
      name,
      input: { orderId: `o${index + 1}` },
    })),
  });
  const toolsOfResults = (entries: readonly SessionEntry[]) =>
    entries.flatMap((e) => (e.type === "tool_result" ? [e.tool] : []));
  const signed = { exportBytes: 10 };

  test("run each under its own name, also when only one of them asks", async () => {
    const { harness, runs } = await codeCallHarness({ ...signed, steps: [message("export", "refund"), say("Done.")] });
    const session = await openSession({ ...memoryBackend(), key: KEY });
    const approvals = createApprovals(harness);
    assert.equal((await runTurn(session, harness, { input: "Go." })).stopReason, "awaiting_approval");
    const pending = await approvals.pending(session);
    assert.deepEqual(
      pending.map(({ request }) => request.tool),
      ["refund"],
    );
    await approvals.resolve(session, [allow(pending[0]?.request.id ?? "")]);
    assert.deepEqual(toolsOfResults(await session.path()), ["export", "refund"]);
    assert.deepEqual(runs, ["export:o1:c1", `refund:o2:${pending[0]?.request.callId}`]);
  });

  test("can each be answered when all of them ask, and only the allowed ones run", async () => {
    const steps = [message("refund", "refund", "refund"), say("Done.")];
    const { harness, runs } = await codeCallHarness({ ...signed, steps });
    const session = await openSession({ ...memoryBackend(), key: KEY });
    const approvals = createApprovals(harness);
    await runTurn(session, harness, { input: "Go." });
    const [first, second, third] = await approvals.pending(session);
    assert.ok(first !== undefined && second !== undefined && third !== undefined);
    const result = await approvals.resolve(session, [
      { requestId: first.request.id, decision: "deny", by: "ada" },
      allow(second.request.id),
      allow(third.request.id),
    ]);
    assert.ok("stopReason" in result && result.stopReason === "done");
    assert.deepEqual(runs, [`refund:o2:${second.request.callId}`, `refund:o3:${third.request.callId}`]);
  });

  test("each get a result when the process dies after the first one's", async () => {
    const backend = memoryBackend();
    const first = await codeCallHarness({ ...signed, steps: [message("export", "lookup"), say("Done.")] });
    const session = await openSession({ ...backend, key: KEY });
    await runTurn(session, first.harness, { input: "Go." });
    await session.close();
    let results = 0;
    const crashed = await cutBefore(backend, (entry) => entry.type === "tool_result" && ++results === 2);
    const reopened = await openSession({ ...crashed, key: KEY });
    const second = await codeCallHarness({ steps: [say("Checking.")] });
    await runTurn(reopened, second.harness, { input: "Go on." });
    const path = await reopened.path();
    assert.deepEqual(resultsIn(path), callsIn(path));
    assert.deepEqual(toolsOfResults(path), ["export", "lookup"]);
  });
});
