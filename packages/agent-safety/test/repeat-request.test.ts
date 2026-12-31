// An approval request for a call that may repeat earlier ones. The signature covers those calls, so the person decides
// about the writes that the request was signed for.
import assert from "node:assert/strict";
import {
  buildCanonicalApprovalCard,
  isSafetyError,
  type PendingFields,
  pendingPayload,
  type RepeatedCall,
  type Resolution,
  signPending,
  verifyResolution,
} from "@buildanagent/agent-safety";
import { testSigner } from "@buildanagent/agent-safety/testing";
import { describe, test } from "vitest";

const CALL = { callId: "call_2", tool: "send_email", input: { to: "ada", text: "Hello again" } };
const FIXED = { generateId: () => "req_1", now: () => new Date("2026-12-29T12:00:00.000Z") };
const FIRST: RepeatedCall = {
  callId: "call_1",
  tool: "send_email",
  input: { to: "ada", text: "Hello" },
  outcome: "unknown",
  at: "2026-12-29T11:59:00.000Z",
};
const ALLOW: Resolution = { requestId: "req_1", decision: "allow" };

/** Signs an approval of `CALL`, with any other field `extra` sets. The casts let a test pass a bad shape. */
const sign = (repeatOf: unknown, extra: Partial<PendingFields> = {}) =>
  signPending({ kind: "approval", ...CALL, repeatOf, ...extra } as PendingFields, testSigner(), FIXED);

const verify = (request: unknown, options: object = {}, resolution = ALLOW) =>
  verifyResolution(request, resolution, { signer: testSigner(), call: CALL, ...options });

test("an approval stores the calls that it may repeat, and an answer verifies after a trip through JSON", async () => {
  const request = await sign([FIRST, { ...FIRST, callId: "call_0", outcome: "partial" }]);
  assert.deepEqual(request.repeatOf, [FIRST, { ...FIRST, callId: "call_0", outcome: "partial" }]);
  assert.equal((await verify(JSON.parse(JSON.stringify(request)))).ok, true);
});

test("the stored calls are a copy, so a later change of an input doesn't break the request", async () => {
  const input = { to: "ada" };
  const request = await sign([{ ...FIRST, input }]);
  input.to = "eve";
  assert.deepEqual(request.repeatOf?.[0]?.input, { to: "ada" });
  assert.equal((await verify(request)).ok, true);
});

test("any change to the calls breaks the signature", async () => {
  const request = await sign([FIRST]);
  const { repeatOf: _repeatOf, ...without } = request;
  const changed = [
    { ...FIRST, callId: "call_0" },
    { ...FIRST, tool: "send_sms" },
    { ...FIRST, input: { to: "ada", text: "Hi" } },
    { ...FIRST, outcome: "partial" },
    { ...FIRST, at: "2026-12-28T11:59:00.000Z" },
    { ...FIRST, note: "harmless" },
  ];
  for (const tampered of [without, ...changed.map((call) => ({ ...request, repeatOf: [call] }))]) {
    assert.deepEqual(await verify(tampered), { ok: false, cause: "signature_invalid" }, JSON.stringify(tampered));
  }
  const twice = { ...request, repeatOf: [FIRST, FIRST] };
  assert.deepEqual(await verify(twice), { ok: false, cause: "signature_invalid" });
  const added = { ...(await sign(undefined)), repeatOf: [FIRST] };
  assert.deepEqual(await verify(added), { ok: false, cause: "signature_invalid" });
});

test("a request can hold the calls, app data and a card, and each stays bound", async () => {
  const app = { user: "u1" };
  const card = buildCanonicalApprovalCard({ action: "Send", merchantOrTarget: "ada" });
  const request = await sign([FIRST], { app, card });
  assert.equal((await verify(request, { app, card })).ok, true);
  assert.deepEqual(await verify(request, { app: { user: "u2" }, card }), { ok: false, cause: "app_mismatch" });
  assert.deepEqual(await verify(request, { app }), { ok: false, cause: "card_mismatch" });
});

test("a request without such calls signs the same bytes as before", async () => {
  const request = await sign(undefined);
  assert.equal("repeatOf" in request, false);
  const [tag, ...head] = JSON.parse(new TextDecoder().decode(pendingPayload(request)));
  assert.equal(tag, "buildanagent.pending.v1");
  assert.equal(head.length, 6);
});

describe("a list of the wrong shape", () => {
  const { input: _input, ...withoutInput } = FIRST;
  const wrong = [
    [],
    "call_1",
    null,
    [null],
    [withoutInput],
    [{ ...FIRST, callId: "" }],
    [{ ...FIRST, tool: 7 }],
    [{ ...FIRST, at: undefined }],
    [{ ...FIRST, outcome: "applied" }],
  ];

  test("is not signed", async () => {
    for (const repeatOf of wrong) {
      await assert.rejects(
        sign(repeatOf),
        (error) => isSafetyError(error) && error.code === "invalid_pending" && error.message.includes("repeatOf"),
        JSON.stringify(repeatOf),
      );
    }
    await assert.rejects(
      sign([{ ...FIRST, input: 1n }]),
      (error) => isSafetyError(error) && error.code === "invalid_input",
    );
  });

  test("makes a stored request malformed, and the check doesn't throw", async () => {
    const request = await sign([FIRST]);
    for (const repeatOf of [...wrong, [{ ...FIRST, input: 1n }]]) {
      assert.deepEqual(await verify({ ...request, repeatOf }), { ok: false, cause: "malformed" });
    }
  });

  test("is refused on a question and on a handoff, whatever it holds", async () => {
    await assert.rejects(sign([FIRST], { kind: "clarification", question: "Which?" }), /repeatOf/);
    const handoff = { site: "https://bank.example", obstacle: "login", partition: "auth" } as const;
    await assert.rejects(sign([FIRST], { kind: "handoff", handoff }), /repeatOf/);
    const question = await sign(undefined, { kind: "clarification", question: "Which?" });
    assert.deepEqual(await verify({ ...question, repeatOf: [FIRST] }), { ok: false, cause: "malformed" });
  });
});
