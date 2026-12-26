// Approval cards and answers that cover more than one call: a sticky allowance and a group hold only while the card is
// the one the person saw, and an approval that was refused leaves no allowance behind.
import assert from "node:assert/strict";
import type { ApprovalCardFunction, Harness } from "@buildanagent/harness/server";
import { createApprovals, type ResolveOptions, runTurn } from "@buildanagent/harness/session";
import { describe, test } from "vitest";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import { calls, done, entriesOf, open, reuseSetup } from "../permissions/reuse-helpers.js";
import { BACKENDS } from "./session-helpers.js";

const by = "ada";
const ORDER = { orderId: "o1" };

/** A shop whose price the test can change, and the card function that shows it. */
function shopCards() {
  const shop = { amount: "49.90" };
  const approvalCard: ApprovalCardFunction = () => ({
    action: "refund",
    merchantOrTarget: "Example Shop",
    amount: shop.amount,
    currency: "EUR",
  });
  return { shop, approvalCard };
}

describe.each(BACKENDS)("%s: a sticky allowance for a turn's call", (_name, make) => {
  /** A session paused on `input`, and ways to answer it and to run another turn that makes the call `next`. */
  async function paused(approvalCard: ApprovalCardFunction | undefined, call: ReturnType<typeof calls>, next = call) {
    const backend = make();
    const setup = reuseSetup([call, done(), next, done(), done(), done()]);
    const state = { approvalCard };
    const harness = (): Harness =>
      state.approvalCard === undefined ? setup.harness : { ...setup.harness, approvalCard: state.approvalCard };
    const session = await open(backend);
    await runTurn(session, harness(), { input: "go on" });
    const pending = () => createApprovals(harness()).pending(session);
    const answer = async (decision: "allow" | "deny", options: ResolveOptions = {}) => {
      const [waiting] = await pending();
      const resolution = { requestId: waiting?.request.id as string, decision, by };
      return createApprovals(harness()).resolve(session, [resolution], options);
    };
    /** Runs one more turn and says whether its call had to ask. */
    const asksAgain = async () => (await runTurn(session, harness(), { input: "again" })).stopReason !== "done";
    return { backend, setup, session, state, pending, answer, asksAgain };
  }
  const refund = (first: number) => calls("refund", [ORDER], first);

  test("runs the same call without asking while the card is the same, and stores the card's hash", async () => {
    const { approvalCard, shop } = shopCards();
    const { backend, setup, session, answer, asksAgain, pending } = await paused(approvalCard, refund(1), refund(2));
    const cardHash = (await pending())[0]?.request.cardHash;
    await answer("allow", { sticky: "session" });
    const entry = (await entriesOf(backend)).find((found) => found.type === "approval_resolved");
    assert.ok(cardHash !== undefined && entry?.type === "approval_resolved");
    assert.equal(entry.allowance?.cardHash, cardHash);
    shop.amount = "49.9";
    assert.equal(await asksAgain(), false, "49.9 and 49.90 are one amount");
    assert.deepEqual(setup.runs, ["refund:o1", "refund:o1"]);
    await session.close();
  });

  test("asks again when the card has changed, is gone or appears where the person saw none", async () => {
    const { approvalCard } = shopCards();
    const dearer: ApprovalCardFunction = (call) => ({ ...approvalCard(call), amount: "4999.00" }) as never;
    const none: ApprovalCardFunction = () => undefined;
    const cases: [ApprovalCardFunction | undefined, ApprovalCardFunction | undefined][] = [
      [approvalCard, dearer],
      [approvalCard, none],
      [approvalCard, undefined],
      [none, approvalCard],
      [undefined, approvalCard],
    ];
    for (const [first, then] of cases) {
      const { setup, session, state, answer, asksAgain } = await paused(first, refund(1), refund(2));
      await answer("allow", { sticky: "session" });
      state.approvalCard = then;
      assert.equal(await asksAgain(), true);
      assert.deepEqual(setup.runs, ["refund:o1"]);
      await session.close();
    }
  });

  test("denies the call when the card can't be built", async () => {
    const { approvalCard } = shopCards();
    const { setup, session, state, answer, pending, asksAgain } = await paused(approvalCard, refund(1), refund(2));
    await answer("allow", { sticky: "session" });
    state.approvalCard = () => {
      throw new Error("the shop is down");
    };
    assert.equal(await asksAgain(), false);
    assert.deepEqual(await pending(), []);
    assert.deepEqual(setup.runs, ["refund:o1"]);
    await session.close();
  });

  /**
   * A session whose two sticky allowances, for a refund and for a command, cover the turn that follows: the command, then
   * the refund. `cardAfter` gives the refund's amount once that turn's command has run.
   */
  async function coveredStep(cardAfter: () => string) {
    const setPrice = { command: "set-price o1" };
    const first = { content: [...refund(1).content, ...calls("bash", [setPrice], 2).content] };
    const next = { content: [...calls("bash", [setPrice], 3).content, ...refund(4).content] };
    const setup = reuseSetup([first, done(), next, done(), done()]);
    const approvalCard: ApprovalCardFunction = ({ tool }) => {
      if (tool === "bash") return undefined;
      const amount = setup.runs.length < 3 ? "49.90" : cardAfter();
      return { action: "refund", merchantOrTarget: "Example Shop", amount, currency: "EUR" };
    };
    const harness: Harness = { ...setup.harness, approvalCard };
    const backend = make();
    const session = await open(backend);
    const approvals = createApprovals(harness);
    const allowAll = async (options: ResolveOptions = {}) => {
      const waiting = await approvals.pending(session);
      const allows = waiting.map(({ request }) => ({ requestId: request.id, decision: "allow" as const, by }));
      return approvals.resolve(session, allows, options);
    };
    await runTurn(session, harness, { input: "go on" });
    await allowAll({ sticky: "session" });
    assert.deepEqual(setup.runs.splice(0, 2, "", ""), ["refund:o1", "bash:set-price o1"]);
    const result = await runTurn(session, harness, { input: "again" });
    /** What ran since the covered turn began. */
    const runs = () => setup.runs.slice(2);
    return { backend, session, approvals, allowAll, result, runs };
  }

  test("asks with the new card when an earlier call of the same step changed it, and keeps that call's result", async () => {
    const { backend, runs, session, approvals, allowAll, result } = await coveredStep(() => "4999.00");
    assert.equal(result.stopReason, "awaiting_approval");
    assert.deepEqual(runs(), ["bash:set-price o1"]);
    const pending = await approvals.pending(session);
    assert.deepEqual(
      pending.map(({ request, card }) => [request.callId, request.policyVersion, card?.amount]),
      [["c4", "p1", "4999.00"]],
    );
    const log = await entriesOf(backend);
    const results = log.flatMap((entry) => (entry.type === "tool_result" ? [entry.callId] : []));
    assert.ok(results.includes("c3") && !results.includes("c4"));
    const about = log.flatMap((entry) => {
      if (entry.type === "permission_decision" && entry.callId === "c4") return [entry.decision];
      return entry.type === "approval_requested" && entry.request.callId === "c4" ? ["requested"] : [];
    });
    assert.deepEqual(about, ["ask", "allow", "requested"], "the allowance's entry stays, and the request follows it");
    await allowAll();
    assert.deepEqual(runs(), ["bash:set-price o1", "refund:o1"]);
    await session.close();
  });

  test("runs every covered call of a step whose cards stay the same", async () => {
    const { runs, session, result } = await coveredStep(() => "49.90");
    assert.equal(result.stopReason, "done");
    assert.deepEqual(runs(), ["bash:set-price o1", "refund:o1"]);
    await session.close();
  });

  test("denies a covered call whose card can't be built once an earlier call of the step has run", async () => {
    const { backend, runs, session, approvals, result } = await coveredStep(() => {
      throw new Error("the shop is down");
    });
    assert.equal(result.stopReason, "done");
    assert.deepEqual(runs(), ["bash:set-price o1"]);
    assert.deepEqual(await approvals.pending(session), []);
    const denied = (await entriesOf(backend)).find((entry) => entry.type === "tool_result" && entry.callId === "c4");
    assert.match(JSON.stringify(denied), /approval card could not be built. Nobody was asked/);
    await session.close();
  });

  test("a command prefix covers another command only while its card is the same", async () => {
    const card = { value: "deploy staging" };
    const approvalCard: ApprovalCardFunction = () => ({ action: "deploy", merchantOrTarget: card.value });
    for (const [target, asks] of [
      ["deploy staging", false],
      ["deploy production", true],
    ] as const) {
      card.value = "deploy staging";
      const first = calls("bash", [{ command: "deploy web" }]);
      const next = calls("bash", [{ command: "deploy api" }], 2);
      const { session, answer, asksAgain } = await paused(approvalCard, first, next);
      await answer("allow", { sticky: "session", commandPrefix: ["deploy"] });
      card.value = target;
      assert.equal(await asksAgain(), asks, target);
      await session.close();
    }
  });

  test("is not given by an approval that was refused because the card had changed", async () => {
    const { approvalCard, shop } = shopCards();
    const { setup, session, answer, pending, asksAgain } = await paused(approvalCard, refund(1), refund(2));
    shop.amount = "4999.00";
    await answer("allow", { sticky: "session" });
    assert.equal((await pending())[0]?.card?.amount, "4999.00");
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o1"]);
    // The person's second answer covered one call, and the refused one covers nothing, at either price.
    shop.amount = "49.90";
    assert.equal(await asksAgain(), true);
    assert.deepEqual(setup.runs, ["refund:o1"]);
    await session.close();
  });

  test("is not given by an approval refused for another caller, although the right caller then runs the call", async () => {
    const backend = make();
    const { harness, runs } = reuseSetup([refund(1), done(), refund(2), done()]);
    const session = await open(backend);
    await runTurn(session, harness, { input: "go on", hostContext: { user: "ada" } });
    const approvals = createApprovals(harness);
    const requestId = (await approvals.pending(session))[0]?.request.id as string;
    const allow = [{ requestId, decision: "allow" as const, by }];
    await approvals.resolve(session, allow, { hostContext: { user: "eve" }, sticky: "session" });
    assert.deepEqual(runs, []);
    await approvals.resolve(session, allow, { hostContext: { user: "ada" } });
    assert.deepEqual(runs, ["refund:o1"]);
    const again = await runTurn(session, harness, { input: "again", hostContext: { user: "ada" } });
    assert.equal(again.stopReason, "awaiting_approval");
    await session.close();
  });

  test("is not given by an approval whose card changed, for a tool the model is sent only by name", async () => {
    const { approvalCard, shop } = shopCards();
    const setup = reuseSetup([refund(1), refund(2), done()], { refundExposure: "deferred" });
    const harness: Harness = {
      ...setup.harness,
      approvalCard,
      interceptors: { beforeModelCall: () => ({ activeTools: ["refund"] }) },
    };
    const session = await open(make());
    await runTurn(session, harness, { input: "go on" });
    const approvals = createApprovals(harness);
    const allowWaiting = async (options: ResolveOptions = {}) => {
      const requestId = (await approvals.pending(session))[0]?.request.id as string;
      return approvals.resolve(session, [{ requestId, decision: "allow", by }], options);
    };
    shop.amount = "4999.00";
    await allowWaiting({ sticky: "session" });
    assert.deepEqual(
      (await approvals.pending(session)).map(({ request, card }) => [request.callId, card?.amount]),
      [["c1", "4999.00"]],
    );
    assert.deepEqual(setup.runs, []);
    shop.amount = "49.90";
    await allowWaiting();
    assert.equal((await approvals.pending(session))[0]?.request.callId, "c1", "the card changed back, so it asks");
    await allowWaiting();
    assert.deepEqual(setup.runs, ["refund:o1"]);
    assert.equal((await approvals.pending(session))[0]?.request.callId, "c2", "the refused answer covers nothing");
    await session.close();
  });
});

