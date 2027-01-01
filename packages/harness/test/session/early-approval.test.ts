// An approval that comes while an earlier call of its step still waits for a person: the call runs only after the answer,
// the log keeps the approval until then, and nobody is asked for it twice.
import assert from "node:assert/strict";
import type { HarnessOptions } from "@buildanagent/harness/server";
import {
  type ApprovalsOptions,
  createApprovals,
  openSession,
  type QuorumPolicy,
  quorumOf,
  type ResolveOptions,
  runTurn,
  type Session,
} from "@buildanagent/harness/session";
import type { SessionEntry } from "@buildanagent/protocol";
import type { Interceptors, Resolution } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { pendingApprovals } from "../../src/session/rebuild.js";
import { calls, handoffHarness, type Steps } from "./handoff-fixture.js";
import { cutBefore } from "./receipt-harness.js";
import { BACKENDS, type Backend, KEY, memoryBackend, say } from "./session-helpers.js";

/** Makes every step run one call at a time, as an app that checks a price right before a call does. */
const ONE_AT_A_TIME: Interceptors = { beforeToolCall: () => ({ decision: "allow", confirm: async () => undefined }) };

type Answer = { decision: "allow" | "deny" } | { report: "finished" | "cancelled" };

/** A session on `backend` with the harness and approvals of one process. */
async function processOn(backend: Backend, steps: Steps, options: Partial<HarnessOptions & ApprovalsOptions> = {}) {
  const { quorum, ...settings } = options;
  const { harness, ran } = handoffHarness(steps, settings);
  const approvals = createApprovals(harness, quorum === undefined ? {} : { quorum });
  const session = await openSession({ ...backend, key: KEY });
  const waiting = async () =>
    Object.fromEntries((await approvals.pending(session)).map(({ request, held }) => [request.callId, held === true]));
  /** Answers the waiting requests of the calls that `answers` names. */
  const answer = async (answers: Record<string, Answer>, how: ResolveOptions = {}) => {
    const pending = await approvals.pending(session);
    const resolutions = Object.entries(answers).map(([callId, given]): Resolution => {
      const requestId = pending.find(({ request }) => request.callId === callId)?.request.id ?? "";
      return { requestId, ...given, by: "ada" };
    });
    const result = await approvals.resolve(session, resolutions, how);
    assert.ok("stopReason" in result);
    return result;
  };
  return { harness, ran, approvals, session, waiting, answer, turn: () => runTurn(session, harness, { input: "go" }) };
}

const allowsIn = async (session: Session) =>
  (await session.path()).filter((entry) => entry.type === "approval_resolved" && "decision" in entry.resolution);

const resultOf = async (session: Session, callId: string) => {
  const result = (await session.path()).find((entry) => entry.type === "tool_result" && entry.callId === callId);
  assert.ok(result?.type === "tool_result");
  return result;
};

const ALLOW = { decision: "allow" } as const;
const FINISHED = { report: "finished" } as const;

describe.each(BACKENDS)("on %s, an approval before the end of a handoff", (_name, make) => {
  test("runs its call once the handoff has ended, also in another process, and is written once", async () => {
    const backend = make();
    const first = await processOn(backend, [calls("checkout", "refund")], { interceptors: ONE_AT_A_TIME });
    assert.equal((await first.turn()).stopReason, "awaiting_approval");
    assert.deepEqual(await first.waiting(), { c1: false, c2: false });

    const early = await first.answer({ c2: ALLOW });
    assert.equal(early.stopReason, "awaiting_handoff");
    assert.deepEqual([first.ran, await first.waiting()], [["checkout"], { c1: false, c2: true }]);
    await first.session.close();

    const second = await processOn(backend, [say("Done.")]);
    assert.deepEqual(await second.waiting(), { c1: false, c2: true });
    assert.equal((await second.answer({ c1: FINISHED })).stopReason, "done");
    assert.deepEqual(second.ran, ["refund"]);
    assert.equal((await allowsIn(second.session)).length, 1);
    await second.session.close();
  });
});

