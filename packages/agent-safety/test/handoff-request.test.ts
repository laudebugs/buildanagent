// The third kind of signed request, the handoff: a person takes over the browser for a step only they can do, and
// answers finished or cancelled. The signature covers where the step is, so none of it can change while the run waits.
import assert from "node:assert/strict";
import {
  buildCanonicalApprovalCard,
  type HandoffDetails,
  isSafetyError,
  OUTCOME_KINDS,
  type PendingFields,
  pendingPayload,
  type Resolution,
  type SignedPendingRequest,
  signPending,
  verifyResolution,
} from "@buildanagent/agent-safety";
import { testSigner } from "@buildanagent/agent-safety/testing";
import { test } from "vitest";

const CALL = { callId: "call_1", tool: "checkout", input: { cart: 7 } };
const FIXED = { generateId: () => "req_1", now: () => new Date("2026-12-26T12:00:00.000Z") };
const APP = { user: "u1" };
const BANK: HandoffDetails = {
  site: "https://bank.example",
  obstacle: "login",
  partition: "auth",
  externalUrl: "https://id.example/sign-in?for=bank",
};
const FINISHED: Resolution = { requestId: "req_1", report: "finished" };

/** Signs a handoff for `handoff`, with any other field `extra` sets. The cast lets a test pass a bad shape. */
function signHandoff(handoff: unknown, extra: Partial<PendingFields> = {}): Promise<SignedPendingRequest> {
  const fields = { kind: "handoff", ...CALL, handoff, ...extra } as PendingFields;
  return signPending(fields, testSigner(), FIXED);
}

/** Runs `verifyResolution()` on an answer, of any shape, to a stored request, which may have been changed since it was signed. */
function verifyAnswer(request: unknown, resolution: unknown, app?: unknown) {
  const options = { signer: testSigner(), call: CALL, ...(app === undefined ? {} : { app }) };
  return verifyResolution(request, resolution as Resolution, options);
}

/** Asserts that signing throws `invalid_pending` with a message that matches `expected` and quotes no address. */
async function assertRefused(signing: Promise<unknown>, expected: RegExp, label = "signing") {
  await assert.rejects(signing, (error) => {
    assert.ok(isSafetyError(error), `expected a SafetyError for ${label}, got ${String(error)}`);
    assert.equal(error.code, "invalid_pending", label);
    assert.match(error.message, expected, label);
    assert.doesNotMatch(error.message, /bank|hunter2/, "the message quotes the address");
    return true;
  });
}

test("a handoff stores its details, and finished or cancelled verifies", async () => {
  const request = await signHandoff(BANK);
  assert.equal(request.kind, "handoff");
  assert.deepEqual(request.handoff, BANK);
  for (const resolution of [
    FINISHED,
    { requestId: "req_1", report: "cancelled" },
    { requestId: "req_1", report: "finished", by: "ada" },
  ]) {
    assert.deepEqual(await verifyAnswer(request, resolution), { ok: true, resolution });
  }
});

test("a handoff needs no address to open outside, and stores none when it is undefined", async () => {
  const { externalUrl: _externalUrl, ...details } = BANK;
  for (const given of [details, { ...details, externalUrl: undefined }]) {
    const request = await signHandoff(given);
    assert.deepEqual(Object.keys(request.handoff ?? {}), ["site", "obstacle", "partition"]);
    assert.equal((await verifyAnswer(JSON.parse(JSON.stringify(request)), FINISHED)).ok, true);
  }
});

test("any other answer to a handoff is refused", async () => {
  const request = await signHandoff(BANK);
  for (const resolution of [
    { requestId: "req_1", answer: "I signed in" },
    { requestId: "req_1", decision: "allow" },
    { requestId: "req_1", decision: "deny" },
    { requestId: "req_1", report: "done" },
    { requestId: "req_1", report: true },
    { requestId: "req_1" },
    { ...FINISHED, decision: "allow" },
    { ...FINISHED, answer: "I signed in" },
    { ...FINISHED, reason: "The bank asked twice" },
  ]) {
    const check = await verifyAnswer(request, resolution);
    assert.deepEqual(check, { ok: false, cause: "resolution_mismatch" }, JSON.stringify(resolution));
  }
});

