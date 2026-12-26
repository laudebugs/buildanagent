// A signed lease beside approval cards, a second decision after an approval, sticky allowances and the denial lockout.
import assert from "node:assert/strict";
import type { SignedCapabilityLease } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline, type LeaseStore, memoryLeaseStore } from "@buildanagent/harness/permissions";
import { type ApprovalCardFunction, createHarness } from "@buildanagent/harness/server";
import {
  type ApprovalsOptions,
  createApprovals,
  openSession,
  type ResolveOptions,
  runTurn,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { base, tool } from "../permissions/helpers.js";
import { leaseOf, leasing, signer, tampered, webOf, ZARA } from "../permissions/web-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

const by = "ada";

/** A step with one `add_to_cart` for each address, with call ids from `c<first>` on. */
const buys = (first: number, ...urls: string[]) => ({
  content: urls.map((url, index) => ({
    type: "tool_call" as const,
    callId: `c${first + index}`,
    name: "add_to_cart",
    input: { web: { urls: [url], method: "POST" } },
  })),
});
const OFF_LEASE = "https://other.example/cart";

interface ShopOptions {
  readonly approvals?: ApprovalsOptions;
  readonly approvalCard?: ApprovalCardFunction;
  /** Called each time the tool runs. */
  readonly onRun?: () => void;
}

/** A session with one tool, and the leases in force, which a test can add to while the session is open. */
async function shop(steps: ConstructorParameters<typeof ScriptedModel>[0], options: ShopOptions = {}) {
  const leases: SignedCapabilityLease[] = [];
  const memory = memoryLeaseStore();
  /** The key of every count a lease was asked for, in order. */
  const countedKeys: string[] = [];
  const store: LeaseStore = {
    ...memory,
    reserveOperation(operation) {
      countedKeys.push(operation.callKey);
      return memory.reserveOperation(operation);
    },
  };
  let runs = 0;
  const definition = tool("add_to_cart", () => {
    runs += 1;
    options.onRun?.();
  });
  const registry = createToolRegistry();
  registry.register({ name: "add_to_cart", source: "builtin", definition });
  const pipeline = createPermissionPipeline(
    { ...base, webAccess: { add_to_cart: webOf }, ...leasing(leases, { store }) },
    registry,
  );
  const model = createModel({ adapter: new ScriptedModel(steps), id: "scripted-model", retries: 0 }) as Model;
  const { approvalCard } = options;
  const harness = createHarness({
    registry,
    model,
    system: "You shop.",
    signer,
    pipeline,
    ...(approvalCard === undefined ? {} : { approvalCard }),
  });
  const { store: sessions, index, lock } = memoryBackend();
  const session = await openSession({ store: sessions, index, lock, key: KEY });
  const approvals = createApprovals(harness, options.approvals);
  return {
    leases,
    countedKeys,
    session,
    approvals,
    runs: () => runs,
    turn: async () => (await runTurn(session, harness, { input: "go on" })).stopReason,
    /** Gives every waiting request the same answer. */
    async answer(decision: "allow" | "deny", resolveOptions: ResolveOptions = {}) {
      const waiting = await approvals.pending(session);
      const answers = waiting.map(({ request }) => ({ requestId: request.id, decision, by }));
      return approvals.resolve(session, answers, resolveOptions);
    },
    /** The rule of each decision on a call, in order. */
    async rulesFor(callId: string) {
      const path = await session.path();
      return path.flatMap((entry) =>
        entry.type === "permission_decision" && entry.callId === callId
          ? [entry.rule?.replace(/^sticky:.*/, "sticky")]
          : [],
      );
    },
  };
}

test("a call a lease covers runs without a card, even when its card can't be built", async () => {
  let cardsBuilt = 0;
  const approvalCard: ApprovalCardFunction = () => {
    cardsBuilt += 1;
    throw new Error("the shop is down");
  };
  const { leases, turn, runs, rulesFor, approvals, session } = await shop([buys(1, ZARA), say("Added.")], {
    approvalCard,
  });
  leases.push(await leaseOf());
  assert.equal(await turn(), "done");
  assert.equal(runs(), 1);
  assert.equal(cardsBuilt, 0);
  assert.deepEqual(await rulesFor("c1"), ["lease:lease-1"]);
  assert.deepEqual(await approvals.pending(session), []);
  await session.close();
});

test("a call that is approved, held for a changed card and approved again takes one count of a lease", async () => {
  const price = { amount: "49.90" };
  const approvalCard: ApprovalCardFunction = () => ({
    action: "buy",
    merchantOrTarget: "Example Shop",
    amount: price.amount,
    currency: "EUR",
  });
  const { leases, countedKeys, turn, answer, runs, rulesFor, approvals, session } = await shop(
    [buys(1, ZARA, ZARA), say("Added."), buys(3, ZARA), say("Added."), buys(4, ZARA), say("Added.")],
    {
      approvalCard,
      onRun: () => {
        price.amount = "59.90";
      },
    },
  );
  assert.equal(await turn(), "awaiting_approval");
  // The lease arrives while both calls wait, so it approves and counts each when the resume decides it again.
  leases.push(await leaseOf({ scope: { maxDailyOps: 3 } }));
  await answer("allow");
  assert.equal(runs(), 1, "the first call changed the second one's card, so the second is held");
  assert.deepEqual(
    (await approvals.pending(session)).map(({ request, card }) => [request.callId, card?.amount]),
    [["c2", "59.90"]],
  );
  await answer("allow");
  assert.equal(runs(), 2);
  const decisions = (await rulesFor("c2")).filter((rule) => rule === "lease:lease-1").length;
  assert.ok(decisions >= 2, "the lease decided the held call more than once");
  assert.equal(countedKeys.length, decisions + 1);
  assert.equal(new Set(countedKeys).size, 2);
  assert.equal(await turn(), "done", "two of the three counts are taken, so the third call runs");
  assert.equal(await turn(), "awaiting_approval", "no count is left for a fourth");
  await session.close();
});

test("a sticky allowance covers a call only when no lease does, and a changed lease beats it", async () => {
  const steps = [1, 2, 3, 4, 5].flatMap((first) => [buys(first, ZARA), say("Added.")]);
  const { leases, countedKeys, turn, answer, runs, rulesFor, session } = await shop(steps);
  leases.push(await leaseOf({ scope: { maxDailyOps: 1 } }));
  assert.equal(await turn(), "done");
  assert.equal(await turn(), "awaiting_approval", "the lease is used up");
  await answer("allow", { sticky: "session" });
  assert.equal(await turn(), "done");
  assert.deepEqual(await rulesFor("c3"), ["no_match", "sticky"]);
  assert.equal(new Set(countedKeys).size, 1, "the sticky allowance takes no count");

  leases.splice(0, 1, await leaseOf({ id: "lease-2", scope: { maxDailyOps: 1 } }));
  assert.equal(await turn(), "done");
  assert.deepEqual(await rulesFor("c4"), ["lease:lease-2"]);
  assert.equal(new Set(countedKeys).size, 2);

  leases.splice(0, 1, tampered(await leaseOf()));
  assert.equal(await turn(), "done");
  assert.deepEqual(await rulesFor("c5"), ["lease:lease-1"]);
  assert.equal(runs(), 4, "the changed lease refused the fifth call");
  await session.close();
});

test("a call a lease covers runs while its tool is locked, and the tool stays locked", async () => {
  const { leases, turn, answer, runs, session } = await shop(
    [buys(1, OFF_LEASE), say("No."), buys(2, ZARA), say("Added."), buys(3, OFF_LEASE)],
    { approvals: { lockoutOwners: ["olive"], maxConsecutiveDenials: 1 } },
  );
  leases.push(await leaseOf());
  assert.equal(await turn(), "awaiting_approval");
  await answer("deny");
  assert.equal(await turn(), "done");
  assert.equal(runs(), 1);
  assert.equal(await turn(), "awaiting_approval");
  const { locked } = await answer("allow");
  assert.deepEqual(
    locked?.map(({ caseId, code }) => [caseId, code]),
    [["add_to_cart", "APPROVAL_DENIAL_FLOOD"]],
  );
  assert.equal(runs(), 1);
  await session.close();
});
