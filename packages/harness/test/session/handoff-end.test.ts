// The app hears how each handoff of a session ended through onHandoffEnd: in a resumed turn, from a code call, and
// after a crash, which may repeat a report and never loses one.
import assert from "node:assert/strict";
import type { HarnessOptions } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn, type Session, type SessionEntry } from "@buildanagent/harness/session";
import type { HandoffEnd, HandoffEndListener } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { calls, handoffHarness, LOGIN, type Steps } from "./handoff-fixture.js";
import { type Backend, KEY, memoryBackend, say } from "./session-helpers.js";

const open = (backend: Backend) =>
  openSession({ store: backend.store, index: backend.index, lock: backend.lock, key: KEY });

/** Collects what the app's function hears. */
function listener() {
  const ends: HandoffEnd[] = [];
  return { ends, onHandoffEnd: (end: HandoffEnd) => void ends.push(end) };
}

const endingsOf = (ends: readonly HandoffEnd[]) => ends.map(({ ending }) => ending);
const resultsOf = (path: readonly SessionEntry[]) => path.filter((entry) => entry.type === "tool_result");

/** A session whose first turn waits for a person at one checkout, and the id of its request. */
async function waiting(settings: Partial<HarnessOptions> = {}, steps: Steps = [calls("checkout"), say("Done.")]) {
  const { harness } = handoffHarness(steps, settings);
  const session = await open(memoryBackend());
  await runTurn(session, harness, { input: "Buy it." });
  return { harness, session, requestId: await requestIdOf(session) };
}

async function requestIdOf(session: Session): Promise<string> {
  const [waits] = await createApprovals(handoffHarness([]).harness).pending(session);
  assert.ok(waits, "a handoff waits");
  return waits.request.id;
}

/** A new session whose log ends right before the first entry of `session` that `isLost` picks, as after a crash. */
async function crashedBefore(session: Session, isLost: (entry: SessionEntry) => boolean): Promise<Session> {
  const path = await session.path();
  const end = path.findIndex(isLost);
  assert.notEqual(end, -1, "the crash point is in the log");
  const backend = memoryBackend();
  await backend.store.append(KEY, path.slice(0, end));
  return open(backend);
}

describe("a turn that resumes", () => {
  test("the app hears once how the handoff ended, with the host context", async () => {
    const heard: unknown[] = [];
    const onHandoffEnd: HandoffEndListener = (end, { app }) => void heard.push([end, app]);
    const { harness } = handoffHarness([calls("checkout"), say("Paid.")], {
      onHandoffEnd,
      checkHandoff: async () => "confirmed",
    });
    const session = await open(memoryBackend());
    const hostContext = { user: "ada" };
    await runTurn(session, harness, { input: "Buy it.", hostContext });
    assert.deepEqual(heard, [], "the handoff still waits");
    const requestId = await requestIdOf(session);
    await createApprovals(harness).resolve(session, [{ requestId, report: "finished" }], { hostContext });
    const end = { callId: "c1", tool: "checkout", handoff: LOGIN, handoffId: requestId, ending: "confirmed" };
    assert.deepEqual(heard, [[end, hostContext]]);
    await session.close();
  });

  test("the report comes before the result is in the log", async () => {
    let logged: number | undefined;
    const { session, harness, requestId } = await waiting({
      onHandoffEnd: async () => {
        logged = resultsOf(await session.path()).length;
      },
    });
    await createApprovals(harness).resolve(session, [{ requestId, report: "cancelled" }]);
    assert.equal(logged, 0);
    assert.equal(resultsOf(await session.path()).length, 1);
    await session.close();
  });

  test("an answer that is refused ends nothing", async () => {
    const { ends, onHandoffEnd } = listener();
    const { session, harness, requestId } = await waiting({ onHandoffEnd });
    const denial = createApprovals(harness).resolve(session, [{ requestId, decision: "deny", by: "ada" }]);
    await assert.rejects(denial, { code: "approval_refused" });
    assert.deepEqual(ends, []);
    await session.close();
  });

  test("a stopped resume that logs its result tells the app once", async () => {
    const { ends, onHandoffEnd } = listener();
    const { session, harness, requestId } = await waiting({ onHandoffEnd });
    const stop = new AbortController();
    const onRun = () => stop.abort();
    const options = { signal: stop.signal, onRun };
    await createApprovals(harness).resolve(session, [{ requestId, report: "finished" }], options);
    assert.deepEqual(endingsOf(ends), ["unknown"]);
    assert.equal(resultsOf(await session.path()).length, 1);
    await session.close();
  });
});