test("finished is no answer to an approval or a clarification", async () => {
  for (const kind of ["approval", "clarification"] as const) {
    const request = await signPending({ kind, ...CALL }, testSigner(), FIXED);
    assert.deepEqual(await verifyAnswer(request, FINISHED), { ok: false, cause: "resolution_mismatch" }, kind);
  }
});

test("each signed detail that changes, appears or goes away while the request waits is refused", async () => {
  const request = await signHandoff(BANK, { app: APP });
  assert.equal((await verifyAnswer(request, FINISHED, APP)).ok, true);
  const { externalUrl: _externalUrl, ...withoutUrl } = BANK;
  const changes: readonly HandoffDetails[] = [
    { ...BANK, site: "https://bank2.example" },
    { ...BANK, obstacle: "captcha" },
    { ...BANK, partition: "public" },
    { ...BANK, externalUrl: "https://id.example/other" },
    withoutUrl,
  ];
  for (const handoff of changes) {
    const check = await verifyAnswer({ ...request, handoff }, FINISHED, APP);
    assert.deepEqual(check, { ok: false, cause: "signature_invalid" }, JSON.stringify(handoff));
  }
  const bare = await signHandoff(withoutUrl);
  const added = await verifyAnswer({ ...bare, handoff: BANK }, FINISHED);
  assert.deepEqual(added, { ok: false, cause: "signature_invalid" });
});

test("a handoff signs the kind of the outcome its tool reported, and no outcome differs from every kind", async () => {
  const without = await signHandoff(BANK);
  assert.ok(!("outcome" in without));
  assert.ok(!("outcome" in (await signHandoff(BANK, { outcome: undefined } as never))));
  const signed = await Promise.all(OUTCOME_KINDS.map((outcome) => signHandoff(BANK, { outcome })));
  const all = [without, ...signed];
  assert.equal(new Set(all.map((request) => request.signature)).size, all.length);
  for (const [index, request] of all.entries()) {
    assert.equal(request.outcome, [undefined, ...OUTCOME_KINDS][index]);
    assert.equal((await verifyAnswer(JSON.parse(JSON.stringify(request)), FINISHED)).ok, true);
    const { outcome: _outcome, ...bare } = request;
    for (const other of all.filter((candidate) => candidate !== request)) {
      const changed = other.outcome === undefined ? bare : { ...bare, outcome: other.outcome };
      assert.deepEqual(await verifyAnswer(changed, FINISHED), { ok: false, cause: "signature_invalid" });
    }
  }
});

test("only a handoff holds an outcome, and only one of the five kinds", async () => {
  const request = await signHandoff(BANK);
  for (const outcome of ["done", "", null, { kind: "applied" }]) {
    await assertRefused(signHandoff(BANK, { outcome } as never), /outcome/, JSON.stringify(outcome));
    assert.deepEqual(await verifyAnswer({ ...request, outcome }, FINISHED), { ok: false, cause: "malformed" });
  }
  for (const kind of ["approval", "clarification"] as const) {
    await assertRefused(signPending({ kind, ...CALL, outcome: "applied" }, testSigner(), FIXED), /outcome/, kind);
    const other = await signPending({ kind, ...CALL }, testSigner(), FIXED);
    assert.deepEqual(await verifyAnswer({ ...other, outcome: "applied" }, FINISHED), { ok: false, cause: "malformed" });
  }
});

test("a handoff keeps the checks on the call, its input and its app data", async () => {
  const request = await signHandoff(BANK, { app: APP, policyVersion: "p1" });
  const causeFor = async (call: typeof CALL, app: unknown) => {
    const check = await verifyResolution(request, FINISHED, { signer: testSigner(), call, app });
    return check.ok ? undefined : check.cause;
  };
  assert.equal(await causeFor(CALL, APP), undefined);
  assert.equal(await causeFor(CALL, { user: "u2" }), "app_mismatch");
  assert.equal(await causeFor(CALL, undefined), "app_mismatch");
  assert.equal(await causeFor({ ...CALL, callId: "call_2" }, APP), "call_mismatch");
  assert.equal(await causeFor({ ...CALL, input: { cart: 8 } }, APP), "input_changed");
  const changedPolicy = await verifyAnswer({ ...request, policyVersion: "p2" }, FINISHED, APP);
  assert.deepEqual(changedPolicy, { ok: false, cause: "signature_invalid" });
});

