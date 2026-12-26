// Approval cards: the app names the fields, the harness signs the card with each request it writes, for a turn's call
// and for a code call, and an approval runs the call only while the card built again is the one the person saw.
import assert from "node:assert/strict";
import { assertCardMatchesSource } from "@buildanagent/agent-safety";
import { isHarnessError } from "@buildanagent/harness";
import type { ApprovalCardFunction, CardCall, Harness } from "@buildanagent/harness/server";
import { createApprovals, purgeSession, quorumOf, runTurn } from "@buildanagent/harness/session";
import { describe, test } from "vitest";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import { calls, done, entriesOf, open, reuseSetup } from "../permissions/reuse-helpers.js";
import { BACKENDS, KEY } from "./session-helpers.js";

const by = "ada";

/** A card function for refunds whose price the test can change between the request and the answer. */
function refundCards() {
  const shop = { amount: "49.90" };
  const seen: CardCall[] = [];
  const approvalCard: ApprovalCardFunction = (call) => {
    seen.push(call);
    const { orderId } = call.input as { orderId: string };
    return { action: "refund", merchantOrTarget: `order ${orderId}`, amount: shop.amount, currency: "EUR" };
  };
  return { shop, seen, approvalCard };
}

const CARD = { action: "refund", merchantOrTarget: "order o1", amount: "49.90", currency: "EUR" };
const isRefused = (error: unknown) =>
  isHarnessError(error) && error.code === "approval_refused" && error.message.includes("card_mismatch");

