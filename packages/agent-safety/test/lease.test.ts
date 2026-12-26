// The signed capability lease: what signing accepts, and what verification refuses and why.
import assert from "node:assert/strict";
import {
  type ApprovalSigner,
  hmacSigner,
  isSafetyError,
  type LeaseFields,
  type LeaseScope,
  type SignedCapabilityLease,
  signLease,
  signPending,
  verifyLease,
} from "@buildanagent/agent-safety";
import { testSigner } from "@buildanagent/agent-safety/testing";
import { test } from "vitest";

const START = Date.parse("2026-12-24T10:00:00.000Z");
const END = Date.parse("2026-12-31T00:00:00.000Z");
const at = (time: number) => () => new Date(time);
const signer = testSigner();

const SCOPE: LeaseScope = {
  tools: ["add_to_cart"],
  denyTools: ["place_order"],
  allowedHosts: ["www.zara.com", "*.shop.example"],
  allowedMethods: ["POST"],
  maxUnitPriceUsd: 80,
  maxDailyOps: 2,
  requireCheckPass: ["no-fake-sale-30d"],
};
const FIELDS: LeaseFields = { scope: SCOPE, expiresAt: new Date(END).toISOString(), policyVersion: "p1" };

const sign = (fields: LeaseFields = FIELDS, by: ApprovalSigner = signer) =>
  signLease(fields, by, { generateId: () => "lease-1", now: at(START) });
const verify = (record: unknown, by: ApprovalSigner = signer, time = START) =>
  verifyLease(record, { signer: by, now: at(time) });
const causeOf = async (record: unknown, by?: ApprovalSigner, time?: number) => {
  const check = await verify(record, by, time);
  return check.ok ? "ok" : check.cause;
};
const unsignedOf = ({ keyId: _keyId, signature: _signature, ...lease }: SignedCapabilityLease) => lease;

/** Signs a record as it stands, with none of the checks of `signLease()`. */
async function signedAsIs(record: object) {
  const payload = new TextEncoder().encode(JSON.stringify(["buildanagent.lease.v1", canonical(record)]));
  return { ...record, keyId: signer.keyId, signature: await signer.sign(payload) };
}

