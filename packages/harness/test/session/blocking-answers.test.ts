// The answers that `blockingApprovals()` gets while a turn waits: the log holds them as it holds the answer of a turn
// that continues later, and everything that reads the log treats them alike.
import assert from "node:assert/strict";
import type { SignedReceipt } from "@buildanagent/agent-safety";
import type { Harness } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn, type SessionEntry } from "@buildanagent/harness/session";
import {
  type AgentEvent,
  type ApprovalHandler,
  blockingApprovals,
  composeInterceptors,
  type Resolution,
} from "@buildanagent/sdk";
import { describe, test } from "vitest";
import type { Backend } from "./memory-backend.js";
import { calls, cutBefore, go, setUp } from "./receipt-harness.js";
import { itemsOf } from "./receipt-helpers.js";
import { KEY, say } from "./session-helpers.js";

type Answer = Omit<Extract<Resolution, { decision: string }>, "requestId">;
const YES: Answer = { decision: "allow", by: "ada" };
const NO: Answer = { decision: "deny", by: "ada", reason: "Too much." };

/** Answers each request with the next of `answers`. */
const answering = (...answers: Answer[]): ApprovalHandler => {
  const left = [...answers];
  return ({ id }) => ({ requestId: id, ...(left.shift() as Answer) });
};

/** A session whose model refunds with each of `callIds` in one step. The turn waits for each answer. */
async function refunding(handler: ApprovalHandler, callIds = ["c1"]) {
  const refund = calls(...callIds.map((callId): [string, string] => [callId, "refund"]));
  const set = await setUp([refund, say("Done."), say("Hello.")]);
  return { ...set, harness: { ...set.harness, interceptors: blockingApprovals(handler) } as Harness };
}

const answersIn = (path: readonly SessionEntry[]) =>
  path.flatMap((entry) => (entry.type === "approval_resolved" ? [entry] : []));
const requestIn = (path: readonly SessionEntry[], callId: string): string | undefined => {
  const asked = path.find((entry) => entry.type === "approval_requested" && entry.request.callId === callId);
  return asked?.type === "approval_requested" ? asked.request.id : undefined;
};
/** The answers that a receipt shows, for each of its calls. */
const shownIn = (receipt: SignedReceipt | undefined): Answer[][] =>
  itemsOf(receipt, "approval").map(({ answers = [] }) => answers as Answer[]);
/** The session of another process, after a crash that cut the log off right before the entry `at`. */
async function afterCrash(backend: Backend, at: (entry: SessionEntry) => boolean) {
  return openSession({ ...(await cutBefore(backend, at)), key: KEY });
}

