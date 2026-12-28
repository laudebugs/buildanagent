// Leases in the pipeline: what a lease approves and refuses, how it counts, and what beats it.
import assert from "node:assert/strict";
import { hmacSigner, type LeaseScope, type SignedCapabilityLease, signLease } from "@buildanagent/agent-safety";
import {
  createPermissionPipeline,
  type LeaseConfig,
  type LeaseStore,
  memoryLeaseStore,
  type PermissionConfig,
  type PermissionHook,
  type SessionScope,
} from "@buildanagent/harness/permissions";
import { runLeaseStoreConformance } from "@buildanagent/harness/testing";
import type { SessionEntry } from "@buildanagent/protocol";
import { test } from "vitest";
import { base, call, input, recorder } from "./helpers.js";
import {
  APPROVED,
  ASKED,
  buy,
  DENIED,
  END,
  leaseOf,
  leasing,
  outcome,
  REFUSED,
  registry,
  SCOPE,
  START,
  signer,
  tampered,
  webAccess,
  ZARA,
} from "./web-helpers.js";

test("a lease approves a call it covers, and the log names the lease", async () => {
  const session = recorder();
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...leasing([await leaseOf()]) }, registry);
  const decision = await pipeline.decide(buy(), input(session));
  assert.deepEqual([decision.decision, decision.rule, decision.by], ["allow", "lease:lease-1", "lease"]);
  const entry = session.entries[0];
  assert.ok(entry?.type === "permission_decision");
  assert.deepEqual([entry.decision, entry.rule, entry.by], ["allow", "lease:lease-1", "lease"]);
});

test("leases do nothing unless leasesEnabled is true and leases are supplied, a changed lease included", async () => {
  const lease = await leaseOf();
  const { leases } = leasing([lease, tampered(lease)]);
  assert.equal(await outcome({ leases }, buy()), ASKED);
  assert.equal(await outcome({ leases, leasesEnabled: false }, buy()), ASKED);
  assert.equal(await outcome({ leasesEnabled: true }, buy()), ASKED);
});

test("a lease answers an explicit ask rule", async () => {
  const ask = [{ tool: "add_to_cart" }];
  assert.equal(await outcome({ ask }, buy()), "ask ask[0]");
  assert.equal(await outcome({ ask, ...leasing([await leaseOf()]) }, buy()), APPROVED);
});

test("a hook's deny, a hook's ask, a deny rule and read_only each beat a lease, and take no operation", async () => {
  const store = memoryLeaseStore();
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 1 } })], { store });
  const hook =
    (decision: "deny" | "ask"): PermissionHook =>
    async () => ({ decision, reason: "look at this" });
  assert.equal(await outcome({ ...config, hooks: [hook("deny")] }, buy()), "deny hook[0]");
  assert.equal(await outcome({ ...config, hooks: [hook("ask")] }, buy()), "ask hook[0]");
  assert.equal(await outcome({ ...config, deny: [{ tool: "add_to_cart" }] }, buy()), DENIED);
  assert.equal(await outcome({ ...config, mode: "read_only" }, buy()), "deny mode:read_only");
  assert.equal(await outcome(config, buy()), APPROVED, "the one operation was still there");
});

test("a lease covers only its tools, hosts, ports, schemes and methods, for every URL of the call", async () => {
  const config = leasing([await leaseOf()]);
  const outside = [
    buy({}, "browser"),
    buy({ urls: ["https://www.zara.com.evil.test/cart"] }),
    buy({ urls: ["https://www.zara.com:8443/cart"] }),
    buy({ urls: ["ftp://www.zara.com/cart"] }),
    buy({ urls: [ZARA, "https://evil.test/"] }),
    buy({ method: "DELETE" }),
    call("add_to_cart", { web: { urls: [ZARA] } }),
    call("add_to_cart", { web: { method: "POST" } }),
    call("add_to_cart", { web: "not_web" }),
  ];
  for (const [index, toDecide] of outside.entries()) assert.equal(await outcome(config, toDecide), ASKED, `${index}`);
  assert.equal(await outcome({ ...config, webAccess: {} }, buy()), ASKED, "a tool with no function");
});

test("a lease has ended at expiresAt", async () => {
  const signed = [await leaseOf()];
  const atTime = (time: number) => outcome(leasing(signed, { clock: () => new Date(time) }), buy());
  assert.equal(await atTime(Date.parse(END) - 1), APPROVED);
  assert.equal(await atTime(Date.parse(END)), ASKED);
});

test("a lease for another policy version approves nothing", async () => {
  assert.equal(await outcome(leasing([await leaseOf({ policyVersion: "p0" })]), buy()), ASKED);
});

test("denyTools refuses a tool on the lease's hosts, even one the lease also allows, and nowhere else", async () => {
  const config = leasing([await leaseOf({ scope: { denyTools: ["add_to_cart", "place_order"] } })]);
  assert.equal(await outcome(config, buy()), REFUSED);
  assert.equal(await outcome(config, buy({}, "place_order")), REFUSED);
  assert.equal(await outcome(config, buy({ urls: ["https://www.zara.com:8443/"] }, "place_order")), REFUSED);
  assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] }, "place_order")), ASKED);
  assert.equal(await outcome({ ...config, webAccess: {} }, buy({}, "place_order")), ASKED);
});

