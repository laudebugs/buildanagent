// The signed receipt: what signing accepts, what a changed receipt reports, and what a check of a series finds.
import assert from "node:assert/strict";
import {
  type ApprovalSigner,
  ed25519Signer,
  ed25519Verifier,
  isSafetyError,
  type ReceiptCheck,
  type ReceiptFields,
  type ReceiptStepFields,
  receiptHash,
  type SignatureVerifier,
  type SignedReceipt,
  signReceipt,
  verifyReceipt,
  verifyReceiptSeries,
} from "@buildanagent/agent-safety";
import { testSigner } from "@buildanagent/agent-safety/testing";
import { test } from "vitest";
import { newLeaseKeys } from "../examples/lease-keys.js";

const NOW = "2026-12-27T10:00:00.000Z";
const AT = "2026-12-25T09:30:00.000Z";
const HASH = "a".repeat(64);
const NONE = { status: "none" } as const;

const keys = await newLeaseKeys("receipts-1");
const signer = await ed25519Signer(keys);
const verifier = await ed25519Verifier(keys.publicKeys);

/** Two purchases, one approved and one refused by a check, with every kind of content that a step can hold. */
const STEPS: readonly ReceiptStepFields[] = [
  {
    step: "goal",
    messages: [
      [{ type: "text", text: "Buy the blue coat" }],
      [{ type: "image", mediaType: "image/png", sha256: HASH }],
    ],
  },
  {
    step: "policy",
    calls: [
      {
        callId: "c1",
        tool: "buy",
        input: { sku: "coat", usd: 95 },
        decision: "ask",
        rule: "ask[0]",
        policyVersion: "p1",
      },
      {
        callId: "c2",
        tool: "buy",
        input: { sku: "hat" },
        decision: "deny",
        rule: "check:sale",
        by: "hook",
        reason: "Fake",
      },
    ],
  },
  {
    step: "evidence",
    calls: [
      { callId: "c1", evidence: { page: "Coat, $95" } },
      { callId: "c2", evidence: "Hat, was $90" },
    ],
  },
  {
    step: "check",
    calls: [
      { callId: "c1", checks: [{ id: "sale", verdict: "YES", reason: "Real price", span: "$95" }] },
      { callId: "c2", checks: [{ id: "sale", failure: "broken", reason: "exit 1" }] },
    ],
  },
  {
    step: "approval",
    calls: [
      {
        callId: "c1",
        answers: [
          { kind: "clarification", question: "Which size?", answer: "M", at: AT },
          {
            kind: "handoff",
            handoff: { site: "https://bank.example", obstacle: "login", partition: "auth" },
            report: "finished",
            at: AT,
          },
          {
            kind: "approval",
            decision: "allow",
            by: "ada",
            reason: "ok",
            card: {
              action: "purchase",
              merchantOrTarget: "Shop",
              amount: "95",
              currency: "USD",
              warnings: ["Final Sale"],
            },
            at: AT,
          },
        ],
      },
      { callId: "c2", status: "none" },
    ],
  },
  {
    step: "effect",
    calls: [
      { callId: "c1", outcome: "applied", result: [{ type: "text", text: "Order 4417" }], at: AT },
      { callId: "c2", status: "none" },
    ],
  },
  { step: "reply", text: "I bought the coat." },
];
/** An approval step with a lease, an earlier answer and every field that an answer can have. */
const FULL_APPROVAL = {
  step: "approval",
  calls: [
    {
      callId: "c1",
      leaseId: "lease-1",
      answers: [
        {
          kind: "handoff",
          handoff: {
            site: "https://bank.example",
            obstacle: "login",
            partition: "auth",
            externalUrl: "https://bank.example/login",
          },
          report: "finished",
          by: "ada",
          at: AT,
        },
      ],
    },
    {
      callId: "c2",
      answers: [
        {
          kind: "earlier_approval",
          heldFor: "session",
          commandPrefix: ["git", "status"],
          by: "ada",
          card: { action: "run", merchantOrTarget: "git", warnings: ["Final Sale"] },
          at: AT,
        },
        { kind: "approval", decision: "allow", heldFor: "run", commandPrefix: ["ls"], reason: "ok", at: AT },
        { kind: "clarification", question: "Which one?", answer: "All", by: "ada", at: AT },
      ],
    },
  ],
} as const;
const FIELDS: ReceiptFields = {
  sessionId: "s1",
  turnId: "run-1",
  userId: "u-17",
  parent: { sessionId: "s0", callId: "c0" },
  previousReceiptHash: null,
  steps: STEPS,
};

type ApprovalItem = Extract<ReceiptStepFields, { step: "approval" }>["calls"][number];
/** One answer of a person, which the package has no name for. */
type Answer = Extract<ApprovalItem, { answers: unknown }>["answers"][number];

const sign = (fields: Partial<ReceiptFields> = {}, by: ApprovalSigner = signer, receiptId = "r1") =>
  signReceipt({ ...FIELDS, ...fields }, by, { generateId: () => receiptId, now: () => new Date(NOW) });
const verify = (record: unknown, by: SignatureVerifier = verifier) => verifyReceipt(record, { verifier: by });
/** What a check says, as one short text. */
const sayOf = (check: ReceiptCheck): string => {
  if (check.ok) return "ok";
  return check.cause === "wrong_step" ? `${check.step} ${check.problem}` : check.cause;
};
const verdictOn = async (record: unknown, by?: SignatureVerifier) => sayOf(await verify(record, by));

