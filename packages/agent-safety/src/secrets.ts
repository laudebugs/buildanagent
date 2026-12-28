/**
 * `@buildanagent/agent-safety/secrets`: removes known secrets from text and from plain values, before a log, a model
 * or a person reads them. It finds a secret as written, inside a URL, escaped inside JSON and in base64. It can't
 * find a secret that nobody named, so it is a net under a boundary that keeps secrets away. It is pure and portable.
 *
 * @module @buildanagent/agent-safety/secrets
 */

/** What replaces a secret. */
export const REDACTED = "[REDACTED]";

/** The standard and URL-safe base64 of `bytes`, without padding. */
function base64Of(bytes: Uint8Array): string[] {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const standard = btoa(binary).replace(/=+$/, "");
  return [standard, standard.replaceAll("+", "-").replaceAll("/", "_")];
}

// The fewest base64 characters worth looking for, so a short secret's pieces don't redact ordinary text.
const MIN_BASE64_PIECE = 8;

/**
 * The base64 forms of a secret: alone, and as part of longer text. Base64 packs three bytes into four characters, so a
 * secret that follows a prefix such as `user:` encodes differently by its offset in the group. The encodings at all
 * three offsets are kept, trimmed to the groups the secret fills, because the groups at its edges depend on its
 * neighbours.
 */
function base64Forms(text: string): string[] {
  const secret = new TextEncoder().encode(text);
  const found = new Set(base64Of(secret));
  for (let offset = 0; offset < 3; offset += 1) {
    const shifted = new Uint8Array(offset + secret.length);
    shifted.set(secret, offset);
    const groups = Math.floor(shifted.length / 3);
    for (const form of base64Of(shifted)) {
      const piece = form.slice(offset === 0 ? 0 : 4, groups * 4);
      if (piece.length >= MIN_BASE64_PIECE) found.add(piece);
    }
  }
  return [...found];
}