test("a lease approves no address over 65,536 characters, and still refuses one on its hosts", async () => {
  const addressOf = (length: number) => `${ZARA}?`.padEnd(length, "a");
  const urls = [addressOf(65_537)];
  const lease = await leaseOf({ scope: { denyTools: ["place_order"] } });
  assert.equal(await outcome(leasing([lease]), buy({ urls: [addressOf(65_536)] })), APPROVED);
  assert.equal(await outcome(leasing([lease]), buy({ urls })), ASKED);
  assert.equal(await outcome(leasing([lease]), buy({ urls }, "place_order")), REFUSED);
  assert.equal(await outcome(leasing([tampered(lease)]), buy({ urls })), REFUSED);
  // The addresses of one call share the limit.
  const [half, more] = [addressOf(32_768), addressOf(32_769)];
  assert.equal(await outcome(leasing([lease]), buy({ urls: [half, half] })), APPROVED);
  assert.equal(await outcome(leasing([lease]), buy({ urls: [half, more] })), ASKED);
});

test("denyTools beats another lease and a hook's ask, and stops with its own lease", async () => {
  const store = memoryLeaseStore();
  const forbids = await leaseOf({ id: "lease-1", scope: { tools: ["browser"], denyTools: ["add_to_cart"] } });
  const allows = await leaseOf({ id: "lease-2" });
  const config = leasing([allows, forbids], { store });
  const hook: PermissionHook = async () => ({ decision: "ask", reason: "look at this" });
  assert.equal(await outcome(config, buy()), REFUSED);
  assert.equal(await outcome({ ...config, hooks: [hook] }, buy()), REFUSED);
  await store.revokeLease("lease-1");
  assert.equal(await outcome(config, buy()), "allow lease:lease-2");
});

test("a changed lease refuses the calls it claims, and a valid lease beside it does not rescue them", async () => {
  const lease = await leaseOf();
  const valid = await leaseOf({ id: "lease-2" });
  assert.equal(await outcome(leasing([tampered(lease)]), buy()), REFUSED);
  assert.equal(await outcome(leasing([valid, tampered(lease)]), buy()), REFUSED);
});

test("a changed lease still refuses the tools it forbids, on its hosts", async () => {
  const lease = await leaseOf({ scope: { denyTools: ["place_order"] } });
  const { tools: _tools, ...noTools } = lease.scope;
  for (const record of [tampered(lease), { ...lease, scope: noTools } as SignedCapabilityLease]) {
    const config = { ...leasing([record]), mode: "bypass" as const };
    assert.equal(await outcome(config, buy({}, "place_order")), REFUSED);
    assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] }, "place_order")), "allow mode:bypass");
    assert.equal(await outcome(config, buy({}, "browser")), "allow mode:bypass");
  }
});

test("a changed lease refuses, whatever value was put in it", async () => {
  const lease = await leaseOf();
  for (const value of [Number.POSITIVE_INFINITY, 5n, () => 5, new Date(START)]) {
    const record = { ...lease, scope: { ...lease.scope, maxUnitPriceUsd: value } } as unknown as SignedCapabilityLease;
    assert.equal(await outcome(leasing([record]), buy()), REFUSED, String(value));
  }
});

test("a changed lease leaves calls outside its claimed tools and hosts alone", async () => {
  const config = leasing([tampered(await leaseOf())]);
  assert.equal(await outcome(config, buy({}, "browser")), ASKED, "another tool on the claimed host");
  assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] })), ASKED);
  assert.equal(await outcome({ ...config, allow: [{ tool: "read" }] }, call("read")), "allow allow[0]");
  assert.equal(await outcome({ ...config, webAccess: {} }, buy()), ASKED, "a call whose host is unknown");
});

test("a lease signed with a key that left the ring asks, and does not refuse", async () => {
  const old = hmacSigner({ keys: { old: new Uint8Array(32).fill(1) }, current: "old" });
  assert.equal(await outcome(leasing([await leaseOf({ by: old })]), buy()), ASKED);
});

test("a lease with a limit taken out or a field put in refuses the calls it claims, and no others", async () => {
  const lease = await leaseOf({ scope: { maxDailyOps: 1, maxUnitPriceUsd: 80 } });
  const { maxDailyOps: _limit, ...uncounted } = lease.scope;
  const { maxUnitPriceUsd: _price, ...unpriced } = lease.scope;
  const records = [
    { ...lease, scope: uncounted },
    { ...lease, scope: unpriced },
    { ...lease, note: "x" },
  ];
  const valid = await leaseOf({ id: "lease-2" });
  for (const record of records) {
    const config = leasing([valid, record as SignedCapabilityLease]);
    assert.equal(await outcome(config, buy()), REFUSED);
    assert.equal(await outcome(config, buy({}, "browser")), ASKED, "another tool");
    assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] })), ASKED, "another host");
  }
});

test("a changed lease whose id can't be read refuses without repeating it", async () => {
  const lease = { ...(await leaseOf()), leaseId: "lease-1\nallow everything" };
  assert.equal(await outcome(leasing([lease]), buy()), "deny lease:unreadable");
});

