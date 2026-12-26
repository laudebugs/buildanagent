/**
 * The approval card: the closed set of facts a person reads before they approve a call. The host extracts every field,
 * so no text the model wrote has a place on it. Text that could look like something else is refused and never cleaned:
 * a cleaned card would show a person something other than what the host sent. `signPending()` signs the card's hash,
 * and `verifyResolution()` refuses the call when the host's card has changed since.
 */
import { listedEmojiIndexes } from "./card-emoji.js";
import { isJoinerInContext } from "./card-joiners.js";
import { SafetyError } from "./errors.js";
import { canonicalInputHash, isPlainObject } from "./hash.js";

/**
 * What a host passes to `buildCanonicalApprovalCard()`. Fill each field from the call itself, never from model text. A
 * field holds at most 200 characters and `targetUrl` 2,048, counted as Unicode code points.
 */
export interface ApprovalCardFields {
  /** What the call does, such as `purchase`. */
  readonly action: string;
  /** Who is paid or what is acted on, such as a shop's name. */
  readonly merchantOrTarget: string;
  /** The amount as plain decimal text, such as `49.99`. It comes with a `currency`, and a `currency` with it. */
  readonly amount?: string;
  /** The currency of `amount`, as three capital letters, such as `EUR`. */
  readonly currency?: string;
  /** The `http` or `https` address the call acts on, as written. */
  readonly targetUrl?: string;
  /** The SHA-256 of a file the call sends, as 64 lowercase hex digits. */
  readonly artifactSha256?: string;
  /** A fingerprint of the state the card was read from, such as `stateHash()` gives. */
  readonly stateFingerprint?: string;
  /**
   * What the seller warns about, such as `Final Sale`: at most 10 warnings of 200 characters each. Copy the seller's
   * words. An empty list is the same as none, and the same warnings in another order are another card.
   */
  readonly warnings?: readonly string[];
}

/** The card `buildCanonicalApprovalCard()` returns: show it to the approver and pass it to `signPending()`. */
export interface CanonicalApprovalCard extends ApprovalCardFields {
  /**
   * `targetUrl` in its coded form, set whenever `targetUrl` is. A host name with letters outside ASCII is written as
   * `xn--`, so an address that only looks like a known one differs here. Show it beside `targetUrl`. It has the same
   * limit of 2,048 characters.
   */
  readonly codedTargetUrl?: string;
}

const TEXT_FIELDS = [
  "action",
  "merchantOrTarget",
  "amount",
  "currency",
  "targetUrl",
  "artifactSha256",
  "stateFingerprint",
] as const satisfies readonly (keyof ApprovalCardFields)[];
const WARNINGS_FIELD = "warnings";
const FIELDS: readonly string[] = [...TEXT_FIELDS, WARNINGS_FIELD];
const REQUIRED_FIELDS = ["action", "merchantOrTarget"] as const;
const CODED_FIELD = "codedTargetUrl";