describe("a process that dies", () => {
  test("between the report and the logged result: it waits again, and the next answer is reported", async () => {
    const { ends, onHandoffEnd } = listener();
    const { session, harness, requestId } = await waiting({ onHandoffEnd, checkHandoff: async () => "confirmed" });
    await createApprovals(harness).resolve(session, [{ requestId, report: "finished" }]);
    const restarted = await crashedBefore(session, ({ type }) => type === "tool_result");
    const again = handoffHarness([say("Stopped.")], { onHandoffEnd }).harness;
    assert.equal(await requestIdOf(restarted), requestId);
    await createApprovals(again).resolve(restarted, [{ requestId, report: "cancelled" }]);
    assert.deepEqual(endingsOf(ends), ["confirmed", "cancelled"]);
    await session.close();
    await restarted.close();
  });

  test("before the asking turn has ended: the next turn tells the app that the ending is unknown", async () => {
    const { ends, onHandoffEnd } = listener();
    const { session, requestId } = await waiting();
    const restarted = await crashedBefore(session, ({ type }) => type === "turn_end");
    const { harness } = handoffHarness([say("Hello."), say("Hello again.")], { onHandoffEnd });
    await runTurn(restarted, harness, { input: "Are you there?" });
    await runTurn(restarted, harness, { input: "Still there?" });
    assert.deepEqual(ends, [
      { callId: "c1", tool: "checkout", handoff: LOGIN, handoffId: requestId, ending: "unknown" },
    ]);
    await session.close();
    await restarted.close();
  });

  test("before the asking turn has ended, and again after a logged cancel: the next turn reports it", async () => {
    const { ends, onHandoffEnd } = listener();
    const { session, requestId } = await waiting();
    const first = await crashedBefore(session, ({ type }) => type === "turn_end");
    const { harness } = handoffHarness([say("Stopped."), say("Hello.")]);
    await createApprovals(harness).resolve(first, [{ requestId, report: "cancelled" }]);
    const second = await crashedBefore(first, ({ type }) => type === "tool_result");
    const next = handoffHarness([say("Hello.")], { onHandoffEnd }).harness;
    await runTurn(second, next, { input: "Are you there?" });
    assert.deepEqual(endingsOf(ends), ["cancelled"]);
    for (const opened of [session, first, second]) await opened.close();
  });

  test("again and again, after a cancel and then a finished: the latest answer decides", async () => {
    const { ends, onHandoffEnd } = listener();
    const { session, requestId } = await waiting();
    const first = await crashedBefore(session, ({ type }) => type === "turn_end");
    const { harness } = handoffHarness([say("Stopped."), say("Paid.")]);
    await createApprovals(harness).resolve(first, [{ requestId, report: "cancelled" }]);
    const second = await crashedBefore(first, ({ type }) => type === "tool_result");
    await createApprovals(harness).resolve(second, [{ requestId, report: "finished" }]);
    const third = await crashedBefore(second, ({ type }) => type === "tool_result");
    const next = handoffHarness([say("Hello.")], { onHandoffEnd }).harness;
    await runTurn(third, next, { input: "Are you there?" });
    assert.deepEqual(endingsOf(ends), ["unknown"]);
    for (const opened of [session, first, second, third]) await opened.close();
  });

  test("with two handoffs open: a cancel counts only for its own", async () => {
    const { ends, onHandoffEnd } = listener();
    const { session, requestId } = await waiting({}, [calls("checkout", "checkout")]);
    const first = await crashedBefore(session, ({ type }) => type === "turn_end");
    const { harness } = handoffHarness([]);
    await createApprovals(harness).resolve(first, [{ requestId, report: "cancelled" }]);
    const second = await crashedBefore(first, ({ type }) => type === "tool_result");
    const next = handoffHarness([say("Hello.")], { onHandoffEnd }).harness;
    await runTurn(second, next, { input: "Are you there?" });
    const heard = ends.map(({ callId, ending }) => [callId, ending]);
    assert.deepEqual(heard, [
      ["c1", "cancelled"],
      ["c2", "unknown"],
    ]);
    for (const opened of [session, first, second]) await opened.close();
  });

  test("before the asking turn has ended: the function gets the next turn's host context", async () => {
    const { session } = await waiting();
    const restarted = await crashedBefore(session, ({ type }) => type === "turn_end");
    const seen: unknown[] = [];
    const { harness } = handoffHarness([say("Hello.")], { onHandoffEnd: (_end, { app }) => void seen.push(app) });
    const hostContext = { user: "ada" };
    await runTurn(restarted, harness, { input: "Are you there?", hostContext });
    assert.deepEqual(seen, [hostContext]);
    await session.close();
    await restarted.close();
  });

  test("a function that never answers after such a crash doesn't hold a stopped turn", async () => {
    const { session } = await waiting();
    const restarted = await crashedBefore(session, ({ type }) => type === "turn_end");
    const stop = new AbortController();
    const onHandoffEnd = () => {
      queueMicrotask(() => stop.abort());
      return new Promise<void>(() => {});
    };
    const { harness } = handoffHarness([say("Hello.")], { onHandoffEnd });
    const { stopReason } = await runTurn(restarted, harness, { input: "Are you there?", signal: stop.signal });
    assert.equal(stopReason, "aborted");
    await session.close();
    await restarted.close();
  });

  /** A session whose finished checkout `c1` is followed by a step that calls `next`, with the id `c1` again. */
  async function reusingId(next: "look" | "checkout") {
    const { session, harness, requestId } = await waiting({}, [calls("checkout"), calls(next), say("Done.")]);
    await createApprovals(harness).resolve(session, [{ requestId, report: "finished" }]);
    return { session, requestId };
  }

  test("during a call with the id of an earlier handoff: the app doesn't hear of that handoff again", async () => {
    const { session } = await reusingId("look");
    const firstResult = resultsOf(await session.path())[0];
    const isSecondResult = (entry: SessionEntry) => entry.type === "tool_result" && entry !== firstResult;
    const restarted = await crashedBefore(session, isSecondResult);
    const { ends, onHandoffEnd } = listener();
    const { harness } = handoffHarness([say("Hello.")], { onHandoffEnd });
    await runTurn(restarted, harness, { input: "Are you there?" });
    assert.deepEqual(ends, []);
    assert.equal(resultsOf(await restarted.path()).length, 2, "the call that the crash cut off gets its result");
    await session.close();
    await restarted.close();
  });

  test("before a second handoff with the id of an earlier one could wait: the app hears of the second", async () => {
    const { session, requestId } = await reusingId("checkout");
    const secondId = await requestIdOf(session);
    assert.notEqual(secondId, requestId);
    let ended = 0;
    // The first turn ended once the first handoff waited. The second one's turn dies before its end.
    const restarted = await crashedBefore(session, ({ type }) => type === "turn_end" && ++ended === 2);
    const { ends, onHandoffEnd } = listener();
    const { harness } = handoffHarness([say("Hello.")], { onHandoffEnd });
    await runTurn(restarted, harness, { input: "Are you there?" });
    assert.deepEqual(
      ends.map(({ handoffId, ending }) => [handoffId, ending]),
      [[secondId, "unknown"]],
    );
    await session.close();
    await restarted.close();
  });

  test("before the second handoff of a step was logged: answering the first reports only that one", async () => {
    const { session, requestId } = await waiting({}, [calls("checkout", "checkout")]);
    let asked = 0;
    const restarted = await crashedBefore(session, ({ type }) => type === "approval_requested" && ++asked === 2);
    const { ends, onHandoffEnd } = listener();
    const { harness } = handoffHarness([say("Stopped.")], { onHandoffEnd });
    await createApprovals(harness).resolve(restarted, [{ requestId, report: "cancelled" }]);
    assert.deepEqual(
      ends.map(({ callId, handoffId, ending }) => [callId, handoffId, ending]),
      [["c1", requestId, "cancelled"]],
    );
    assert.deepEqual(
      resultsOf(await restarted.path())
        .map(({ callId }) => callId)
        .sort(),
      ["c1", "c2"],
      "the call that the crash cut off gets a result too",
    );
    await session.close();
    await restarted.close();
  });

  test("a function that fails after such a crash leaves its error in the result's details", async () => {
    const { session } = await waiting();
    const restarted = await crashedBefore(session, ({ type }) => type === "turn_end");
    const onHandoffEnd = () => Promise.reject(new Error("no window"));
    const { harness } = handoffHarness([say("Hello.")], { onHandoffEnd });
    await runTurn(restarted, harness, { input: "Are you there?" });
    const [result] = resultsOf(await restarted.path());
    assert.ok(result);
    const { error, outcome } = result.details as { error: string; outcome: { reason: string } };
    assert.equal(error, "onHandoffEnd failed: no window");
    assert.equal(outcome.reason, "WRITE_INTERRUPTED", "the result still says that a crash cut the call off");
    await session.close();
    await restarted.close();
  });
});