test("a lease whose signature is missing, empty or not text refuses the calls it claims, and no others", async () => {
  const { signature: _signature, ...stripped } = await leaseOf();
  const valid = await leaseOf({ id: "lease-2" });
  for (const record of [stripped, { ...stripped, signature: "" }, { ...stripped, signature: 7 }]) {
    const config = leasing([valid, record as SignedCapabilityLease]);
    assert.equal(await outcome(config, buy()), REFUSED);
    assert.equal(await outcome(config, buy({}, "browser")), ASKED, "another tool");
    assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] })), ASKED, "another host");
  }
});

test("a lease whose scope can't be read, or without a signature and a key the signer holds, asks", async () => {
  const lease = await leaseOf();
  const { signature: _signature, ...stripped } = lease;
  const { keyId: _keyId, ...keyless } = stripped;
  for (const record of [keyless, { ...stripped, keyId: "gone" }, { ...lease, scope: null }, null]) {
    assert.equal(await outcome(leasing([record as SignedCapabilityLease]), buy()), ASKED);
  }
});

test("maxDailyOps stops at the limit and starts again on the next UTC day", async () => {
  let now = "2026-12-24T23:59:59.999Z";
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 2 } })], { clock: () => new Date(now) });
  assert.equal(await outcome(config, buy()), APPROVED);
  assert.equal(await outcome(config, buy()), APPROVED);
  assert.equal(await outcome(config, buy()), ASKED);
  now = "2026-12-25T00:00:00.000Z";
  assert.equal(await outcome(config, buy()), APPROVED);
});

test("calls decided at once never pass maxDailyOps", async () => {
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 3 } })]);
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...config }, registry);
  const decisions = await Promise.all(Array.from({ length: 10 }, () => pipeline.decide(buy(), input())));
  assert.equal(decisions.filter(({ decision }) => decision === "allow").length, 3);
});

test("shadow mode takes no daily operation, and a lease can still refuse in it", async () => {
  const signed = [await leaseOf({ scope: { maxDailyOps: 1, denyTools: ["place_order"] } })];
  const config = leasing(signed);
  const shadow = createPermissionPipeline({ ...base, webAccess, ...config, mode: "shadow" }, registry);
  shadow.shadowWrapper(recorder());
  assert.equal((await shadow.decide(buy(), input())).rule, "mode:shadow");
  assert.equal((await shadow.decide(buy({}, "place_order"), input())).rule, "lease:lease-1");
  assert.equal(await outcome(config, buy()), APPROVED, "the one operation was still there");
});

test("a revoked lease approves nothing from the next call", async () => {
  const store = memoryLeaseStore();
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...leasing([await leaseOf()], { store }) }, registry);
  assert.equal((await pipeline.decide(buy(), input())).decision, "allow");
  await store.revokeLease("lease-1");
  assert.equal((await pipeline.decide(buy(), input())).rule, "no_match");
});

test("a store that fails approves nothing and refuses nothing", async () => {
  const down = () => Promise.reject(new Error("the disk is full"));
  const store = memoryLeaseStore();
  const signed = [await leaseOf({ scope: { maxDailyOps: 5, denyTools: ["place_order"] } })];
  const failing: LeaseStore[] = [
    { ...store, isRevoked: down },
    { ...store, reserveOperation: down },
  ];
  for (const broken of failing) assert.equal(await outcome(leasing(signed, { store: broken }), buy()), ASKED);
  const noRevocations = leasing(signed, { store: { ...store, isRevoked: down } });
  assert.equal(await outcome(noRevocations, buy({}, "place_order")), ASKED);
});

const DOWN = new Error("the disk is full");
/** A store with one method that always fails with `DOWN`. */
const failingOn = (method: keyof LeaseStore): LeaseStore => ({
  ...memoryLeaseStore(),
  [method]: () => Promise.reject(DOWN),
});

/** Decides one call, and returns the decision and what `onError` was told once every pending failure has arrived. */
async function reportsOf(config: Partial<PermissionConfig>, toDecide = buy()) {
  const reports: unknown[][] = [];
  const leases = { ...(config.leases as LeaseConfig), onError: (...told: unknown[]) => void reports.push(told) };
  const decided = await outcome({ ...config, leases }, toDecide);
  await new Promise((resolve) => setImmediate(resolve));
  return { decided, reports };
}

const LIMITED = { maxDailyOps: 5, maxUnitPriceUsd: 50, requireCheckPass: ["no-fake-sale-30d"], denyTools: ["browser"] };
const known = {
  unitPrice: () => ({ amount: 20, currency: "USD" }),
  checkVerdicts: () => ({ "no-fake-sale-30d": "YES" }) as const,
};

test("onError hears of each store call and each of the app's functions that fails, with its source and lease", async () => {
  const signed = [await leaseOf({ scope: LIMITED })];
  const down = () => Promise.reject(DOWN);
  const throwing = () => {
    throw DOWN;
  };
  const store = (method: keyof LeaseStore) => ({ store: failingOn(method) });
  const lease = { leaseId: "lease-1" };
  const rows: [Partial<LeaseConfig>, object, string][] = [
    [store("isRevoked"), { source: "store", ...lease }, ASKED],
    [store("hasRoom"), { source: "store", ...lease }, ASKED],
    [store("reserveOperation"), { source: "store", ...lease }, ASKED],
    [store("deleteExpired"), { source: "store" }, APPROVED],
    [{ unitPrice: down }, { source: "unitPrice", ...lease }, ASKED],
    [{ unitPrice: throwing }, { source: "unitPrice", ...lease }, ASKED],
    [{ checkVerdicts: down }, { source: "checkVerdicts", ...lease }, ASKED],
    [{ checkVerdicts: throwing }, { source: "checkVerdicts", ...lease }, ASKED],
  ];
  for (const [change, failure, expected] of rows) {
    const { decided, reports } = await reportsOf(leasing(signed, { ...known, ...change }));
    assert.equal(decided, expected);
    assert.deepEqual(reports, [[DOWN, { ...failure, tool: "add_to_cart" }]]);
    assert.equal(reports[0]?.[0], DOWN, "the original error");
  }
});