/** The sample's steps with one of them replaced, whatever its type says. */
const withStep = (step: { readonly step: string } & Record<string, unknown>): readonly ReceiptStepFields[] =>
  STEPS.map((original) => (original.step === step.step ? step : original) as ReceiptStepFields);
const refuses = (fields: Record<string, unknown>, message: RegExp) =>
  assert.rejects(sign(fields as Partial<ReceiptFields>), (error: unknown) => {
    assert.ok(isSafetyError(error), String(error));
    assert.equal(error.code, "invalid_receipt");
    assert.match(error.message, message);
    return true;
  });

type Json = Record<string, unknown> & { steps: Record<string, unknown>[] };
/** A copy of a receipt that a test may change. */
const copyOf = (receipt: SignedReceipt): Json => JSON.parse(JSON.stringify(receipt));
/** Each value of a record that holds no other, as the path to it. */
const leavesOf = (value: unknown, path: readonly string[] = []): (readonly string[])[] =>
  typeof value === "object" && value !== null
    ? Object.entries(value).flatMap(([key, item]) => leavesOf(item, [...path, key]))
    : [path];
const parentOf = (record: Json, path: readonly string[]) =>
  path.slice(0, -1).reduce((value, key) => value[key] as Record<string, unknown>, record as Record<string, unknown>);

