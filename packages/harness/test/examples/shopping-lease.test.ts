// Runs the shopping-lease example: the lease answers for cheap items on the shop's host, up to its daily limit, and
// every other call keeps the decision the rules give it.
import assert from "node:assert/strict";
import { memoryLeaseStore } from "@buildanagent/harness/permissions";
import { testSigner } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { shoppingPipeline, signCartLease } from "../../examples/shopping-lease.js";
import { call, input } from "../permissions/helpers.js";

const clock = () => new Date("2026-12-24T10:00:00.000Z");

async function shop() {
  const signer = testSigner();
  const store = memoryLeaseStore();
  const lease = await signCartLease(signer, "2026-12-31T00:00:00.000Z", clock);
  const pipeline = shoppingPipeline({ signed: [lease], signer, store, clock });
  const decide = async (tool: string, toolInput: unknown) =>
    (await pipeline.decide(call(tool, toolInput), input())).decision;
  return { decide, store, lease };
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
