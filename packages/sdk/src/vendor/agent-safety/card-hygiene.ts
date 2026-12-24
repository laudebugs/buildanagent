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

/** What a host passes to `buildCanonicalApprovalCard()`. Fill each field from the call itself, never from model text. */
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
}

/** The card `buildCanonicalApprovalCard()` returns: show it to the approver and pass it to `signPending()`. */
export interface CanonicalApprovalCard extends ApprovalCardFields {
  /**
   * `targetUrl` in its coded form, set whenever `targetUrl` is. A host name with letters outside ASCII is written as
   * `xn--`, so an address that only looks like a known one differs here. Show it beside `targetUrl`.
   */
  readonly codedTargetUrl?: string;
}

const FIELDS = [
  "action",
  "merchantOrTarget",
  "amount",
  "currency",
  "targetUrl",
  "artifactSha256",
  "stateFingerprint",
] as const satisfies readonly (keyof ApprovalCardFields)[];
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
// nothing, which takes in the bidi controls, zero-width characters and tag characters. The last two items are invisible
// too, though Unicode does not list them as ignorable: the interlinear annotation marks and the blank braille pattern.
const UNSAFE = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Bidi_Control}\p{Default_Ignorable_Code_Point}\uFFF9-\uFFFB\u2800]/u;

// A space at either end, or two in a row, can push the real amount out of sight. `\p{Zs}` takes in every width of space.
const PADDING = /^\p{Zs}|\p{Zs}$|\p{Zs}{2}/u;

const invalid = (why: string) => new SafetyError("invalid_card", `an approval card's ${why}`);

/** A code point as Unicode writes it, such as `U+202E`. */
function nameOf(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
}

/**
 * Throws a `SafetyError`, code `unsafe_card_text`, when `text` holds a character that can hide or reorder what a person
 * reads: a bidi control, a control character (U+0000 to U+001F, U+007F to U+009F), a line or paragraph separator, a
 * lone surrogate, or an invisible character. The error names the field and the character's code point, and never
 * repeats the text.
 *
 * Some invisible characters have honest uses. U+200C and U+200D pass where RFC 5892's CONTEXTJ rules allow them, as in
 * Persian and Hindi words. The ones an emoji is made of pass inside an emoji sequence that Unicode 17 lists, such as the
 * red heart. Anywhere else they are refused.
 *
 * It then throws code `unsafe_card_padding` for a space at the start or the end and for two spaces in a row, whatever
 * their width, because padding can push the real amount out of sight.
 */
export function assertSafeCardText(text: string, field: string): void {
  if (typeof text !== "string") throw invalid(`${field} must be a string`);
  const listedEmoji = listedEmojiIndexes(text);
  let index = 0;
  for (const char of text) {
    const end = index + char.length;
    const codePoint = char.codePointAt(0) as number; // `for...of` never yields an empty string.
    const isAllowed =
      !UNSAFE.test(char) ||
      listedEmoji.has(index) ||
      isJoinerInContext(codePoint, text.slice(0, index), text.slice(end));
    if (!isAllowed) {
      throw new SafetyError(
        "unsafe_card_text",
        `an approval card's ${field} holds ${nameOf(codePoint)} at index ${index}, which can hide or reorder text`,
      );
    }
    index = end;
  }
  if (PADDING.test(text)) {
    throw new SafetyError(
      "unsafe_card_padding",
      `an approval card's ${field} must not start or end with a space or hold two in a row`,
    );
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

/** The text of one property, checked, or `undefined` for a property set to `undefined`. A getter is never run. */
function textOf(card: object, key: string): string | undefined {
  const property = Object.getOwnPropertyDescriptor(card, key);
  if (property === undefined || !("value" in property)) throw invalid(`${key} must be a plain value, not a getter`);
  const text: unknown = property.value;
  if (text === undefined) return undefined;
  if (typeof text !== "string" || text === "") throw invalid(`${key} must be a non-empty string`);
  assertSafeCardText(text, key);
  return text;
}

/** Reads a card's fields, each once. A key outside `allowed` is refused, so nothing unshown can ride along. */
function readClosed(value: unknown, allowed: readonly string[]): Map<string, string> {
  const card = plainCard(value);
  const fields = new Map<string, string>();
  for (const key of Reflect.ownKeys(card)) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      throw new SafetyError("invalid_card", `an approval card takes only ${FIELDS.join(", ")}`);
    }
    const text = textOf(card, key);
    if (text !== undefined) fields.set(key, text);
  }
  return fields;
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
  return url.href;
}

function checkFormats(fields: ReadonlyMap<string, string>): void {
  const amount = fields.get("amount");
  const currency = fields.get("currency");
  const artifactSha256 = fields.get("artifactSha256");
  for (const field of REQUIRED_FIELDS) if (!fields.has(field)) throw invalid(`${field} is required`);
  if (amount !== undefined && !AMOUNT.test(amount)) throw invalid(`amount must be plain decimal text, such as "49.99"`);
  if ((amount === undefined) !== (currency === undefined)) throw invalid("amount and currency must come together");
  if (currency !== undefined && !CURRENCY.test(currency)) {
    throw invalid(`currency must be three capital letters, such as "EUR"`);
  }
  if (artifactSha256 !== undefined && !SHA256.test(artifactSha256)) {
    throw invalid("artifactSha256 must be 64 lowercase hex digits");
  }
}

/**
 * Builds the card a person reads before they approve a call. It takes the fields of `ApprovalCardFields` and nothing
 * else, so a summary written by a model has nowhere to go. It adds `codedTargetUrl`, which a caller can't supply.
 *
 * Throws a `SafetyError`: `unsafe_card_text` or `unsafe_card_padding` for text `assertSafeCardText()` refuses, and
 * `invalid_card` for a missing `action` or `merchantOrTarget`, an unknown key, a symbol, a getter, an inherited property
 * or a value of the wrong form.
 */
export function buildCanonicalApprovalCard(fields: ApprovalCardFields): CanonicalApprovalCard {
  const given = readClosed(fields, FIELDS);
  checkFormats(given);
  const targetUrl = given.get("targetUrl");
  const coded = targetUrl === undefined ? {} : { [CODED_FIELD]: codedUrl(targetUrl) };
  // checkFormats() made sure that both required fields are there.
  return Object.freeze({ ...(Object.fromEntries(given) as unknown as ApprovalCardFields), ...coded });
}

/** The amount without the zeros that change nothing, so `49.90` and `49.9` are one amount, and so are `49.00` and `49`. */
function shortestAmount(amount: string): string {
  return amount.includes(".") ? amount.replace(/\.?0+$/, "") : amount;
}

/**
 * The SHA-256 of a built card's canonical JSON. The card is checked and its coded address worked out again first, so a
 * card that was stored, or put together by hand, hashes only if the builder would have made it. Two amounts that differ
 * only in trailing zeros hash the same. Not exported from the package.
 */
export async function approvalCardHash(card: CanonicalApprovalCard): Promise<string> {
  const fields = readClosed(card, [...FIELDS, CODED_FIELD]);
  const given = fields.get(CODED_FIELD);
  fields.delete(CODED_FIELD);
  // The builder checks the required fields itself, and refuses a card that lacks one.
  const built = buildCanonicalApprovalCard(Object.fromEntries(fields) as unknown as ApprovalCardFields);
  if (given !== built.codedTargetUrl) throw invalid("codedTargetUrl must be the one buildCanonicalApprovalCard() made");
  const amount = built.amount === undefined ? {} : { amount: shortestAmount(built.amount) };
  return canonicalInputHash([CARD_TAG, { ...built, ...amount }]);
}
