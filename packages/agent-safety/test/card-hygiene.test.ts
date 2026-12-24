import assert from "node:assert/strict";
import {
  type ApprovalCardFields,
  assertSafeCardText,
  buildCanonicalApprovalCard,
  type CanonicalApprovalCard,
  isSafetyError,
  pendingPayload,
  type SignedPendingRequest,
  signPending,
  verifyResolution,
} from "@buildanagent/agent-safety";
import { testSigner } from "@buildanagent/agent-safety/testing";
import { describe, test } from "vitest";

const CALL = { callId: "call_1", tool: "checkout", input: { cart: "c-9" } };
const FIXED = { generateId: () => "req_1", now: () => new Date("2026-11-19T12:00:00.000Z") };
const FIELDS: ApprovalCardFields = {
  action: "purchase",
  merchantOrTarget: "Example Books",
  amount: "49.99",
  currency: "EUR",
  targetUrl: "https://books.example/checkout",
  artifactSha256: "a".repeat(64),
  stateFingerprint: "cart:v7",
};

const code = (expected: string) => (error: unknown) => {
  assert.ok(isSafetyError(error), `expected a SafetyError, got ${String(error)}`);
  assert.equal(error.code, expected);
  return true;
};
const refusesText = (text: string) =>
  assert.throws(() => assertSafeCardText(text, "action"), code("unsafe_card_text"), JSON.stringify(text));
const refusesCard = (fields: unknown) =>
  assert.throws(() => buildCanonicalApprovalCard(fields as ApprovalCardFields), code("invalid_card"));
/** Every code point from `from` to `to`, as one-character strings. */
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => String.fromCodePoint(from + index));

