// The denial lockout: once the app names its owners, three denials in a row by a person stop every answer to a tool
// until an owner unlocks it.
import assert from "node:assert/strict";
import { isHarnessError } from "@buildanagent/harness";
import {
  type Approvals,
  type ApprovalsOptions,
  createApprovals,
  type QuorumPolicy,
  quorumOf,
  runTurn,
  type Session,
} from "@buildanagent/harness/session";
import { describe, test } from "vitest";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import { calls, done, entriesOf, open, reuseSetup } from "../permissions/reuse-helpers.js";
import { BACKENDS } from "./session-helpers.js";

type Decision = "allow" | "deny";
type Steps = Parameters<typeof reuseSetup>[0];

const OWNERS = { lockoutOwners: ["olive"] };
const by = "ada";

/** Steps in which the model asks for one refund per turn, each with an input of its own, and then ends the turn. */
const refundTurns = (count: number): Steps =>
  Array.from({ length: count }, (_, index) => [
    calls("refund", [{ orderId: `o${index + 1}` }], index + 1),
    done(),
  ]).flat();

/** Answers one request that must be locked, and checks that the result says so and nothing was applied. */
async function refusedAnswer(
  approvals: Approvals,
  session: Session,
  answer: { requestId: string; decision: Decision },
  caseId = "refund",
): Promise<void> {
  const { locked } = await approvals.resolve(session, [{ ...answer, by }]);
  assert.deepEqual(locked, [{ requestId: answer.requestId, caseId, code: "APPROVAL_DENIAL_FLOOD" }]);
}

const answersIn = async (backend: Parameters<typeof entriesOf>[0]) =>
  (await entriesOf(backend)).filter((entry) => entry.type === "approval_resolved").length;
const hasCode = (code: string) => (error: unknown) => isHarnessError(error) && error.code === code;

async function waitingIds(approvals: Approvals, session: Session): Promise<string[]> {
  return (await approvals.pending(session)).map(({ request }) => request.id);
}

/** Runs a turn that pauses on a request, and answers the request. */
async function askAndAnswer(
  setup: ReturnType<typeof reuseSetup>,
  approvals: Approvals,
  session: Session,
  decision: Decision,
): Promise<void> {
  await runTurn(session, setup.harness, { input: "go on" });
  const [requestId] = await waitingIds(approvals, session);
  await approvals.resolve(session, [{ requestId: requestId as string, decision, by }]);
}