describe("a checkout to the point where the tool had handed over", () => {
  test.each(["finished", "cancelled", undefined] as const)(
    "after the answer %s: the app hears nothing",
    async (report) => {
      const { session, requestId } = await waiting({}, [calls("checkout"), say("Done.")]);
      if (report !== undefined) {
        const { harness } = handoffHarness([say("Done.")]);
        await createApprovals(harness).resolve(session, [{ requestId, report }]);
      }
      const asked = (await session.path()).find(({ type }) => type === "approval_requested");
      assert.ok(asked);
      await session.checkout(asked.id);
      const { ends, onHandoffEnd } = listener();
      const { harness } = handoffHarness([say("Hello.")], { onHandoffEnd });
      await runTurn(session, harness, { input: "Try another shop." });
      assert.deepEqual(ends, []);
      assert.equal(resultsOf(await session.path()).length, 1, "the call still gets its result on the new branch");
      await session.close();
    },
  );
});

test("a checkout to the current head: the app hears of the handoff once somebody answers it", async () => {
  const { session, requestId } = await waiting();
  const head = (await session.path()).at(-1);
  assert.ok(head);
  await session.checkout(head.id);
  const { ends, onHandoffEnd } = listener();
  const { harness } = handoffHarness([say("Done.")], { onHandoffEnd });
  await createApprovals(harness).resolve(session, [{ requestId, report: "cancelled" }]);
  assert.deepEqual(
    ends.map(({ handoffId, ending }) => [handoffId, ending]),
    [[requestId, "cancelled"]],
  );
  await session.close();
});