/** Canonical JSON for the plain records of this file: sorted keys and no spaces. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );

const key = (fill: number) => new Uint8Array(32).fill(fill);

async function assertRefused(fields: unknown, message: RegExp): Promise<void> {
  await assert.rejects(sign(fields as LeaseFields), (error) => {
    assert.ok(isSafetyError(error));
    assert.equal(error.code, "invalid_lease");
    assert.match(error.message, message);
    return true;
  });
}

test("a signed lease verifies and returns every field that was signed", async () => {
  const signed = await sign();
  assert.equal(signed.keyId, signer.keyId);
  const check = await verify(signed);
  assert.deepEqual(check, { ok: true, lease: { ...FIELDS, leaseId: "lease-1", revocableImmediately: true } });
});

test("a lease that went through JSON with its fields in another order still verifies", async () => {
  const signed = await sign();
  const reversed = (value: unknown): unknown => {
    if (Array.isArray(value) || typeof value !== "object" || value === null) return value;
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([name, item]) => [name, reversed(item)]),
    );
  };
  assert.equal(await causeOf(JSON.parse(JSON.stringify(reversed(signed)))), "ok");
});

test("a change to any signed field fails as an invalid signature", async () => {
  const signed = await sign();
  const withScope = (change: Partial<LeaseScope>) => ({ ...signed, scope: { ...signed.scope, ...change } });
  const changed: Record<string, unknown> = {
    leaseId: { ...signed, leaseId: "lease-2" },
    expiresAt: { ...signed, expiresAt: "2027-12-31T00:00:00.000Z" },
    policyVersion: { ...signed, policyVersion: "p2" },
    tools: withScope({ tools: ["add_to_cart", "checkout"] }),
    denyTools: withScope({ denyTools: [] }),
    allowedHosts: withScope({ allowedHosts: ["evil.test"] }),
    allowedMethods: withScope({ allowedMethods: ["POST", "DELETE"] }),
    maxUnitPriceUsd: withScope({ maxUnitPriceUsd: 8000 }),
    maxDailyOps: withScope({ maxDailyOps: 200 }),
    "a lifted cap": withScope({ maxDailyOps: "unlimited" }),
    requireCheckPass: withScope({ requireCheckPass: [] }),
  };
  for (const [field, record] of Object.entries(changed)) {
    assert.equal(await causeOf(record), "invalid_signature", field);
  }
});

test("an invalid signature reports what the record claims, so a caller can refuse those calls", async () => {
  const signed = await sign();
  const tampered = { ...signed, scope: { ...signed.scope, maxUnitPriceUsd: 8000 } };
  const check = await verify(tampered);
  assert.ok(!check.ok && check.cause === "invalid_signature");
  const { tools, denyTools, allowedHosts } = SCOPE;
  assert.deepEqual(check.claimed, { leaseId: "lease-1", scope: { tools, denyTools, allowedHosts } });
});

test("a lease has expired at expiresAt and a millisecond after, and not a millisecond before", async () => {
  const signed = await sign();
  assert.equal(await causeOf(signed, signer, END - 1), "ok");
  assert.equal(await causeOf(signed, signer, END), "expired");
  assert.equal(await causeOf(signed, signer, END + 1), "expired");
});

test("a clock with no valid time counts as expired", async () => {
  assert.equal(await causeOf(await sign(), signer, Number.NaN), "expired");
});

test("a changed lease that has also expired still reports its signature", async () => {
  const signed = await sign();
  assert.equal(await causeOf({ ...signed, policyVersion: "p2" }, signer, END), "invalid_signature");
});

test("a key that left the ring is an unknown key, and a kept key still verifies after a rotation", async () => {
  const old = hmacSigner({ keys: { old: key(1) }, current: "old" });
  const signed = await sign(FIELDS, old);
  const kept = hmacSigner({ keys: { old: key(1), fresh: key(2) }, current: "fresh" });
  const dropped = hmacSigner({ keys: { fresh: key(2) }, current: "fresh" });
  assert.equal(await causeOf(signed, kept), "ok");
  assert.equal(await causeOf(signed, dropped), "unknown_key");
});

test("hasKey says which keys an HMAC signer holds, before and after a key's first use", async () => {
  const ring = hmacSigner({ keys: { a: key(1), b: key(2) }, current: "a" });
  assert.deepEqual([ring.hasKey?.("a"), ring.hasKey?.("b"), ring.hasKey?.("c")], [true, true, false]);
  await ring.sign(new Uint8Array(1));
  assert.equal(ring.hasKey?.("a"), true);
});

test("a signer without hasKey can't show tampering, so a bad signature is an unknown key", async () => {
  const signed = await sign();
  const plain: ApprovalSigner = {
    keyId: signer.keyId,
    sign: (payload) => signer.sign(payload),
    verify: (keyId, payload, signature) => signer.verify(keyId, payload, signature),
  };
  assert.equal(await causeOf(signed, plain), "ok");
  assert.equal(await causeOf({ ...signed, policyVersion: "p2" }, plain), "unknown_key");
});

test("a signer that throws gives a cause instead of a rejection", async () => {
  const broken: ApprovalSigner = {
    keyId: signer.keyId,
    sign: (payload) => signer.sign(payload),
    verify: () => Promise.reject(new Error("the key store is down")),
  };
  assert.equal(await causeOf(await sign(), broken), "signer_failed");
});

test("a record that can't be read, or that names no key, is malformed", async () => {
  const signed = await sign();
  const { denyTools: _denyTools, ...allowing } = SCOPE;
  const unreadableScope = [null, "all", ...["add_to_cart", [], ["*"]].map((tools) => ({ ...allowing, tools }))];
  const records: unknown[] = [
    undefined,
    null,
    "lease",
    [],
    {},
    unsignedOf(signed),
    { ...signed, scope: { ...signed.scope, allowedHosts: [7n] } },
    { ...signed, scope: () => SCOPE },
    { ...signed, keyId: undefined },
    { ...signed, keyId: "" },
    { ...signed, keyId: 7 },
    ...unreadableScope.map((scope) => ({ ...signed, scope })),
    { ...signed, scope: { ...signed.scope, allowedHosts: [7] } },
  ];
  for (const [index, record] of records.entries()) assert.equal(await causeOf(record), "malformed", `record ${index}`);
});

test("any field that is added, removed or altered reads as a changed lease while its tools and hosts can be read", async () => {
  const signed = await sign();
  const { policyVersion: _policy, ...noPolicy } = signed;
  const { expiresAt: _end, ...noEnd } = signed;
  const { leaseId: _id, ...noId } = signed;
  const records: Record<string, unknown> = {
    "an added field": { ...signed, extra: true },
    "an added scope field": { ...signed, scope: { ...signed.scope, extra: true } },
    "a limit of the wrong type": { ...signed, scope: { ...signed.scope, maxDailyOps: "2" } },
    "a limit JSON can't hold": { ...signed, scope: { ...signed.scope, maxDailyOps: Number.POSITIVE_INFINITY } },
    "text with no canonical form": { ...signed, policyVersion: "\ud800" },
    "no policy version": noPolicy,
    "no end": noEnd,
    "no id": noId,
    "an end that isn't a time": { ...signed, expiresAt: "tomorrow" },
    "a revocation switched off": { ...signed, revocableImmediately: false },
    "one unreadable tool": { ...signed, scope: { ...signed.scope, tools: ["add_to_cart", 7, "*"] } },
    "a signature that isn't base64": { ...signed, signature: "!!" },
  };
  for (const [name, record] of Object.entries(records)) {
    assert.equal(await causeOf(record), "invalid_signature", name);
    const claims = { ...(record as object), keyId: "gone" };
    assert.notEqual(await causeOf(claims), "invalid_signature", `${name}, under a key that left the ring`);
  }
});

test("a value that JSON can't store reads as a change wherever it stands, and the names beside it are kept", async () => {
  const signed = await sign();
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const throwing = (key: string) =>
    Object.defineProperty({ ...signed }, key, {
      enumerable: true,
      get: () => {
        throw new Error("no");
      },
    });
  let deep: unknown = 1;
  for (let depth = 0; depth < 50_000; depth += 1) deep = [deep];
  // Two ways round, so a copy that follows them would never end.
  cyclic.again = cyclic;
  const values = { bigint: 2n, function: () => 2, symbol: Symbol("2"), cyclic, deep, infinity: 1 / 0, nan: Number.NaN };
  const records: Record<string, object> = { "a getter that throws": throwing("policyVersion") };
  for (const [name, value] of Object.entries(values)) {
    records[`${name}, in a limit`] = { ...signed, scope: { ...signed.scope, maxDailyOps: value } };
    records[`${name}, added`] = { ...signed, extra: value };
    records[`${name}, among the tools`] = { ...signed, scope: { ...signed.scope, tools: [...SCOPE.tools, value] } };
  }
  const { tools, denyTools, allowedHosts } = SCOPE;
  for (const [name, record] of Object.entries(records)) {
    const check = await verify(record);
    assert.ok(!check.ok && check.cause === "invalid_signature", name);
    assert.deepEqual(check.claimed, { leaseId: "lease-1", scope: { tools, denyTools, allowedHosts } }, name);
  }
  const nullSigned = await signedAsIs({ ...unsignedOf(signed), extra: null });
  assert.equal(await causeOf(nullSigned), "malformed", "a signed field this version doesn't know");
  for (const extra of [1n, 1 / 0]) assert.equal(await causeOf({ ...nullSigned, extra }), "invalid_signature");
  const changed = { ...signed, extra: 1n };
  assert.equal(await causeOf({ ...changed, keyId: "gone" }), "malformed", "a key that left the ring");
  // A field that holds undefined is the same as no field, in JSON and here.
  assert.equal(await causeOf({ ...signed, extra: undefined }), "ok");
});

test("a lease without a usable signature reads as changed while its key is held and its scope can be read", async () => {
  const signed = await sign();
  const { signature: _signature, ...stripped } = signed;
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const unusable: Record<string, unknown> = { undefined: undefined, null: null, empty: "", blank: " ", number: 7 };
  const records: Record<string, object> = {
    "no signature": stripped,
    "a bigint signature": { ...signed, signature: 7n },
    "a cyclic signature": { ...signed, signature: cyclic },
    "a signature that can't be read": Object.defineProperty({ ...stripped }, "signature", {
      enumerable: true,
      get: () => {
        throw new Error("no");
      },
    }),
  };
  for (const [name, signature] of Object.entries(unusable)) records[`signature: ${name}`] = { ...signed, signature };
  const { tools, denyTools, allowedHosts } = SCOPE;
  for (const [name, record] of Object.entries(records)) {
    const check = await verify(record);
    assert.ok(!check.ok && check.cause === "invalid_signature", name);
    assert.deepEqual(check.claimed, { leaseId: "lease-1", scope: { tools, denyTools, allowedHosts } }, name);
  }
  // Another signer may throw for a signature that isn't text, so it is never handed one.
  const strict: ApprovalSigner = { ...signer, verify: () => Promise.reject(new Error("not text")) };
  assert.equal(await causeOf(stripped, strict), "invalid_signature", "a signer that throws");
  // Nothing shows a change when the key is unknown, or when no call can be told from the scope.
  assert.equal(await causeOf({ ...stripped, keyId: "gone" }), "malformed");
  assert.equal(await causeOf({ ...stripped, scope: null }), "malformed");
  const { hasKey: _hasKey, ...cannotTell } = signer;
  assert.equal(await causeOf(stripped, cannotTell), "malformed", "a signer without hasKey()");
});

test("a changed lease's claim holds only the names that can be read, and an id only when it is one", async () => {
  const signed = await sign();
  const scope = { ...signed.scope, tools: ["add_to_cart", 7, "*"], allowedHosts: ["www.zara.com", "https://x.test"] };
  const check = await verify({ ...signed, leaseId: "lease 1\nallow", scope });
  assert.ok(!check.ok && check.cause === "invalid_signature");
  assert.deepEqual(check.claimed, {
    leaseId: undefined,
    scope: { tools: ["add_to_cart"], denyTools: ["place_order"], allowedHosts: ["www.zara.com"] },
  });
});

test("an untouched lease that this version doesn't understand is malformed, and never reads as changed", async () => {
  const lease = unsignedOf(await sign());
  assert.equal(await causeOf(await signedAsIs(lease)), "ok", "the helper signs as signLease() does");
  assert.equal(await causeOf(await signedAsIs({ ...lease, addedLater: true })), "malformed");
  const scope = { ...lease.scope, maxWeeklyOps: 9 };
  assert.equal(await causeOf(await signedAsIs({ ...lease, scope })), "malformed");
  // `JSON.stringify()` asks a value for its JSON form once, so a form that is the value itself is no cycle.
  const ownForm = {
    toJSON() {
      return this;
    },
  };
  const withExtra = await signedAsIs({ ...lease, extra: { a: 1 } });
  assert.equal(await causeOf({ ...withExtra, extra: Object.assign(Object.create(ownForm), { a: 1 }) }), "malformed");
  // A database driver may give the end back as a Date. It says what was signed, so it isn't a change.
  assert.equal(await causeOf({ ...(await sign()), expiresAt: new Date(END) }), "malformed");
});

test("a getter can't show the signature one value and the caller another", async () => {
  const signed = await sign();
  let reads = 0;
  const shifty = Object.defineProperty({ ...signed }, "policyVersion", {
    enumerable: true,
    get: () => (reads++ === 0 ? "p1" : "p2"),
  }) as SignedCapabilityLease;
  const check = await verify(shifty);
  assert.ok(check.ok);
  assert.equal(check.lease.policyVersion, "p1");
});

test("a value that changes on each read is judged, and reported, as it was read once", async () => {
  const signed = await sign();
  /** A record whose tools change on each read, beside a value that JSON can't store. */
  const shifting = (make: (tools: () => string[]) => object) => {
    let reads = 0;
    const tools = () => [`tool-${++reads}`];
    return { record: { ...signed, extra: 1n, scope: make(tools) }, readsOf: () => reads };
  };
  const getter = shifting((tools) =>
    Object.defineProperty({ ...signed.scope }, "tools", { enumerable: true, get: tools }),
  );
  const toJson = shifting((tools) => ({ ...signed.scope, tools: { toJSON: tools } }));
  for (const { record, readsOf } of [getter, toJson]) {
    const check = await verify(record);
    assert.ok(!check.ok && check.cause === "invalid_signature");
    const [claimed] = check.claimed.scope.tools;
    assert.equal(claimed, `tool-${readsOf()}`);
    assert.deepEqual(check.claimed.scope.tools, [claimed], "the claim holds plain values and reads nothing again");
  }
});