test("the log and the context say that the step ran one call at a time, only when it did", async () => {
  for (const [interceptors, expected] of [
    [ONE_AT_A_TIME, true],
    [{}, undefined],
  ] as const) {
    const { turn, session, answer, ran } = await processOn(memoryBackend(), [calls("checkout", "refund")], {
      interceptors,
    });
    const { context } = await turn();
    const end = (await session.path()).findLast((entry) => entry.type === "turn_end");
    assert.ok(end?.type === "turn_end");
    assert.deepEqual([context.stepOneAtATime, end.stepOneAtATime], [expected, expected]);
    // The harness checks every approved call again, so the resume itself always runs them one at a time.
    await answer({ c2: ALLOW });
    assert.deepEqual(ran, expected === true ? ["checkout"] : ["checkout", "refund"]);
  }
});

test("a step whose turn died before its end counts as one that ran one call at a time", async () => {
  const backend = memoryBackend();
  const first = await processOn(backend, [calls("checkout", "refund")], { interceptors: ONE_AT_A_TIME });
  await first.turn();
  const crashed = await cutBefore(backend, ({ type }) => type === "turn_end");

  const second = await processOn(crashed, [say("Done.")]);
  assert.equal((await second.answer({ c2: ALLOW })).stopReason, "awaiting_handoff");
  assert.deepEqual([second.ran, await second.waiting()], [[], { c1: false, c2: true }]);
  await second.answer({ c1: FINISHED });
  assert.deepEqual(second.ran, ["refund"]);
});

test("a cancelled handoff keeps the approved call from running, and the model reads why", async () => {
  const { turn, answer, ran, session } = await processOn(
    memoryBackend(),
    [calls("checkout", "refund"), say("I stopped.")],
    { interceptors: ONE_AT_A_TIME },
  );
  await turn();
  await answer({ c2: ALLOW });
  assert.equal((await answer({ c1: { report: "cancelled" } })).stopReason, "done");
  assert.deepEqual(ran, ["checkout"]);
  const { failure } = (await resultOf(session, "c2")).details as { failure: { kind: string; reason: string } };
  assert.deepEqual([failure.kind, failure.reason], ["not_run", "person_asked"]);
});

test("a second approval stays valid while the first approved call hands over", async () => {
  const { turn, answer, ran, waiting, session } = await processOn(
    memoryBackend(),
    [calls("book", "refund"), say("Done.")],
    { wrap: ({ definition }) => ({ ...definition, executionMode: "sequential" }) },
  );
  await turn();
  assert.equal((await answer({ c1: ALLOW, c2: ALLOW })).stopReason, "awaiting_handoff");
  assert.deepEqual([ran, await waiting()], [["book"], { c1: false, c2: true }]);
  assert.equal((await answer({ c1: FINISHED })).stopReason, "done");
  assert.deepEqual(ran, ["book", "refund"]);
  assert.equal((await allowsIn(session)).length, 2);
});

test('an approval "for this session" covers later calls once its own call has run', async () => {
  const steps = [calls("checkout", "refund"), calls("refund"), say("Done.")];
  const { turn, answer, ran } = await processOn(memoryBackend(), steps, { interceptors: ONE_AT_A_TIME });
  await turn();
  await answer({ c2: ALLOW }, { sticky: "session" });
  assert.deepEqual(ran, ["checkout"]);
  assert.equal((await answer({ c1: FINISHED })).stopReason, "done");
  assert.deepEqual(ran, ["checkout", "refund", "refund"]);
});

test("a denial after the approval wins while the call still waits", async () => {
  const { turn, answer, ran, waiting } = await processOn(memoryBackend(), [calls("checkout", "refund"), say("Ok.")], {
    interceptors: ONE_AT_A_TIME,
  });
  await turn();
  await answer({ c2: ALLOW });
  assert.equal((await answer({ c2: { decision: "deny" } })).stopReason, "awaiting_handoff");
  assert.deepEqual(await waiting(), { c1: false });
  await answer({ c1: FINISHED });
  assert.deepEqual(ran, ["checkout"]);
});