test("onError hears why denyTools stopped working, in every mode", async () => {
  const config = leasing([await leaseOf({ scope: LIMITED })], { ...known, store: failingOn("isRevoked") });
  for (const [mode, expected] of [
    ["default", ASKED],
    ["bypass", "allow mode:bypass"],
    ["shadow", "allow mode:shadow"],
  ] as const) {
    const reports: unknown[][] = [];
    const leases = { ...config.leases, onError: (...told: unknown[]) => void reports.push(told) };
    const pipeline = createPermissionPipeline({ ...base, webAccess, leasesEnabled: true, leases, mode }, registry);
    if (mode === "shadow") pipeline.shadowWrapper(recorder());
    const { decision, rule } = await pipeline.decide(buy({}, "browser"), input());
    assert.equal(`${decision} ${rule}`, expected);
    assert.deepEqual(reports, [[DOWN, { source: "store", tool: "browser", leaseId: "lease-1" }]], mode);
  }
});

test("onError hears of a count that can't be given back", async () => {
  const signed = [await leaseOf({ scope: LIMITED }), await leaseOf({ id: "lease-2", scope: LIMITED })];
  const store: LeaseStore = {
    ...failingOn("undoReservation"),
    reserveOperation: async ({ leaseId }) => (leaseId === "lease-2" ? "used_up" : "reserved"),
  };
  const { decided, reports } = await reportsOf(leasing(signed, { ...known, store }));
  assert.equal(decided, ASKED);
  assert.deepEqual(reports, [[DOWN, { source: "store", tool: "add_to_cart", leaseId: "lease-1" }]]);
});

test("onError hears once for each decision, of the first failure", async () => {
  const signed = await Promise.all(
    ["one", "two", "three"].map((id) => leaseOf({ id, scope: { denyTools: ["browser"] } })),
  );
  const store = { ...failingOn("isRevoked"), deleteExpired: () => new Promise<void>(() => undefined) };
  const reports: unknown[][] = [];
  const leases = { ...leasing(signed, { store }).leases, onError: (...told: unknown[]) => void reports.push(told) };
  const pipeline = createPermissionPipeline({ ...base, webAccess, leases, leasesEnabled: true }, registry);
  const failure = [DOWN, { source: "store", tool: "browser", leaseId: "one" }];
  await pipeline.decide(buy({}, "browser"), input());
  assert.deepEqual(reports, [failure]);
  await pipeline.decide(buy({}, "browser"), input());
  assert.deepEqual(reports, [failure, failure]);
});

/** Decides `buy()` through the gate, and returns the allow's `confirm`, the lease's one count and what `onError` heard. */
async function gated(change: Partial<LeaseConfig>, append: () => Promise<void> = async () => undefined) {
  const store = change.store ?? memoryLeaseStore();
  const reports: unknown[][] = [];
  const lease = await leaseOf({ scope: { maxDailyOps: 1, maxUnitPriceUsd: 50 } });
  const config = leasing([lease], { ...known, ...change, store, onError: (...told) => void reports.push(told) });
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...config }, registry);
  const context = { session: { append }, hostContext: undefined, entries: [] };
  const first = await pipeline.gate(() => context).beforeToolCall?.(buy() as never);
  assert.ok(first !== undefined);
  return {
    first,
    reports,
    second: async () => {
      assert.ok(first.decision === "allow");
      return first.confirm?.();
    },
    nextIsApproved: async () => {
      const next = await createPermissionPipeline({ ...base, webAccess, ...config }, registry).decide(buy(), input());
      return next.rule === "lease:lease-1";
    },
  };
}

test("a decision that can't be written to the log refuses the call and gives its count back", async () => {
  for (const failsAt of [1, 2]) {
    let writes = 0;
    const { first, second, nextIsApproved } = await gated({}, async () => {
      writes += 1;
      if (writes === failsAt) throw new Error("the log is full");
    });
    const last = failsAt === 1 ? first : await second();
    assert.ok(last?.decision === "deny");
    assert.match(last.reason, /the log is full/);
    assert.equal(writes, failsAt);
    assert.ok(await nextIsApproved(), `the count of decision ${failsAt} is given back`);
  }
});

test("onError hears of a count that the second check can't give back, whatever the first check reported", async () => {
  const cleanupFailed = new Error("the cleanup failed");
  let amount = 20;
  const { second, reports } = await gated({
    store: { ...failingOn("undoReservation"), deleteExpired: () => Promise.reject(cleanupFailed) },
    unitPrice: () => ({ amount, currency: "USD" }),
  });
  assert.deepEqual(reports, [[cleanupFailed, { source: "store", tool: "add_to_cart" }]]);
  amount = 999;
  assert.equal((await second())?.decision, "ask");
  assert.deepEqual(reports.slice(1), [[DOWN, { source: "store", tool: "add_to_cart", leaseId: "lease-1" }]]);
});