test("a stored handoff turned into another kind, or another kind turned into a handoff, is malformed or unsigned", async () => {
  const handoff = await signHandoff(BANK);
  const approval = await signPending({ kind: "approval", ...CALL }, testSigner(), FIXED);
  const allow = { requestId: "req_1", decision: "allow" };
  const { handoff: _details, ...withoutDetails } = handoff;
  assert.deepEqual(await verifyAnswer({ ...handoff, kind: "approval" }, allow), { ok: false, cause: "malformed" });
  assert.deepEqual(await verifyAnswer({ ...withoutDetails, kind: "approval" }, allow), {
    ok: false,
    cause: "signature_invalid",
  });
  assert.deepEqual(await verifyAnswer(withoutDetails, FINISHED), { ok: false, cause: "malformed" });
  assert.deepEqual(await verifyAnswer({ ...approval, kind: "handoff" }, FINISHED), { ok: false, cause: "malformed" });
  assert.deepEqual(await verifyAnswer({ ...approval, kind: "handoff", handoff: BANK }, FINISHED), {
    ok: false,
    cause: "signature_invalid",
  });
});

test("the site is an https origin with its scheme: signing refuses any other text", async () => {
  for (const site of [
    "bank.example",
    "http://bank.example",
    "https://bank.example/",
    "https://bank.example/login",
    "https://bank.example?next=1",
    "https://bank.example#top",
    "https://*.bank.example",
    "https://ada:hunter2@bank.example",
    "https://bank.example\\login",
    " https://bank.example",
    "https://bank\u200b.example",
    "https://bank..example",
    "https://bank.example..",
    "https://.",
    "https://",
    `https://${"a.".repeat(130)}example`,
    // Both are coded as a wildcard.
    "https://%2A.bank.example",
    "https://\uff0a.bank.example",
    "",
    undefined,
    7,
  ]) {
    await assertRefused(signHandoff({ ...BANK, site }), /site/, JSON.stringify(site));
  }
});

test("the address to open outside is an https address with no user name: signing refuses any other", async () => {
  for (const externalUrl of [
    "http://id.example/",
    "javascript:alert(1)",
    "id.example/sign-in",
    "https://ada@id.example/",
    "https://ada:hunter2@id.example/",
    "https://id.example/sign in",
    "https://id.example/\u202egnp",
    "https://id.example/\n",
    `https://id.example/${"a".repeat(2_048)}`,
    // Short as written, and too long once each letter is coded.
    `https://id.example/${"é".repeat(400)}`,
    "https://",
    "https://*.id.example/",
    "https://%2A.id.example/",
    "https://\uff0a.id.example/",
    "",
    null,
  ]) {
    await assertRefused(signHandoff({ ...BANK, externalUrl }), /externalUrl/, JSON.stringify(externalUrl));
  }
  const longest = `https://id.example/${"a".repeat(2_048 - "https://id.example/".length)}`;
  assert.equal((await signHandoff({ ...BANK, externalUrl: longest })).handoff?.externalUrl, longest);
});

test("both addresses are stored in their coded form, so a lookalike letter shows", async () => {
  // The first letter of each name is the Cyrillic small letter a.
  const request = await signHandoff({
    ...BANK,
    site: "HTTPS://\u0430pple.example.:443",
    externalUrl: "https://\u0430pple.example/caf\u00e9",
  });
  assert.equal(request.handoff?.site, "https://xn--pple-43d.example");
  assert.equal(request.handoff?.externalUrl, "https://xn--pple-43d.example/caf%C3%A9");
  assert.equal((await verifyAnswer(request, FINISHED)).ok, true);
  assert.equal(
    (await signHandoff({ ...BANK, site: "https://Bank.example:8443" })).handoff?.site,
    "https://bank.example:8443",
  );
  const uncoded = { ...request, handoff: { ...request.handoff, site: "https://\u0430pple.example" } };
  assert.deepEqual(await verifyAnswer(uncoded, FINISHED), { ok: false, cause: "malformed" });
});

