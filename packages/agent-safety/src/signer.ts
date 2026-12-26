/**
 * The approval signers. Every signature names the key that made it, so a verifier can hold a ring of keys and rotate
 * the current one without stranding stored pauses (D5, ADR 0005). The signers here are HMAC-SHA-256 through Web Crypto;
 * the Ed25519 one is in ed25519-signer.ts. A key's bytes stay inside a non-extractable `CryptoKey` once imported: no
 * signer exposes, logs or serializes a key.
 * Web Crypto is the bare `crypto` global, as in hash.ts, so the file type-checks against the Workers types too.
 */
import { constantTimeEqual, copyBytes, fromBase64Url, toBase64Url } from "./bytes.js";
import { SafetyError } from "./errors.js";

/**
 * The part of a signer that checks signatures. Code that takes one can't sign through it, so it accepts a whole signer
 * or an object that holds public keys alone, such as the one `ed25519Verifier()` in `@buildanagent/agent-safety` makes.
 */
export interface SignatureVerifier {
  /** True only when `signature` is the signature of `payload` under the key named `keyId`. */
  verify(keyId: string, payload: Uint8Array, signature: string): Promise<boolean>;
  /**
   * True when it holds the key named `keyId`, so a caller can tell a wrong signature from one made with a key that has
   * left the ring. It is optional: without it, nobody can tell the two apart.
   */
  hasKey?(keyId: string): boolean;
}

/**
 * Signs and verifies the payload of a pending request. `keyId` names the key `sign()` uses now; `verify()` accepts a
 * signature from any key the signer holds. `verify()` resolves to `false` for an unknown key id or a malformed or
 * wrong signature, and never throws for bad input.
 */
export interface ApprovalSigner extends SignatureVerifier {
  /** The id of the key that `sign()` uses. */
  readonly keyId: string;
  /** Signs `payload` with the current key. */
  sign(payload: Uint8Array): Promise<string>;
  /**
   * The signature algorithm, by its Web Crypto name. Approvals refuse a signer marked `"Ed25519"`, as
   * `ed25519Signer()` in `@buildanagent/agent-safety` marks its own, because approvals need a secret key: anyone with a
   * public key could test guesses of the private data that an approval signs. A signer without a mark is accepted, so
   * mark one of your own that uses Ed25519.
   */
  readonly algorithm?: string;
}

/** The Web Crypto name of the public-key algorithm, and the mark of a signer that uses it. */
export const ED25519 = "Ed25519";

/** Whether a signer carries the mark that approvals refuse. A missing signer carries none. */
export const isEd25519 = (signer: Pick<ApprovalSigner, "algorithm"> | undefined): boolean =>
  signer?.algorithm === ED25519;

/** The options of `hmacSigner()`: every key the signer may verify with, by id, and the id of the one it signs with. */
export interface HmacSignerOptions {
  /** Each key's raw bytes, at least 32 of them, under its key id. */
  readonly keys: Readonly<Record<string, Uint8Array>>;
  /** The id of the key that signs. It must be one of `keys`. */
  readonly current: string;
}

const HMAC = { name: "HMAC", hash: "SHA-256" } as const;
const MAC_BYTES = 32;
/** The shortest key `hmacSigner()` accepts: one SHA-256 output, the length RFC 2104 recommends as the minimum. */
export const MIN_KEY_BYTES = 32;
// Key ids are written into stored records and may appear in logs, so they are short and plain.
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

/** The error for keys that no signer can use. `message` must never hold a key's bytes. */
export function invalidRing(message: string): SafetyError {
  return new SafetyError("invalid_key_ring", message);
}

/** Returns `keyId` when it is a well-formed key id, and throws `invalid_key_ring` when it isn't. */
export function checkKeyId(keyId: unknown, what: string): string {
  if (typeof keyId !== "string" || !KEY_ID.test(keyId)) {
    throw invalidRing(`${what} must be 1 to 64 letters, digits, '.', '_', ':' or '-', starting with a letter or digit`);
  }
  return keyId;
}