describe("an answer given while the turn waits", () => {
  test("that allows the call is logged before the call runs, and its receipt names who gave it", async () => {
    let loggedAtRun: SessionEntry[] = [];
    const { session, harness, all } = await refunding(answering(YES));
    const wrap: Harness["wrap"] = ({ definition }) => ({
      ...definition,
      async execute(...args: Parameters<typeof definition.execute>) {
        loggedAtRun = answersIn(await session.path());
        return definition.execute(...args);
      },
    });
    await go(session, { ...harness, wrap });
    const [entry, ...others] = answersIn(await session.path());
    assert.equal(others.length, 0);
    const { id, parentId, seq, timestamp, ...rest } = entry as SessionEntry;
    assert.ok([id, parentId, seq, timestamp].every((value) => value !== undefined));
    const requestId = requestIn(await session.path(), "c1");
    assert.deepEqual(rest, { type: "approval_resolved", origin: "user", resolution: { requestId, ...YES } });
    assert.deepEqual(loggedAtRun, [entry]);
    const [given] = shownIn(all()[0]).flat();
    assert.deepEqual([given?.by, given?.decision], ["ada", "allow"]);
  });

  test("is waited for however slow the log is, also without a pipeline that looks again", async () => {
    const set = await refunding(answering(YES));
    const { pipeline: _none, ...plain } = set.harness;
    const interceptors = composeInterceptors({ beforeToolCall: () => ({ decision: "ask" }) }, plain.interceptors ?? {});
    const append = set.session.append.bind(set.session);
    set.session.append = async (entries) => {
      if (entries.some(({ type }) => type === "approval_resolved")) await new Promise((done) => setTimeout(done, 20));
      return append(entries);
    };
    let answersAtRun = 0;
    const wrap: Harness["wrap"] = ({ definition }) => ({
      ...definition,
      async execute(...args: Parameters<typeof definition.execute>) {
        answersAtRun = answersIn(await set.session.path()).length;
        return definition.execute(...args);
      },
    });
    await go(set.session, { ...plain, interceptors, wrap } as Harness);
    assert.equal(answersAtRun, 1);
  });

  test("that refuses the call is logged, and its receipt says who refused and why", async () => {
    const { session, harness, all, runs } = await refunding(answering(NO));
    await go(session, harness);
    assert.deepEqual(runs, []);
    const [given] = shownIn(all()[0]).flat();
    assert.deepEqual([given?.by, given?.decision, given?.reason], ["ada", "deny", "Too much."]);
    assert.equal(itemsOf(all()[0], "effect")[0]?.status, "none");
  });

  test("stays in the log when a second look then refuses the call", async () => {
    const set = await refunding(answering(YES));
    const interceptors = composeInterceptors(
      { beforeToolCall: () => ({ decision: "ask" }) },
      set.harness.interceptors ?? {},
    );
    const recheck = async () => ({ deny: "The shop is closed." });
    await go(set.session, { ...set.harness, interceptors, recheck });
    assert.deepEqual(set.runs, []);
    assert.equal(answersIn(await set.session.path()).length, 1);
    const [receipt] = set.all();
    assert.equal(shownIn(receipt).flat()[0]?.decision, "allow");
    assert.equal(itemsOf(receipt, "effect")[0]?.status, "none");
  });

  test("belongs to its own call when one step asks several times", async () => {
    const { session, harness, all, runs } = await refunding(answering(YES, NO), ["c1", "c2"]);
    await go(session, harness);
    assert.equal(runs.length, 1);
    const path = await session.path();
    assert.deepEqual(
      answersIn(path).map(({ resolution }) => resolution.requestId),
      [requestIn(path, "c1"), requestIn(path, "c2")],
    );
    assert.deepEqual(
      shownIn(all()[0]).map((answers) => answers.map(({ decision }) => decision)),
      [["allow"], ["deny"]],
    );
  });

  test("covers no later call, also not the same one", async () => {
    const asked: string[] = [];
    const handler: ApprovalHandler = ({ id, callId }) => {
      asked.push(callId);
      return { requestId: id, ...YES };
    };
    const { session, harness } = await refunding(handler, ["c1", "c2"]);
    await go(session, harness);
    assert.deepEqual(asked, ["c1", "c2"]);
    assert.ok(!(await session.path()).some((entry) => entry.type === "permission_decision" && entry.by === "sticky"));
  });

  test("is the one the app returns, when it asked several people itself", async () => {
    const { session, harness } = await refunding(async ({ id }) => {
      await Promise.all(["ada", "bo"].map(async () => YES));
      return { requestId: id, decision: "allow", by: "ada and bo" };
    });
    await go(session, harness);
    const [entry, ...others] = answersIn(await session.path());
    assert.equal(others.length, 0);
    assert.deepEqual([entry?.quorum, entry?.resolution.by], [undefined, "ada and bo"]);
  });

  test("of a classifier keeps its name, so that it counts as no person's", async () => {
    const { session, harness, all } = await refunding(answering({ decision: "allow", by: "classifier:prices" }));
    await go(session, harness);
    assert.equal(answersIn(await session.path())[0]?.resolution.by, "classifier:prices");
    assert.equal(shownIn(all()[0]).flat()[0]?.by, "classifier:prices");
  });

  test("signed with the name the harness keeps for itself is refused before it is logged, and the app reads why", async () => {
    for (const decision of ["allow", "deny"] as const) {
      const { session, harness, runs, all } = await refunding(answering({ decision, by: "policy" }));
      const errors: string[] = [];
      const observer = (event: AgentEvent) => void (event.type === "hook_error" && errors.push(event.error));
      const turn = await runTurn(session, harness, { input: "Go.", observers: [observer] });
      assert.equal(turn.stopReason, "done");
      assert.deepEqual([answersIn(await session.path()), runs], [[], []]);
      assert.equal(errors.length, 1);
      assert.match(errors[0] as string, /may not be signed as "policy"/);
      assert.deepEqual(shownIn(all()[0]).flat(), []);
    }
  });

  test("isn't logged when it doesn't fit the request", async () => {
    const { session, harness, runs } = await refunding(() => ({ requestId: "another", decision: "allow" }));
    await go(session, harness);
    assert.deepEqual([answersIn(await session.path()), runs], [[], []]);
  });

  test("that comes after the turn was stopped isn't logged", async () => {
    const stop = new AbortController();
    const late = Promise.withResolvers<void>();
    const { session, harness, runs } = await refunding(async ({ id }) => {
      stop.abort();
      await late.promise;
      return { requestId: id, ...YES };
    });
    const turn = await runTurn(session, harness, { input: "Go.", signal: stop.signal });
    assert.equal(turn.stopReason, "aborted");
    late.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual([answersIn(await session.path()), runs], [[], []]);
  });

  test("stops the turn when the log can't take it, and the call doesn't run", async () => {
    const { session, harness, runs } = await refunding(answering(YES));
    const append = session.append.bind(session);
    session.append = async (entries) => {
      if (entries.some(({ type }) => type === "approval_resolved")) throw new Error("the disk is full");
      return append(entries);
    };
    await assert.rejects(go(session, harness), /disk is full/);
    assert.deepEqual(runs, []);
  });
});