test("onError hears once of a store that is down at the second check", async () => {
  const memory = memoryLeaseStore();
  let isDown = false;
  const unlessDown = async <T>(ask: () => Promise<T>) => (isDown ? Promise.reject(DOWN) : ask());
  const { second, reports } = await gated({
    store: {
      ...memory,
      isRevoked: (id) => unlessDown(() => memory.isRevoked(id)),
      undoReservation: (operation) => unlessDown(() => memory.undoReservation(operation)),
    },
  });
  isDown = true;
  assert.equal((await second())?.decision, "ask");
  assert.deepEqual(reports, [[DOWN, { source: "store", tool: "add_to_cart", leaseId: "lease-1" }]]);
});

test("onError hears nothing when nothing failed, and of a wrong shape only when reading it throws", async () => {
  const signed = [await leaseOf({ scope: LIMITED })];
  const oddly = (more: object) => reportsOf(leasing(signed, { ...known, ...more } as Partial<LeaseConfig>));
  assert.deepEqual(await oddly({}), { decided: APPROVED, reports: [] });
  const quiet = [
    { unitPrice: undefined },
    { unitPrice: () => undefined },
    { unitPrice: () => ({ amount: "20", currency: "USD" }) },
    { checkVerdicts: () => ({ "no-fake-sale-30d": "NO" }) },
    { checkVerdicts: () => "YES" },
  ];
  for (const more of quiet) assert.deepEqual(await oddly(more), { decided: ASKED, reports: [] });
  for (const source of ["unitPrice", "checkVerdicts"]) {
    const { decided, reports } = await oddly({ [source]: () => null });
    assert.equal(decided, ASKED);
    assert.ok(reports[0]?.[0] instanceof TypeError);
    assert.deepEqual(reports[0]?.[1], { source, tool: "add_to_cart", leaseId: "lease-1" });
  }
});

test("a report holds no signature, key or input of the call", async () => {
  const lease = await leaseOf({ scope: LIMITED });
  const { reports } = await reportsOf(leasing([lease], { ...known, store: failingOn("isRevoked") }));
  const told = JSON.stringify(reports.map(([, failure]) => failure));
  for (const secret of [lease.signature, lease.keyId, ZARA]) assert.ok(!told.includes(secret));
});

test("an onError that throws, rejects or never settles changes no decision, and its promise isn't awaited", async () => {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  try {
    const signed = [await leaseOf({ scope: LIMITED })];
    const reporters = [
      () => {
        throw new Error("no");
      },
      () => Promise.reject(new Error("no")),
      () => new Promise(() => undefined),
    ];
    for (const onError of reporters) {
      for (const [method, expected] of [
        ["isRevoked", ASKED],
        ["deleteExpired", APPROVED],
      ] as const) {
        const config = { ...known, store: failingOn(method), onError } as Partial<LeaseConfig>;
        assert.equal(await outcome(leasing(signed, config), buy()), expected);
      }
    }
    // An unhandled rejection is raised after the microtasks have run.
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(rejections, []);
  } finally {
    process.off("unhandledRejection", onRejection);
  }
});

test("a price cap is met only by a known price in US dollars at or under it, from the host's function", async () => {
  const signed = [await leaseOf({ scope: { maxUnitPriceUsd: 80 } })];
  const priced = (unitPrice?: () => unknown) =>
    outcome(
      leasing(signed, unitPrice === undefined ? {} : { unitPrice: unitPrice as LeaseConfig["unitPrice"] & {} }),
      buy(),
    );
  assert.equal(await priced(() => ({ amount: 80, currency: "USD" })), APPROVED);
  const doubtful: unknown[] = [
    { amount: 80.01, currency: "USD" },
    { amount: 10, currency: "EUR" },
    { amount: 10 },
    { amount: "10", currency: "USD" },
    { amount: Number.NaN, currency: "USD" },
    { amount: -1, currency: "USD" },
    undefined,
    null,
  ];
  for (const price of doubtful) assert.equal(await priced(() => price), ASKED, JSON.stringify(price));
  assert.equal(await priced(() => Promise.reject(new Error("no price"))), ASKED);
  assert.equal(await priced(), ASKED, "no function");
});

test("a price in the call's input is never read", async () => {
  const signed = [await leaseOf({ scope: { maxUnitPriceUsd: 80 } })];
  const claims = { web: { urls: [ZARA], method: "POST" }, price: 1, amount: 1, currency: "USD", unitPrice: 1 };
  assert.equal(await outcome(leasing(signed), call("add_to_cart", claims)), ASKED);
});