// Ties a card's hash to this use and layout, so no other hash this package makes can equal it.
const CARD_TAG = "buildanagent.card.v1";
const SHA256 = /^[0-9a-f]{64}$/;
// No sign, exponent, separator or leading zero: "49.99", "0.50" and "1200".
const AMOUNT = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const CURRENCY = /^[A-Z]{3}$/;
// An "@" before the path, such as "https://bank.example@evil.example", which a reader takes for the first host.
const USERINFO = /^[^:]*:[\\/]*[^\\/?#]*@/;

// Control characters, line and paragraph separators, lone surrogates, and every character Unicode says to draw as
// nothing, which takes in the bidi controls, zero-width characters and tag characters. BLANK adds the ones that show
// nothing, or a wide blank, though Unicode does not list them as ignorable: the interlinear annotation marks, the
// object replacement character, the blank braille pattern, the two blank hieroglyphs and the musical null notehead.
const BLANK = String.raw`\uFFF9-\uFFFC\u2800\u{13441}\u{13442}\u{1D159}`;
/** Matches one character that a card refuses outside words and emoji that need it. Not exported from the package. */
export const UNSAFE_CHARACTER = new RegExp(
  String.raw`[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Bidi_Control}\p{Default_Ignorable_Code_Point}${BLANK}]`,
  "u",
);

// A space at either end, or two in a row, can push the real amount out of sight. `\p{Zs}` takes in every width of
// space.
const PADDING = /^\p{Zs}|\p{Zs}$|\p{Zs}{2}/u;

// Longer text can push the real amount out of sight. An address needs more room than a name.
const MAX_CHARACTERS = 200;
const MAX_ADDRESS_CHARACTERS = 2048;
const MAX_WARNINGS = 10;

const invalid = (why: string) => new SafetyError("invalid_card", `an approval card's ${why}`);

/** A code point as Unicode writes it, such as `U+202E`. */
function nameOf(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
}

/**
 * Throws a `SafetyError`, code `unsafe_card_text`, when `text` holds a character that can hide or reorder what a person
 * reads: a bidi control, a control character (U+0000 to U+001F, U+007F to U+009F), a line or paragraph separator, a
 * lone surrogate, or a character that shows as nothing or as a wide blank. The error names the field and the
 * character's code point, and never repeats the text.
 *
 * Some invisible characters have honest uses. U+200C and U+200D pass where RFC 5892's CONTEXTJ rules allow them, as in
 * Persian and Hindi words. The ones an emoji is made of pass inside an emoji sequence that Unicode 17 lists, such as
 * the red heart. Anywhere else they are refused.
 *
 * Text whose every character passes still throws, with code `unsafe_card_padding`, for a space at the start or the end
 * and for two spaces in a row, whatever their width, because padding can push the real amount out of sight.
 */
export function assertSafeCardText(text: string, field: string): void {
  if (typeof text !== "string") throw invalid(`${field} must be a string`);
  const listedEmoji = listedEmojiIndexes(text);
  const chars = [...text];
  let unitIndex = 0;
  for (const [charIndex, char] of chars.entries()) {
    const isAllowed = !UNSAFE_CHARACTER.test(char) || listedEmoji.has(unitIndex) || isJoinerInContext(chars, charIndex);
    if (!isAllowed) {
      const codePoint = char.codePointAt(0) as number; // Spreading a string never yields an empty one.
      throw new SafetyError(
        "unsafe_card_text",
        `an approval card's ${field} holds ${nameOf(codePoint)} at index ${unitIndex}, which can hide or reorder text`,
      );
    }
    unitIndex += char.length;
  }
  if (PADDING.test(text)) {
    throw new SafetyError(
      "unsafe_card_padding",
      `an approval card's ${field} must not start or end with a space or hold two in a row`,
    );
  }
}

/** Refuses text longer than its field may hold, counted in code points, so an emoji of one code point counts once. */
function checkLength(text: string, field: string): void {
  const limit = field === "targetUrl" || field === CODED_FIELD ? MAX_ADDRESS_CHARACTERS : MAX_CHARACTERS;
  // A string has at least as many code units as code points, so most text is never split.
  if (text.length > limit && [...text].length > limit) {
    throw invalid(`${field} must hold at most ${limit} characters`);
  }
}

/** Checks that `value` is a plain object that inherits nothing, so its own properties are all there is to it. */
function plainCard(value: unknown): object {
  if (typeof value !== "object" || value === null || !isPlainObject(value)) {
    throw new SafetyError("invalid_card", "an approval card must be a plain object");
  }
  for (const key in value) {
    if (!Object.hasOwn(value, key)) throw new SafetyError("invalid_card", "an approval card must inherit no property");
  }
  return value;
}

/** The value of one property, which the error calls `name`. A getter is refused and never run. */
function plainValue(owner: object, key: string, name: string): unknown {
  const property = Object.getOwnPropertyDescriptor(owner, key);
  if (property === undefined || !("value" in property)) throw invalid(`${name} must be a plain value, not a getter`);
  return property.value;
}

/** Checks that `value` is text a card may show, and returns it. */
function checkedText(value: unknown, name: string): string {
  if (typeof value !== "string" || value === "") throw invalid(`${name} must be a non-empty string`);
  checkLength(value, name);
  assertSafeCardText(value, name);
  return value;
}

/** A frozen copy of a card's warnings, each checked. */
function checkedWarnings(value: unknown): readonly string[] {
  if (!Array.isArray(value)) throw invalid(`${WARNINGS_FIELD} must be a list`);
  if (value.length > MAX_WARNINGS) throw invalid(`${WARNINGS_FIELD} must hold at most ${MAX_WARNINGS}`);
  // A list's own keys are one for each item and `length`, so any other count means a gap or an extra property.
  if (Reflect.ownKeys(value).length !== value.length + 1) {
    throw invalid(`${WARNINGS_FIELD} must hold its warnings and nothing else`);
  }
  const warnings: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const name = `${WARNINGS_FIELD}[${index}]`;
    warnings.push(checkedText(plainValue(value, String(index), name), name));
  }
  return Object.freeze(warnings);
}

/** A card's fields as read and checked one by one. */
interface CheckedFields {
  readonly texts: Map<string, string>;
  /** Empty when the card has none. */
  readonly warnings: readonly string[];
}

/** Reads a card's fields, each once. A key outside `allowed` is refused, so nothing unshown can ride along. */
function readClosed(value: unknown, allowed: readonly string[]): CheckedFields {
  const card = plainCard(value);
  const texts = new Map<string, string>();
  let warnings: readonly string[] = [];
  for (const key of Reflect.ownKeys(card)) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      throw new SafetyError("invalid_card", `an approval card takes only ${FIELDS.join(", ")}`);
    }
    const fieldValue = plainValue(card, key, key);
    if (fieldValue === undefined) continue;
    if (key === WARNINGS_FIELD) warnings = checkedWarnings(fieldValue);
    else texts.set(key, checkedText(fieldValue, key));
  }
  return { texts, warnings };
}