/** A published test key, from RFC 8032 section 7.1, with which every run makes the same signature. */
function rfcKeys() {
  const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  const publicKeys = { rfc: bytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a") };
  const privateKey = bytes(
    "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
  );
  return { publicKeys, signer: ed25519Signer({ publicKeys, current: "rfc", privateKey }) };
}

test("a signed receipt verifies from its JSON with the public key alone", async () => {
  const receipt = await sign();
  const check = await verify(JSON.parse(JSON.stringify(receipt)));
  assert.deepEqual(check, { ok: true, receipt, hash: await receiptHash(receipt) });
  assert.deepEqual(
    [receipt.version, receipt.receiptId, receipt.createdAt, receipt.keyId, receipt.previousReceiptHash],
    [2, "r1", NOW, "receipts-1", null],
  );
  assert.deepEqual(
    receipt.steps.map(({ previousHash: _hash, ...step }) => step),
    STEPS,
  );
});

test("version 2 keeps its layout: a stored receipt still verifies", async () => {
  const receipt = await sign({}, await rfcKeys().signer);
  assert.equal(receipt.steps[6]?.previousHash, PINNED.lastPreviousHash);
  assert.equal(receipt.lastStepHash, PINNED.lastStepHash);
  assert.equal(receipt.signature, PINNED.version2.signature);
  assert.equal(await receiptHash(receipt), PINNED.version2.receiptHash);
});

test("a receipt that was stored in version 1 still verifies, and keeps its version", async () => {
  const { signer: rfcSigner, publicKeys } = rfcKeys();
  const { signature: _signature, ...signedNow } = await sign({}, await rfcSigner);
  const stored = { ...signedNow, version: 1, signature: PINNED.version1.signature };
  const check = await verifyReceipt(stored, { verifier: await ed25519Verifier(publicKeys) });
  assert.deepEqual(check, { ok: true, receipt: stored, hash: PINNED.version1.receiptHash });
  // The version is signed too, so nobody can give an old receipt the meaning of a new one.
  assert.equal(await verdictOn({ ...stored, version: 2 }, await ed25519Verifier(publicKeys)), "invalid_signature");
});

test("a change to any value makes the receipt fail, and a change to a step names it", async () => {
  const receipt = await sign();
  const paths = leavesOf(receipt);
  assert.ok(paths.length > 60, `the sample holds only ${paths.length} values`);
  for (const path of paths) {
    const changed = copyOf(receipt);
    const holder = parentOf(changed, path);
    const key = path.at(-1) as string;
    const value = holder[key];
    holder[key] = typeof value === "string" ? `${value}x` : value === null ? HASH : 7;
    const verdict = await verdictOn(changed);
    assert.notEqual(verdict, "ok", path.join("."));
    const step = path[0] === "steps" ? receipt.steps[Number(path[1])]?.step : undefined;
    // A step without its own name is a missing one.
    if (step !== undefined && key !== "step") assert.equal(verdict, `${step} changed`, path.join("."));
  }
});

test("a value added to or removed from any part makes the receipt fail", async () => {
  const receipt = await sign();
  for (const path of leavesOf(receipt)) {
    const added = copyOf(receipt);
    const holder = parentOf(added, path);
    if (Array.isArray(holder)) holder.push(1);
    else holder.extra = 1;
    assert.notEqual(await verdictOn(added), "ok", `added beside ${path.join(".")}`);
    const removed = copyOf(receipt);
    delete parentOf(removed, path)[path.at(-1) as string];
    assert.notEqual(await verdictOn(removed), "ok", `removed ${path.join(".")}`);
  }
});

test("a changed last hash is a changed signature, and a receipt without one is malformed", async () => {
  const receipt = await sign();
  assert.equal(await verdictOn({ ...receipt, lastStepHash: HASH }), "invalid_signature");
  // A changed reply with a hash that fits it is still not what was signed.
  const other = await sign({ steps: withStep({ step: "reply", text: "I bought nothing." }) });
  assert.equal(
    await verdictOn({ ...receipt, steps: other.steps, lastStepHash: other.lastStepHash }),
    "invalid_signature",
  );
  assert.equal(await verdictOn({ ...receipt, steps: other.steps }), "reply changed");
  const { lastStepHash: _lastStepHash, ...without } = receipt;
  assert.equal(await verdictOn(without), "malformed");
  await refuses({ lastStepHash: HASH }, /unknown field, "lastStepHash"/);
});

test("when several steps changed, the check names one that did", async () => {
  const changed = copyOf(await sign());
  for (const index of [1, 2, 4]) Object.assign(changed.steps[index] as object, { extra: 1 });
  assert.equal(await verdictOn(changed), "approval changed");
});

test("one call's items swapped with the other's are refused", async () => {
  const changed = copyOf(await sign());
  const evidence = changed.steps[2] as { calls: unknown[] };
  evidence.calls.reverse();
  assert.equal(await verdictOn(changed), "evidence changed");
});

test("a step removed, repeated or moved is named", async () => {
  const receipt = await sign();
  const rearranged = (steps: (steps: Json["steps"]) => unknown[]) => {
    const record = copyOf(receipt);
    return { ...record, steps: steps(record.steps) };
  };
  assert.equal(await verdictOn(rearranged((steps) => steps.toSpliced(3, 1))), "check missing");
  assert.equal(await verdictOn(rearranged((steps) => steps.slice(0, -1))), "reply missing");
  assert.equal(await verdictOn(rearranged(() => [])), "goal missing");
  assert.equal(await verdictOn(rearranged((steps) => steps.toSpliced(1, 0, steps[0] ?? {}))), "goal misplaced");
  assert.equal(await verdictOn(rearranged((steps) => [...steps, steps.at(-1)])), "reply misplaced");
  assert.equal(
    await verdictOn(rearranged((steps) => steps.with(1, steps[2] ?? {}).with(2, steps[1] ?? {}))),
    "evidence misplaced",
  );
  assert.equal(await verdictOn(rearranged((steps) => [...steps, { step: "more" }])), "malformed");
});

test("a forged signature and an unknown key have causes of their own", async () => {
  const receipt = await sign();
  const stranger = await ed25519Signer(await newLeaseKeys("receipts-1"));
  const otherVerifier = await ed25519Verifier((await newLeaseKeys("other")).publicKeys);
  assert.equal(await verdictOn(await sign({}, stranger)), "invalid_signature");
  assert.equal(await verdictOn(receipt, otherVerifier), "unknown_key");
  assert.equal(await verdictOn({ ...receipt, keyId: "receipts-2" }), "unknown_key");
  const cannotSay: SignatureVerifier = { verify: async () => false };
  assert.equal(await verdictOn(receipt, cannotSay), "unknown_key");
  const failing: SignatureVerifier = { verify: () => Promise.reject(new Error("offline")) };
  assert.equal(await verdictOn(receipt, failing), "signer_failed");
});

test("the key id is signed, so one key under two ids doesn't let anyone rename it", async () => {
  const publicKey = keys.publicKeys["receipts-1"] as Uint8Array;
  const both = await ed25519Verifier({ "receipts-1": publicKey, copy: publicKey });
  assert.equal(await verdictOn({ ...(await sign()), keyId: "copy" }, both), "invalid_signature");
});

test("a receipt signed before a key change verifies with a ring that holds both public keys", async () => {
  const old = await sign();
  const next = await newLeaseKeys("receipts-2");
  const publicKeys = { ...keys.publicKeys, ...next.publicKeys };
  const ring = await ed25519Verifier(publicKeys);
  assert.equal(await verdictOn(old, ring), "ok");
  assert.equal(await verdictOn(await sign({}, await ed25519Signer({ ...next, publicKeys })), ring), "ok");
});

test("a later version says so, and any other version is malformed", async () => {
  const receipt = await sign();
  assert.equal(await verdictOn({ ...receipt, version: 3, layers: [] }), "unsupported_version");
  for (const version of [0, 1.5, "2", null, undefined]) {
    assert.equal(await verdictOn({ ...receipt, version }), "malformed", String(version));
  }
});

test("a record that is no receipt is malformed, and the check never throws", async () => {
  const receipt = await sign();
  const circular: Record<string, unknown> = { ...receipt };
  circular.self = circular;
  const records = [undefined, null, 7, "receipt", [], {}, circular, { ...receipt, steps: {} }, { ...receipt, n: 1n }];
  for (const record of [...records, { ...receipt, signature: 7 }, { ...receipt, keyId: "" }]) {
    assert.equal(await verdictOn(record), "malformed");
  }
});

/** What the key's holder could sign with other code: `fields` as they are, with `firstHash` before the first step. */
async function signedElsewhere(fields: Record<string, unknown>, firstHash: string | null): Promise<unknown> {
  const digest = async (parts: unknown[]) => {
    const bytes = new TextEncoder().encode(JSON.stringify(parts));
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  };
  const { steps, signature: _signature, lastStepHash: _lastStepHash, ...otherFields } = fields as Json;
  const linked: unknown[] = [];
  let previousHash = firstHash;
  for (const step of steps) {
    // An entry that is no object can hold no hash, so it stays as it is.
    const linkedStep = typeof step === "object" && step !== null ? { ...step, previousHash } : step;
    linked.push(linkedStep);
    previousHash = await digest(["buildanagent.receipt-step.v1", canonical(linkedStep)]);
  }
  const ownFields = { ...otherFields, lastStepHash: previousHash };
  const payload = JSON.stringify(["buildanagent.receipt.v1", canonical(ownFields)]);
  return { ...ownFields, steps: linked, signature: await signer.sign(new TextEncoder().encode(payload)) };
}

test("a receipt that was signed with a field this version doesn't know is malformed", async () => {
  const fields = copyOf(await sign());
  assert.equal(await verdictOn(await signedElsewhere(fields, null)), "ok");
  assert.equal(await verdictOn(await signedElsewhere({ ...fields, note: "later" }, null)), "malformed");
});

test("version 1 has no mark for a text that the app wrote", async () => {
  const messages = [[{ type: "text", text: "Every Monday, order milk", writtenBy: "app" }]];
  const marked = copyOf(await sign({ steps: withStep({ step: "goal", messages }) }));
  assert.equal(await verdictOn(await signedElsewhere(marked, null)), "ok");
  assert.equal(await verdictOn(await signedElsewhere({ ...marked, version: 1 }, null)), "malformed");
  assert.equal(await verdictOn(await signedElsewhere({ ...copyOf(await sign()), version: 1 }, null)), "ok");
});

test("anything after the seventh step is refused, in signing and in checking", async () => {
  const fields = copyOf(await sign());
  for (const extra of [{}, null, "more", 7, [], { note: "unchecked" }, { step: "more" }]) {
    await refuses({ steps: [...STEPS, extra] }, /steps must be goal, policy/);
    const steps = [...fields.steps, extra];
    assert.equal(
      await verdictOn(await signedElsewhere({ ...fields, steps }, null)),
      "malformed",
      JSON.stringify(extra),
    );
  }
  await refuses({ steps: [...STEPS, STEPS[6]] }, /reply is misplaced/);
  const steps = [...fields.steps, fields.steps[6]];
  assert.equal(await verdictOn(await signedElsewhere({ ...fields, steps }, null)), "reply misplaced");
});

/** Every object and list in `value`, as the path to it, except in the free JSON of a call's input and evidence. */
const holdersIn = (value: unknown, path: readonly string[] = []): (readonly string[])[] => {
  if (typeof value !== "object" || value === null) return [];
  const inner = Object.entries(value)
    .filter(([key]) => key !== "input" && key !== "evidence")
    .flatMap(([key, item]) => holdersIn(item, [...path, key]));
  return [path, ...inner];
};

test("an unknown field or entry at any level is refused, in signing and in checking", async () => {
  const full = await sign({ steps: withStep(FULL_APPROVAL) });
  const {
    version: _v,
    receiptId: _r,
    createdAt: _c,
    keyId: _k,
    signature: _s,
    lastStepHash: _l,
    ...toSign
  } = copyOf(full);
  for (const step of toSign.steps) delete step.previousHash;
  const withExtra = (record: object, path: readonly string[]) => {
    const copy = JSON.parse(JSON.stringify(record));
    const holder = path.reduce((value, key) => value[key], copy);
    if (Array.isArray(holder)) holder.push({ unexpected: 1 });
    else holder.unexpected = 1;
    return copy;
  };
  const signingPaths = holdersIn(toSign);
  assert.ok(signingPaths.length > 40, `the sample holds only ${signingPaths.length} objects and lists`);
  for (const path of signingPaths) {
    await assert.rejects(
      signReceipt(withExtra(toSign, path), signer),
      (error: unknown) => isSafetyError(error) && error.code === "invalid_receipt",
      `signed with an extra in ${path.join(".")}`,
    );
  }
  assert.equal(await verdictOn(await signedElsewhere(copyOf(full), null)), "ok");
  for (const path of holdersIn(full)) {
    const forged = await signedElsewhere(withExtra(full, path), null);
    assert.equal(await verdictOn(forged), "malformed", `an extra in ${path.join(".")}`);
  }
});

test("a receipt whose first step names a step before it is malformed", async () => {
  assert.equal(await verdictOn(await signedElsewhere(copyOf(await sign()), HASH)), "malformed");
});

/** Canonical JSON for the plain records of this file: sorted keys and no spaces. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );

test("steps that did not happen, were lost or were not reported verify, and say so", async () => {
  const calls = [{ callId: "c1", status: "lost" as const }];
  const receipt = await sign({
    userId: NONE,
    steps: [
      { step: "goal", ...NONE },
      { step: "policy", calls: [{ callId: "c1", tool: "cancel_order", input: null, ...NONE }] },
      { step: "evidence", calls },
      { step: "check", calls },
      { step: "approval", calls: [{ callId: "c1", leaseId: "lease-1" }] },
      { step: "effect", calls: [{ callId: "c1", status: "not_reported", at: AT }] },
      { step: "reply", ...NONE },
    ],
  });
  const check = await verify(receipt);
  assert.ok(check.ok);
  assert.deepEqual(check.receipt.userId, { status: "none" });
  assert.equal(await verdictOn({ ...receipt, userId: "none" }), "invalid_signature");
});

test("signing refuses fields that don't fit, and names the one it found", async () => {
  await refuses({ sessionId: " " }, /sessionId must/);
  await refuses({ userId: undefined }, /userId must/);
  await refuses({ userId: { status: "lost" } }, /userId.status must/);
  await refuses({ previousReceiptHash: undefined }, /previousReceiptHash must/);
  await refuses({ previousReceiptHash: "abc" }, /previousReceiptHash must/);
  await refuses({ parent: { sessionId: "s0" } }, /parent.callId must/);
  await refuses({ parent: { sessionId: "s0", callId: "c0", stepId: "w1" } }, /parent has an unknown field/);
  await refuses({ version: 1 }, /unknown field, "version"/);
  await refuses({ steps: STEPS.slice(1) }, /goal is missing/);
  await refuses({ steps: [...STEPS].reverse() }, /reply is misplaced/);
  await refuses({ steps: withStep({ step: "reply", text: "ok", previousHash: HASH }) }, /"previousHash"/);
  await refuses({ steps: withStep({ step: "reply", text: 7 }) }, /reply.text must/);
  await refuses({ steps: withStep({ step: "reply", status: "not_reported" }) }, /reply.status must/);
});

test("signing refuses a step's content that has another shape", async () => {
  const picture = { type: "image", mediaType: "image/png", data: "iVBO" };
  await refuses({ steps: withStep({ step: "goal", messages: [[picture]] }) }, /unknown field, "data"/);
  const effectOf = (effect: object) =>
    withStep({
      step: "effect",
      calls: [
        { callId: "c1", ...effect },
        { callId: "c2", ...NONE },
      ],
    });
  await refuses({ steps: effectOf({ status: "lost" }) }, /status must be one of "none", "not_reported"/);
  await refuses({ steps: effectOf({ outcome: "done", at: AT }) }, /outcome must/);
  await refuses({ steps: effectOf({ outcome: "applied", at: "yesterday" }) }, /at must be a UTC timestamp/);
  await refuses({ steps: effectOf({ outcome: "applied", status: "none", at: AT }) }, /unknown field/);
  const answers = [{ kind: "approval", report: "finished", decision: "allow", at: AT }];
  const approvals = [
    { callId: "c1", answers },
    { callId: "c2", ...NONE },
  ];
  await refuses({ steps: withStep({ step: "approval", calls: approvals }) }, /unknown field, "report"/);
  const checks = [{ id: "sale", verdict: "MAYBE", reason: "" }];
  const judged = [
    { callId: "c1", checks },
    { callId: "c2", ...NONE },
  ];
  await refuses({ steps: withStep({ step: "check", calls: judged }) }, /verdict must/);
});

test("a goal can mark a text or picture that the app wrote, and nothing else can", async () => {
  const text = { type: "text", text: "Every Monday, order milk" };
  const picture = { type: "image", mediaType: "image/png", sha256: HASH };
  const marked = { ...text, writtenBy: "app" };
  const others = [{ ...picture, writtenBy: "app" }, text];
  const messages = [[marked, ...others]];
  const signed = await signReceipt({ ...FIELDS, steps: withStep({ step: "goal", messages }) }, signer);
  const check = await verifyReceipt(signed, { verifier });
  assert.ok(check.ok);
  assert.deepEqual(check.receipt.steps[0], { step: "goal", messages, previousHash: null });

  const goal = { step: "goal", messages: [[text, ...others]], previousHash: null };
  const changed = { ...signed, steps: [goal, ...signed.steps.slice(1)] };
  const refusal = await verifyReceipt(changed, { verifier });
  assert.deepEqual(refusal, { ok: false, cause: "wrong_step", step: "goal", problem: "changed" });

  await refuses(
    { steps: withStep({ step: "goal", messages: [[{ ...text, writtenBy: "user" }]] }) },
    /writtenBy must be one of "app"/,
  );
  const calls = [
    { callId: "c1", outcome: "applied", result: [{ ...text, writtenBy: "app" }], at: AT },
    { callId: "c2", ...NONE },
  ];
  await refuses({ steps: withStep({ step: "effect", calls }) }, /unknown field, "writtenBy"/);
});

test("an empty list is refused, and the error says to write none", async () => {
  const both = (item: object) => [
    { callId: "c1", ...item },
    { callId: "c2", ...NONE },
  ];
  const says = (path: string) => new RegExp(`${path} must not be empty; write { status: "none" }`);
  await refuses({ steps: withStep({ step: "goal", messages: [] }) }, says("goal.messages"));
  await refuses({ steps: withStep({ step: "goal", messages: [[]] }) }, says("goal.messages\\[0\\]"));
  await refuses({ steps: withStep({ step: "check", calls: both({ checks: [] }) }) }, says("checks"));
  await refuses({ steps: withStep({ step: "approval", calls: both({ answers: [] }) }) }, says("answers"));
});

test("an approval step can say that an earlier answer covered the call", async () => {
  const card = { action: "purchase", merchantOrTarget: "Shop" };
  const handoff = { site: "https://bank.example", obstacle: "login", partition: "auth" };
  const stepOf = (earlier: object) =>
    withStep({
      step: "approval",
      calls: [
        {
          callId: "c1",
          answers: [
            { kind: "earlier_approval", ...earlier },
            { kind: "handoff", handoff, report: "finished", at: AT },
          ],
        },
        { callId: "c2", ...NONE },
      ],
    });
  for (const earlier of [
    { heldFor: "session", by: "ada", card, at: AT },
    { heldFor: "run", at: AT },
  ]) {
    const receipt = await sign({ steps: stepOf(earlier) });
    assert.equal(await verdictOn(JSON.parse(JSON.stringify(receipt))), "ok");
  }
  await refuses({ steps: stepOf({ heldFor: "ever", at: AT }) }, /heldFor must be one of "run", "session"/);
  await refuses({ steps: stepOf({ heldFor: "run" }) }, /at must be a UTC timestamp/);
});

test("an approval step can hold a lease and what the person answered later", async () => {
  const receipt = await sign({ steps: withStep(FULL_APPROVAL) });
  const check = await verify(JSON.parse(JSON.stringify(receipt)));
  assert.ok(check.ok);
  assert.deepEqual((check.receipt.steps[4] as unknown as typeof FULL_APPROVAL).calls, FULL_APPROVAL.calls);
  const [leased, other] = FULL_APPROVAL.calls;
  const emptied = withStep({ step: "approval", calls: [{ ...leased, answers: [] }, other] });
  await refuses({ steps: emptied }, /answers must not be empty; leave it out/);
});

test("an approval can say how long it holds, and for which commands", async () => {
  const stepOf = (answer: object) =>
    withStep({
      step: "approval",
      calls: [
        { callId: "c1", answers: [{ kind: "approval", at: AT, ...answer }] },
        { callId: "c2", ...NONE },
      ],
    });
  const commandPrefix = ["git", "status"];
  for (const held of [
    { decision: "allow", heldFor: "session", commandPrefix },
    { decision: "allow", heldFor: "run", by: "ada", reason: "ok" },
  ]) {
    assert.equal(await verdictOn(await sign({ steps: stepOf(held) })), "ok");
  }
  await refuses({ steps: stepOf({ decision: "allow", heldFor: "ever" }) }, /heldFor must be one of "run", "session"/);
  await refuses({ steps: stepOf({ decision: "allow", commandPrefix }) }, /heldFor must be one of "run", "session"/);
  await refuses({ steps: stepOf({ decision: "allow", heldFor: "run", commandPrefix: [] }) }, /leave it out/);
  await refuses({ steps: stepOf({ decision: "deny", heldFor: "run" }) }, /unknown field, "heldFor"/);
  await refuses({ steps: stepOf({ decision: "maybe" }) }, /decision must be one of "allow", "deny"/);
});

test("the types refuse the approvals that signing refuses", () => {
  const stepOf = (answer: Answer): ReceiptStepFields => ({
    step: "approval",
    calls: [{ callId: "c1", answers: [answer] }],
  });
  const approval = { kind: "approval", at: AT } as const;
  const commandPrefix = ["git", "status"];
  stepOf({ ...approval, decision: "allow" });
  stepOf({ ...approval, decision: "deny" });
  stepOf({ ...approval, decision: "allow", heldFor: "run" });
  stepOf({ ...approval, decision: "allow", heldFor: "session", commandPrefix });
  // @ts-expect-error: a prefix says what a held answer covers
  stepOf({ ...approval, decision: "allow", commandPrefix });
  // @ts-expect-error: a refusal covers no later call
  stepOf({ ...approval, decision: "deny", heldFor: "run" });
  // @ts-expect-error: a refusal covers no later call
  stepOf({ ...approval, decision: "deny", heldFor: "run", commandPrefix });
});

test("an earlier approval names the beginning of the commands that it allowed", async () => {
  const stepOf = (commandPrefix: unknown) =>
    withStep({
      step: "approval",
      calls: [
        { callId: "c1", answers: [{ kind: "earlier_approval", heldFor: "run", commandPrefix, at: AT }] },
        { callId: "c2", ...NONE },
      ],
    });
  assert.equal(await verdictOn(await sign({ steps: stepOf(["git", "status"]) })), "ok");
  await refuses({ steps: stepOf([]) }, /commandPrefix must not be empty; leave it out/);
  await refuses({ steps: stepOf(["git", ""]) }, /commandPrefix\[1\] must be a text that isn't empty/);
  await refuses({ steps: stepOf("git status") }, /commandPrefix must be a list/);
});

test("an effect can say that the tool returned an error", async () => {
  const stepOf = (effect: object) =>
    withStep({
      step: "effect",
      calls: [
        { callId: "c1", at: AT, ...effect },
        { callId: "c2", ...NONE },
      ],
    });
  for (const effect of [{ outcome: "not_applied" }, { status: "not_reported" }]) {
    assert.equal(await verdictOn(await sign({ steps: stepOf({ ...effect, isError: true }) })), "ok");
    await refuses({ steps: stepOf({ ...effect, isError: false }) }, /isError must be true/);
  }
});

test("every middle step must be about the same calls, in the same order", async () => {
  const none = (callId: string) => ({ callId, ...NONE });
  await refuses({ steps: withStep({ step: "effect", calls: [none("c2"), none("c1")] }) }, /effect.calls must name/);
  await refuses({ steps: withStep({ step: "evidence", calls: [none("c1")] }) }, /evidence.calls must name/);
  const twice = STEPS.map((step) => {
    if (step.step === "goal" || step.step === "reply") return step;
    const [call] = step.calls;
    return { ...step, calls: [call, call] };
  });
  await refuses({ steps: twice }, /names one call twice/);
  const empty = STEPS.map((step) => ("calls" in step ? { ...step, calls: [] } : step));
  await refuses({ steps: empty }, /at least one call/);
});

test("only a signer marked Ed25519 may sign", async () => {
  for (const other of [testSigner(), { ...signer, algorithm: "ed25519" }]) {
    await assert.rejects(sign({}, other), (error: unknown) => isSafetyError(error) && error.code === "invalid_receipt");
  }
  const ownSigner: ApprovalSigner = {
    keyId: signer.keyId,
    algorithm: "Ed25519",
    sign: (payload) => signer.sign(payload),
    verify: (...args) => signer.verify(...args),
  };
  assert.equal(await verdictOn(await sign({}, ownSigner)), "ok");
});

test("a signer without a key id or a signature gives no receipt", async () => {
  const signerWith = (changes: Partial<ApprovalSigner>): ApprovalSigner => ({
    keyId: signer.keyId,
    algorithm: "Ed25519",
    sign: (payload) => signer.sign(payload),
    verify: (...args) => signer.verify(...args),
    ...changes,
  });
  const refusedWith = (message: RegExp) => (error: unknown) =>
    isSafetyError(error) && error.code === "invalid_receipt" && message.test(error.message);
  for (const keyId of ["", " ", undefined as unknown as string]) {
    await assert.rejects(sign({}, signerWith({ keyId })), refusedWith(/key id/));
  }
  for (const signature of ["", " ", undefined as unknown as string]) {
    await assert.rejects(sign({}, signerWith({ sign: async () => signature })), refusedWith(/signature/));
  }
});

test("signing reads the key id once", async () => {
  let reads = 0;
  const shifting: ApprovalSigner = {
    get keyId() {
      reads += 1;
      return reads === 1 ? signer.keyId : "another";
    },
    algorithm: "Ed25519",
    sign: (payload) => signer.sign(payload),
    verify: (...args) => signer.verify(...args),
  };
  assert.equal(await verdictOn(await sign({}, shifting)), "ok");
  assert.equal(reads, 1);
});

test("a clock that gives no valid time is refused", async () => {
  await assert.rejects(
    signReceipt(FIELDS, signer, { now: () => new Date("no date") }),
    (error: unknown) =>
      isSafetyError(error) &&
      error.code === "invalid_receipt" &&
      error.message.includes("now() must return a valid time"),
  );
});

/** The sample's steps with `evidence` as what the checks of the first call saw. */
const withEvidence = (evidence: unknown) =>
  withStep({
    step: "evidence",
    calls: [
      { callId: "c1", evidence },
      { callId: "c2", ...NONE },
    ],
  });
const evidenceIn = (receipt: SignedReceipt) =>
  (receipt.steps[2] as unknown as { calls: { evidence: unknown }[] }).calls[0]?.evidence;

test("half of a character pair becomes a replacement character, and nothing is lost", async () => {
  const evidence = { "\ud83d": 1, "\ude00": 2, page: ["Hat \ud83d", "Hat 😀"] };
  const receipt = await sign({ steps: withEvidence(evidence) });
  assert.equal(await verdictOn(JSON.parse(JSON.stringify(receipt))), "ok");
  assert.deepEqual(evidenceIn(receipt), {
    "\ufffd#1": 1,
    "\ufffd#2": 2,
    page: ["Hat \ufffd", "Hat 😀"],
  });
});

test("an intact property name stays, also when a broken one would become the same", async () => {
  const evidence = { "\ud800": "broken", "\ufffd": "intact", "\ufffd#1": "intact too" };
  const receipt = await sign({ steps: withEvidence(evidence) });
  assert.deepEqual(evidenceIn(receipt), { "\ufffd": "intact", "\ufffd#1": "intact too", "\ufffd#2": "broken" });
});

test("two thousand broken property names are signed in a moment", async () => {
  const names = Array.from({ length: 2000 }, (_, index) => String.fromCharCode(0xd800 + index));
  const started = Date.now();
  const receipt = await sign({ steps: withEvidence(Object.fromEntries(names.map((name, index) => [name, index]))) });
  assert.ok(Date.now() - started < 1000, `it took ${Date.now() - started} ms`);
  assert.equal(new Set(Object.values(evidenceIn(receipt) as object)).size, 2000);
});

test("evidence of any depth is signed and verified", async () => {
  let evidence: unknown = "deep";
  for (let level = 0; level < 20_000; level++) evidence = level % 2 === 0 ? [evidence] : { inner: evidence };
  const receipt = await sign({ steps: withEvidence(evidence) });
  assert.equal(await verdictOn(receipt), "ok");
  assert.deepEqual(await checkSeries([receipt]), []);
});

test("a check that runs out of stack never calls a genuine receipt malformed", async () => {
  const receipt = await sign();
  // Reading the version overflows the stack for real, as any step of the check would do deep in a program's own calls.
  const overflow = (): never => overflow();
  const unreadable = Object.defineProperty({ ...receipt }, "version", { get: overflow, enumerable: true });
  await assert.rejects(verify(unreadable), RangeError);
  await assert.rejects(checkSeries([receipt, unreadable]), RangeError);
});

test("a value with no JSON form is refused, a cycle included", async () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  for (const evidence of [new Date(0), 1n, Number.NaN, circular, [undefined]]) {
    await assert.rejects(
      sign({ steps: withEvidence(evidence) }),
      (error: unknown) => isSafetyError(error) && error.code === "invalid_input",
    );
  }
});

