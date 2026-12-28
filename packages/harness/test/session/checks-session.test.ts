/** Whole turns in which a real check, in its own Node process, judges a purchase beside a lease and a person. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import type { SignedCapabilityLease } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { createChecks, createPermissionPipeline } from "@buildanagent/harness/permissions";
import { createCheckRunner } from "@buildanagent/harness/permissions/node";
import { createHarness } from "@buildanagent/harness/server";
import { createApprovals, openSession, type ResolveOptions, runTurn } from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { blockingApprovals, type Interceptors } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { test, vi } from "vitest";
import { base, tool } from "../permissions/helpers.js";
import { leaseOf, leasing, signer, webOf, ZARA } from "../permissions/web-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

// Each decision starts several processes, which takes long on a busy computer.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const CHECK_FILE = fileURLToPath(new URL("../permissions/fixtures/checks/no-fake-sale-30d/check.mjs", import.meta.url));

/** What the check judges by. The banner is what it quotes when it says `NO`. */
type Prices = { salePrice: number; lowestIn30Days?: number; banner: string };
const REAL_SALE: Prices = { salePrice: 40, lowestIn30Days: 40, banner: "Now 40" };
const FAKE_SALE: Prices = { salePrice: 60, lowestIn30Days: 40, banner: "Now 60" };
const NO_HISTORY: Prices = { salePrice: 60, banner: "Now 60" };

/** A step that buys as `callId`, after it reads a page when `readsFirst` is set. */
const buys = (callId: string, readsFirst = false) => ({
  content: [
    ...(readsFirst ? [{ type: "tool_call" as const, callId: `${callId}-read`, name: "read", input: {} }] : []),
    {
      type: "tool_call" as const,
      callId,
      name: "add_to_cart",
      input: { web: { urls: [ZARA], method: "POST" } },
    },
  ],
});

/** A session that shops with one check. `shop.prices` may change between and during turns. */
async function openShop(
  steps: ConstructorParameters<typeof ScriptedModel>[0],
  start: Prices,
  { onRead, interceptors }: { onRead?: () => void; interceptors?: Interceptors } = {},
) {
  const shop = { prices: start, runs: 0 };
  const leases: SignedCapabilityLease[] = [];
  const registry = createToolRegistry();
  const cart = tool("add_to_cart", () => {
    shop.runs += 1;
  });
  registry.register({ name: "add_to_cart", source: "builtin", definition: cart });
  registry.register({ name: "read", source: "builtin", definition: tool("read", onRead) });
  const { hook, checkVerdicts } = await createChecks({
    // Long enough that a busy computer never turns a verdict into a timeout.
    checks: [{ id: "sale-price", file: CHECK_FILE, tools: ["add_to_cart"], timeoutMs: 30_000 }],
    createRunner: createCheckRunner,
    evidence: () => shop.prices,
    registry,
  });
  const pipeline = createPermissionPipeline(
    {
      ...base,
      allow: [{ tool: "read" }],
      webAccess: { add_to_cart: webOf },
      hooks: [hook],
      ...leasing(leases, { checkVerdicts }),
    },
    registry,
  );
  const model = createModel({ adapter: new ScriptedModel(steps), id: "scripted-model", retries: 0 }) as Model;
  const harness = createHarness({
    registry,
    model,
    system: "You shop.",
    signer,
    pipeline,
    ...(interceptors === undefined ? {} : { interceptors }),
  });
  const { store, index, lock } = memoryBackend();
  const session = await openSession({ store, index, lock, key: KEY });
  const approvals = createApprovals(harness);
  return Object.assign(shop, {
    leases,
    session,
    turn: async () => (await runTurn(session, harness, { input: "go on" })).stopReason,
    /** The reasons that the waiting requests show a person. */
    questions: async () => (await approvals.pending(session)).map(({ request }) => request.reason),
    async allowAll(options: ResolveOptions = {}) {
      const waiting = await approvals.pending(session);
      const answers = waiting.map(({ request }) => ({
        requestId: request.id,
        decision: "allow" as const,
        by: "ada",
      }));
      return approvals.resolve(session, answers, options);
    },
    /** The rule of each decision on a call, in order. */
    async rulesFor(callId: string) {
      return (await session.path()).flatMap((entry) =>
        entry.type === "permission_decision" && entry.callId === callId
          ? [entry.rule?.replace(/^sticky:.*/, "sticky")]
          : [],
      );
    },
  });
}

const leaseWithCheck = () => leaseOf({ scope: { requireCheckPass: ["sale-price"] } });

test("a lease buys on its own while its check says YES", async () => {
  const shop = await openShop([buys("c1"), say("Added.")], REAL_SALE);
  shop.leases.push(await leaseWithCheck());
  assert.equal(await shop.turn(), "done");
  assert.equal(shop.runs, 1);
  assert.deepEqual(await shop.rulesFor("c1"), ["lease:lease-1", "lease:lease-1"]);
  await shop.session.close();
});