describe.each(BACKENDS)("%s: a sticky allowance for a code call", (_name, make) => {
  test("runs the call again while the card is the same, asks when it differs and denies when it can't be built", async () => {
    const { approvalCard, shop } = shopCards();
    const { harness: plain, runs } = await codeCallHarness();
    const harness: Harness = { ...plain, approvalCard };
    const session = await open(make());
    const refund = (on: Harness = harness) => on.invokeTool(session, { tool: "refund", input: ORDER });
    const asked = await refund();
    assert.ok(asked.status === "awaiting_approval");
    const allow = [{ requestId: asked.pending.id, decision: "allow" as const, by }];
    await createApprovals(harness).resolve(session, allow, { sticky: "session" });
    assert.equal((await refund()).status, "done");
    shop.amount = "4999.00";
    assert.equal((await refund()).status, "awaiting_approval");
    assert.equal((await refund(plain)).status, "awaiting_approval", "no card function, so no card to compare");
    const broken: Harness = {
      ...plain,
      approvalCard: () => {
        throw new Error("the shop is down");
      },
    };
    assert.equal((await refund(broken)).status, "denied");
    assert.equal(runs.length, 2);
    await session.close();
  });
});

describe.each(BACKENDS)("%s: a group", (_name, make) => {
  test("is the requests of the same call with the same card", async () => {
    const amounts = ["49.90", "4999.00", "49.9"];
    let built = 0;
    const approvalCard: ApprovalCardFunction = ({ input }) => {
      assert.deepEqual(input, ORDER);
      const amount = amounts[built % amounts.length] as string;
      built += 1;
      return { action: "refund", merchantOrTarget: "Example Shop", amount, currency: "EUR" };
    };
    const setup = reuseSetup([calls("refund", [ORDER, ORDER, ORDER]), done()]);
    const harness: Harness = { ...setup.harness, approvalCard };
    const session = await open(make());
    await runTurn(session, harness, { input: "go on" });
    const approvals = createApprovals(harness);
    const waiting = await approvals.pending(session);
    const [cheap, dear, alsoCheap] = waiting.map(({ request }) => request.id) as [string, string, string];
    const deny = (requestId: string) => ({ requestId, decision: "deny" as const, by });
    await assert.rejects(approvals.resolve(session, [deny(cheap), deny(dear)], { group: "named" }));
    await approvals.resolve(session, [deny(cheap)], { group: true });
    const left = (await approvals.pending(session)).map(({ request }) => request.id);
    assert.deepEqual(left, [dear], `${alsoCheap} went with ${cheap}`);
    await session.close();
  });
});