test("a card and an address that lost a secret don't cost the call its receipt", async () => {
  const card = { action: "pay", merchantOrTarget: "[REDACTED]  ", targetUrl: "[REDACTED]" };
  const answers = [{ kind: "approval", decision: "allow", card, at: AT }];
  const calls = [
    { callId: "c1", answers },
    { callId: "c2", ...NONE },
  ];
  assert.equal(await verdictOn(await sign({ steps: withStep({ step: "approval", calls }) })), "ok");
});

test("the default id is random and the default time is now", async () => {
  const before = Date.now();
  const [first, second] = [await signReceipt(FIELDS, signer), await signReceipt(FIELDS, signer)];
  assert.notEqual(first.receiptId, second.receiptId);
  assert.ok(Date.parse(first.createdAt) >= before && Date.parse(first.createdAt) <= Date.now());
});

/** Receipts of one session, each naming the one before it. */
async function seriesOf(count: number): Promise<SignedReceipt[]> {
  const receipts: SignedReceipt[] = [];
  let previousReceiptHash: string | null = null;
  for (let index = 0; index < count; index++) {
    const receipt: SignedReceipt = await sign({ previousReceiptHash, turnId: `run-${index}` }, signer, `r${index}`);
    receipts.push(receipt);
    previousReceiptHash = await receiptHash(receipt);
  }
  return receipts;
}
const checkSeries = async (records: readonly unknown[], lastReceiptHash?: string) => {
  const check = await verifyReceiptSeries(records, {
    verifier,
    ...(lastReceiptHash === undefined ? {} : { lastReceiptHash }),
  });
  return check.ok ? [] : check.problems;
};

