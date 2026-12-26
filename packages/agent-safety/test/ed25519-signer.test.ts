// The Ed25519 signer and its check-only half: which keys they take, what verifies, and that no approval accepts them.
import assert from "node:assert/strict";
import {
  type ApprovalSigner,
  type Ed25519KeyRing,
  ed25519Signer,
  ed25519Verifier,
  isSafetyError,
  memoryPlanLedger,
  type Resolution,
  type SignatureVerifier,
  signLease,
  signPending,
  signPlan,
  verifyLease,
  verifyPlanBeforeStep,
  verifyResolution,
} from "@buildanagent/agent-safety";
import { testSigner } from "@buildanagent/agent-safety/testing";
import { test } from "vitest";
import { newLeaseKeys } from "../examples/lease-keys.js";
import { fromBase64Url, toBase64Url } from "../src/bytes.js";

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
/** The first bytes of every Ed25519 private key in PKCS#8: the 32 raw bytes follow. */
const PKCS8_PREFIX = "302e020100300506032b657004220420";

// Two published test keys, from RFC 8032 section 7.1.
const RAW_PRIVATE_A = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";
const PRIVATE_A = bytes(PKCS8_PREFIX + RAW_PRIVATE_A);
const PUBLIC_A = bytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
const PRIVATE_B = bytes(`${PKCS8_PREFIX}4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb`);
const PUBLIC_B = bytes("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c");

const RING_A: Ed25519KeyRing = { publicKeys: { a: PUBLIC_A }, current: "a", privateKey: PRIVATE_A };
const PAYLOAD = new TextEncoder().encode("refund 4417");
const CALL = { callId: "call_1", tool: "refund", input: { order: 4417 } };
const NOW = () => new Date("2026-12-26T10:00:00.000Z");

/** Whether an error is a `SafetyError` with this code and message, and without the private key in either. */
const isRefusal = (code: string, message: RegExp) => (error: unknown) => {
  assert.ok(isSafetyError(error), `expected a SafetyError, got ${String(error)}`);
  assert.equal(error.code, code);
  assert.match(error.message, message);
  assert.equal(error.cause, undefined, "the runtime's own error could describe the key");
  for (const secret of [RAW_PRIVATE_A.slice(0, 16), toBase64Url(PRIVATE_A).slice(-16)]) {
    assert.ok(!error.message.includes(secret), "the message holds key material");
  }
  return true;
};
const refusesRing = (ring: unknown, message: RegExp) =>
  assert.rejects(ed25519Signer(ring as Ed25519KeyRing), isRefusal("invalid_key_ring", message));

test("the signer makes the signature RFC 8032 gives for its test key", async () => {
  const signer = await ed25519Signer(RING_A);
  assert.equal(
    await signer.sign(new Uint8Array()),
    toBase64Url(
      bytes(
        "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
      ),
    ),
  );
  assert.deepEqual([signer.keyId, signer.algorithm], ["a", "Ed25519"]);
});

test("both halves accept the signature, and refuse a changed payload, a changed signature and an unknown key", async () => {
  const signer = await ed25519Signer(RING_A);
  const signature = await signer.sign(PAYLOAD);
  const changed = `${signature.slice(0, 5)}${signature[5] === "A" ? "B" : "A"}${signature.slice(6)}`;
  for (const half of [signer, await ed25519Verifier({ a: PUBLIC_A })]) {
    assert.equal(await half.verify("a", PAYLOAD, signature), true);
    assert.equal(await half.verify("a", new TextEncoder().encode("refund 4418"), signature), false);
    assert.equal(await half.verify("a", PAYLOAD, changed), false);
    assert.equal(await half.verify("b", PAYLOAD, signature), false);
    assert.deepEqual([half.hasKey?.("a"), half.hasKey?.("b"), half.hasKey?.("__proto__")], [true, false, false]);
  }
});

test("another key's signature is refused under this key's id", async () => {
  const other = await ed25519Signer({ publicKeys: { a: PUBLIC_B }, current: "a", privateKey: PRIVATE_B });
  const verifier = await ed25519Verifier({ a: PUBLIC_A });
  assert.equal(await verifier.verify("a", PAYLOAD, await other.sign(PAYLOAD)), false);
});

