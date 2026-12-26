// Leases under Ed25519 keys: a pipeline that holds public keys alone approves a lease signed elsewhere, and a harness
// refuses such a key for its approvals.
import assert from "node:assert/strict";
import { type ApprovalSigner, ed25519Signer, ed25519Verifier } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { isHarnessError } from "@buildanagent/harness";
import { createHarness } from "@buildanagent/harness/server";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { APPROVED, ASKED, buy, leaseOf, leasing, outcome, REFUSED, registry, signer, tampered } from "./web-helpers.js";

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
// A published test key, from RFC 8032 section 7.1, with the private half in PKCS#8 form.
const PRIVATE_KEY = bytes(
  "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
);
const PUBLIC_KEYS = { owner: bytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a") };
const ownerSigner = () => ed25519Signer({ publicKeys: PUBLIC_KEYS, current: "owner", privateKey: PRIVATE_KEY });

test("a pipeline that holds only public keys approves a lease signed elsewhere, and refuses a changed one", async () => {
  const lease = await leaseOf({ by: await ownerSigner() });
  const verifier = await ed25519Verifier(PUBLIC_KEYS);
  assert.equal(await outcome(leasing([lease], { signer: verifier }), buy()), APPROVED);
  assert.equal(await outcome(leasing([tampered(lease)], { signer: verifier }), buy()), REFUSED);
});

test("under a new key id, a lease signed with the old secret key is ignored after the switch", async () => {
  const older = await leaseOf({ scope: { denyTools: ["place_order"] } });
  const config = leasing([older], { signer: await ed25519Verifier(PUBLIC_KEYS) });
  assert.equal(await outcome(config, buy()), ASKED);
  assert.equal(await outcome(config, buy({}, "place_order")), ASKED);
});

test("under a reused key id, a lease signed with the old secret key reads as changed, and its tools are refused", async () => {
  const older = await leaseOf({ scope: { denyTools: ["place_order"] } });
  const verifier = await ed25519Verifier({ [older.keyId]: PUBLIC_KEYS.owner });
  const config = leasing([older], { signer: verifier });
  assert.equal(await outcome(config, buy()), REFUSED);
  assert.equal(await outcome(config, buy({}, "place_order")), REFUSED);
});

test("createHarness() throws for an Ed25519 signer, and accepts one without a mark or with another", async () => {
  const model = createModel({ adapter: new ScriptedModel([]), id: "scripted-model", retries: 0 }) as Model;
  const make = (by: ApprovalSigner) => () => createHarness({ registry, model, system: "s", signer: by });
  assert.throws(
    make(await ownerSigner()),
    (error) => isHarnessError(error) && error.code === "invalid_permission_config" && /Ed25519/.test(error.message),
  );
  assert.doesNotThrow(make(signer));
  assert.doesNotThrow(make({ ...signer, algorithm: "HMAC" }));
});