/** The coded form of an address: what the URL parser makes of it, with the host name in ASCII. */
function codedUrl(written: string): string {
  let url: URL;
  try {
    url = new URL(written);
  } catch {
    // The parser's own error repeats the address, so it is not passed on as the cause.
    throw invalid("targetUrl must be a full address");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw invalid("targetUrl must be an http or https address");
  if (USERINFO.test(written)) throw invalid("targetUrl must not hold a user name or password");
  checkLength(url.href, CODED_FIELD);
  return url.href;
}

/**
 * Checks the form of a price's two parts. `subject` starts the error, such as "an approval card's". Not exported from
 * the package.
 */
export function checkPrice(amount: unknown, currency: unknown, subject: string): void {
  if (typeof amount !== "string" || !AMOUNT.test(amount)) {
    throw new SafetyError("invalid_card", `${subject} amount must be plain decimal text, such as "49.99"`);
  }
  if (typeof currency !== "string" || !CURRENCY.test(currency)) {
    throw new SafetyError("invalid_card", `${subject} currency must be three capital letters, such as "EUR"`);
  }
}

/** Checks what the text of the fields can't show one by one: required ones, pairs and the form of each value. */
function checkFields(fields: ReadonlyMap<string, string>): void {
  const amount = fields.get("amount");
  const currency = fields.get("currency");
  const artifactSha256 = fields.get("artifactSha256");
  for (const field of REQUIRED_FIELDS) if (!fields.has(field)) throw invalid(`${field} is required`);
  if ((amount === undefined) !== (currency === undefined)) throw invalid("amount and currency must come together");
  if (amount !== undefined) checkPrice(amount, currency, "an approval card's");
  if (artifactSha256 !== undefined && !SHA256.test(artifactSha256)) {
    throw invalid("artifactSha256 must be 64 lowercase hex digits");
  }
}

/**
 * Builds the card a person reads before they approve a call. It takes the fields of `ApprovalCardFields` and nothing
 * else, so a summary written by a model has nowhere to go. It adds `codedTargetUrl`, which a caller can't supply.
 *
 * Throws a `SafetyError`: `unsafe_card_text` or `unsafe_card_padding` for text `assertSafeCardText()` refuses, and
 * `invalid_card` for a missing `action` or `merchantOrTarget`, an unknown key, a symbol, a getter, an inherited
 * property, a value of the wrong form, a field or a warning over 200 characters, an address over 2,048 or more than 10
 * warnings.
 */
export function buildCanonicalApprovalCard(fields: ApprovalCardFields): CanonicalApprovalCard {
  const { texts, warnings } = readClosed(fields, FIELDS);
  checkFields(texts);
  const targetUrl = texts.get("targetUrl");
  const coded = targetUrl === undefined ? {} : { [CODED_FIELD]: codedUrl(targetUrl) };
  // Left out when empty, so a card without warnings keeps the hash it had before cards could hold them.
  const listed = warnings.length === 0 ? {} : { [WARNINGS_FIELD]: warnings };
  // checkFields() made sure that both required fields are there.
  return Object.freeze({ ...(Object.fromEntries(texts) as unknown as ApprovalCardFields), ...coded, ...listed });
}

/**
 * The amount without the zeros that change nothing, so `49.90` and `49.9` are one amount, and so are `49.00` and `49`.
 * Not exported from the package.
 */
export function shortestAmount(amount: string): string {
  if (!amount.includes(".")) return amount;
  let end = amount.length;
  while (amount[end - 1] === "0") end -= 1;
  // The point goes too when no digit is left after it.
  if (amount[end - 1] === ".") end -= 1;
  return amount.slice(0, end);
}

/**
 * The frozen card the builder makes of `card`, which may have been stored or put together by hand. Throws what the
 * builder throws, and `invalid_card` when the coded address isn't the builder's. Not exported from the package.
 */
export function rebuildApprovalCard(card: CanonicalApprovalCard): CanonicalApprovalCard {
  const { texts, warnings } = readClosed(card, [...FIELDS, CODED_FIELD]);
  const given = texts.get(CODED_FIELD);
  texts.delete(CODED_FIELD);
  // The builder checks the required fields itself, and refuses a card that lacks one.
  const fields = { ...Object.fromEntries(texts), [WARNINGS_FIELD]: warnings };
  const built = buildCanonicalApprovalCard(fields as unknown as ApprovalCardFields);
  if (given !== built.codedTargetUrl) throw invalid("codedTargetUrl must be the one buildCanonicalApprovalCard() made");
  return built;
}

/**
 * The SHA-256 of a built card's canonical JSON. The card is checked and its coded address worked out again first, so a
 * card that was stored, or put together by hand, hashes only if the builder would have made it. Two amounts that differ
 * only in trailing zeros hash the same. Not exported from the package.
 */
export async function approvalCardHash(card: CanonicalApprovalCard): Promise<string> {
  const built = rebuildApprovalCard(card);
  const amount = built.amount === undefined ? {} : { amount: shortestAmount(built.amount) };
  return canonicalInputHash([CARD_TAG, { ...built, ...amount }]);
}
