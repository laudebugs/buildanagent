// Runs the shopping-lease and shopping-checks examples: the lease answers for cheap items on the shop's host, up to its daily limit, and
// every other call keeps the decision the rules give it. The check runs in real Node processes.
import assert from "node:assert/strict";
import { type Checks, memoryLeaseStore } from "@buildanagent/harness/permissions";
import { testSigner } from "@buildanagent/sdk/testing";
import { beforeAll, test, vi } from "vitest";
import { saleChecks, shopTools } from "../../examples/shopping-checks.js";
import { shoppingPipeline, signCartLease } from "../../examples/shopping-lease.js";
import { call, input } from "../permissions/helpers.js";

// Each decision on the cart starts several processes, which takes long on a busy computer.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const registry = shopTools();
let checks: Checks;
beforeAll(async () => {
  checks = await saleChecks(registry);
});

const clock = () => new Date("2026-12-24T10:00:00.000Z");

async function shop() {
  const signer = testSigner();
  const store = memoryLeaseStore();
  const lease = await signCartLease(signer, "2026-12-31T00:00:00.000Z", clock);
  const pipeline = shoppingPipeline({ signed: [lease], signer, store, clock }, checks, registry);
  const explain = (tool: string, toolInput: unknown) => pipeline.decide(call(tool, toolInput), input());
  const decide = async (tool: string, toolInput: unknown) => (await explain(tool, toolInput)).decision;
  return { decide, explain, store, lease };
}

test("browsing the shop is allowed, and another site asks", async () => {
  const { decide } = await shop();
  assert.equal(await decide("browse", { url: "https://www.shop.example/coats" }), "allow");
  assert.equal(await decide("browse", { url: "https://www.shop.example.evil.test/" }), "ask");
});

test("the lease adds cheap items, and asks about a dear or an unlisted one", async () => {
  const { decide } = await shop();
  assert.equal(await decide("add_to_cart", { item: "socks" }), "allow");
  assert.equal(await decide("add_to_cart", { item: "coat" }), "ask");
  assert.equal(await decide("add_to_cart", { item: "boat" }), "ask");
});

test("the fourth item of the day asks, and an order is refused", async () => {
  const { decide } = await shop();
  for (const _ of [1, 2, 3]) assert.equal(await decide("add_to_cart", { item: "socks" }), "allow");
  assert.equal(await decide("add_to_cart", { item: "socks" }), "ask");
  assert.equal(await decide("place_order", {}), "deny");
});

test("a revoked lease stops at once", async () => {
  const { decide, store, lease } = await shop();
  await store.revokeLease(lease.leaseId);
  assert.equal(await decide("add_to_cart", { item: "socks" }), "ask");
});

test("a sale that isn't one is refused, in spite of the lease", async () => {
  const { explain } = await shop();
  const { decision, rule, reason } = await explain("add_to_cart", { item: "hat" });
  assert.equal(`${decision} ${rule}`, "deny check:real-sale");
  assert.equal(reason, "The check real-sale refused the call: The price 30 is above the 30-day low of 20.");
});

test("a sale without a price history asks, and quotes the shop", async () => {
  const { explain } = await shop();
  const { decision, reason } = await explain("add_to_cart", { item: "scarf" });
  assert.equal(decision, "ask");
  assert.equal(
    reason,
    "The check real-sale can't decide: The shop gives no price history. " +
      'Text from the page, quoted by real-sale: "SALE! Was $40, now $15"',
  );
});