test("an approval that expires while its call waits becomes a denial", async () => {
  let isExpired = false;
  const quorum: QuorumPolicy = {
    evaluate(_request, answers) {
      if (isExpired) return "expired";
      return answers.length > 0 ? "met" : "pending";
    },
  };
  const { turn, answer, ran, session } = await processOn(
    memoryBackend(),
    [calls("checkout", "refund"), say("It expired.")],
    { interceptors: ONE_AT_A_TIME, quorum },
  );
  await turn();
  await answer({ c2: ALLOW });
  isExpired = true;
  assert.equal((await answer({ c1: FINISHED })).stopReason, "done");
  assert.deepEqual(ran, ["checkout"]);
  assert.match(JSON.stringify((await resultOf(session, "c2")).content), /the approval expired/);
});

test("a call that waited with its approval may have run when the process died in the next resume", async () => {
  const { turn, answer, session } = await processOn(memoryBackend(), [calls("checkout", "refund"), say("Done.")], {
    interceptors: ONE_AT_A_TIME,
  });
  await turn();
  await answer({ c2: ALLOW });
  await answer({ c1: FINISHED });
  const path = await session.path();
  const start = path.findLastIndex((entry) => entry.type === "turn_start");
  const waiting = pendingApprovals(path.slice(0, start + 1)).map(({ request }) => request.callId);
  assert.deepEqual(waiting, ["c1"], "nobody may be asked to let c2 run again");
});

describe("a call counts as approved and waiting", () => {
  /** A session where `refund` was approved while the handoff before it is open. */
  const heldRefund = async () => {
    const held = await processOn(memoryBackend(), [calls("checkout", "refund"), say("Done.")], {
      interceptors: ONE_AT_A_TIME,
    });
    await held.turn();
    await held.answer({ c2: ALLOW });
    return held;
  };
  const heldIn = (path: readonly SessionEntry[]) =>
    Object.fromEntries(pendingApprovals(path).map(({ request, held }) => [request.callId, held === true]));
  /** The log as it was when the process died right before it started the last turn. */
  const beforeLastTurn = (path: readonly SessionEntry[]) =>
    path.slice(
      0,
      path.findLastIndex(({ type }) => type === "turn_start"),
    );

  test("also when the process dies right after a new message starts a turn", async () => {
    const { session } = await heldRefund();
    const path = await session.path();
    const start = path.find((entry) => entry.type === "turn_start");
    assert.ok(start?.type === "turn_start" && start.mode !== "continue");
    assert.deepEqual(heldIn([...path, { ...start, id: "later", parentId: path.at(-1)?.id ?? null }]), {
      c1: false,
      c2: true,
    });
  });

  test("not while a quorum still waits for another answer", async () => {
    const { turn, approvals, session, waiting } = await processOn(memoryBackend(), [calls("checkout", "refund")], {
      interceptors: ONE_AT_A_TIME,
      quorum: quorumOf(2),
    });
    await turn();
    const requestId = (await approvals.pending(session)).find(({ request }) => request.callId === "c2")?.request.id;
    await approvals.resolve(session, [{ requestId: requestId ?? "", ...ALLOW, by: "ada" }]);
    assert.equal((await allowsIn(session)).length, 1);
    assert.deepEqual(await waiting(), { c1: false, c2: false });
  });

  test("not after a later denial, even when the process dies before it applies that", async () => {
    const { answer, session } = await heldRefund();
    await answer({ c2: { decision: "deny" } });
    assert.deepEqual(heldIn(beforeLastTurn(await session.path())), { c1: false, c2: false });
  });

  test("not when no question or handoff is open", async () => {
    const { turn, answer, session } = await processOn(memoryBackend(), [calls("refund"), say("Done.")]);
    await turn();
    await answer({ c1: ALLOW });
    const path = beforeLastTurn(await session.path());
    assert.equal(path.at(-1)?.type, "approval_resolved");
    assert.deepEqual(heldIn(path), { c1: false });
  });
});
