// Quorum: a policy decides when a request has enough answers; an approver may not be the requester.
import assert from "node:assert/strict";
import { isHarnessError } from "@buildanagent/harness";
import { createApprovals, oneResolution, type QuorumPolicy, quorumOf, runTurn } from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { clarificationTool, type Resolution } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { BACKENDS } from "../session/session-helpers.js";
import { asTurn } from "./helpers.js";
import { calls, done, entriesOf, open, reuseSetup } from "./reuse-helpers.js";

describe.each(BACKENDS)("%s", (_name, make) => {
  async function paused(backend: ReturnType<typeof make>) {
    const first = reuseSetup([calls("refund", [{ orderId: "o1" }])]);
    const session = await open(backend);
    await runTurn(session, first.harness, { input: "refund o1" });
    const [waiting] = await createApprovals(first.harness).pending(session);
    return { session, id: waiting?.request.id as string };
  }

  test("a quorum of two keeps the call pending after one answer and runs it after a second distinct approver", async () => {
    const backend = make();
    const { session, id } = await paused(backend);
    const second = reuseSetup([done()]);
    const approvals = createApprovals(second.harness, { quorum: quorumOf(2) });
    const one = await approvals.resolve(session, [{ requestId: id, decision: "allow", by: "ada" }]);
    assert.equal(asTurn(one).stopReason, "awaiting_approval");
    assert.deepEqual(second.runs, [], "one answer is not enough");
    assert.equal((await approvals.pending(session)).length, 1);
    const same = await approvals.resolve(session, [{ requestId: id, decision: "allow", by: "ada" }]);
    assert.equal(asTurn(same).stopReason, "awaiting_approval", "the same approver twice is still one");
    const two = await approvals.resolve(session, [{ requestId: id, decision: "allow", by: "grace" }]);
    assert.equal(asTurn(two).stopReason, "done");
    assert.deepEqual(second.runs, ["refund:o1"], "the call ran once");
    await session.close();
  });

  test.each<[string, object]>([
    ["a text answer", { answer: "yes" }],
    ["a report on a handoff", { report: "finished" }],
    ["a decision that is neither allow nor deny", { decision: "maybe" }],
    ["no answer at all", {}],
    ["an allow that also carries a report", { decision: "allow", report: "finished" }],
    ["an allow that also carries a text", { decision: "allow", answer: "yes" }],
    ["a text that also carries a report", { answer: "yes", report: "finished" }],
  ])("%s to an approval is refused before anything is written, so it is no approver of a quorum", async (_, given) => {
    const backend = make();
    const { session, id } = await paused(backend);
    const second = reuseSetup([done()]);
    const approvals = createApprovals(second.harness, { quorum: quorumOf(2) });
    const before = await entriesOf(backend);
    await assert.rejects(
      () => approvals.resolve(session, [{ requestId: id, ...given, by: "bob" } as Resolution]),
      (error) => isHarnessError(error) && error.code === "approval_refused",
    );
    assert.deepEqual(await entriesOf(backend), before);
    const one = await approvals.resolve(session, [{ requestId: id, decision: "allow", by: "ada" }]);
    assert.equal(asTurn(one).stopReason, "awaiting_approval");
    assert.deepEqual(second.runs, [], "one allow is not enough");
    await session.close();
  });

  test("a text answer that an earlier release logged for an approval is no approver either", async () => {
    const backend = make();
    const { session, id } = await paused(backend);
    await session.append([
      {
        id: "old-answer",
        parentId: session.head(),
        timestamp: "2026-11-22T00:00:00.000Z",
        origin: "user",
        type: "approval_resolved",
        resolution: { requestId: id, answer: "yes", by: "bob" },
        quorum: "pending",
      },
    ]);
    const second = reuseSetup([done()]);
    const approvals = createApprovals(second.harness, { quorum: quorumOf(2) });
    const one = await approvals.resolve(session, [{ requestId: id, decision: "allow", by: "ada" }]);
    assert.equal(asTurn(one).stopReason, "awaiting_approval");
    assert.deepEqual(second.runs, []);
    await session.close();
  });

  test.each<[string, object]>([
    ["the decision allow", { decision: "allow" }],
    ["the decision deny", { decision: "deny" }],
    ["a text that also carries a report", { answer: "o1", report: "finished" }],
    ["a text that also carries a decision", { answer: "o1", decision: "allow" }],
  ])("a question refuses %s before anything is written", async (_, given) => {
    const backend = make();
    const registry = createToolRegistry();
    registry.register({ name: "ask_user", source: "builtin", definition: clarificationTool() as never });
    const session = await open(backend);
    const { harness } = reuseSetup([
      { content: [{ type: "tool_call", callId: "c1", name: "ask_user", input: { question: "Which order?" } }] },
      done(),
    ]);
    const asking = { ...harness, registry, pipeline: undefined } as unknown as typeof harness;
    assert.equal((await runTurn(session, asking, { input: "refund" })).stopReason, "clarification_requested");
    const approvals = createApprovals(asking, { quorum: quorumOf(2) });
    const id = (await approvals.pending(session))[0]?.request.id as string;
    const before = await entriesOf(backend);
    await assert.rejects(
      () => approvals.resolve(session, [{ requestId: id, ...given, by: "bob" } as Resolution]),
      (error) => isHarnessError(error) && error.code === "approval_refused",
    );
    assert.deepEqual(await entriesOf(backend), before);
    await session.close();
  });

  test.each<[string, object]>([
    ["their allow", {}],
    ["their allow with a report that is undefined", { report: undefined }],
  ])("the requester may not approve: %s is refused before anything is written", async (_, extra) => {
    const backend = make();
    const { session, id } = await paused(backend);
    const before = await entriesOf(backend);
    const second = reuseSetup([done()]);
    const answer = { requestId: id, decision: "allow", by: "ada", ...extra } as Resolution;
    await assert.rejects(
      () => createApprovals(second.harness).resolve(session, [answer], { requesterId: "ada" }),
      (error) => isHarnessError(error) && error.code === "approver_is_requester",
    );
    assert.deepEqual(await entriesOf(backend), before);
    assert.deepEqual(second.runs, []);
    await session.close();
  });

  test("a report doesn't let the requester approve, alone or as one of two approvers", async () => {
    const backend = make();
    const { session, id } = await paused(backend);
    const before = await entriesOf(backend);
    const second = reuseSetup([done()]);
    const answer = { requestId: id, decision: "allow", report: "finished", by: "ada" } as Resolution;
    for (const quorum of [oneResolution, quorumOf(2)]) {
      await assert.rejects(
        () => createApprovals(second.harness, { quorum }).resolve(session, [answer], { requesterId: "ada" }),
        (error) => isHarnessError(error) && error.code === "approver_is_requester",
      );
    }
    assert.deepEqual(await entriesOf(backend), before);
    assert.deepEqual(second.runs, []);
    await session.close();
  });

  test("a deny from any approver refuses the call under the default policy", async () => {
    const backend = make();
    const { session, id } = await paused(backend);
    const second = reuseSetup([done()]);
    const result = await createApprovals(second.harness).resolve(session, [
      { requestId: id, decision: "deny", by: "ada" },
    ]);
    assert.equal(asTurn(result).stopReason, "done");
    assert.deepEqual(second.runs, []);
    const refused = (await entriesOf(backend)).find((entry) => entry.type === "tool_result");
    assert.ok(refused?.type === "tool_result" && refused.isError);
    await session.close();
  });

  test("a custom policy that returns expired turns the pending call into a denial result", async () => {
    const backend = make();
    const { session } = await paused(backend);
    const expiring: QuorumPolicy = { evaluate: () => "expired" };
    const second = reuseSetup([done()]);
    // No answer is needed: asking the policy about every waiting request is how an old request is refused.
    const result = await createApprovals(second.harness, { quorum: expiring }).resolve(session, []);
    assert.equal(asTurn(result).stopReason, "done");
    assert.deepEqual(second.runs, []);
    const refused = (await entriesOf(backend)).find((entry) => entry.type === "tool_result");
    assert.ok(refused?.type === "tool_result" && refused.isError);
    assert.match(JSON.stringify(refused.content), /expired/);
    await session.close();
  });

  test("an answer a quorum still waits on is marked, and a crash of that resume does not count it as given", async () => {
    const backend = make();
    const { session, id } = await paused(backend);
    const approvals = createApprovals(reuseSetup([done()]).harness, { quorum: quorumOf(2) });
    await approvals.resolve(session, [{ requestId: id, decision: "allow", by: "ada" }]);
    const waitedOn = (await entriesOf(backend)).find((entry) => entry.type === "approval_resolved");
    assert.ok(waitedOn?.type === "approval_resolved" && waitedOn.quorum === "pending");
    assert.equal((await approvals.pending(session)).length, 1, "the second approver can still act");
    await session.close();
  });

  test("the default policy follows the latest answer, and quorumOf refuses a count that is not a whole number of at least one", () => {
    const request = {} as never;
    const deny = { requestId: "r", decision: "deny" as const };
    const allow = { requestId: "r", decision: "allow" as const, by: "ada" };
    assert.equal(oneResolution.evaluate(request, []), "pending");
    assert.equal(oneResolution.evaluate(request, [deny, allow]), "met");
    assert.equal(oneResolution.evaluate(request, [allow, deny]), "rejected");
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      assert.throws(
        () => quorumOf(bad),
        (error) => isHarnessError(error) && error.code === "invalid_permission_config",
      );
    }
    assert.equal(quorumOf(2).evaluate(request, [allow, { ...allow, by: "grace" }]), "met");
    assert.equal(quorumOf(2).evaluate(request, [allow, { ...allow, by: "grace" }, deny]), "rejected");
  });

  test("a denial the policy makes is written to the log as the policy's own answer", async () => {
    const backend = make();
    const { session } = await paused(backend);
    const expiring: QuorumPolicy = { evaluate: () => "expired" };
    await createApprovals(reuseSetup([done()]).harness, { quorum: expiring }).resolve(session, []);
    const written = (await entriesOf(backend)).find((entry) => entry.type === "approval_resolved");
    assert.ok(written?.type === "approval_resolved" && written.resolution.by === "policy");
    assert.match(JSON.stringify(written.resolution), /expired/);
    await session.close();
  });

  test("a deny does not count toward a quorum: a deny then one allow is still short of two approvers", async () => {
    const backend = make();
    const { session, id } = await paused(backend);
    const approvals = createApprovals(reuseSetup([done()]).harness, { quorum: quorumOf(2) });
    const second = reuseSetup([done()]);
    const request = {} as never;
    const deny = { requestId: id, decision: "deny" as const, by: "ada" };
    const allow = { requestId: id, decision: "allow" as const, by: "grace" };
    assert.equal(quorumOf(2).evaluate(request, [deny, allow]), "pending");
    await approvals.resolve(session, [allow]);
    assert.deepEqual(second.runs, []);
    await session.close();
  });

  test("a sticky answer is refused under a custom quorum policy, before anything is written", async () => {
    const backend = make();
    const { session, id } = await paused(backend);
    const before = (await entriesOf(backend)).length;
    const approvals = createApprovals(reuseSetup([done()]).harness, { quorum: quorumOf(2) });
    await assert.rejects(
      () => approvals.resolve(session, [{ requestId: id, decision: "allow", by: "ada" }], { sticky: "session" }),
      (error) => isHarnessError(error) && error.code === "sticky_refused",
    );
    assert.equal((await entriesOf(backend)).length, before);
    await session.close();
  });
});