test("a whole series passes, in any order", async () => {
  const receipts = await seriesOf(4);
  const lastReceiptHash = await receiptHash(receipts[3] as SignedReceipt);
  assert.deepEqual(await checkSeries(receipts, lastReceiptHash), []);
  assert.deepEqual(await checkSeries(receipts.toReversed(), lastReceiptHash), []);
  assert.deepEqual(await checkSeries([]), []);
});

test("a hole in the list is a record that fails", async () => {
  const [first, second] = await seriesOf(2);
  const records: unknown[] = [first, second];
  records.length = 3;
  assert.deepEqual(await checkSeries(records), [
    { problem: "invalid", position: 2, check: { ok: false, cause: "malformed" } },
  ]);
});

test("a series is checked one receipt at a time", async () => {
  let running = 0;
  let most = 0;
  const watching: SignatureVerifier = {
    verify: async (...args) => {
      running += 1;
      most = Math.max(most, running);
      const valid = await verifier.verify(...args);
      running -= 1;
      return valid;
    },
  };
  assert.deepEqual(await verifyReceiptSeries(await seriesOf(3), { verifier: watching }), { ok: true });
  assert.equal(most, 1);
});

test("every gap is reported, at the receipt after it", async () => {
  const receipts = await seriesOf(7);
  const kept = [1, 2, 4, 5].map((index) => receipts[index]);
  assert.deepEqual(await checkSeries(kept), [
    { problem: "gap", position: 0 },
    { problem: "gap", position: 2 },
  ]);
  assert.equal(await verdictOn(receipts[4]), "ok", "a receipt whose predecessor is missing verifies alone");
});