test("a signature made for a pending approval never verifies as a lease", async () => {
  const signed = await sign();
  const pending = await signPending({ kind: "approval", callId: "c1", tool: "add_to_cart", input: {} }, signer);
  assert.equal(await causeOf({ ...signed, signature: pending.signature }), "invalid_signature");
});

test("the signed bytes start with a tag that no other signed record uses", async () => {
  const payloads: string[] = [];
  const recording: ApprovalSigner = {
    ...signer,
    sign: (payload) => {
      payloads.push(new TextDecoder().decode(payload));
      return signer.sign(payload);
    },
  };
  await sign(FIELDS, recording);
  assert.equal(JSON.parse(payloads[0] as string)[0], "buildanagent.lease.v1");
});

test("signing refuses a wildcard tool, and a host wildcard anywhere but a leading label", async () => {
  await assertRefused({ ...FIELDS, scope: { ...SCOPE, tools: ["*"] } }, /scope\.tools/);
  await assertRefused({ ...FIELDS, scope: { ...SCOPE, tools: ["cart_*"] } }, /scope\.tools/);
  await assertRefused({ ...FIELDS, scope: { ...SCOPE, denyTools: ["*"] } }, /scope\.denyTools/);
  for (const host of ["*", "*zara.com", "www.*.com", "https://www.zara.com", "www.zara.com/cart", "a@b.test", ""]) {
    await assertRefused({ ...FIELDS, scope: { ...SCOPE, allowedHosts: [host] } }, /scope\.allowedHosts/);
  }
});