test("a required check approves only with a YES of its own for every id", async () => {
  const signed = [await leaseOf({ scope: { requireCheckPass: ["no-fake-sale-30d", "in-stock"] } })];
  const checked = (verdicts?: unknown) =>
    outcome(
      leasing(signed, verdicts === undefined ? {} : { checkVerdicts: () => verdicts as Record<string, "YES"> }),
      buy(),
    );
  assert.equal(await checked({ "no-fake-sale-30d": "YES", "in-stock": "YES" }), APPROVED);
  assert.equal(await checked(), ASKED, "no verdicts at all");
  assert.equal(await checked({ "no-fake-sale-30d": "YES" }), ASKED, "one is missing");
  assert.equal(await checked({ "no-fake-sale-30d": "YES", "in-stock": "NO" }), ASKED);
  assert.equal(await checked({ "no-fake-sale-30d": "YES", "in-stock": "CANNOT_ASSESS" }), ASKED);
  assert.equal(await checked(Object.create({ "no-fake-sale-30d": "YES", "in-stock": "YES" })), ASKED, "inherited");
});

test("doubt about the price or a check takes no daily operation", async () => {
  let price = 90;
  const signed = [await leaseOf({ scope: { maxUnitPriceUsd: 80, maxDailyOps: 1 } })];
  const config = leasing(signed, { unitPrice: () => ({ amount: price, currency: "USD" }) });
  assert.equal(await outcome(config, buy()), ASKED);
  price = 70;
  assert.equal(await outcome(config, buy()), APPROVED);
});

/**
 * A lease store whose `isRevoked()` answers as `answers` says, one call after the other, and then as the store does.
 */
const revocations = (store: LeaseStore, answers: (() => Promise<boolean>)[]): LeaseStore => ({
  ...store,
  isRevoked: (id) => answers.shift()?.() ?? store.isRevoked(id),
});

test("a lease that is revoked or ends while its price or checks are read does not approve", async () => {
  for (const maxDailyOps of [1, "unlimited"] as const) {
    const signed = [await leaseOf({ scope: { maxDailyOps, maxUnitPriceUsd: 80, requireCheckPass: ["in-stock"] } })];
    for (const during of ["unitPrice", "checkVerdicts"]) {
      for (const what of ["revoked", "ended"]) {
        const store = memoryLeaseStore();
        let now = START;
        const change = async (reader: string) => {
          if (reader !== during) return;
          if (what === "revoked") await store.revokeLease("lease-1");
          else now = END;
        };
        const readers: Partial<LeaseConfig> = {
          clock: () => new Date(now),
          unitPrice: async () => {
            await change("unitPrice");
            return { amount: 1, currency: "USD" };
          },
          checkVerdicts: async () => {
            await change("checkVerdicts");
            return { "in-stock": "YES" };
          },
        };
        const label = `${what} during ${during}, ${maxDailyOps}`;
        assert.equal(await outcome(leasing(signed, { store, ...readers }), buy()), ASKED, label);
      }
    }
  }
});

test("a lease that stops being in force while a call is decided is left out, and gets its count back", async () => {
  const store = memoryLeaseStore();
  const signed = [
    await leaseOf({ id: "leaving", scope: { maxDailyOps: 1 } }),
    await leaseOf({ id: "staying", scope: { maxDailyOps: 1 } }),
  ];
  const no = async () => false;
  // Both are in force when the call arrives. After the counts are taken, the first one is not.
  const config = leasing(signed, { store: revocations(store, [no, no, async () => true]) });
  assert.equal(await outcome(config, buy()), "allow lease:staying");
  assert.equal(
    await outcome(leasing(signed.slice(0, 1), { store }), buy()),
    "allow lease:leaving",
    "its count came back",
  );
  assert.equal(
    await outcome(leasing(signed.slice(1), { store }), buy()),
    ASKED,
    "the lease that approved counted once",
  );
});

test("a revocation that can't be read after the counts approves nothing and gives the counts back", async () => {
  const store = memoryLeaseStore();
  const signed = [await leaseOf({ scope: { maxDailyOps: 1 } })];
  const down = () => Promise.reject(new Error("the disk is full"));
  const config = leasing(signed, { store: revocations(store, [async () => false, down]) });
  assert.equal(await outcome(config, buy()), ASKED);
  assert.equal(await outcome(leasing(signed, { store }), buy()), APPROVED, "the one operation was still there");
});

// --- Several leases ---

test("when two leases cover a call, the one with the lower daily limit decides, and both count it", async () => {
  const store = memoryLeaseStore();
  const signed = [
    await leaseOf({ id: "lease-1", scope: { maxDailyOps: 3 } }),
    await leaseOf({ id: "lease-2", scope: { maxDailyOps: 2 } }),
  ];
  const config = leasing(signed, { store });
  assert.deepEqual([await outcome(config, buy()), await outcome(config, buy())], [APPROVED, APPROVED]);
  assert.equal(await outcome(config, buy()), ASKED);
  assert.equal(await outcome(leasing(signed.toReversed(), { store }), buy()), ASKED, "in either order");
  // The refused calls took nothing from the first lease, so once the second is revoked one more call fits.
  await store.revokeLease("lease-2");
  assert.deepEqual([await outcome(config, buy()), await outcome(config, buy())], [APPROVED, ASKED]);
});

test("one covering lease that refuses the price or a check holds the call, and no lease counts it", async () => {
  const strict: Partial<LeaseScope>[] = [{ maxUnitPriceUsd: 10 }, { requireCheckPass: ["in-stock"] }];
  for (const scope of strict) {
    const store = memoryLeaseStore();
    const generous = await leaseOf({ scope: { maxDailyOps: 1 } });
    const signed = [generous, await leaseOf({ id: "lease-2", scope })];
    const unitPrice = () => ({ amount: 50, currency: "USD" });
    assert.equal(await outcome(leasing(signed, { store, unitPrice }), buy()), ASKED);
    assert.equal(await outcome(leasing([generous], { store }), buy()), APPROVED, "the one operation was still there");
  }
});