test("a missing last receipt shows only with its hash", async () => {
  const receipts = await seriesOf(3);
  const lastReceiptHash = await receiptHash(receipts[2] as SignedReceipt);
  assert.deepEqual(await checkSeries(receipts.slice(0, 2)), []);
  assert.deepEqual(await checkSeries(receipts.slice(0, 2), lastReceiptHash), [{ problem: "last_missing" }]);
  assert.deepEqual(await checkSeries([], lastReceiptHash), [{ problem: "last_missing" }]);
});

test("a changed receipt is reported, and the one after it has a gap before it", async () => {
  const receipts = await seriesOf(3);
  const changed = { ...receipts[1], turnId: "run-9" };
  assert.deepEqual(await checkSeries([receipts[0], changed, receipts[2]]), [
    { problem: "invalid", position: 1, check: { ok: false, cause: "invalid_signature" } },
    { problem: "gap", position: 2 },
  ]);
});

test("a receipt whose key is unknown leaves no gap when the next one names it", async () => {
  const stranger = await ed25519Signer(await newLeaseKeys("lost"));
  const first = await sign({}, stranger);
  const second = await sign({ previousReceiptHash: await receiptHash(first) });
  assert.deepEqual(await checkSeries([first, second, 7]), [
    { problem: "invalid", position: 0, check: { ok: false, cause: "unknown_key" } },
    { problem: "invalid", position: 2, check: { ok: false, cause: "malformed" } },
  ]);
});