test("a checkout, and then a code call on the new branch: the app still hears nothing of the branch left", async () => {
  const { session } = await waiting();
  const asked = (await session.path()).find(({ type }) => type === "approval_requested");
  assert.ok(asked);
  await session.checkout(asked.id);
  const { ends, onHandoffEnd } = listener();
  const { harness } = handoffHarness([say("Hello.")], { onHandoffEnd });
  await harness.invokeTool(session, { tool: "look", input: {} });
  await runTurn(session, harness, { input: "Try another shop." });
  assert.deepEqual(ends, []);
  await session.close();
});

describe("a call from the host's own code", () => {
  /** What the app hears of a code call whose tool hands over with `handoff`, and the call's result. */
  async function endOf(handoff: unknown) {
    const { ends, onHandoffEnd } = listener();
    const handedOver = { content: [{ type: "text" as const, text: "waiting" }], pause: { kind: "handoff", handoff } };
    const { harness } = handoffHarness([], {
      onHandoffEnd,
      wrap: ({ definition }) => ({ ...definition, execute: async () => handedOver as never }),
    });
    const session = await open(memoryBackend());
    const called = await harness.invokeTool(session, { tool: "checkout", input: {} });
    await session.close();
    assert.ok(called.status === "done" && ends.length === 1);
    return { end: ends[0] as HandoffEnd, result: called.result };
  }

  test("each call has a handoff id of its own, which its tool reads too", async () => {
    const { ends, onHandoffEnd } = listener();
    const seen: string[] = [];
    const { harness } = handoffHarness([], {
      onHandoffEnd,
      wrap: ({ definition }) => ({
        ...definition,
        execute: (input, ctx) => {
          seen.push(ctx.handoffId());
          return definition.execute(input, ctx);
        },
      }),
    });
    const session = await open(memoryBackend());
    await harness.invokeTool(session, { tool: "checkout", input: {} });
    await harness.invokeTool(session, { tool: "checkout", input: {} });
    assert.equal(new Set(seen).size, 2);
    assert.deepEqual(
      ends.map(({ handoffId }) => handoffId),
      seen,
    );
    await session.close();
  });

  test("details that hold a function reach the app, and nobody is blamed for them", async () => {
    const onDone = () => {};
    const { end, result } = await endOf({ ...LOGIN, onDone });
    assert.deepEqual(end.handoff, { ...LOGIN, onDone });
    assert.equal(result.details, undefined);
  });

  test("the function can't change what it hears, nor the tool's own details", async () => {
    const handoff = { ...LOGIN };
    const { end } = await endOf(handoff);
    assert.ok(Object.isFrozen(end) && Object.isFrozen(end.handoff));
    assert.ok(!Object.isFrozen(handoff));
  });

  test("the function gets the call's host context", async () => {
    const seen: unknown[] = [];
    const { harness } = handoffHarness([], { onHandoffEnd: (_end, { app }) => void seen.push(app) });
    const session = await open(memoryBackend());
    const hostContext = { user: "ada" };
    await harness.invokeTool(session, { tool: "checkout", input: {}, hostContext });
    assert.deepEqual(seen, [hostContext]);
    await session.close();
  });

  test("nobody is asked, and the app hears so once", async () => {
    const { ends, onHandoffEnd } = listener();
    const session = await open(memoryBackend());
    const { harness } = handoffHarness([], { onHandoffEnd });
    const { callId } = await harness.invokeTool(session, { tool: "checkout", input: {} });
    const handoffId = ends[0]?.handoffId;
    assert.ok(handoffId);
    assert.deepEqual(ends, [{ callId, tool: "checkout", handoff: LOGIN, handoffId, ending: "not_asked" }]);
    await session.close();
  });

  test("a function that fails leaves its error in the result's details, and the text is the same", async () => {
    const session = await open(memoryBackend());
    const invoke = async (settings: Partial<HarnessOptions>) => {
      const called = await handoffHarness([], settings).harness.invokeTool(session, { tool: "checkout", input: {} });
      assert.ok(called.status === "done");
      return called.result;
    };
    const quiet = await invoke({});
    const failed = await invoke({
      onHandoffEnd: () => {
        throw new Error("no window");
      },
    });
    assert.deepEqual(failed, { ...quiet, details: { error: "onHandoffEnd failed: no window" } });
    assert.deepEqual(resultsOf(await session.path()).at(-1)?.details, failed.details);
    await session.close();
  });

  test("a function that never answers doesn't hold a call that is stopped", async () => {
    const session = await open(memoryBackend());
    const stop = new AbortController();
    const onHandoffEnd = () => {
      queueMicrotask(() => stop.abort());
      return new Promise<void>(() => {});
    };
    const { harness } = handoffHarness([], { onHandoffEnd });
    const result = await harness.invokeTool(session, { tool: "checkout", input: {}, signal: stop.signal });
    assert.equal(result.status, "done");
    await session.close();
  });
});