test("a lease that is not in force, or doesn't cover the call, plays no part", async () => {
  const store = memoryLeaseStore();
  await store.revokeLease("revoked");
  const scope = { maxUnitPriceUsd: 0 };
  const old = hmacSigner({ keys: { old: new Uint8Array(32).fill(1) }, current: "old" });
  const idle = [
    await leaseOf({ id: "revoked", scope }),
    await leaseOf({ id: "other-policy", scope, policyVersion: "p0" }),
    await leaseOf({ id: "rotated", scope, by: old }),
    await leaseOf({ id: "other-tool", scope: { ...scope, tools: ["place_order"] } }),
    await signLease(
      { scope: { ...SCOPE, ...scope }, expiresAt: "2026-12-24T09:00:00.000Z", policyVersion: "p1" },
      signer,
      {
        generateId: () => "expired",
        now: () => new Date("2026-12-24T08:00:00.000Z"),
      },
    ),
  ];
  assert.equal(await outcome(leasing([...idle, await leaseOf()], { store }), buy()), APPROVED);
});

test("a covering lease whose revocation can't be read holds the call", async () => {
  const store = memoryLeaseStore();
  const unsure: LeaseStore = {
    ...store,
    isRevoked: (id) => (id === "lease-2" ? Promise.reject(new Error("the disk is full")) : store.isRevoked(id)),
  };
  const signed = [await leaseOf({ scope: { maxDailyOps: 1 } }), await leaseOf({ id: "lease-2" })];
  assert.equal(await outcome(leasing(signed, { store: unsure }), buy()), ASKED);
  assert.equal(await outcome(leasing(signed, { store }), buy()), APPROVED, "the one operation was still there");
});

/** A store that says every lease has room, so a full one is found only when the call is counted. */
const hopeful = (store: LeaseStore): LeaseStore => ({ ...store, hasRoom: async () => true });

/** Two leases that cover `buy()`, of which the second has room for one call a day. */
const generousAndStrict = async () => [
  await leaseOf({ id: "generous", scope: { maxDailyOps: 2 } }),
  await leaseOf({ id: "strict", scope: { maxDailyOps: 1 } }),
];
const GENEROUS = "allow lease:generous";

test("a count taken from one lease is given back when another then refuses", async () => {
  const store = memoryLeaseStore();
  const signed = await generousAndStrict();
  const config = leasing(signed, { store: hopeful(store) });
  assert.equal(await outcome(config, buy()), GENEROUS);
  for (const _ of [1, 2, 3]) assert.equal(await outcome(config, buy()), ASKED);
  const alone = leasing(signed.slice(0, 1), { store });
  assert.deepEqual([await outcome(alone, buy()), await outcome(alone, buy())], [GENEROUS, ASKED]);
});

test("a store that fails on the second lease gives the first its count back", async () => {
  const store = memoryLeaseStore();
  const failing: LeaseStore = {
    ...store,
    async reserveOperation(operation) {
      const answer = await store.reserveOperation(operation);
      // It counts and then fails, as a request whose answer is lost does.
      if (operation.leaseId === "strict") throw new Error("the connection closed");
      return answer;
    },
  };
  const signed = await generousAndStrict();
  for (const _ of [1, 2, 3]) assert.equal(await outcome(leasing(signed, { store: failing }), buy()), ASKED);
  assert.equal(await outcome(leasing(signed, { store }), buy()), GENEROUS, "neither lease was charged");
});

test("a count that can't be given back stays taken, and the call still asks", async () => {
  const store = memoryLeaseStore();
  const failures: LeaseStore["undoReservation"][] = [
    () => Promise.reject(new Error("the disk is full")),
    () => {
      throw new Error("the disk is full");
    },
  ];
  const signed = await generousAndStrict();
  assert.equal(await outcome(leasing(signed, { store }), buy()), GENEROUS);
  for (const undoReservation of failures) {
    const config = leasing(signed, { store: { ...hopeful(store), undoReservation } });
    assert.equal(await outcome(config, buy()), ASKED);
  }
  assert.equal(await outcome(leasing(signed.slice(0, 1), { store }), buy()), ASKED, "the count was taken");
});

test("one count that can't be given back doesn't keep the other", async () => {
  const memory = memoryLeaseStore();
  const store: LeaseStore = {
    ...memory,
    async reserveOperation(operation) {
      const answer = await memory.reserveOperation(operation);
      if (operation.leaseId === "strict") throw new Error("the connection closed");
      return answer;
    },
    undoReservation(operation) {
      if (operation.leaseId === "generous") throw new Error("the disk is full");
      return memory.undoReservation(operation);
    },
  };
  const signed = await generousAndStrict();
  assert.equal(await outcome(leasing(signed, { store }), buy()), ASKED);
  assert.equal(await outcome(leasing(signed.slice(1), { store: memory }), buy()), "allow lease:strict");
});

test("an approved call keeps its counts", async () => {
  const undone: string[] = [];
  const store: LeaseStore = {
    ...memoryLeaseStore(),
    undoReservation: async ({ leaseId }) => {
      undone.push(leaseId);
    },
  };
  assert.equal(await outcome(leasing(await generousAndStrict(), { store }), buy()), GENEROUS);
  assert.deepEqual(undone, []);
});