describe("after a crash", () => {
  const crashedAfterAnswers = async (answers: Answer[], callIds: string[], at: (entry: SessionEntry) => boolean) => {
    const { session, harness, backend, runs } = await refunding(answering(...answers), callIds);
    await go(session, harness);
    const { interceptors: _blocking, ...later } = harness;
    const crashed = await cutBefore(backend, at);
    return { harness: later as Harness, session: await openSession({ ...crashed, key: KEY }), backend: crashed, runs };
  };
  const secondDecision = (entry: SessionEntry) => entry.type === "tool_result";

  test("an allowed call doesn't wait any more, since it may have run", async () => {
    const { session, harness } = await crashedAfterAnswers([YES], ["c1"], secondDecision);
    const requestId = requestIn(await session.path(), "c1") as string;
    const approvals = createApprovals(harness);
    assert.deepEqual(await approvals.pending(session), []);
    await assert.rejects(approvals.resolve(session, [{ requestId, ...YES }]), /not|waiting/);
    await go(session, harness);
    const results = (await session.path()).filter((entry) => entry.type === "tool_result");
    assert.deepEqual(
      results.map(({ callId, outcome }) => [callId, outcome]),
      [["c1", "unknown"]],
    );
  });

  test("a call that was still asked about can be answered, and the allowed one beside it doesn't run", async () => {
    let answered = 0;
    const isSecondAnswer = (entry: SessionEntry) => entry.type === "approval_resolved" && ++answered === 2;
    const { session, harness } = await crashedAfterAnswers([YES, YES], ["c1", "c2"], isSecondAnswer);
    const approvals = createApprovals(harness);
    const [waiting, ...others] = await approvals.pending(session);
    assert.deepEqual([waiting?.request.callId, others.length], ["c2", 0]);
    await approvals.resolve(session, [{ requestId: waiting?.request.id ?? "", ...YES }]);
    const results = (await session.path()).filter((entry) => entry.type === "tool_result");
    assert.deepEqual(
      results.map(({ callId, isError }) => [callId, isError]),
      [
        ["c1", true],
        ["c2", false],
      ],
    );
  });

  test("a yes that was logged right before a second crash isn't lost, since its call can't have started", async () => {
    let answered = 0;
    const isSecondAnswer = (entry: SessionEntry) => entry.type === "approval_resolved" && ++answered === 2;
    const { session, harness, runs, backend } = await crashedAfterAnswers([YES, YES], ["c1", "c2"], isSecondAnswer);
    const [waiting] = await createApprovals(harness).pending(session);
    await createApprovals(harness).resolve(session, [{ requestId: waiting?.request.id ?? "", ...YES }]);
    let starts = 0;
    const isResume = (entry: SessionEntry) => entry.type === "turn_start" && ++starts === 2;
    const crashedAgain = await afterCrash(backend, isResume);
    assert.equal(answersIn(await crashedAgain.path()).length, 2);
    const approvals = createApprovals(harness);
    const [stillWaiting, ...others] = await approvals.pending(crashedAgain);
    assert.deepEqual([stillWaiting?.request.id, others.length], [waiting?.request.id, 0]);
    runs.length = 0;
    await approvals.resolve(crashedAgain, [{ requestId: waiting?.request.id ?? "", ...YES }]);
    assert.deepEqual(runs, ["refund:o1:c2"]);
    const results = (await crashedAgain.path()).filter((entry) => entry.type === "tool_result");
    assert.deepEqual(
      results.map(({ callId, isError }) => [callId, isError]),
      [
        ["c1", true],
        ["c2", false],
      ],
    );
  });

  test("a refused call can be asked about again, as after a resume", async () => {
    const { session, harness } = await crashedAfterAnswers([NO], ["c1"], secondDecision);
    assert.equal((await createApprovals(harness).pending(session)).length, 1);
  });

  test("the answer shows in the receipt that the next turn writes", async () => {
    const { session, harness, backend } = await refunding(answering(YES));
    await go(session, harness);
    const crashed = await afterCrash(backend, (entry) => entry.type === "tool_result");
    const stored: Parameters<NonNullable<Harness["receipts"]>["store"]>[0][] = [];
    const receipts = {
      ...(harness.receipts as NonNullable<Harness["receipts"]>),
      store: async (receipt: (typeof stored)[number]) => {
        stored.push(receipt);
        return receipt;
      },
    };
    await go(crashed, { ...harness, receipts });
    assert.equal(shownIn(stored[0]).flat()[0]?.by, "ada");
  });
});

test("the denial lockout counts a person's refusals and not a classifier's, wherever they were given", async () => {
  const locked = async (by: string) => {
    const { session, harness } = await refunding(answering(...Array(3).fill({ decision: "deny", by })), [
      "c1",
      "c2",
      "c3",
    ]);
    await go(session, harness);
    const later = await setUp([calls(["c4", "refund"]), say("Done.")]);
    const { interceptors: _none, ...plain } = later.harness;
    await go(session, plain as Harness);
    const approvals = createApprovals(plain as Harness, { lockoutOwners: ["olive"] });
    const [waiting] = await approvals.pending(session);
    const result = await approvals.resolve(session, [{ requestId: waiting?.request.id ?? "", ...YES }]);
    return result.locked.length;
  };
  assert.deepEqual([await locked("ada"), await locked("classifier:prices")], [1, 0]);
});
