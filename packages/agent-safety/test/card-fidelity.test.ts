import assert from "node:assert/strict";
import {
  type ApprovalCardFields,
  assertCardMatchesSource,
  buildCanonicalApprovalCard,
  type CardSource,
  isSafetyError,
  type SafetyErrorCode,
} from "@buildanagent/agent-safety";
import { describe, test } from "vitest";

const CARD: ApprovalCardFields = {
  action: "purchase",
  merchantOrTarget: "Example Books",
  amount: "89.99",
  currency: "USD",
  warnings: ["Final Sale"],
};
const SOURCE: CardSource = { amount: "89.99", currency: "USD", warnings: ["Final Sale"] };

/** What the helper throws for the card and source with these changes, once its code is the expected one. */
function refusal(expected: SafetyErrorCode, card: object, source: object): string {
  try {
    assertCardMatchesSource({ ...CARD, ...card }, { ...SOURCE, ...source });
  } catch (error) {
    assert.ok(isSafetyError(error), String(error));
    assert.equal(error.code, expected, error.message);
    return error.message;
  }
  assert.fail(`accepted ${JSON.stringify({ card, source })}`);
}
const mismatch = (card: object, source: object) => refusal("card_source_mismatch", card, source);
const accepts = (card: object, source: object) =>
  assert.doesNotThrow(() => assertCardMatchesSource({ ...CARD, ...card }, { ...SOURCE, ...source }));

describe("warnings", () => {
  test("a card without the source's warning is refused, and the error names the warning", () => {
    assert.match(mismatch({ warnings: undefined }, {}), /lacks the warning "Final Sale"/);
    assert.match(mismatch({ warnings: ["No returns"] }, {}), /lacks the warning "Final Sale"/);
  });

  test("capitals and extra spaces make no difference", () => {
    accepts({}, { warnings: ["  FINAL \n\u00a0 sale "] });
    accepts({ warnings: ["STRASSE gesperrt"] }, { warnings: ["Stra\u00dfe gesperrt"] });
    accepts({ warnings: ["\u1e9e"] }, { warnings: ["\u00df"] });
  });

  test("punctuation, digits and missing spaces make a different warning", () => {
    mismatch({}, { warnings: ["Final Sale!"] });
    mismatch({}, { warnings: ["FinalSale"] });
    mismatch({ warnings: ["Fee: 15%"] }, { warnings: ["Fee: 1.5%"] });
  });

  test("a longer warning on the card doesn't stand for a shorter one in the source", () => {
    mismatch({ warnings: ["Final Sale, no returns"] }, {});
  });

  test("a card may show warnings the source lacks, repeats, and another order", () => {
    accepts({}, { warnings: [] });
    accepts({ warnings: ["No returns", "Final Sale", "Final Sale"] }, { warnings: ["Final Sale", "No returns"] });
    accepts({}, { warnings: Array.from({ length: 11 }, () => "Final Sale") });
  });

  test("a source warning that no card can hold is refused, because the person can't see it", () => {
    const different = Array.from({ length: 11 }, (_, index) => `Warning ${index}`);
    mismatch({ warnings: different.slice(0, 10) }, { warnings: different });
    mismatch({}, { warnings: ["a".repeat(201)] });
    mismatch({}, { warnings: ["Final\u200b Sale"] });
  });
});

describe("the price", () => {
  test("another amount or another currency is refused, and the error gives both prices", () => {
    assert.match(mismatch({ amount: "79.99" }, {}), /shows 79\.99 USD and the source says 89\.99 USD/);
    assert.match(mismatch({}, { currency: "EUR" }), /shows 89\.99 USD and the source says 89\.99 EUR/);
    mismatch({ amount: "89.990000000000001" }, {});
  });

  test("amounts that differ only in trailing zeros are equal", () => {
    accepts({ amount: "89.9" }, { amount: "89.90" });
    accepts({ amount: "0" }, { amount: "0.00" });
  });

  test("a card without an amount is refused", () => {
    assert.match(mismatch({ amount: undefined, currency: undefined }, { amount: "0" }), /shows no amount/);
  });
});

describe("the error", () => {
  test("names every difference at once", () => {
    const message = mismatch({ amount: "79.99", warnings: [] }, { warnings: ["Final Sale", "No returns"] });
    for (const part of ["79.99 USD", "89.99 USD", `"Final Sale"`, `"No returns"`]) assert.ok(message.includes(part));
  });

  test("shows hidden characters in a warning as escapes, on one line", () => {
    const message = mismatch({}, { warnings: ['pay\u202e05\u001b[2K"\u2800\u{e0041}\ud800'] });
    assert.ok(message.includes(String.raw`"pay\u{202E}05\u001b[2K\"\u{2800}\u{E0041}\ud800"`), message);
  });

  test("names a warning once, cuts a long one and counts the ones past ten", () => {
    const repeated = mismatch({}, { warnings: ["No returns", "NO RETURNS"] });
    assert.equal(repeated.match(/no returns/gi)?.length, 1);
    const long = mismatch({}, { warnings: ["a".repeat(100_000)] });
    assert.ok(long.length < 400 && long.includes("aaa..."), `${long.length} characters`);
    const many = mismatch({}, { warnings: Array.from({ length: 14 }, (_, index) => `Warning ${index}`) });
    assert.ok(many.includes(`"Warning 9"`) && !many.includes(`"Warning 10"`) && many.includes("4 more"), many);
  });
});

describe("malformed values", () => {
  test("a source without all three values, or with one of the wrong form, is refused as the source's fault", () => {
    const sources = [
      ...[{ amount: undefined }, { currency: undefined }, { warnings: undefined }],
      ...[{ amount: 89.99 }, { amount: "$89.99" }, { amount: "1,299.00" }, { amount: "" }, { currency: "usd" }],
      ...[{ warnings: "Final Sale" }, { warnings: [7] }, { warnings: new Array(1) }],
    ];
    for (const source of sources) {
      assert.match(refusal("invalid_card", {}, source), /^the card's source/, JSON.stringify(source));
    }
    for (const source of [undefined, null, "89.99", []]) {
      const compare = () => assertCardMatchesSource(CARD, source as unknown as CardSource);
      assert.throws(compare, (error) => isSafetyError(error) && error.code === "invalid_card");
    }
  });

  test("a blank warning in the source is refused, because the app may have failed to read it", () => {
    for (const blank of ["", " ", "\n\u00a0"]) {
      assert.match(refusal("invalid_card", {}, { warnings: ["Final Sale", blank] }), /source.*warnings\[1\].*blank/);
    }
  });

  test("a card the builder would refuse throws the builder's code", () => {
    refusal("invalid_card", { summary: "ok" }, {});
    refusal("unsafe_card_text", { warnings: ["Final Sale\u202e"] }, {});
    for (const card of [undefined, null, "card"]) {
      const compare = () => assertCardMatchesSource(card as unknown as ApprovalCardFields, SOURCE);
      assert.throws(compare, (error) => isSafetyError(error) && error.code === "invalid_card");
    }
  });

  test("a built card is accepted as its plain fields are, coded address included", () => {
    const targetUrl = "https://books.example/checkout";
    accepts({ targetUrl }, {});
    assert.equal(assertCardMatchesSource(buildCanonicalApprovalCard({ ...CARD, targetUrl }), SOURCE), undefined);
  });
});