test("a host coded twice is refused on every runtime", async () => {
  // Every parser codes the first host as the second, which some runtimes read back and others refuse. So a request
  // signed on one could be malformed on another.
  for (const host of ["xn-\u00e9", "xn--xn--dma", "shop.xn-\u00e9.example"]) {
    await assertRefused(signHandoff({ ...BANK, site: `https://${host}` }), /site/, host);
    await assertRefused(signHandoff({ ...BANK, externalUrl: `https://${host}/` }), /externalUrl/, host);
  }
});

test("both addresses may name an IP address or localhost", async () => {
  for (const origin of ["https://192.168.1.10", "https://[::1]:8443", "https://localhost", "https://localhost:3000"]) {
    const request = await signHandoff({ ...BANK, site: origin, externalUrl: `${origin}/login` });
    assert.equal(request.handoff?.site, origin);
    assert.equal(request.handoff?.externalUrl, `${origin}/login`);
    assert.equal((await verifyAnswer(request, FINISHED)).ok, true, origin);
  }
});

test("a caret in the outside address is coded alike by every URL parser", async () => {
  // Newer runtimes code a caret in a path and older ones keep it, so a request signed on one could fail on the other.
  const externalUrl = "https://id.example/a^b?c^d#e^f";
  const request = await signHandoff({ ...BANK, externalUrl });
  assert.equal(request.handoff?.externalUrl, "https://id.example/a%5Eb?c^d#e^f");
  assert.equal((await verifyAnswer(request, FINISHED)).ok, true);
});

test("the obstacle is a short name and the partition one of two", async () => {
  for (const obstacle of ["login", "two_factor", "3ds", "a".repeat(64)]) {
    assert.equal((await signHandoff({ ...BANK, obstacle })).handoff?.obstacle, obstacle);
  }
  for (const obstacle of ["", "Login", "log in", "log-in", "login\n", "a".repeat(65), undefined, ["login"]]) {
    await assertRefused(signHandoff({ ...BANK, obstacle }), /obstacle/, JSON.stringify(obstacle));
  }
  assert.equal((await signHandoff({ ...BANK, partition: "public" })).handoff?.partition, "public");
  for (const partition of ["private", "", undefined]) {
    await assertRefused(signHandoff({ ...BANK, partition }), /partition/, JSON.stringify(partition));
  }
});

test("signing refuses free text, a card and unknown details on a handoff", async () => {
  await assertRefused(signHandoff(BANK, { question: "Confirm the login" }), /question/);
  await assertRefused(signHandoff(BANK, { reason: "It wants a login" }), /reason/);
  const card = buildCanonicalApprovalCard({ action: "Pay", merchantOrTarget: "Example Shop" });
  await assertRefused(signHandoff(BANK, { card }), /card/);
  await assertRefused(signHandoff({ ...BANK, note: "Confirm the login" }), /site, obstacle, partition, externalUrl/);
  for (const handoff of [undefined, null, "https://bank.example", [BANK]]) {
    await assertRefused(signHandoff(handoff), /handoff/, JSON.stringify(handoff));
  }
});

test("signing refuses handoff details on another kind, and a kind it doesn't know", async () => {
  for (const kind of ["approval", "clarification"] as const) {
    await assertRefused(signPending({ kind, ...CALL, handoff: BANK }, testSigner(), FIXED), /handoff/, kind);
  }
  const unknownKind = { kind: "takeover", ...CALL } as unknown as PendingFields;
  await assertRefused(signPending(unknownKind, testSigner(), FIXED), /"approval", "clarification" or "handoff"/);
});

