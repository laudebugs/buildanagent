/**
 * The Ed25519 signer and its check-only half. A private key signs and its public key only checks, so a program that
 * holds public keys alone can check a lease and never forge one. Approvals refuse these keys: a pending request signs
 * the caller's app data, and anyone with the public key could test guesses of that data against the signature.
 * Web Crypto is the bare `crypto` global, as in signer.ts, so the file runs on every target.
 */
import { copyBytes, fromBase64Url, toBase64Url } from "./bytes.js";
import { isCurvePoint } from "./ed25519-point.js";
import { SafetyError } from "./errors.js";
import { type ApprovalSigner, checkKeyId, ED25519, hex, invalidRing, type SignatureVerifier } from "./signer.js";

/** The keys of `ed25519Signer()`: one private key that signs, and every public key it may verify with. */
export interface Ed25519KeyRing {
  /** Each public key's 32 raw bytes, under its key id. */
  readonly publicKeys: Readonly<Record<string, Uint8Array>>;
  /** The id of the key that signs. It must be one of `publicKeys`. */
  readonly current: string;
  /** The private key of `current`, in PKCS#8 DER form. The key's 32 raw bytes are refused. */
  readonly privateKey: Uint8Array;
}

const PUBLIC_KEY_BYTES = 32;
const RAW_PRIVATE_KEY_BYTES = 32;
const SIGNATURE_BYTES = 64;
// Signed and checked once when a signer is made. No signed record starts with this text.
const PAIR_CHECK = new TextEncoder().encode("buildanagent.key-pair-check.v1");

/**
 * The public keys of small order, as hex with the sign bit cleared: the list libsodium refuses. Node 22 and workerd
 * import them, and anyone can then make signatures that verify. The first is 32 zero bytes, what an unset key can be.
 */
const WEAK_PUBLIC_KEYS: ReadonlySet<string> = new Set([
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0100000000000000000000000000000000000000000000000000000000000000",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
]);

function isWeak(publicKey: Uint8Array): boolean {
  const withoutSign = copyBytes(publicKey);
  withoutSign[PUBLIC_KEY_BYTES - 1] = (withoutSign[PUBLIC_KEY_BYTES - 1] ?? 0) & 0x7f;
  return WEAK_PUBLIC_KEYS.has(hex(withoutSign));
}

/** Reads one key. The runtime's own error is dropped, because it could describe the key. */
async function importKey(
  format: "raw" | "pkcs8",
  bytes: Uint8Array<ArrayBuffer>,
  usage: "sign" | "verify",
  what: string,
): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey(format, bytes, { name: ED25519 }, false, [usage]);
  } catch {
    throw invalidRing(`${what} could not be read as an Ed25519 key`);
  }
}

/** Checks and reads every public key. The bytes are copied before the first await. */
async function importPublicKeys(publicKeys: unknown): Promise<ReadonlyMap<string, CryptoKey>> {
  if (typeof publicKeys !== "object" || publicKeys === null) {
    throw invalidRing("publicKeys must be an object of key id to key bytes");
  }
  const copies = Object.entries(publicKeys).map(([id, bytes]: [string, unknown]) => {
    const what = `the public key ${JSON.stringify(id)}`;
    checkKeyId(id, `the key id ${JSON.stringify(id)}`);
    if (!(bytes instanceof Uint8Array) || bytes.length !== PUBLIC_KEY_BYTES) {
      throw invalidRing(`${what} must be a Uint8Array of ${PUBLIC_KEY_BYTES} bytes`);
    }
    // Copied before the checks, so they read exactly the bytes that are imported. copyBytes(), because a Node Buffer's
    // own slice() shares its memory.
    const copy = copyBytes(bytes);
    if (isWeak(copy)) throw invalidRing(`${what} is weak: anyone can make a signature that it accepts`);
    if (!isCurvePoint(copy)) throw invalidRing(`${what} is not a valid Ed25519 public key, so it may be damaged`);
    return { id, bytes: copy, what };
  });
  if (copies.length === 0) throw invalidRing("publicKeys must hold at least one key");
  const imported = copies.map(
    async ({ id, bytes, what }) => [id, await importKey("raw", bytes, "verify", what)] as const,
  );
  return new Map(await Promise.all(imported));
}