test("a host or a method that no call can ever have is refused, and a stored lease that holds one is malformed", async () => {
  const lease = unsignedOf(await sign());
  const scopes = [
    ...[
      "s.test:99999",
      "s.test:008443",
      "*.s.test:000080",
      "s.test:https",
      "*.10.0.0.1",
      "*.[::1]",
      "s .test",
      "%",
    ].map((host) => ({
      allowedHosts: [host],
    })),
    ...["PO ST", "", "GET/1", "unlimited", "Unlimited"].map((method) => ({ allowedMethods: [method] })),
  ];
  for (const change of scopes) {
    const scope = { ...SCOPE, ...change };
    const field = Object.keys(change)[0] as string;
    await assertRefused({ ...FIELDS, scope }, new RegExp(`scope\\.${field}`));
    assert.equal(await causeOf(await signedAsIs({ ...lease, scope })), "malformed", JSON.stringify(change));
  }
  const usable = {
    allowedHosts: ["s.test:8443", "[::1]:8080", "10.0.0.1", "*.Bücher.example"],
    allowedMethods: ["m-search"],
  };
  assert.equal(await causeOf(await sign({ ...FIELDS, scope: { ...SCOPE, ...usable } })), "ok");
});

test("a changed lease claims the tools it forbids too, even when it names no readable tool to allow", async () => {
  const signed = await sign();
  const claimed = async (scope: object) => {
    const check = await verify({ ...signed, scope: { ...signed.scope, ...scope } });
    return check.ok || check.cause !== "invalid_signature" ? undefined : check.claimed.scope;
  };
  const { tools, denyTools, allowedHosts } = SCOPE;
  assert.deepEqual(await claimed({ maxDailyOps: 9 }), { tools, denyTools, allowedHosts });
  assert.deepEqual(await claimed({ denyTools: ["place_order", 7] }), { tools, denyTools, allowedHosts });
  assert.deepEqual(await claimed({ denyTools: null }), { tools, denyTools: [], allowedHosts });
  assert.deepEqual(await claimed({ tools: null }), { tools: [], denyTools, allowedHosts });
  assert.equal(await claimed({ tools: null, denyTools: [] }), undefined);
});

