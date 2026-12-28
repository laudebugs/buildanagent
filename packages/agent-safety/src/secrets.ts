/**
 * `@buildanagent/agent-safety/secrets`: removes known secrets from text and from plain values, before a log, a model
 * or a person reads them. It finds a secret as written, percent-encoded, escaped inside JSON and in base64. It can't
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

/**
 * The forms a secret takes when something copies it: as written, percent-encoded, escaped inside JSON, and base64
 * (which is how a Basic authorization header carries one). Longest first, so a secret that contains another is removed
 * whole.
 */
export function secretForms(secrets: readonly string[]): string[] {
  const found = new Set<string>();
  for (const secret of secrets) {
    if (secret === "") continue;
    found.add(secret);
    found.add(encodeURIComponent(secret));
    found.add(JSON.stringify(secret).slice(1, -1));
    for (const form of base64Forms(secret)) found.add(form);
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

function scrubText(text: string, patterns: readonly string[]): string {
  let result = text;
  for (const pattern of patterns) {
    if (result.includes(pattern)) result = result.replaceAll(pattern, REDACTED);
  }
  return result;
}

/** `text` with every form of each secret replaced, for a host-side tool that returns text it fetched. */
export function scrubString(text: string, secrets: readonly string[]): string {
  return scrubText(text, secretForms(secrets));
}

/**
 * `text`, the start of a longer text that was cut, with every form of each secret replaced and any start of one left at
 * its end removed, so a secret that the cut split leaks none of its first characters.
 */
export function scrubCutString(text: string, secrets: readonly string[]): string {
  const patterns = secretForms(secrets);
  const scrubbed = scrubText(text, patterns);
  let keep = scrubbed.length;
  for (const pattern of patterns) {
    for (let size = Math.min(pattern.length - 1, scrubbed.length); size > 0; size -= 1) {
      if (scrubbed.endsWith(pattern.slice(0, size))) {
        keep = Math.min(keep, scrubbed.length - size);
        break;
      }
    }
  }
  return scrubbed.slice(0, keep);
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