describe.each(BACKENDS)("%s: a turn's request", (_name, make) => {
  /** A session paused on one refund, asked for by a harness with `approvalCard`, and a way to answer it. */
  async function paused(approvalCard?: ApprovalCardFunction, hostContext?: unknown) {
    const backend = make();
    const setup = reuseSetup([calls("refund", [{ orderId: "o1" }]), done(), done()]);
    const harnessWith = (cards: ApprovalCardFunction | undefined): Harness =>
      cards === undefined ? setup.harness : { ...setup.harness, approvalCard: cards };
    const context = hostContext === undefined ? {} : { hostContext };
    const session = await open(backend);
    await runTurn(session, harnessWith(approvalCard), { input: "go on", ...context });
    const answer = async (decision: "allow" | "deny", cards = approvalCard) => {
      const approvals = createApprovals(harnessWith(cards));
      const [waiting] = await approvals.pending(session);
      return approvals.resolve(session, [{ requestId: waiting?.request.id as string, decision, by }], context);
    };
    const pending = () => createApprovals(setup.harness).pending(session);
    return { backend, setup, session, answer, pending };
  }

  test("the entry and pending() hold the card, whose hash the request signs", async () => {
    const { approvalCard, seen } = refundCards();
    const { backend, session, pending } = await paused(approvalCard, { user: "ada" });
    const [waiting] = await pending();
    assert.deepEqual(waiting?.card, CARD);
    assert.match(waiting?.request.cardHash ?? "", /^[0-9a-f]{64}$/);
    const entry = (await entriesOf(backend)).find((found) => found.type === "approval_requested");
    assert.ok(entry?.type === "approval_requested");
    assert.deepEqual(entry.card, CARD);
    assert.deepEqual(seen, [{ tool: "refund", input: { orderId: "o1" }, hostContext: { user: "ada" } }]);
    await session.close();
  });

  test("the function gets a copy of the input, so it can't change what runs", async () => {
    const { setup, session, answer, pending } = await paused((call) => {
      const input = call.input as { orderId: string };
      input.orderId = "changed";
      return { action: "refund", merchantOrTarget: "order o1" };
    });
    assert.deepEqual((await pending())[0]?.input, { orderId: "o1" });
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o1"]);
    await session.close();
  });

  test("a function that throws denies the call: nobody is asked and the error stays out of the model's text", async () => {
    const { backend, setup, session, pending } = await paused(() => {
      throw new Error("shop token sk-123 expired");
    });
    assert.deepEqual(await pending(), []);
    assert.deepEqual(setup.runs, []);
    const entries = await entriesOf(backend);
    assert.ok(!entries.some((entry) => entry.type === "approval_requested"));
    const result = entries.find((entry) => entry.type === "tool_result");
    assert.ok(result?.type === "tool_result");
    assert.match(JSON.stringify(result.content), /its approval card could not be built/);
    assert.ok(!JSON.stringify(result).includes("sk-123"));
    await session.close();
  });

  test("a card that drops the shop's warning denies the call, and nobody is asked", async () => {
    const source = { amount: "49.90", currency: "EUR", warnings: ["Final Sale"] };
    const { backend, setup, session, pending } = await paused(() => {
      assertCardMatchesSource(CARD, source);
      return CARD;
    });
    assert.deepEqual(await pending(), []);
    assert.deepEqual(setup.runs, []);
    const result = (await entriesOf(backend)).find((entry) => entry.type === "tool_result");
    assert.ok(result?.type === "tool_result");
    assert.match(JSON.stringify(result.content), /its approval card could not be built/);
    assert.ok(!JSON.stringify(result.content).includes("Final Sale"), "the model never reads the page's text");
    await session.close();
  });

  test("the entry and pending() hold the card's warnings, and one added later asks again", async () => {
    const shop = { warnings: ["Final Sale"] };
    const { backend, setup, session, answer, pending } = await paused(() => ({ ...CARD, ...shop }));
    assert.deepEqual((await pending())[0]?.card?.warnings, ["Final Sale"]);
    const entry = (await entriesOf(backend)).find((found) => found.type === "approval_requested");
    assert.ok(entry?.type === "approval_requested");
    assert.deepEqual(entry.card?.warnings, ["Final Sale"]);
    shop.warnings = ["Final Sale", "Ships in March"];
    await answer("allow");
    assert.deepEqual(setup.runs, []);
    assert.deepEqual((await pending())[0]?.card?.warnings, ["Final Sale", "Ships in March"]);
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o1"]);
    await session.close();
  });

  test("fields that fail the card's checks deny the call too", async () => {
    const { setup, session, pending } = await paused(() => ({ action: "refund", merchantOrTarget: "shop\u202E" }));
    assert.deepEqual(await pending(), []);
    assert.deepEqual(setup.runs, []);
    await session.close();
  });

  test("a function that returns nothing asks without a card, and the approval runs the call", async () => {
    const { setup, session, answer, pending } = await paused(() => undefined);
    const [waiting] = await pending();
    assert.ok(waiting !== undefined && !("card" in waiting) && !("cardHash" in waiting.request));
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o1"]);
    await session.close();
  });

  test("a request signed with a card is refused when the function now returns nothing", async () => {
    const { setup, session, answer } = await paused(refundCards().approvalCard);
    await answer("allow", () => undefined);
    assert.deepEqual(setup.runs, []);
    await session.close();
  });

  test("without a card function, neither the entry nor the request changes", async () => {
    const { backend, setup, session, answer, pending } = await paused();
    const [waiting] = await pending();
    assert.ok(!("card" in (waiting ?? {})) && !("cardHash" in (waiting?.request ?? {})));
    assert.ok((await entriesOf(backend)).every((entry) => !("card" in entry)));
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o1"]);
    await session.close();
  });

  test("an approval runs the call while the card is the same", async () => {
    const { approvalCard, shop } = refundCards();
    const { setup, session, answer } = await paused(approvalCard);
    shop.amount = "49.9";
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o1"], "49.9 and 49.90 are one amount");
    await session.close();
  });

  test("an approval is refused once the card has changed, and the call asks again with the new card", async () => {
    const { approvalCard, shop } = refundCards();
    const { setup, session, answer, pending } = await paused(approvalCard);
    const [first] = await pending();
    shop.amount = "499.90";
    const result = await answer("allow");
    assert.ok("stopReason" in result && result.stopReason === "awaiting_approval");
    assert.deepEqual(setup.runs, []);
    const [again] = await pending();
    assert.notEqual(again?.request.id, first?.request.id);
    assert.equal(again?.card?.amount, "499.90");
    await answer("allow");
    assert.deepEqual(setup.runs, ["refund:o1"]);
    await session.close();
  });

  test("an approval signed without a card is refused by a harness that builds them, and the other way round", async () => {
    const { approvalCard } = refundCards();
    const unbound = await paused();
    await unbound.answer("allow", approvalCard);
    assert.deepEqual(unbound.setup.runs, []);
    await unbound.session.close();
    const bound = await paused(approvalCard);
    const plain = createApprovals(bound.setup.harness);
    const [waiting] = await plain.pending(bound.session);
    await plain.resolve(bound.session, [{ requestId: waiting?.request.id as string, decision: "allow", by }]);
    assert.deepEqual(bound.setup.runs, []);
    await bound.session.close();
  });

  test("a stored card with a field this version doesn't know loads, but approving its request runs nothing", async () => {
    const { approvalCard } = refundCards();
    const { setup, session, pending } = await paused(approvalCard);
    const path = session.path.bind(session);
    // Stands for a log that a later version wrote.
    session.path = async () =>
      (await path()).map((entry) =>
        entry.type === "approval_requested" ? { ...entry, card: { ...CARD, addedLater: "x" } as typeof CARD } : entry,
      );
    const [waiting] = await pending();
    const answer = { requestId: waiting?.request.id as string, decision: "allow", by } as const;
    const result = await createApprovals({ ...setup.harness, approvalCard }).resolve(session, [answer]);
    assert.ok("stopReason" in result && result.stopReason === "awaiting_approval", "the call asks again");
    assert.deepEqual(setup.runs, []);
    await session.close();
  });

  test("a denial stands although the card has changed", async () => {
    const { approvalCard, shop } = refundCards();
    const { session, answer, pending } = await paused(approvalCard);
    shop.amount = "499.90";
    const result = await answer("deny");
    assert.ok("stopReason" in result && result.stopReason === "done");
    assert.deepEqual(await pending(), []);
    await session.close();
  });
});