/** A signer over `keyFor`, which returns the key for an id it holds and `undefined` for any other, as `hasKey` says. */
function macSigner(
  keyId: string,
  keyFor: (id: string) => Promise<CryptoKey> | undefined,
  hasKey: (id: string) => boolean,
): ApprovalSigner {
  const mac = async (key: Promise<CryptoKey>, payload: ArrayBufferView) =>
    new Uint8Array(await crypto.subtle.sign("HMAC", await key, copyBytes(payload)));
  return Object.freeze({
    keyId,
    hasKey,
    async sign(payload: Uint8Array): Promise<string> {
      if (!ArrayBuffer.isView(payload)) throw new SafetyError("invalid_pending", "a signed payload must be bytes");
      // keyFor() holds the current key by construction, so it is present.
      const key = keyFor(keyId) as Promise<CryptoKey>;
      return toBase64Url(await mac(key, payload));
    },
    async verify(id: string, payload: Uint8Array, signature: string): Promise<boolean> {
      if (typeof id !== "string" || typeof signature !== "string" || !ArrayBuffer.isView(payload)) return false;
      const key = keyFor(id);
      if (key === undefined) return false;
      const given = fromBase64Url(signature);
      if (given === undefined || given.length !== MAC_BYTES) return false;
      // Recompute and compare in constant time, rather than trust the runtime's verify() to be constant-time.
      return constantTimeEqual(given, await mac(key, payload));
    },
  });
}

/** Copies each key, so a caller that later changes its array can't change the ring, and checks ids and lengths. */
function copyRing(keys: unknown): Map<string, Uint8Array<ArrayBuffer>> {
  if (typeof keys !== "object" || keys === null) throw invalidRing("keys must be an object of key id to key bytes");
  const ring = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const [id, bytes] of Object.entries(keys)) {
    checkKeyId(id, `the key id ${JSON.stringify(id)}`);
    if (!(bytes instanceof Uint8Array) || bytes.length < MIN_KEY_BYTES) {
      // The message names the key id only: a key's bytes never reach an error, a log or a stored record.
      throw invalidRing(`the key ${JSON.stringify(id)} must be a Uint8Array of at least ${MIN_KEY_BYTES} bytes`);
    }
    ring.set(id, new Uint8Array(bytes));
  }
  if (ring.size === 0) throw invalidRing("keys must hold at least one key");
  return ring;
}

/**
 * A signer over a key ring, for any host where a pause may resume in another process: it signs with the key named
 * `current` and verifies with any key in `keys`. To rotate, add a new key, make it current, and keep the old one in
 * the ring until no unresolved pause names it.
 *
 * The keys are copied, so later changes to the arrays you pass have no effect. Throws a `SafetyError`, code
 * `invalid_key_ring`, for an empty ring, a key shorter than 32 bytes, a malformed key id, or a `current` that isn't in
 * the ring. No error, log line or signer property ever holds a key's bytes.
 */
export function hmacSigner(options: HmacSignerOptions): ApprovalSigner {
  const ring = copyRing(options.keys);
  const current = checkKeyId(options.current, "current");
  if (!ring.has(current)) throw invalidRing(`current names the key ${JSON.stringify(current)}, which keys lacks`);
  const imported = new Map<string, Promise<CryptoKey>>();
  const keyFor = (id: string): Promise<CryptoKey> | undefined => {
    const cached = imported.get(id);
    if (cached !== undefined) return cached;
    const bytes = ring.get(id);
    if (bytes === undefined) return undefined;
    const key = crypto.subtle.importKey("raw", bytes, HMAC, false, ["sign"]);
    imported.set(id, key);
    // The CryptoKey now holds the key, so the copy is wiped and dropped.
    bytes.fill(0);
    ring.delete(id);
    return key;
  };
  return macSigner(current, keyFor, (id) => imported.has(id) || ring.has(id));
}

let ephemeral: ApprovalSigner | undefined;

/** The bytes as lowercase hex. */
export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * A signer whose key is random and lives only in this process: every call in one process returns the same signer, and
 * no other process can verify what it signs. Its key id is random too, so another process rejects the signature as
 * one from an unknown key.
 *
 * Use it only where a pause resumes in the process that made it. On a serverless host an isolate or function can be
 * recycled between a pause and its resume, and the pause then fails closed; pass `hmacSigner()` over a persistent key
 * ring there instead.
 */
export function ephemeralSigner(): ApprovalSigner {
  if (ephemeral === undefined) {
    const keyId = `ephemeral-${hex(crypto.getRandomValues(new Uint8Array(8)))}`;
    let key: Promise<CryptoKey> | undefined;
    const hasKey = (id: string) => id === keyId;
    const keyFor = (id: string) => {
      if (!hasKey(id)) return undefined;
      // Generated on first use and never extractable, so the key's bytes never exist outside Web Crypto. An HMAC key
      // is one secret key, never a pair, which the Workers types' wider return type doesn't express.
      key ??= crypto.subtle.generateKey({ ...HMAC, length: 256 }, false, ["sign"]) as Promise<CryptoKey>;
      return key;
    };
    ephemeral = macSigner(keyId, keyFor, hasKey);
  }
  return ephemeral;
}