test("a malformed signature, key id or payload resolves to false instead of throwing", async () => {
  const signer = await ed25519Signer(RING_A);
  const signature = await signer.sign(PAYLOAD);
  const verifier = (await ed25519Verifier({ a: PUBLIC_A })) as unknown as {
    verify(...args: unknown[]): Promise<boolean>;
  };
  for (const bad of ["", `${signature}=`, `${signature}A`, signature.slice(4), "!".repeat(86), null, 7]) {
    assert.equal(await verifier.verify("a", PAYLOAD, bad), false, String(bad));
  }
  assert.equal(await verifier.verify(7, PAYLOAD, signature), false);
  assert.equal(await verifier.verify("a", "refund 4417", signature), false);
});

test("sign() refuses a payload that is not bytes", async () => {
  const signer = await ed25519Signer(RING_A);
  await assert.rejects(signer.sign("refund 4417" as unknown as Uint8Array), isRefusal("invalid_pending", /bytes/));
});

test("a replaced key still verifies while it is in the ring, and new signatures use the new key", async () => {
  const before = await (await ed25519Signer(RING_A)).sign(PAYLOAD);
  const publicKeys = { a: PUBLIC_A, b: PUBLIC_B };
  const rotated = await ed25519Signer({ publicKeys, current: "b", privateKey: PRIVATE_B });
  assert.equal(rotated.keyId, "b");
  assert.equal(await rotated.verify("a", PAYLOAD, before), true);
  const after = await rotated.sign(PAYLOAD);
  assert.equal(await rotated.verify("b", PAYLOAD, after), true);
  assert.equal(await rotated.verify("a", PAYLOAD, after), false);
});

test("the check-only half can't sign", async () => {
  const verifier: SignatureVerifier = await ed25519Verifier({ a: PUBLIC_A });
  assert.equal("sign" in verifier || "keyId" in verifier, false);
  // @ts-expect-error: a check-only verifier is not a signer.
  const signer: ApprovalSigner = verifier;
  assert.equal(signer.sign, undefined);
});

