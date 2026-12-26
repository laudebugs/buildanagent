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

const SOURCE_SUBJECT = "the card's source's";

// An error quotes text from a page nobody checked, so it holds only so much of it.
const MAX_QUOTED_WARNINGS = 10;
const MAX_QUOTED_CHARACTERS = 200;

const invalidSource = (why: string) => new SafetyError("invalid_card", `${SOURCE_SUBJECT} ${why}`);

/**
 * `text` with each run of spaces or line breaks as one space, and none at the ends. `\s` and `trim()` won't do: they
 * take the invisible U+FEFF for a space and miss the line break U+0085.
 */
const withoutExtraSpaces = (text: string) => text.replace(/\p{White_Space}+/gu, " ").replace(/^ | $/g, "");

/**
 * What two warnings share when they differ only in capitals, extra spaces and how an accented letter is stored: as one
 * character or as a letter and its accent. Changing the case can split such a letter, so it is joined again at the end.
 * Both cases are needed: lower case alone
 * keeps `\u00df` apart from `SS`, and upper case alone keeps it apart from its own capital, `\u1e9e`.
 */
const comparisonKey = (warning: string) =>
  withoutExtraSpaces(warning.normalize("NFC")).toLowerCase().toUpperCase().normalize("NFC");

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
  checkPrice(amount, currency, SOURCE_SUBJECT);
  if (!Array.isArray(warnings)) throw invalidSource("warnings must be a list, empty when the source gives none");
  const copy: unknown[] = [...warnings];
  for (const [index, warning] of copy.entries()) {
    if (typeof warning !== "string") throw invalidSource(`warnings[${index}] must be a string`);
    if (withoutExtraSpaces(warning) === "") {
      throw invalidSource(`warnings[${index}] is blank, so the text of a warning may not have been read`);
    }
  }
  return { amount, currency, warnings: copy as string[] };
}

/** `text` as an error may repeat it: its first 200 characters, and dots when more follow. */
function cut(text: string): string {
  const characters = [...text];
  if (characters.length <= MAX_QUOTED_CHARACTERS) return text;
  return `${characters.slice(0, MAX_QUOTED_CHARACTERS).join("")}...`;
}

/** How the card's price differs from the source's, or `undefined` when they are equal. */
function priceDifference(card: CanonicalApprovalCard, source: CardSource): string | undefined {
  const sourcePrice = `the source says ${cut(source.amount)} ${source.currency}`;
  if (card.amount === undefined) return `it shows no amount and ${sourcePrice}`;
  const isSame = shortestAmount(card.amount) === shortestAmount(source.amount) && card.currency === source.currency;
  return isSame ? undefined : `it shows ${card.amount} ${card.currency} and ${sourcePrice}`;
}

/** The source's warnings that the card doesn't show, each once. */
function missingWarnings(card: CanonicalApprovalCard, source: CardSource): string[] {
  const shownKeys = new Set((card.warnings ?? []).map(comparisonKey));
  const missing = new Map<string, string>();
  for (const warning of source.warnings) {
    const key = comparisonKey(warning);
    if (!shownKeys.has(key)) missing.set(key, warning);
  }
  return [...missing.values()];
}

/** `warning` in quotes on one line, cut when it is long, with every character that hides or reorders text escaped. */
function quoted(warning: string): string {
  const excerpt = cut(withoutExtraSpaces(warning));
  // JSON.stringify() escapes quotes, control characters and lone surrogates; the rest are left to escape here.
  return JSON.stringify(excerpt).replace(new RegExp(UNSAFE_CHARACTER, "gu"), (character) => {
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
 * Every warning of the source must be on the card, with the same words and punctuation. Capitals, extra spaces, the
 * order and how an accented letter is stored make no difference, and the card may show more warnings than the source.
 * Capitals follow no language's own rules, so the Turkish dotless i (U+0131) counts as `i`, and the dotted capital I
 * (U+0130) does not. The amount must be the same number, so `89.90` equals `89.9`, and the currency the same code.
 *
 * Throws a `SafetyError`: `card_source_mismatch`, which names up to ten missing warnings and gives both prices when they
 * differ, and `invalid_card` for a source that lacks one of its three values, has one of the wrong form or holds a
 * blank warning. A card that `buildCanonicalApprovalCard()` refuses throws that function's error.
 */
export function assertCardMatchesSource(card: ApprovalCardFields | CanonicalApprovalCard, source: CardSource): void {
  const shown = builtCard(card);
  const checked = checkedSource(source);
  const missing = missingWarnings(shown, checked);
  const differences: string[] = [];
  const price = priceDifference(shown, checked);
  if (price !== undefined) differences.push(price);
  if (missing.length > 0) differences.push(describeMissing(missing));
  if (differences.length === 0) return;
  throw new SafetyError(
    "card_source_mismatch",
    `the approval card doesn't match its source: ${differences.join("; ")}`,
  );
}