test("a check's NO stops the purchase that a lease covers, and asks nobody", async () => {
  const shop = await openShop([buys("c1"), say("It isn't a real sale.")], FAKE_SALE);
  shop.leases.push(await leaseWithCheck());
  assert.equal(await shop.turn(), "done");
  assert.equal(shop.runs, 0);
  assert.deepEqual(await shop.questions(), []);
  assert.deepEqual(await shop.rulesFor("c1"), ["check:sale-price"]);
  await shop.session.close();
});

test("a price that an earlier call of the step raised is caught right before the purchase", async () => {
  const shop = await openShop([buys("c1", true), say("The price went up.")], REAL_SALE, {
    onRead: () => {
      shop.prices = FAKE_SALE;
    },
  });
  shop.leases.push(await leaseWithCheck());
  assert.equal(await shop.turn(), "done");
  assert.equal(shop.runs, 0);
  assert.deepEqual(await shop.rulesFor("c1"), ["lease:lease-1", "check:sale-price"]);
  await shop.session.close();
});

test("a person decides what the check can't, and the check still can't when the purchase runs", async () => {
  const shop = await openShop([buys("c1"), say("Added.")], NO_HISTORY);
  shop.leases.push(await leaseWithCheck());
  assert.equal(await shop.turn(), "awaiting_approval");
  assert.equal(shop.runs, 0);
  assert.deepEqual(await shop.questions(), ["The check sale-price can't decide: The item has no price history."]);
  await shop.allowAll();
  assert.equal(shop.runs, 1);
  assert.deepEqual(await shop.rulesFor("c1"), ["check:sale-price", "check:sale-price"]);
  await shop.session.close();
});

test("a person's yes to a question of another rule also covers a check that can't decide on the resume", async () => {
  const shop = await openShop([buys("c1"), say("Added.")], REAL_SALE);
  assert.equal(await shop.turn(), "awaiting_approval");
  assert.deepEqual(await shop.rulesFor("c1"), ["no_match"], "the check said YES, so another rule asked");
  shop.prices = NO_HISTORY;
  await shop.allowAll();
  assert.equal(shop.runs, 1);
  assert.deepEqual(await shop.rulesFor("c1"), ["no_match", "check:sale-price"]);
  await shop.session.close();
});

test("a NO after a person approved refuses the purchase", async () => {
  const shop = await openShop([buys("c1"), say("It isn't a real sale.")], NO_HISTORY);
  assert.equal(await shop.turn(), "awaiting_approval");
  shop.prices = FAKE_SALE;
  await shop.allowAll();
  assert.equal(shop.runs, 0);
  await shop.session.close();
});

test("an answer for the session covers the check's next question on the same purchase, but not its NO", async () => {
  const steps = [buys("c1"), say("Added."), buys("c2"), say("Added."), buys("c3"), say("It isn't a real sale.")];
  const shop = await openShop(steps, NO_HISTORY);
  assert.equal(await shop.turn(), "awaiting_approval");
  await shop.allowAll({ sticky: "session" });
  assert.equal(await shop.turn(), "done", "nobody is asked again");
  assert.equal(shop.runs, 2);
  assert.deepEqual(await shop.rulesFor("c2"), ["check:sale-price", "sticky"]);
  shop.prices = FAKE_SALE;
  assert.equal(await shop.turn(), "done");
  assert.equal(shop.runs, 2);
  assert.deepEqual(await shop.rulesFor("c3"), ["check:sale-price"]);
  await shop.session.close();
});

test("under blockingApprovals(), a NO after the person's yes refuses the purchase", async () => {
  const shop = await openShop([buys("c1"), say("It isn't a real sale.")], NO_HISTORY, {
    interceptors: blockingApprovals(async (request) => {
      shop.prices = FAKE_SALE;
      return { requestId: request.id, decision: "allow", by: "ada" };
    }),
  });
  assert.equal(await shop.turn(), "done");
  assert.equal(shop.runs, 0);
  assert.deepEqual(await shop.rulesFor("c1"), ["check:sale-price", "check:sale-price"]);
  await shop.session.close();
});

test("under blockingApprovals(), the person's yes counts when the check still can't decide", async () => {
  let questions = 0;
  const shop = await openShop([buys("c1"), say("Added.")], NO_HISTORY, {
    interceptors: blockingApprovals(async (request) => {
      questions += 1;
      return { requestId: request.id, decision: "allow", by: "ada" };
    }),
  });
  assert.equal(await shop.turn(), "done");
  assert.equal(questions, 1);
  assert.equal(shop.runs, 1);
  assert.deepEqual(await shop.rulesFor("c1"), ["check:sale-price", "check:sale-price"]);
  await shop.session.close();
});