test("a private key as 32 raw bytes is refused with an error that names PKCS#8", async () => {
  await refusesRing({ ...RING_A, privateKey: bytes(RAW_PRIVATE_A) }, /PKCS#8/);
});

test("a damaged private key, or one of another key pair, is found when the signer is made", async () => {
  await refusesRing({ ...RING_A, privateKey: PRIVATE_A.slice(0, 40) }, /private key could not be read/);
  await refusesRing({ ...RING_A, privateKey: "key" }, /PKCS#8/);
  await refusesRing({ ...RING_A, privateKey: PRIVATE_B }, /private key does not belong to the public key "a"/);
});

test("a ring with no key, a bad key id, a bad public key or an unknown current key is refused", async () => {
  await refusesRing({ ...RING_A, publicKeys: {} }, /at least one/);
  await refusesRing({ ...RING_A, publicKeys: null }, /key id/);
  await refusesRing(undefined, /object/);
  await refusesRing({ ...RING_A, publicKeys: { "bad id": PUBLIC_A } }, /key id/);
  await refusesRing({ ...RING_A, publicKeys: { a: PUBLIC_A.slice(1) } }, /"a" must be a Uint8Array of 32 bytes/);
  await refusesRing({ ...RING_A, current: "b" }, /names the key "b", which publicKeys lacks/);
  await assert.rejects(ed25519Verifier({}), isRefusal("invalid_key_ring", /at least one/));
});

test("a weak public key, such as one that is all zeros, is refused, because anyone can sign for it", async () => {
  const weak = [
    "0000000000000000000000000000000000000000000000000000000000000000",
    "0100000000000000000000000000000000000000000000000000000000000000",
    "0100000000000000000000000000000000000000000000000000000000000080",
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
  ];
  for (const key of weak) {
    await assert.rejects(ed25519Verifier({ a: PUBLIC_A, b: bytes(key) }), isRefusal("invalid_key_ring", /"b" is weak/));
  }
});

/** y plus p, the prime 2^255 - 19: a second spelling of the same coordinate, which RFC 8032 refuses to decode. */
const respelled = (y: number) => bytes(`${(0xed + y).toString(16)}${"ff".repeat(30)}7f`);
const littleEndian = (y: number) => bytes(`${y.toString(16).padStart(2, "0")}${"00".repeat(31)}`);

test("a public key that is not a point on the curve is refused by both functions", async () => {
  // No x fits y = 2, and 3 is a point's y in its one canonical spelling only.
  for (const [name, key] of Object.entries({ "off the curve": littleEndian(2), respelled: respelled(3) })) {
    for (const signBit of [0, 0x80]) {
      const damaged = key.slice();
      damaged[31] = (damaged[31] ?? 0) | signBit;
      const refused = isRefusal("invalid_key_ring", /the public key "b" is not a valid Ed25519 public key/);
      const publicKeys = { a: PUBLIC_A, b: damaged };
      await assert.rejects(ed25519Verifier(publicKeys), refused, `${name}, sign bit ${signBit}`);
      await assert.rejects(ed25519Signer({ ...RING_A, publicKeys }), refused, `${name}, sign bit ${signBit}`);
    }
  }
  await ed25519Verifier({ a: littleEndian(3) });
});

test("every real public key is accepted, whichever its sign bit", async () => {
  // The public keys of RFC 8032's test vectors 3 and SHA(abc); A and B above are its first two.
  const published = [
    "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
    "ec172b93ad5e563bf4932c70e1245034c35467ef2efd4d64ebf819683467e2bf",
  ].map(bytes);
  const generated = await Promise.all(
    Array.from({ length: 200 }, async () => (await newLeaseKeys("k")).publicKeys.k as Uint8Array),
  );
  const keys = [PUBLIC_A, PUBLIC_B, ...published, ...generated];
  const signBits = new Set(keys.map((key) => (key[31] ?? 0) & 0x80));
  assert.equal(signBits.size, 2, "the keys must cover both sign bits");
  await ed25519Verifier(Object.fromEntries(keys.map((key, index) => [`k${index}`, key])));
});

test("changing the arrays after the call changes nothing", async () => {
  const publicKey = PUBLIC_A.slice();
  const privateKey = PRIVATE_A.slice();
  const making = ed25519Signer({ publicKeys: { a: publicKey }, current: "a", privateKey });
  publicKey.fill(7);
  privateKey.fill(7);
  const signer = await making;
  assert.equal(await signer.verify("a", PAYLOAD, await signer.sign(PAYLOAD)), true);
});

const LEASE = {
  scope: {
    tools: ["add_to_cart"],
    allowedHosts: ["www.shop.example"],
    allowedMethods: ["POST"],
    maxUnitPriceUsd: 50,
    maxDailyOps: 3,
  },
  expiresAt: "2026-12-31T00:00:00.000Z",
  policyVersion: "p1",
} as const;

test("a lease verifies with the check-only half, which tells a changed lease from an unknown key", async () => {
  const lease = await signLease(LEASE, await ed25519Signer(RING_A), { now: NOW });
  const causeUnder = async (record: unknown, publicKeys: Record<string, Uint8Array>) => {
    const check = await verifyLease(record, { signer: await ed25519Verifier(publicKeys), now: NOW });
    return check.ok ? "ok" : check.cause;
  };
  assert.equal(await causeUnder(lease, { a: PUBLIC_A }), "ok");
  const changed = { ...lease, scope: { ...lease.scope, maxUnitPriceUsd: 5000 } };
  assert.equal(await causeUnder(changed, { a: PUBLIC_A }), "invalid_signature");
  assert.equal(await causeUnder(lease, { b: PUBLIC_B }), "unknown_key");
});

test("a lease signed before the switch to Ed25519 is one with an unknown key", async () => {
  const lease = await signLease(LEASE, testSigner(), { now: NOW });
  const check = await verifyLease(lease, { signer: await ed25519Signer(RING_A), now: NOW });
  assert.deepEqual(check, { ok: false, cause: "unknown_key" });
});

const PLAN = {
  steps: [{ id: "s1", class: "pivot" as const, tool: "refund", input: CALL.input, summary: "Refund the order" }],
  state: [],
  expiresInMs: 60_000,
};

test("signPending() and signPlan() refuse the Ed25519 signer, whatever they are asked to sign", async () => {
  const signer = await ed25519Signer(RING_A);
  const refused = isRefusal("invalid_pending", /Ed25519/);
  await assert.rejects(signPending({ kind: "approval", ...CALL }, signer), refused);
  await assert.rejects(signPending({ kind: "clarification", ...CALL, question: "Which order?" }, signer), refused);
  await assert.rejects(signPending({ kind: "approval", ...CALL, app: { user: "ada" } }, { ...signer }), refused);
  await assert.rejects(signPlan(PLAN, signer), isRefusal("invalid_plan", /Ed25519/));
});

/** The test signer's records, checked by a signer that accepts every signature and carries `algorithm`. */
async function checksWith(algorithm: string | undefined) {
  const signer: ApprovalSigner = {
    ...testSigner(),
    verify: async () => true,
    ...(algorithm === undefined ? {} : { algorithm }),
  };
  const pending = await signPending({ kind: "approval", ...CALL }, testSigner());
  const resolution: Resolution = { requestId: pending.id, decision: "allow" };
  const check = await verifyResolution(pending, resolution, { signer, call: CALL });
  const plan = await signPlan(PLAN, testSigner(), { now: NOW });
  const step = await verifyPlanBeforeStep(
    plan,
    { stepId: "s1", tool: "refund", input: CALL.input },
    { signer, ledger: memoryPlanLedger(), readState: async () => [], now: NOW },
  );
  return [check.ok ? "ok" : check.cause, step];
}

test("checking an approval or a plan refuses the Ed25519 mark, even when the signature would verify", async () => {
  assert.deepEqual(await checksWith("Ed25519"), ["signature_invalid", "tampered"]);
});

test("a signer whose mark can't be read, or that is missing, makes a plan check answer tampered", async () => {
  const plan = await signPlan(PLAN, testSigner(), { now: NOW });
  const unreadable = {
    ...testSigner(),
    get algorithm(): string {
      throw new Error("no mark");
    },
  };
  for (const signer of [unreadable, undefined as unknown as ApprovalSigner]) {
    const step = await verifyPlanBeforeStep(
      plan,
      { stepId: "s1", tool: "refund", input: CALL.input },
      { signer, ledger: memoryPlanLedger(), readState: async () => [], now: NOW },
    );
    assert.equal(step, "tampered");
  }
});

test("a request signed by hand with an Ed25519 key is refused by both halves", async () => {
  const signer = await ed25519Signer(RING_A);
  const { algorithm: _mark, ...unmarked } = signer;
  const pending = await signPending({ kind: "approval", ...CALL }, unmarked);
  const causeUnder = async (by: SignatureVerifier) => {
    const options = { signer: by as ApprovalSigner, call: CALL };
    const check = await verifyResolution(pending, { requestId: pending.id, decision: "allow" }, options);
    return check.ok ? "ok" : check.cause;
  };
  assert.equal(await causeUnder(unmarked), "ok", "only the mark stands in the way");
  assert.equal(await causeUnder(signer), "signature_invalid");
  assert.equal(await causeUnder(await ed25519Verifier({ a: PUBLIC_A })), "signature_invalid");
});

test("an app's own signer without a mark, or with another one, still works for approvals", async () => {
  assert.deepEqual(await checksWith(undefined), ["ok", "ok"]);
  assert.deepEqual(await checksWith("HMAC"), ["ok", "ok"]);
  assert.equal(testSigner().algorithm, undefined);
});

test("no property or printed form of either half holds a key", async () => {
  const signer = await ed25519Signer(RING_A);
  for (const half of [signer, await ed25519Verifier({ a: PUBLIC_A })]) {
    const text = JSON.stringify(half) + Object.values(half).map(String).join("");
    assert.ok(!text.includes(toBase64Url(PUBLIC_A)) && !text.includes(RAW_PRIVATE_A));
    assert.ok(Object.isFrozen(half));
  }
  assert.equal(fromBase64Url(await signer.sign(PAYLOAD))?.length, 64);
});