describe.each(BACKENDS)("%s: two approvals in one answer", (_name, make) => {
  test("each card is checked just before its own call, so the first call's effect on the second is seen", async () => {
    const { approvalCard: refundCard, shop } = shopCards();
    const approvalCard: ApprovalCardFunction = (call) => (call.tool === "refund" ? refundCard(call) : undefined);
    const setPrice = { type: "tool_call" as const, callId: "c1", name: "bash", input: { command: "set-price" } };
    const refund = { type: "tool_call" as const, callId: "c2", name: "refund", input: ORDER };
    const setup = reuseSetup([{ content: [setPrice, refund] }, done()]);
    const harness: Harness = {
      ...setup.harness,
      approvalCard: (call) => {
        // The price rises once the first command has run.
        if (setup.runs.length > 0) shop.amount = "4999.00";
        return approvalCard(call);
      },
    };
    const backend = make();
    const session = await open(backend);
    await runTurn(session, harness, { input: "go on" });
    const approvals = createApprovals(harness);
    const answers = (await approvals.pending(session)).map(({ request }) => ({
      requestId: request.id,
      decision: "allow" as const,
      by,
    }));
    await approvals.resolve(session, answers);
    assert.deepEqual(setup.runs, ["bash:set-price"]);
    const left = await approvals.pending(session);
    assert.deepEqual(
      left.map(({ card }) => card?.amount),
      ["4999.00"],
    );
    const results = (await entriesOf(backend)).filter((entry) => entry.type === "tool_result");
    assert.deepEqual(
      results.map((entry) => entry.callId),
      ["c1"],
      "the call that ran keeps its result",
    );
    await session.close();
  });
});