test("a stored handoff that holds free text, a card hash or an unknown detail is malformed", async () => {
  const request = await signHandoff(BANK);
  for (const extra of [
    { question: "Confirm the login" },
    { reason: "It wants a login" },
    { cardHash: "0".repeat(64) },
    { handoff: { ...BANK, note: "Confirm the login" } },
    { handoff: { ...BANK, site: "http://bank.example" } },
    { handoff: { ...BANK, obstacle: "Log in" } },
    { handoff: null },
  ]) {
    const check = await verifyAnswer({ ...request, ...extra }, FINISHED);
    assert.deepEqual(check, { ok: false, cause: "malformed" }, JSON.stringify(extra));
  }
});

test("a handoff signs its own tag, then the call, the app hash, each detail and the outcome in a fixed place", async () => {
  const { externalUrl: _externalUrl, ...withoutUrl } = BANK;
  const signedValues = (request: SignedPendingRequest) =>
    JSON.parse(new TextDecoder().decode(pendingPayload(request))) as unknown[];
  const bare = await signHandoff(withoutUrl);
  const head = ["buildanagent.pending.v4", "req_1", "handoff", "call_1", "checkout", bare.inputHash];
  assert.deepEqual(signedValues(bare), [...head, null, null, "https://bank.example", "login", "auth", null, null]);
  const full = await signHandoff(BANK, { app: APP, policyVersion: "p1", outcome: "applied" });
  const details = ["https://bank.example", "login", "auth", BANK.externalUrl, "applied"];
  assert.deepEqual(signedValues(full), [...head, "p1", full.appHash, ...details]);
});

test("approvals and clarifications signed before handoffs existed still verify, and sign the same bytes", async () => {
  // Written by the release before this kind, with testSigner().
  const inputHash = "7b8c0d871ad03b51e71e228e56b71bbd36689a46d3cb21801c6625b123d92f1e";
  const appHash = "7KA1ZBGiiio0MpuM3pY7HRDrtyKkvgj9A7_4W20Ours";
  const cardHash = "cd9b06564f242e1b83d6dda7d542c684e72bc639ecc83e7486213b8343425e6f";
  const card = buildCanonicalApprovalCard({ action: "Pay", merchantOrTarget: "Example Shop" });
  const allow: Resolution = { requestId: "req_1", decision: "allow" };
  const reply: Resolution = { requestId: "req_1", answer: "The blue one" };
  const call = { id: "req_1", callId: "call_1", tool: "checkout", inputHash };
  const signed = { keyId: "test-fixed-key", createdAt: "2026-12-26T12:00:00.000Z" };
  for (const { stored, fields, resolution } of [
    {
      stored: { kind: "approval", policyVersion: "p1", signature: "Wx9mUnj8gUzIp4No9OwJXk3Xik-m_V18_9cvdXYC23k" },
      fields: { policyVersion: "p1" },
      resolution: allow,
    },
    {
      stored: {
        kind: "clarification",
        question: "Which card?",
        signature: "MFfuAEU8gkVT095O_lIIwMNXnREXKO3mzIplmdlRWkY",
      },
      fields: { question: "Which card?" },
      resolution: reply,
    },
    {
      stored: { kind: "approval", appHash, signature: "KpOzZVLPvTsd3-LlT3F2RQtzoGBsHHbhiy17IndbzPg" },
      fields: { app: APP },
      resolution: allow,
    },
    {
      stored: { kind: "approval", appHash, cardHash, signature: "bDUA6rVq8Na_OpSy_yrIRwTsi1-JxZjEuQNPEGfXjEQ" },
      fields: { app: APP, card },
      resolution: allow,
    },
  ] as const) {
    const request = { ...call, ...stored, ...signed };
    // `fields` goes to both: the check needs the app and the card that signing took, and each ignores the rest.
    const context = { signer: testSigner(), call: CALL, ...fields };
    assert.deepEqual(await verifyResolution(request, resolution, context), { ok: true, resolution });
    const again = await signPending({ kind: stored.kind, ...CALL, ...fields }, testSigner(), FIXED);
    assert.deepEqual(again, request);
  }
});