describe.each(BACKENDS)("%s: a code call's request", (_name, make) => {
  async function paused(approvalCard?: ApprovalCardFunction) {
    const backend = make();
    const { harness: plain, runs } = await codeCallHarness();
    const harness: Harness = approvalCard === undefined ? plain : { ...plain, approvalCard };
    const session = await open(backend);
    const asked = await harness.invokeTool(session, { tool: "refund", input: { orderId: "o1" } });
    assert.ok(asked.status === "awaiting_approval");
    const requestId = asked.pending.id;
    return { backend, harness, plain, runs, session, requestId, callId: asked.callId };
  }

  test("an approval runs the call while the card is the same, and the entry holds the card", async () => {
    const { approvalCard } = refundCards();
    const { harness, runs, session, requestId } = await paused(approvalCard);
    const approvals = createApprovals(harness);
    const [waiting] = await approvals.pending(session);
    assert.deepEqual(waiting?.card, CARD);
    assert.ok(!("call" in (waiting ?? {})));
    const result = await approvals.resolve(session, [{ requestId, decision: "allow", by }]);
    assert.ok("status" in result && result.status === "done");
    assert.equal(runs.length, 1);
    await session.close();
  });

  test("a card that can't be built denies the call, and only the log holds the error", async () => {
    const backend = make();
    const { harness: plain, runs } = await codeCallHarness();
    const session = await open(backend);
    const approvalCard = () => {
      throw new Error("shop token sk-123 expired");
    };
    const denied = await { ...plain, approvalCard }.invokeTool(session, { tool: "refund", input: { orderId: "o1" } });
    assert.ok(denied.status === "denied");
    assert.equal(denied.reason, "The call was denied, because its approval card could not be built. Nobody was asked.");
    assert.deepEqual(await createApprovals(plain).pending(session), []);
    assert.deepEqual(runs, []);
    const result = (await entriesOf(backend)).find((entry) => entry.type === "tool_result");
    assert.ok(result?.type === "tool_result");
    assert.deepEqual(result.details, { error: "shop token sk-123 expired" });
    assert.ok(!JSON.stringify(result.content).includes("sk-123"));
    await session.close();
  });

  test("a function that returns nothing asks without a card, and a card signed earlier can't then be dropped", async () => {
    const without = await paused(() => undefined);
    const allow = (requestId: string) => [{ requestId, decision: "allow" as const, by }];
    const ran = await createApprovals(without.harness).resolve(without.session, allow(without.requestId));
    assert.ok("status" in ran && ran.status === "done");
    await without.session.close();
    const { plain, runs, session, requestId } = await paused(refundCards().approvalCard);
    const now: Harness = { ...plain, approvalCard: () => undefined };
    await assert.rejects(createApprovals(now).resolve(session, allow(requestId)), isRefused);
    assert.deepEqual(runs, []);
    await session.close();
  });

  test("an approval is refused with nothing written once the card changed, and a denial still stands", async () => {
    const { approvalCard, shop } = refundCards();
    const { backend, harness, plain, runs, session, requestId } = await paused(approvalCard);
    const allow = [{ requestId, decision: "allow" as const, by }];
    const before = (await entriesOf(backend)).length;
    shop.amount = "499.90";
    await assert.rejects(createApprovals(harness).resolve(session, allow), isRefused);
    await assert.rejects(createApprovals(plain).resolve(session, allow), isRefused, "no function to build the card");
    const broken: Harness = {
      ...plain,
      approvalCard: () => {
        throw new Error("the shop is down");
      },
    };
    await assert.rejects(createApprovals(broken).resolve(session, allow), isRefused);
    assert.equal((await entriesOf(backend)).length, before);
    assert.deepEqual(runs, []);
    const denied = await createApprovals(harness).resolve(session, [{ requestId, decision: "deny", by }]);
    assert.ok("status" in denied && denied.status === "denied");
    await session.close();
  });

  test("an approval signed without a card is refused by a harness that builds them", async () => {
    const { plain, runs, session, requestId } = await paused();
    const harness: Harness = { ...plain, approvalCard: refundCards().approvalCard };
    await assert.rejects(createApprovals(harness).resolve(session, [{ requestId, decision: "allow", by }]), isRefused);
    assert.deepEqual(runs, []);
    await session.close();
  });

  test("the card is checked when the answer that completes a quorum lets the call run", async () => {
    const { approvalCard, shop } = refundCards();
    const { harness, runs, session, requestId } = await paused(approvalCard);
    const approvals = createApprovals(harness, { quorum: quorumOf(2) });
    await approvals.resolve(session, [{ requestId, decision: "allow", by: "ada" }]);
    shop.amount = "499.90";
    await assert.rejects(approvals.resolve(session, [{ requestId, decision: "allow", by: "olive" }]), isRefused);
    assert.deepEqual(runs, []);
    await session.close();
  });

  test("a stored card that was changed is refused", async () => {
    const { approvalCard } = refundCards();
    const { harness, runs, session, requestId } = await paused(approvalCard);
    const path = await session.path();
    const forged = {
      ...session,
      key: session.key,
      path: async () =>
        path.map((entry) =>
          entry.type === "approval_requested" ? { ...entry, card: { ...CARD, amount: "4.90" } } : entry,
        ),
    } as typeof session;
    await assert.rejects(createApprovals(harness).resolve(forged, [{ requestId, decision: "allow", by }]), isRefused);
    assert.deepEqual(runs, []);
    await session.close();
  });

  test("a purge takes the card out of the log with the input", async () => {
    const { approvalCard } = refundCards();
    const { backend, session, callId } = await paused(approvalCard);
    await session.close();
    const marks = [{ runId: callId, callId, tool: "refund" }];
    assert.ok((await purgeSession({ ...backend, key: KEY, marks })).purged);
    assert.ok(!JSON.stringify(await entriesOf(backend)).includes("order o1"));
  });
});
