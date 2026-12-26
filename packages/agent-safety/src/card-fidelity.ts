/**
 * Compares an approval card with the source it was read from, such as a shop's page, before a person sees it. A card
 * that dropped a warning or shows another price would have the person approve something else than what they read.
 */
import {
  type ApprovalCardFields,
  buildCanonicalApprovalCard,
  type CanonicalApprovalCard,
  checkPrice,
  rebuildApprovalCard,
  shortestAmount,
  UNSAFE_CHARACTER,
} from "./card-hygiene.js";
import { SafetyError } from "./errors.js";

/**
 * What the source of a card says, for `assertCardMatchesSource()`. Read it from the source itself, such as the shop's
 * page or its API, and give all three values. A call without a price can't be compared.
 */
export interface CardSource {
  /** The price as plain decimal text, such as `89.90`. Something free costs `0`. */
  readonly amount: string;
  /** The currency of `amount`, as three capital letters, such as `USD`. */
  readonly currency: string;
  /** Every warning the source gives, in its own words. An empty list says that you looked and found none. */
  readonly warnings: readonly string[];
}

const SOURCE = "the card's source's";

// An error quotes text from a page nobody checked, so it holds only so much of it.
const MAX_QUOTED_WARNINGS = 10;
const MAX_QUOTED_CHARACTERS = 200;

const invalidSource = (why: string) => new SafetyError("invalid_card", `${SOURCE} ${why}`);

/** `text` with each run of spaces or line breaks as one space, and none at the ends. */
const withoutExtraSpaces = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * What two warnings share when they differ only in capitals and extra spaces. Lower case comes first and then upper
 * case, because one step alone leaves some pairs apart, such as `\u00df` and its capital `\u1e9e`.
 */
const comparable = (warning: string) => withoutExtraSpaces(warning).toLowerCase().toUpperCase();

/** The card as the builder makes it. A card with a coded address was built before, so that address is checked too. */
function builtCard(card: ApprovalCardFields | CanonicalApprovalCard): CanonicalApprovalCard {
  const wasBuilt = typeof card === "object" && card !== null && Object.hasOwn(card, "codedTargetUrl");
  return wasBuilt ? rebuildApprovalCard(card) : buildCanonicalApprovalCard(card);
}

/** A copy of the source's three values, each read once and checked. */
function checkedSource(source: CardSource): CardSource {
  if (typeof source !== "object" || source === null) {
    throw new SafetyError("invalid_card", "the card's source must be an object with amount, currency and warnings");
  }
  const { amount, currency, warnings } = source;
  checkPrice(amount, currency, SOURCE);
  if (!Array.isArray(warnings)) throw invalidSource("warnings must be a list, empty when the source gives none");
  // Array.from() also visits the gaps of a sparse list, which forEach() skips.
  const copy: unknown[] = Array.from(warnings);
  for (const [index, warning] of copy.entries()) {
    if (typeof warning !== "string") throw invalidSource(`warnings[${index}] must be a string`);
    if (withoutExtraSpaces(warning) === "") {
      throw invalidSource(`warnings[${index}] is blank, so the text of a warning may not have been read`);
    }
  }
  return { amount, currency, warnings: copy as string[] };
}

/** How the card's price differs from the source's, or `undefined` when they are equal. */
function priceDifference(card: CanonicalApprovalCard, source: CardSource): string | undefined {
  const wanted = `the source says ${source.amount} ${source.currency}`;
  if (card.amount === undefined) return `it shows no amount and ${wanted}`;
  const isSame = shortestAmount(card.amount) === shortestAmount(source.amount) && card.currency === source.currency;
  return isSame ? undefined : `it shows ${card.amount} ${card.currency} and ${wanted}`;
}

/** The source's warnings that the card doesn't show, each once. */
function missingWarnings(card: CanonicalApprovalCard, source: CardSource): string[] {
  const shown = new Set((card.warnings ?? []).map(comparable));
  const missing = new Map<string, string>();
  for (const warning of source.warnings) {
    const key = comparable(warning);
    if (!shown.has(key) && !missing.has(key)) missing.set(key, warning);
  }
  return [...missing.values()];
}

/** `warning` in quotes on one line, cut when it is long, with every character that hides or reorders text escaped. */
function quoted(warning: string): string {
  const characters = [...withoutExtraSpaces(warning)];
  const isLong = characters.length > MAX_QUOTED_CHARACTERS;
  const start = isLong ? `${characters.slice(0, MAX_QUOTED_CHARACTERS).join("")}...` : characters.join("");
  // JSON.stringify() escapes quotes, control characters and lone surrogates; the rest are left to escape here.
  return JSON.stringify(start).replace(new RegExp(UNSAFE_CHARACTER, "gu"), (character) => {
    return `\\u{${character.codePointAt(0)?.toString(16).toUpperCase()}}`;
  });
}

/** Names the missing warnings, the first ten of them in their own words. */
function describeMissing(missing: readonly string[]): string {
  const named = missing.slice(0, MAX_QUOTED_WARNINGS).map(quoted).join(", ");
  const unnamedCount = missing.length - MAX_QUOTED_WARNINGS;
  const rest = unnamedCount > 0 ? ` and ${unnamedCount} more` : "";
  return `it lacks the ${missing.length === 1 ? "warning" : "warnings"} ${named}${rest}`;
}

/**
 * Checks a card against what its source says, and throws when a person would read something else on the card. Call it
 * in your `approvalCard` function, where an error denies the call and nobody is asked. `card` may be the fields or the
 * card that `buildCanonicalApprovalCard()` made of them.
 *
 * Every warning of the source must be on the card, with the same words and punctuation. Capitals, extra spaces and the
 * order make no difference, and the card may show more warnings than the source. The amount must be the same number, so
 * `89.90` equals `89.9`, and the currency the same code.
 *
 * Throws a `SafetyError`: `card_source_mismatch`, which names every missing warning and gives both prices when they
 * differ, and `invalid_card` for a source that lacks one of its three values, has one of the wrong form or holds a
 * blank warning. A card that `buildCanonicalApprovalCard()` refuses throws that function's error.
 */
export function assertCardMatchesSource(card: ApprovalCardFields | CanonicalApprovalCard, source: CardSource): void {
  const shown = builtCard(card);
  const wanted = checkedSource(source);
  const missing = missingWarnings(shown, wanted);
  const differences: string[] = [];
  const price = priceDifference(shown, wanted);
  if (price !== undefined) differences.push(price);
  if (missing.length > 0) differences.push(describeMissing(missing));
  if (differences.length === 0) return;
  throw new SafetyError(
    "card_source_mismatch",
    `the approval card doesn't match its source: ${differences.join("; ")}`,
  );
}