const LIMITS = ["allowedMethods", "maxUnitPriceUsd", "maxDailyOps"] as const;

test("each limit left out is refused, at signing and in a stored lease, whoever signed it", async () => {
  for (const limit of LIMITS) {
    const { [limit]: _left, ...scope } = SCOPE;
    await assertRefused({ ...FIELDS, scope }, new RegExp(`scope\\.${limit} must .*unlimited`));
    const signed = await sign();
    const { [limit]: _signedLeft, ...stored } = signed.scope;
    assert.equal(await causeOf({ ...signed, scope: stored }), "invalid_signature", limit);
    assert.equal(await causeOf({ ...signed, scope: { ...signed.scope, [limit]: undefined } }), "invalid_signature");
    // The same record under a key that left the ring shows only that it can't be read.
    assert.equal(await causeOf({ ...signed, scope: stored, keyId: "gone" }), "malformed", limit);
    // A lease that was signed without the limit, as another version might, is untouched and still approves nothing.
    assert.equal(await causeOf(await signedAsIs({ ...unsignedOf(signed), scope: stored })), "malformed", limit);
  }
});

test("each limit may be unlimited, and only by that word", async () => {
  for (const limit of LIMITS) {
    const signed = await sign({ ...FIELDS, scope: { ...SCOPE, [limit]: "unlimited" } });
    const check = await verify(signed);
    assert.ok(check.ok, limit);
    assert.equal(check.lease.scope[limit], "unlimited");
    for (const value of ["Unlimited", "none", "", null]) {
      await assertRefused({ ...FIELDS, scope: { ...SCOPE, [limit]: value } }, new RegExp(`scope\\.${limit}`));
      const changed = { ...signed, scope: { ...signed.scope, [limit]: value } };
      assert.equal(await causeOf(changed), "invalid_signature", `${limit} ${value}`);
    }
  }
});