describe.each(BACKENDS)("%s", (_name, make) => {
  /** A session, a harness whose model asks for `turns` refunds, and its approvals. */
  async function start(turns: number, options: ApprovalsOptions = OWNERS) {
    const backend = make();
    const setup = reuseSetup(refundTurns(turns));
    const approvals = createApprovals(setup.harness, options);
    const session = await open(backend);
    const answer = (decision: Decision) => askAndAnswer(setup, approvals, session, decision);
    /** Runs a turn that pauses, and returns its request's id. */
    const ask = async () => {
      await runTurn(session, setup.harness, { input: "go on" });
      return (await waitingIds(approvals, session))[0] as string;
    };
    return { backend, setup, approvals, session, answer, ask };
  }

  test("after three denials in a row the fourth request can be asked, and every answer to it is refused", async () => {
    const { backend, setup, approvals, session, answer, ask } = await start(4);
    for (let denial = 0; denial < 3; denial += 1) await answer("deny");
    const requestId = await ask();
    const before = await answersIn(backend);
    for (const decision of ["allow", "deny"] as const) await refusedAnswer(approvals, session, { requestId, decision });
    assert.equal(await answersIn(backend), before, "no answer was written");
    assert.deepEqual(await waitingIds(approvals, session), [requestId], "the request still waits");
    assert.deepEqual(setup.runs, []);
    await session.close();
  });

  test("the third denial itself is taken, and the limit can be set", async () => {
    const { approvals, session, answer, ask } = await start(2, { ...OWNERS, maxConsecutiveDenials: 1 });
    await answer("deny");
    const requestId = await ask();
    await refusedAnswer(approvals, session, { requestId, decision: "deny" });
    await session.close();
    for (const maxConsecutiveDenials of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () => createApprovals(reuseSetup([]).harness, { ...OWNERS, maxConsecutiveDenials }),
        hasCode("invalid_permission_config"),
      );
    }
  });

  test("a person's approval starts the count over", async () => {
    const { setup, session, answer } = await start(6);
    for (const decision of ["deny", "deny", "allow", "deny", "deny", "allow"] as const) await answer(decision);
    assert.deepEqual(setup.runs, ["refund:o3", "refund:o6"]);
    await session.close();
  });

  test("an owner's unlock is written to the log, lets the waiting request be answered and starts the count over", async () => {
    const { backend, setup, approvals, session, answer, ask } = await start(6);
    for (let denial = 0; denial < 3; denial += 1) await answer("deny");
    const requestId = await ask();
    const clock = { now: () => "2026-12-24T10:00:00.000Z" };
    await approvals.unlockDenialLockout(session, { caseId: "refund", by: "olive", clock, newId: () => "unlock-1" });
    const unlock = (await entriesOf(backend)).at(-1);
    assert.ok(unlock?.type === "denial_lockout_unlocked");
    assert.deepEqual(
      [unlock.id, unlock.caseId, unlock.by, unlock.timestamp],
      ["unlock-1", "refund", "olive", "2026-12-24T10:00:00.000Z"],
    );
    await approvals.resolve(session, [{ requestId, decision: "deny", by }]);
    await answer("deny");
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o6"], "two denials since the unlock do not lock the tool again");
    await session.close();
  });

  test("an unlock before the first turn succeeds for an owner, writes nothing and leaves the session usable", async () => {
    const { backend, setup, approvals, session } = await start(1);
    await assert.rejects(
      approvals.unlockDenialLockout(session, { caseId: "refund", by: "eve" }),
      hasCode("unlock_refused"),
    );
    await approvals.unlockDenialLockout(session, { caseId: "refund", by: "olive" });
    assert.deepEqual(await entriesOf(backend), []);
    await runTurn(session, setup.harness, { input: "go on" });
    assert.equal((await entriesOf(backend))[0]?.type, "session_header");
    await session.close();
  });

  test("an answer signed with the name the harness keeps for itself is refused, and nothing is written", async () => {
    const { backend, setup, approvals, session, ask } = await start(1);
    const requestId = await ask();
    const before = (await entriesOf(backend)).length;
    for (const decision of ["deny", "allow"] as const) {
      await assert.rejects(
        approvals.resolve(session, [{ requestId, decision, by: "policy" }]),
        hasCode("approver_name_reserved"),
      );
    }
    assert.equal((await entriesOf(backend)).length, before);
    assert.deepEqual(setup.runs, []);
    await session.close();
  });

  test.each<[string, ApprovalsOptions]>([
    ["no owner list", {}],
    ["an empty owner list", { lockoutOwners: [] }],
    // The types refuse an explicit `undefined`, but a caller without exact optional types can still pass one.
    [
      "undefined settings",
      { lockoutOwners: undefined, maxConsecutiveDenials: undefined } as unknown as ApprovalsOptions,
    ],
    ["only denialCaseId", { denialCaseId: ({ tool }) => tool }],
  ])("with %s nothing locks, every answer is applied and nobody can unlock", async (_label, options) => {
    const { backend, setup, approvals, session, ask } = await start(6, options);
    const decisions = ["deny", "deny", "deny", "deny", "deny", "allow"] as const;
    for (const decision of decisions) {
      const requestId = await ask();
      const { locked } = await approvals.resolve(session, [{ requestId, decision, by }]);
      assert.deepEqual(locked, []);
    }
    assert.equal(await answersIn(backend), decisions.length);
    assert.deepEqual(setup.runs, ["refund:o6"]);
    await assert.rejects(
      approvals.unlockDenialLockout(session, { caseId: "refund", by: "olive" }),
      hasCode("unlock_refused"),
    );
    await session.close();
  });

  test("a limit without owners is refused when the approvals are created", () => {
    const { harness } = reuseSetup([]);
    for (const owners of [{}, { lockoutOwners: undefined }, { lockoutOwners: [] }] as ApprovalsOptions[]) {
      for (const maxConsecutiveDenials of [1, 3]) {
        assert.throws(
          () => createApprovals(harness, { ...owners, maxConsecutiveDenials }),
          (error) => hasCode("invalid_permission_config")(error) && /lockoutOwners/.test((error as Error).message),
        );
      }
    }
  });

  test("an owner id that is not a non-empty string is refused when the approvals are created", () => {
    const { harness } = reuseSetup([]);
    for (const bad of ["", undefined, null, 7]) {
      for (const lockoutOwners of [[bad], ["olive", bad], [bad, "olive"]] as string[][]) {
        assert.throws(() => createApprovals(harness, { lockoutOwners }), hasCode("invalid_permission_config"));
      }
    }
  });

  test("an owner list that is not an array is refused when the approvals are created", () => {
    const { harness } = reuseSetup([]);
    for (const bad of ["olive", "", null, 7, new Set(["olive"]), { 0: "olive", length: 1 }]) {
      const lockoutOwners = bad as unknown as string[];
      assert.throws(
        () => createApprovals(harness, { lockoutOwners }),
        (error) => hasCode("invalid_permission_config")(error) && /must be an array/.test((error as Error).message),
      );
    }
  });

  test("an app that names its owners later gets the count the log holds, and one that removes them frees the session", async () => {
    const { setup, approvals, session, answer, ask } = await start(4, {});
    for (let denial = 0; denial < 3; denial += 1) await answer("deny");
    const requestId = await ask();
    await refusedAnswer(createApprovals(setup.harness, OWNERS), session, { requestId, decision: "allow" });
    const { locked } = await approvals.resolve(session, [{ requestId, decision: "allow", by }]);
    assert.deepEqual(locked, []);
    assert.deepEqual(setup.runs, ["refund:o4"]);
    await session.close();
  });

  test("a turn that waits on a locked tool keeps the session from taking a new turn, until the limit is raised", async () => {
    const { setup, session, answer, ask } = await start(4);
    for (let denial = 0; denial < 3; denial += 1) await answer("deny");
    const requestId = await ask();
    await refusedAnswer(createApprovals(setup.harness, OWNERS), session, { requestId, decision: "deny" });
    await assert.rejects(runTurn(session, setup.harness, { input: "never mind" }), hasCode("invalid_turn_options"));
    const raised = createApprovals(setup.harness, { ...OWNERS, maxConsecutiveDenials: 4 });
    assert.deepEqual((await raised.resolve(session, [{ requestId, decision: "allow", by }])).locked, []);
    assert.deepEqual(setup.runs, ["refund:o4"]);
    await session.close();
  });

  test("only a listed owner can unlock, and nobody can without a list", async () => {
    const { backend, setup, approvals, session, answer, ask } = await start(4);
    for (let denial = 0; denial < 3; denial += 1) await answer("deny");
    const requestId = await ask();
    const before = (await entriesOf(backend)).length;
    for (const caller of ["ada", "", "Olive", undefined]) {
      await assert.rejects(
        approvals.unlockDenialLockout(session, { caseId: "refund", by: caller as string }),
        hasCode("unlock_refused"),
      );
    }
    await assert.rejects(
      approvals.unlockDenialLockout(session, { caseId: "", by: "olive" }),
      hasCode("unlock_refused"),
    );
    await assert.rejects(
      createApprovals(setup.harness).unlockDenialLockout(session, { caseId: "refund", by: "olive" }),
      hasCode("unlock_refused"),
    );
    assert.equal((await entriesOf(backend)).length, before);
    await refusedAnswer(approvals, session, { requestId, decision: "allow" });
    await session.close();
  });

  test("the lock and the unlock hold after the session is reopened by another harness", async () => {
    const { backend, session, answer, ask } = await start(4);
    for (let denial = 0; denial < 3; denial += 1) await answer("deny");
    const requestId = await ask();
    await session.close();
    const locked = reuseSetup([]);
    const reopened = await open(backend);
    const allow = { requestId, decision: "allow" as const, by };
    await refusedAnswer(createApprovals(locked.harness, OWNERS), reopened, allow);
    await createApprovals(locked.harness, OWNERS).unlockDenialLockout(reopened, { caseId: "refund", by: "olive" });
    await reopened.close();
    const unlocked = reuseSetup([done()]);
    const last = await open(backend);
    await createApprovals(unlocked.harness, OWNERS).resolve(last, [allow]);
    assert.deepEqual(unlocked.runs, ["refund:o4"]);
    await last.close();
  });

  test("the lock is on one tool: another tool's requests are still answered", async () => {
    const backend = make();
    const setup = reuseSetup([...refundTurns(3), calls("bash", [{ command: "ls" }], 4), done()]);
    const approvals = createApprovals(setup.harness, OWNERS);
    const session = await open(backend);
    for (let denial = 0; denial < 3; denial += 1) await askAndAnswer(setup, approvals, session, "deny");
    await askAndAnswer(setup, approvals, session, "allow");
    assert.deepEqual(setup.runs, ["bash:ls"]);
    await session.close();
  });

  test("a host can name narrower cases, and a name that isn't text is refused", async () => {
    const denialCaseId: ApprovalsOptions["denialCaseId"] = ({ tool, input }) =>
      `${tool}:${(input as { orderId: string }).orderId === "o4" ? "vip" : "other"}`;
    const { setup, session, answer, ask } = await start(5, { ...OWNERS, denialCaseId });
    for (let denial = 0; denial < 3; denial += 1) await answer("deny");
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o4"], "the other case is not locked");
    const requestId = await ask();
    // An approval of one case leaves the other locked.
    const allow = { requestId, decision: "allow" as const };
    await refusedAnswer(createApprovals(setup.harness, { ...OWNERS, denialCaseId }), session, allow, "refund:other");
    await assert.rejects(
      createApprovals(setup.harness, { ...OWNERS, denialCaseId: () => "" }).resolve(session, [{ ...allow, by }]),
      hasCode("invalid_permission_config"),
    );
    await session.close();
  });

  test("one denial given to a group counts once, and a later denial of the same group counts again", async () => {
    const backend = make();
    const same = [{ orderId: "o1" }, { orderId: "o1" }, { orderId: "o1" }];
    const steps = [1, 4, 7, 10].flatMap((first) => [calls("refund", same, first), done()]);
    const setup = reuseSetup(steps);
    const approvals = createApprovals(setup.harness, OWNERS);
    const session = await open(backend);
    const answerGroup = async (decision: Decision) => {
      await runTurn(session, setup.harness, { input: "go on" });
      const [requestId] = await waitingIds(approvals, session);
      return approvals.resolve(session, [{ requestId: requestId as string, decision, by }], { group: true });
    };
    for (let denial = 0; denial < 3; denial += 1) assert.deepEqual((await answerGroup("deny")).locked, []);
    const { locked } = await answerGroup("allow");
    assert.deepEqual(
      locked.map((answer) => answer.requestId),
      await waitingIds(approvals, session),
      "every request the grouped answer covers is listed",
    );
    assert.equal(locked.length, 3);
    await session.close();
  });

  test("a group denied again after a resume that died before it started counts as a second denial", async () => {
    const backend = make();
    const setup = reuseSetup([calls("refund", [{ orderId: "o1" }, { orderId: "o1" }])]);
    const approvals = createApprovals(setup.harness, { ...OWNERS, maxConsecutiveDenials: 2 });
    const session = await open(backend);
    await runTurn(session, setup.harness, { input: "go on" });
    const ids = await waitingIds(approvals, session);
    // What two such resumes leave in the log: their answers, with no turn between them.
    for (const [index, requestId] of [...ids, ...ids].entries()) {
      await session.append([
        {
          id: `r${index}`,
          parentId: session.head(),
          timestamp: "2026-12-24T10:00:00.000Z",
          origin: "user",
          type: "approval_resolved",
          resolution: { requestId, decision: "deny", by },
          groupId: "grp-1",
        },
      ]);
    }
    const [requestId] = ids;
    await refusedAnswer(approvals, session, { requestId: requestId as string, decision: "deny" });
    await session.close();
  });

  test("a request that expires is not a denial by a person", async () => {
    const expiring: QuorumPolicy = { evaluate: () => "expired" };
    const { setup, approvals, session, answer, ask } = await start(5);
    for (let expiry = 0; expiry < 4; expiry += 1) {
      await ask();
      await createApprovals(setup.harness, { ...OWNERS, quorum: expiring }).resolve(session, []);
    }
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o5"]);
    assert.deepEqual(await waitingIds(approvals, session), []);
    await session.close();
  });

  test("the other answers of a resolve are applied, and the locked request waits whatever the policy says", async () => {
    const backend = make();
    const mixed = {
      content: [
        { type: "tool_call" as const, callId: "c4", name: "refund", input: { orderId: "o4" } },
        { type: "tool_call" as const, callId: "c5", name: "bash", input: { command: "ls" } },
      ],
    };
    const setup = reuseSetup([...refundTurns(3), mixed]);
    const session = await open(backend);
    for (let denial = 0; denial < 3; denial += 1) {
      await askAndAnswer(setup, createApprovals(setup.harness, OWNERS), session, "deny");
    }
    await runTurn(session, setup.harness, { input: "go on" });
    const met: QuorumPolicy = { evaluate: () => "met" };
    const approvals = createApprovals(setup.harness, { ...OWNERS, quorum: met });
    const [refund, bash] = await waitingIds(approvals, session);
    const both = [refund, bash].map((requestId) => ({
      requestId: requestId as string,
      decision: "allow" as const,
      by,
    }));
    const { locked } = await approvals.resolve(session, both);
    assert.deepEqual(locked, [{ requestId: refund, caseId: "refund", code: "APPROVAL_DENIAL_FLOOD" }]);
    assert.deepEqual(setup.runs, ["bash:ls"]);
    assert.deepEqual(await waitingIds(approvals, session), [refund]);
    await session.close();
  });

  test("answers given as one to named requests count once, and must be for the same call", async () => {
    const backend = make();
    const same = ["o1", "o1", "o1"].map((orderId) => ({ orderId }));
    const setup = reuseSetup([
      calls("refund", same),
      calls("refund", [{ orderId: "o1" }, { orderId: "o2" }], 4),
      done(),
    ]);
    const approvals = createApprovals(setup.harness, { ...OWNERS, maxConsecutiveDenials: 2 });
    const session = await open(backend);
    await runTurn(session, setup.harness, { input: "go on" });
    const all = async (decision: Decision) =>
      (await waitingIds(approvals, session)).map((requestId) => ({ requestId, decision, by }));
    assert.deepEqual((await approvals.resolve(session, await all("deny"), { group: "named" })).locked, []);
    const before = await answersIn(backend);
    await assert.rejects(
      approvals.resolve(session, await all("allow"), { group: "named" }),
      hasCode("approval_reuse_refused"),
    );
    assert.equal(await answersIn(backend), before);
    assert.deepEqual((await approvals.resolve(session, await all("allow"))).locked, [], "one denial locks nothing");
    assert.deepEqual(setup.runs, ["refund:o1", "refund:o2"]);
    await session.close();
  });

  test("four separate denials in one resolve are all recorded, and the tool then locks", async () => {
    const backend = make();
    const inputs = ["o1", "o2", "o3", "o4"].map((orderId) => ({ orderId }));
    const setup = reuseSetup([calls("refund", inputs), done(), calls("refund", [{ orderId: "o5" }], 5)]);
    const approvals = createApprovals(setup.harness, OWNERS);
    const session = await open(backend);
    await runTurn(session, setup.harness, { input: "go on" });
    const ids = await waitingIds(approvals, session);
    const { locked } = await approvals.resolve(
      session,
      ids.map((requestId) => ({ requestId, decision: "deny" as const, by })),
    );
    assert.deepEqual(locked, []);
    assert.equal(await answersIn(backend), 4);
    await runTurn(session, setup.harness, { input: "go on" });
    const [requestId] = await waitingIds(approvals, session);
    await refusedAnswer(approvals, session, { requestId: requestId as string, decision: "allow" });
    await session.close();
  });

  test("denials made after the point a session goes back to no longer count", async () => {
    const { backend, setup, session, answer } = await start(4);
    await answer("deny");
    const before = session.head() as string;
    for (let denial = 0; denial < 2; denial += 1) await answer("deny");
    await session.checkout(before);
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o4"]);
    assert.equal(await answersIn(backend), 4, "the dropped denials stay in the log");
    await session.close();
  });

  test("an answer a quorum already holds does not run a request once its tool is locked", async () => {
    const { setup, session, ask } = await start(1);
    const requestId = await ask();
    const quorum = createApprovals(setup.harness, { ...OWNERS, quorum: quorumOf(2) });
    await quorum.resolve(session, [{ requestId, decision: "allow", by }]);
    const waits: QuorumPolicy = { evaluate: () => "pending" };
    const holding = createApprovals(setup.harness, { ...OWNERS, quorum: waits });
    for (let denial = 0; denial < 3; denial += 1) {
      await holding.resolve(session, [{ requestId, decision: "deny", by: `reviewer-${denial}` }]);
    }
    const met: QuorumPolicy = { evaluate: () => "met" };
    await createApprovals(setup.harness, { ...OWNERS, quorum: met }).resolve(session, []);
    assert.deepEqual(setup.runs, []);
    assert.deepEqual(await waitingIds(quorum, session), [requestId]);
    await session.close();
  });

  test("code calls share the count, their answers are refused while locked, and a call an allow rule covers still runs", async () => {
    const backend = make();
    const { harness, runs } = await codeCallHarness();
    const approvals = createApprovals(harness, OWNERS);
    const session = await open(backend);
    const ask = async (orderId: string) => {
      const paused = await harness.invokeTool(session, { tool: "refund", input: { orderId } });
      assert.ok(paused.status === "awaiting_approval");
      return paused.pending.id;
    };
    for (const orderId of ["o1", "o2", "o3"]) {
      await approvals.resolve(session, [{ requestId: await ask(orderId), decision: "deny", by }]);
    }
    const requestId = await ask("o4");
    const before = (await entriesOf(backend)).length;
    for (const decision of ["allow", "deny"] as const) {
      const refused = await approvals.resolve(session, [{ requestId, decision, by }]);
      assert.ok("status" in refused && refused.status === "awaiting_approval");
      assert.equal(refused.pending.id, requestId);
      assert.deepEqual(refused.locked, [{ requestId, caseId: "refund", code: "APPROVAL_DENIAL_FLOOD" }]);
    }
    assert.equal((await entriesOf(backend)).length, before, "nothing was written");
    const allowed = await harness.invokeTool(session, { tool: "lookup", input: { orderId: "o4" } });
    assert.equal(allowed.status, "done");
    assert.equal(runs.length, 1);
    await approvals.unlockDenialLockout(session, { caseId: "refund", by: "olive" });
    const answered = await approvals.resolve(session, [{ requestId, decision: "allow", by }]);
    assert.ok("status" in answered && answered.status === "done");
    assert.deepEqual(answered.locked, []);
    assert.equal(runs.length, 2);
    await session.close();
  });
});