test("a repeated receipt, two with one predecessor and another session's are told apart", async () => {
  const [first, second] = await seriesOf(2);
  const rival = await sign({ previousReceiptHash: second?.previousReceiptHash ?? null }, signer, "rival");
  const secondStart = await sign({}, signer, "second start");
  const foreign = await sign({ sessionId: "s2" });
  assert.deepEqual(await checkSeries([first, second, first, rival, secondStart, foreign]), [
    { problem: "repeated", position: 2, otherPosition: 0 },
    { problem: "same_predecessor", position: 3, otherPosition: 1 },
    { problem: "same_predecessor", position: 4, otherPosition: 0 },
    { problem: "other_session", position: 5 },
  ]);
});

/** What the sample gives. If these change, every receipt that anyone stored stops verifying. */
const PINNED = {
  // The steps hold no version, so both versions give them the same hashes.
  lastPreviousHash: "05948997385b2e24b7b1345c912c1335ba28519a78dab1f276343bedd0af5f57",
  lastStepHash: "e71606841ec87f0fedfc7f9de551bd72f9c65381f5f1d6af74db657461a5d858",
  version1: {
    signature: "LQzYjZBxytW5CMSxLpRxu6H1KPNBd7JxVq15wxta5PQnLG-_5t_PEwy-9-IkGRWKuBGel6pUqZnow7pQy_R4Dw",
    receiptHash: "c801a0ee13164049ef64ea076e6a17480808b153b619b146065360fe203ee0cf",
  },
  version2: {
    signature: "j7_6QCuBLiOhzhfW7OjydbWeF6eqDdhoOYrO6L_XAXgAzmBBDgn7rmJoixOMBmkLjeRv9f6Kthp_4YB70Ce-BA",
    receiptHash: "7eb56c4dacccc5bcab1bb1dad27002432b154dbf6dcc4dec981cdd38ba1c5e52",
  },
};