test("signing refuses an empty scope, an unknown field, a bad cap and an expiry that has passed", async () => {
  await assertRefused({ ...FIELDS, scope: { ...SCOPE, tools: [] } }, /scope\.tools/);
  await assertRefused({ ...FIELDS, scope: { ...SCOPE, allowedHosts: [] } }, /scope\.allowedHosts/);
  await assertRefused({ ...FIELDS, scope: { ...SCOPE, allowedMethods: [] } }, /scope\.allowedMethods/);
  await assertRefused({ ...FIELDS, scope: { ...SCOPE, maxDailyOp: 2 } }, /unknown field, "maxDailyOp"/);
  await assertRefused({ ...FIELDS, note: "hi" }, /unknown field, "note"/);
  for (const maxDailyOps of [0, -1, 1.5]) {
    await assertRefused({ ...FIELDS, scope: { ...SCOPE, maxDailyOps } }, /scope\.maxDailyOps/);
  }
  await assertRefused({ ...FIELDS, scope: { ...SCOPE, maxUnitPriceUsd: -1 } }, /scope\.maxUnitPriceUsd/);
  await assertRefused({ ...FIELDS, expiresAt: "2026-12-31" }, /expiresAt/);
  await assertRefused({ ...FIELDS, expiresAt: new Date(START).toISOString() }, /in the future/);
  await assertRefused({ ...FIELDS, policyVersion: "" }, /policyVersion/);
});