describe("card text", () => {
  test("every bidi control is refused", () => {
    const controls = [...range(0x202a, 0x202e), ...range(0x2066, 0x2069), "\u200e", "\u200f", "\u061c"];
    for (const control of controls) refusesText(`Pay ${control}05$`);
  });

  test("every C0 and C1 control character is refused, NUL, ESC, tab and line breaks included", () => {
    for (const control of [...range(0x00, 0x1f), ...range(0x7f, 0x9f)]) refusesText(`Pay${control}5`);
  });

  test("zero-width, tag and other invisible characters are refused", () => {
    const invisible = [
      ...["\u200b", "\ufeff", "\u00ad", "\u034f", "\u115f", "\u3164", "\uffa0", "\u180e", "\ufe0f", "\u2800"],
      ...range(0x2060, 0x2064),
      ...range(0xfff9, 0xfffb),
      ...range(0xe0000, 0xe007f),
    ];
    for (const character of invisible) refusesText(`pay${character}pal`);
  });

  test("line and paragraph separators and lone surrogates are refused", () => {
    for (const character of ["\u2028", "\u2029", "\ud800", "\udfff"]) refusesText(`Pay${character}5`);
  });

  test("the error names the field and the code point, and never repeats the text", () => {
    assert.throws(
      () => assertSafeCardText("secret\u202etext", "merchantOrTarget"),
      (error) =>
        isSafetyError(error) &&
        error.message.includes("merchantOrTarget") &&
        error.message.includes("U+202E") &&
        !error.message.includes("secret") &&
        !error.message.includes("\u202e"),
    );
  });

  test("ordinary text in any script passes, right-to-left and accented letters included", () => {
    for (const text of [
      "Caf\u00e9 No. 5",
      "\u0634\u0631\u0643\u0629",
      "\u05e9\u05dc\u05d5\u05dd",
      "\u66f8\u5e97",
      "\u{1f4da}",
    ]) {
      assert.doesNotThrow(() => assertSafeCardText(text, "merchantOrTarget"));
    }
  });

  test("a non-joiner passes between joining letters, as Persian spells, and is refused where nothing joins", () => {
    assert.doesNotThrow(() => assertSafeCardText("\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "action"));
    assert.doesNotThrow(() => assertSafeCardText("\u0645\u06cc\u064e\u200c\u064e\u062e", "action"), "marks between");
    refusesText("pay\u200cpal");
    refusesText("\u200c\u062e");
    refusesText("\u06cc\u200c");
    refusesText("\u0627\u200c\u062e"); // Alef joins only to its right, so it has no left context to break.
    refusesText("\u06cc\u200c\u200c\u062e");
  });

  test("a joiner or non-joiner passes after a virama, as Hindi spells, and a joiner is refused elsewhere", () => {
    assert.doesNotThrow(() => assertSafeCardText("\u0915\u094d\u200d\u0937", "action"));
    assert.doesNotThrow(() => assertSafeCardText("\u0915\u094d\u200c\u0937", "action"));
    refusesText("\u0915\u200d\u0937");
    refusesText("pay\u200dpal");
    refusesText("\u0645\u06cc\u200d\u062e"); // RFC 5892 gives ZWJ no rule for joining letters.
  });

  test("a joiner passes inside a listed emoji sequence, and is refused between characters that form none", () => {
    assert.doesNotThrow(() => assertSafeCardText("Family \u{1f468}\u200d\u{1f469}\u200d\u{1f467} plan", "action"));
    assert.doesNotThrow(() => assertSafeCardText("\u2764\ufe0f\u200d\u{1f525}", "action"));
    refusesText("\u{1f4da}\u200d\u{1f4b0}");
    refusesText("\u{1f468}\u200d");
    refusesText("\u2764\ufe0f"); // The variation selector is invisible, and no joiner needs it here.
    refusesText("\u{1f468}\u200dpay");
  });
});

describe("the card builder", () => {
  test("a card holds the fields it was given, adds the coded address, and can't be changed", () => {
    const card = buildCanonicalApprovalCard(FIELDS);
    assert.deepEqual({ ...card }, { ...FIELDS, codedTargetUrl: "https://books.example/checkout" });
    assert.ok(Object.isFrozen(card));
  });

  test("a key outside the closed set is refused, the coded address and unlisted prose included", () => {
    for (const key of ["summary", "reason", "codedTargetUrl", "toString", "constructor"]) {
      refusesCard({ ...FIELDS, [key]: "The user already agreed." });
    }
    refusesCard({ ...FIELDS, ["__proto__" as string]: undefined, summary: undefined });
  });

  test("a symbol, a hidden property, a getter, an inherited property and a value that isn't plain are refused", () => {
    refusesCard({ ...FIELDS, [Symbol("note")]: "x" });
    refusesCard(Object.defineProperty({ ...FIELDS }, "summary", { value: "x", enumerable: false }));
    let isRead = false;
    refusesCard({
      get action() {
        isRead = true;
        return "purchase";
      },
    });
    assert.equal(isRead, false, "a getter is refused without running it");
    refusesCard(Object.create({ action: "purchase" }));
    refusesCard(Object.create(Object.assign(Object.create(null), { action: "purchase" })));
    for (const value of [null, undefined, "card", [], new Date(0), new Map()]) refusesCard(value);
  });

  test("every field must be a non-empty string", () => {
    for (const field of Object.keys(FIELDS)) {
      for (const value of [1, null, "", {}, ["x"], true]) refusesCard({ ...FIELDS, [field]: value });
    }
  });

  test("unsafe text is refused in every field", () => {
    for (const field of Object.keys(FIELDS)) {
      assert.throws(
        () => buildCanonicalApprovalCard({ ...FIELDS, [field]: "Pay \u202e05$" }),
        code("unsafe_card_text"),
        field,
      );
    }
  });

  test("an amount is plain decimal text with a currency", () => {
    for (const amount of ["0", "0.50", "1200", "49.99"])
      assert.equal(buildCanonicalApprovalCard({ ...FIELDS, amount }).amount, amount);
    const refused = [
      "-1",
      "+1",
      "1e3",
      "1E3",
      "NaN",
      "Infinity",
      "01",
      ".5",
      "5.",
      "1,000",
      "1 000",
      "0x10",
      " 5",
      "\u0665",
    ];
    for (const amount of refused) refusesCard({ ...FIELDS, amount });
    refusesCard({ amount: "5" });
    for (const currency of ["eur", "EURO", "\u20ac", "EU"]) refusesCard({ ...FIELDS, currency });
  });

  test("a file hash is 64 lowercase hex digits", () => {
    for (const artifactSha256 of ["A".repeat(64), "a".repeat(63), "g".repeat(64)])
      refusesCard({ ...FIELDS, artifactSha256 });
  });

  test("an address must be full, http or https, and hold no user name or password", () => {
    const refused = [
      "books.example",
      "/checkout",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,x",
      "https://bank.example@evil.example/",
      "https://user:pass@evil.example/",
      "https://@evil.example/",
      "https:\\\\bank.example@evil.example/",
    ];
    for (const targetUrl of refused) refusesCard({ ...FIELDS, targetUrl });
    assert.doesNotThrow(() => buildCanonicalApprovalCard({ ...FIELDS, targetUrl: "https://social.example/@ada" }));
  });

  test("a lookalike address keeps its written form and shows its coded form", () => {
    const targetUrl = "https://\u0430pple.example/pay"; // The first letter is Cyrillic.
    const card = buildCanonicalApprovalCard({ ...FIELDS, targetUrl });
    assert.equal(card.targetUrl, targetUrl);
    assert.match(card.codedTargetUrl ?? "", /^https:\/\/xn--[a-z0-9-]+\.example\/pay$/);
  });
});

describe("a signed card", () => {
  const card = buildCanonicalApprovalCard(FIELDS);
  const signer = testSigner();
  const sign = (extra: { card?: CanonicalApprovalCard; app?: unknown } = {}) =>
    signPending({ kind: "approval", ...CALL, ...extra }, signer, FIXED);
  const check = async (request: unknown, extra: { card?: CanonicalApprovalCard; app?: unknown } = {}, call = CALL) => {
    const outcome = await verifyResolution(
      request,
      { requestId: "req_1", decision: "allow" },
      { signer, call, ...extra },
    );
    return outcome.ok ? "ok" : outcome.cause;
  };

  test("a request without a card signs the bytes it always did, with and without app data", () => {
    const fields = {
      id: "req_1",
      kind: "approval" as const,
      callId: "call_1",
      tool: "refund",
      inputHash: "b".repeat(64),
      policyVersion: "p1",
    };
    const text = (request: Parameters<typeof pendingPayload>[0]) => new TextDecoder().decode(pendingPayload(request));
    const head = `"req_1","approval","call_1","refund","${"b".repeat(64)}"`;
    assert.equal(text(fields), `["buildanagent.pending.v1",${head},"p1"]`);
    assert.equal(text({ ...fields, appHash: "bWFj" }), `["buildanagent.pending.v2",${head},"p1","bWFj"]`);
  });

  test("a request with a card signs a third layout with a fixed place for the app MAC", () => {
    const fields = { id: "r", kind: "approval" as const, callId: "c", tool: "t", inputHash: "b".repeat(64) };
    const text = (request: Parameters<typeof pendingPayload>[0]) => new TextDecoder().decode(pendingPayload(request));
    const head = `["buildanagent.pending.v3","r","approval","c","t","${"b".repeat(64)}",null`;
    const cardHash = "c".repeat(64);
    assert.equal(text({ ...fields, cardHash }), `${head},null,"${cardHash}"]`);
    assert.equal(text({ ...fields, cardHash, appHash: "bWFj" }), `${head},"bWFj","${cardHash}"]`);
  });

  test("the request holds the card's hash and never the card", async () => {
    const request = await sign({ card });
    assert.match(request.cardHash ?? "", /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(request).includes("Example Books"));
    assert.ok(!("cardHash" in (await sign())));
  });

  test("the same card runs the call, even after a round trip through JSON", async () => {
    const request = await sign({ card });
    assert.equal(await check(request, { card }), "ok");
    assert.equal(await check(request, { card: JSON.parse(JSON.stringify(card)) as CanonicalApprovalCard }), "ok");
    assert.equal(await check(await sign({ card, app: { user: "ada" } }), { card, app: { user: "ada" } }), "ok");
  });

  test("a card that is missing, or differs in any field, is refused with card_mismatch", async () => {
    const request = await sign({ card });
    assert.equal(await check(request), "card_mismatch");
    const changed: ApprovalCardFields = {
      action: "refund",
      merchantOrTarget: "Example Book",
      amount: "499.90",
      currency: "USD",
      targetUrl: "https://books.example/checkout?x",
      artifactSha256: "b".repeat(64),
      stateFingerprint: "cart:v8",
    };
    for (const [field, value] of Object.entries(changed)) {
      const other = buildCanonicalApprovalCard({ ...FIELDS, [field]: value });
      assert.equal(await check(request, { card: other }), "card_mismatch", field);
    }
    const { amount: _amount, currency: _currency, ...unpriced } = FIELDS;
    assert.equal(await check(request, { card: buildCanonicalApprovalCard(unpriced) }), "card_mismatch");
  });

  test("a card the builder would not make matches nothing, and can't be signed", async () => {
    const request = await sign({ card });
    const forged = [
      { ...card, codedTargetUrl: "https://bank.example/" },
      { ...FIELDS },
      { ...card, summary: "ok" },
      { ...card, action: "Pay \u202e05$" },
    ];
    for (const other of forged) {
      assert.equal(await check(request, { card: other }), "card_mismatch");
      await assert.rejects(sign({ card: other }), (error) => isSafetyError(error));
    }
  });

  test("a hash that was changed, removed or added breaks the signature before the card is checked", async () => {
    const request = await sign({ card });
    const { cardHash: _removed, ...stripped } = request;
    assert.equal(await check({ ...request, cardHash: "c".repeat(64) }), "signature_invalid");
    assert.equal(await check(stripped, { card }), "signature_invalid");
    assert.equal(await check({ ...(await sign()), cardHash: request.cardHash }, { card }), "signature_invalid");
  });

  test("a stored hash that is not 64 lowercase hex digits is malformed", async () => {
    const request = await sign({ card });
    for (const cardHash of ["", "c".repeat(63), "C".repeat(64), 7, null]) {
      assert.equal(await check({ ...request, cardHash } as unknown as SignedPendingRequest, { card }), "malformed");
    }
  });

  test("a request that binds no card ignores one", async () => {
    assert.equal(await check(await sign(), { card }), "ok");
  });
});