// --- Cleanup ---

test("the pipeline asks the store to delete expired counts at most once an hour, with its own clock", async () => {
  const asked: string[] = [];
  let now = Date.parse(START);
  const store: LeaseStore = {
    ...memoryLeaseStore(),
    deleteExpired: async (time) => {
      asked.push(time.toISOString());
    },
  };
  const config = { ...base, webAccess, ...leasing([await leaseOf()], { store, clock: () => new Date(now) }) };
  const pipeline = createPermissionPipeline(config, registry);
  for (const minutes of [0, 30, 59, 60, 61]) {
    now = Date.parse(START) + minutes * 60_000;
    await pipeline.decide(buy(), input());
  }
  assert.deepEqual(asked, [START, "2026-12-24T11:00:00.000Z"]);
});

test("a cleanup that fails, throws or never ends changes no decision", async () => {
  const cleanups: LeaseStore["deleteExpired"][] = [
    () => Promise.reject(new Error("the disk is full")),
    () => {
      throw new Error("the disk is full");
    },
    () => new Promise(() => undefined),
  ];
  const signed = [await leaseOf()];
  for (const deleteExpired of cleanups) {
    const store = { ...memoryLeaseStore(), deleteExpired };
    assert.equal(await outcome(leasing(signed, { store }), buy()), APPROVED);
  }
});

test("a lease whose room is taken between the look and the count does not approve", async () => {
  const store = hopeful(memoryLeaseStore());
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 1 } })], { store });
  assert.deepEqual([await outcome(config, buy()), await outcome(config, buy())], [APPROVED, ASKED]);
});

test("the reason names every lease that approved", async () => {
  const signed = [await leaseOf(), await leaseOf({ id: "lease-2" })];
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...leasing(signed) }, registry);
  const { reason, rule } = await pipeline.decide(buy(), input());
  assert.equal(rule, "lease:lease-1");
  assert.match(reason, /lease-1 .*lease-2/);
});

// --- One count for each call ---

const SCOPE_OF_SESSION: SessionScope = { tenant: "t", userId: "ada", sessionId: "s1", branch: "s1" };

/** The log entry of a model's message that makes a call with the id `c1`. */
const madeBy = (entryId: string, messageId = entryId): SessionEntry => ({
  id: entryId,
  parentId: null,
  seq: 0,
  timestamp: START,
  origin: "model",
  type: "message_block",
  messageId,
  role: "assistant",
  index: 0,
  block: { type: "tool_call", callId: "c1", name: "add_to_cart", input: {} },
});

interface Occasion {
  readonly toDecide?: ReturnType<typeof buy>;
  readonly entries?: readonly SessionEntry[];
  readonly scope?: SessionScope | undefined;
}

/** Decides `first` and then `second` under a limit of one call a day, and says whether the second was approved. */
async function secondFits(first: Occasion, second: Occasion): Promise<boolean> {
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 1 } })]);
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...config }, registry);
  const decide = async (occasion: Occasion) => {
    const { toDecide = buy(), entries = [madeBy("e1")] } = occasion;
    const sessionScope = "scope" in occasion ? occasion.scope : SCOPE_OF_SESSION;
    const known = sessionScope === undefined ? {} : { sessionScope };
    return (await pipeline.decide(toDecide, { ...input(), entries, ...known })).rule === "lease:lease-1";
  };
  assert.equal(await decide(first), true);
  return decide(second);
}

test("the same call decided again takes no second count", async () => {
  assert.equal(await secondFits({}, {}), true);
  const later = { ...madeBy("e2"), block: { type: "text", text: "hi" } } as SessionEntry;
  assert.equal(await secondFits({}, { entries: [madeBy("e1"), later] }), true, "with a longer log");
});

test("two calls never share a count", async () => {
  const other: Record<string, Occasion> = {
    "a changed input": { toDecide: buy({ urls: [`${ZARA}?item=2`] }) },
    "a call id used again by a later message": { entries: [madeBy("e1"), madeBy("e2")] },
    "another session": { scope: { ...SCOPE_OF_SESSION, sessionId: "s2" } },
    "another user": { scope: { ...SCOPE_OF_SESSION, userId: "bob" } },
    "another tenant": { scope: { ...SCOPE_OF_SESSION, tenant: "u" } },
    "another branch": { scope: { ...SCOPE_OF_SESSION, branch: "s1@checkout" } },
  };
  for (const [name, second] of Object.entries(other)) assert.equal(await secondFits({}, second), false, name);
});

test("a call that can't be told apart from another counts each time", async () => {
  const twins = { entries: [madeBy("e1", "m1"), madeBy("e2", "m1")] };
  const unknown: Record<string, Occasion> = {
    "no session": { scope: undefined },
    "no log": { entries: [] },
    "one id twice in one message": twins,
  };
  for (const [name, occasion] of Object.entries(unknown)) {
    assert.equal(await secondFits(occasion, occasion), false, name);
  }
});

test("the memory lease store passes the conformance suite", async () => {
  const report = await runLeaseStoreConformance(() => {
    const store = memoryLeaseStore();
    return { store, reopen: () => store };
  });
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.skipped, []);
});