// The characters that each part of a URL holds unescaped. JavaScript's own functions fix the first three, and the URL
// standard the others: it escapes every control character, the space and every byte past ASCII. It added `^` to what
// a path escapes later than the rest, so both kinds of path are in use.
const UNESCAPED_IN_COMPONENT = /[A-Za-z0-9\-_.!~*'()]/;
const UNESCAPED_IN_WHOLE_ADDRESS = /[A-Za-z0-9\-_.!~*'();/?:@&=+$,#]/;
const UNESCAPED_IN_FORM = /[A-Za-z0-9*\-._ ]/;
const UNESCAPED_IN_QUERY = /[^\0- "#<>'\x7f-\xff]/;
// An address that isn't a web address, such as `postgres:`, keeps the quote in its query.
const UNESCAPED_IN_OTHER_QUERY = /[^\0- "#<>\x7f-\xff]/;
const UNESCAPED_IN_FRAGMENT = /[^\0- "<>`\x7f-\xff]/;
const UNESCAPED_IN_USER_INFO = /[^\0- "#<>?^`{}/:;=@[\\\]|\x7f-\xff]/;
const UNESCAPED_IN_PATH = /[^\0- "#<>?^`{}\x7f-\xff]/;
const UNESCAPED_IN_OLDER_PATH = /[^\0- "#<>?`{}\x7f-\xff]/;

/** `text` with every byte percent-encoded that `unescaped` doesn't match. */
function percentEncode(text: string, unescaped: RegExp): string {
  let encoded = "";
  for (const byte of new TextEncoder().encode(text)) {
    const character = String.fromCharCode(byte);
    const hex = byte.toString(16).toUpperCase().padStart(2, "0");
    encoded += unescaped.test(character) ? character : `%${hex}`;
  }
  return encoded;
}

/**
 * How a secret reads inside a URL: as `encodeURIComponent()` and `encodeURI()` write it, as `URLSearchParams` does, and
 * as `URL` keeps it in a query, a path, a fragment, a user name and a password. A space can be `%20` or `+`, and the hex
 * digits can be lower case.
 */
function urlForms(secret: string): string[] {
  const component = percentEncode(secret, UNESCAPED_IN_COMPONENT);
  // A URL parser reads a backslash in a path as a slash.
  const asPath = secret.replaceAll("\\", "/");
  const forms = [
    component,
    component.replaceAll("%20", "+"),
    percentEncode(secret, UNESCAPED_IN_WHOLE_ADDRESS),
    percentEncode(secret, UNESCAPED_IN_FORM).replaceAll(" ", "+"),
    percentEncode(secret, UNESCAPED_IN_QUERY),
    percentEncode(secret, UNESCAPED_IN_OTHER_QUERY),
    percentEncode(secret, UNESCAPED_IN_FRAGMENT),
    percentEncode(secret, UNESCAPED_IN_USER_INFO),
    percentEncode(asPath, UNESCAPED_IN_PATH),
    percentEncode(asPath, UNESCAPED_IN_OLDER_PATH),
  ];
  return forms.flatMap((form) => [form, form.replace(/%[0-9A-F]{2}/g, (escaped) => escaped.toLowerCase())]);
}

/**
 * The forms a secret takes when something copies it: as written, as each part of a URL holds it, escaped inside JSON,
 * and base64 (which is how a Basic authorization header carries one). Longest first, so that a reader who takes the
 * first match takes the longest.
 */
export function secretForms(secrets: readonly string[]): string[] {
  const found = new Set<string>();
  for (const secret of secrets) {
    if (secret === "") continue;
    found.add(secret);
    found.add(JSON.stringify(secret).slice(1, -1));
    for (const form of [...urlForms(secret), ...base64Forms(secret)]) found.add(form);
  }
  found.delete("");
  return [...found].sort((a, b) => b.length - a.length);
}

// The shortest part of a header value worth looking for on its own, so a short scheme word redacts nothing.
const MIN_TOKEN = 8;

/**
 * The values to keep out of a sandbox and scrub from what it returns, for credentials that travel as header values:
 * each value, and the token after its scheme, such as the `ghp_…` of `Bearer ghp_…`, which a command could carry
 * without the scheme.
 */
export function headerSecretParts(values: readonly string[]): string[] {
  const found = new Set<string>();
  for (const value of values) {
    found.add(value);
    const token = /^[A-Za-z][A-Za-z0-9_-]* (.+)$/.exec(value)?.[1]?.trim();
    if (token !== undefined && token.length >= MIN_TOKEN) found.add(token);
  }
  return [...found];
}

/** Where a text holds something to remove. `end` is the first place after it. */
interface Span {
  readonly start: number;
  end: number;
}

/** Every place where `text` holds one of `patterns`, in order, with overlapping ones joined. */
function matchedSpans(text: string, patterns: readonly string[]): readonly Span[] {
  const matches: Span[] = [];
  for (const pattern of patterns) {
    for (let start = text.indexOf(pattern); start >= 0; start = text.indexOf(pattern, start + 1)) {
      matches.push({ start, end: start + pattern.length });
    }
  }
  matches.sort((a, b) => a.start - b.start);
  const joined: Span[] = [];
  for (const match of matches) {
    const last = joined.at(-1);
    if (last !== undefined && match.start < last.end) last.end = Math.max(last.end, match.end);
    else joined.push(match);
  }
  return joined;
}

/** `text` with each of `spans` replaced by the mark. The last one may end after a text that was cut. */
function replaceSpans(text: string, spans: readonly Span[]): string {
  let result = "";
  let keptUntil = 0;
  for (const { start, end } of spans) {
    result += text.slice(keptUntil, start) + REDACTED;
    keptUntil = end;
  }
  return result + text.slice(keptUntil);
}

const scrubText = (text: string, patterns: readonly string[]): string =>
  replaceSpans(text, matchedSpans(text, patterns));

/** Where the end of `text` may be the start of one of `patterns`, or the length of `text`. */
function splitPatternStart(text: string, patterns: readonly string[]): number {
  let start = text.length;
  for (const pattern of patterns) {
    for (let size = Math.min(pattern.length - 1, text.length); size > 0; size -= 1) {
      if (text.endsWith(pattern.slice(0, size))) {
        start = Math.min(start, text.length - size);
        break;
      }
    }
  }
  return start;
}

/** `text` with every form of each secret replaced, for a host-side tool that returns text it fetched. */
export function scrubString(text: string, secrets: readonly string[]): string {
  return scrubText(text, secretForms(secrets));
}

/**
 * `text`, the start of a longer text that was cut, with every form of each secret replaced and any start of one left at
 * its end removed, so a secret that the cut split leaks none of its first characters. Overlapping secrets go together.
 */
export function scrubCutString(text: string, secrets: readonly string[]): string {
  const patterns = secretForms(secrets);
  // Both searches read the text as it was, because a mark could hide where a split secret starts.
  const splitStart = splitPatternStart(text, patterns);
  const spans = matchedSpans(text, patterns).filter(({ start }) => start < splitStart);
  return replaceSpans(text.slice(0, splitStart), spans);
}

function scrubWith(value: unknown, patterns: readonly string[]): unknown {
  if (typeof value === "string") return scrubText(value, patterns);
  if (Array.isArray(value)) return value.map((item) => scrubWith(item, patterns));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) out[scrubText(key, patterns)] = scrubWith(inner, patterns);
    return out;
  }
  return value;
}

/**
 * A copy of a plain value, such as parsed JSON, with every form of each secret replaced in every string and every key,
 * at any depth. A key that holds a secret changes, so the copy can have another shape. The input is not changed.
 */
export function scrubValue(value: unknown, secrets: readonly string[]): unknown {
  return scrubWith(value, secretForms(secrets));
}