/** Copies the private key, so a later change to the caller's array has no effect. */
function copyPrivateKey(privateKey: unknown): Uint8Array<ArrayBuffer> {
  if (!(privateKey instanceof Uint8Array) || privateKey.length <= RAW_PRIVATE_KEY_BYTES) {
    throw invalidRing("the private key must be a Uint8Array in PKCS#8 form, not the key's 32 raw bytes");
  }
  return copyBytes(privateKey);
}

function verifierOver(keys: ReadonlyMap<string, CryptoKey>): SignatureVerifier {
  return {
    hasKey: (id) => keys.has(id),
    async verify(id, payload, signature) {
      const key = keys.get(id);
      if (key === undefined || typeof signature !== "string" || !ArrayBuffer.isView(payload)) return false;
      const given = fromBase64Url(signature);
      if (given === undefined || given.length !== SIGNATURE_BYTES) return false;
      return crypto.subtle.verify({ name: ED25519 }, key, copyBytes(given), copyBytes(payload));
    },
  };
}

/**
 * A verifier over public keys alone, for a program that checks leases or receipts and must not be able to sign one. Pass
 * it as the `signer` of `verifyLease()` or of the harness's `leases` setting, or as the `verifier` of `verifyReceipt()`. `publicKeys` holds each key's 32 raw bytes under
 * its key id. Approvals refuse it.
 *
 * The keys are copied and read at once. Rejects with a `SafetyError`, code `invalid_key_ring`, for an empty set, a
 * malformed key id, or a key that is not 32 bytes, encodes no point of the curve, or is so weak that anyone can sign
 * for it, such as one of all zeros. About half of all damaged keys still encode a point. Without the private key nobody
 * can tell such a key from a real one, so it is accepted and then verifies no signature.
 */
export async function ed25519Verifier(publicKeys: Readonly<Record<string, Uint8Array>>): Promise<SignatureVerifier> {
  // The mark makes an approval refuse a verifier that plain JavaScript passes where a signer belongs.
  const marked = { algorithm: ED25519, ...verifierOver(await importPublicKeys(publicKeys)) };
  return Object.freeze(marked);
}

/**
 * A signer over an Ed25519 key ring, for leases and receipts: it signs with `privateKey` and verifies with any key in
 * `publicKeys`. To rotate, add the new public key and make it `current` with its private key. Keep the old public key
 * until every lease that names it has ended, and for as long as you keep a receipt that it signed, because receipts never
 * expire. Programs that only check leases or receipts need `ed25519Verifier()` and no private key.
 *
 * Never use it for approvals. `run()`, `continueRun()`, `createHarness()`, `runPlan()`, `signedToolApproval()`,
 * `signPending()` and `signPlan()` throw for it, and `verifyResolution()` and `verifyPlanBeforeStep()` refuse what they
 * check with it.
 *
 * Every key is copied and read at once, and the private key must belong to the public key that `current` names. The
 * other public keys get the checks of `ed25519Verifier()` alone. Rejects
 * with a `SafetyError`, code `invalid_key_ring`, for keys that don't match, a private key not in PKCS#8 form, a
 * `current` that isn't in `publicKeys`, or a public key that `ed25519Verifier()` refuses. No error, log line or
 * property of the signer holds a key.
 */
export async function ed25519Signer(ring: Ed25519KeyRing): Promise<ApprovalSigner> {
  if (typeof ring !== "object" || ring === null) throw invalidRing("an Ed25519 key ring must be an object");
  const keyId = checkKeyId(ring.current, "current");
  const privateBytes = copyPrivateKey(ring.privateKey);
  const publicKeys = await importPublicKeys(ring.publicKeys);
  if (!publicKeys.has(keyId))
    throw invalidRing(`current names the key ${JSON.stringify(keyId)}, which publicKeys lacks`);
  const privateKey = await importKey("pkcs8", privateBytes, "sign", "the private key");
  // The CryptoKey now holds the key, so the copy is wiped.
  privateBytes.fill(0);
  const signer: ApprovalSigner = {
    ...verifierOver(publicKeys),
    keyId,
    algorithm: ED25519,
    async sign(payload) {
      if (!ArrayBuffer.isView(payload)) throw new SafetyError("invalid_pending", "a signed payload must be bytes");
      return toBase64Url(new Uint8Array(await crypto.subtle.sign({ name: ED25519 }, privateKey, copyBytes(payload))));
    },
  };
  if (!(await signer.verify(keyId, PAIR_CHECK, await signer.sign(PAIR_CHECK)))) {
    throw invalidRing(`the private key does not belong to the public key ${JSON.stringify(keyId)}`);
  }
  return Object.freeze(signer);
}
