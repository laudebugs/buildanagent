/**
 * The capability lease: one signed record that lets an agent run some calls without asking, within limits an owner set
 * and until a time the owner chose. The signature covers every field of the lease, in canonical JSON under a tag of its
 * own, so a changed limit breaks it and no other signed record of this package verifies as a lease.
 *
 * This file says whether a lease is authentic and unexpired. What a lease covers is decided where calls are decided,
 * in the harness's permission pipeline.
 */
import { SafetyError } from "./errors.js";
import { canonicalJson } from "./hash.js";
import type { ApprovalSigner } from "./signer.js";

/**
 * What a lease covers, and the limits on each call it approves. The three limits, `allowedMethods`, `maxUnitPriceUsd`
 * and `maxDailyOps`, are required, so a lease has no limit of a kind only when its owner wrote `"unlimited"`.
 */
export interface LeaseScope {
  /** The tools the lease approves, each by its exact name. A `*` is refused, so every tool is named. */
  readonly tools: readonly string[];
  /** Tools that are refused on `allowedHosts`, each by its exact name. A tool in both lists is refused. */
  readonly denyTools?: readonly string[];
  /**
   * The hosts a call may reach. `www.example.com` names one host, and `*.example.com` names `example.com` and every
   * host below it. Each covers `http` and `https` on their default ports; write another port out, as in
   * `www.example.com:8443`.
   */
  readonly allowedHosts: readonly string[];
  /** The HTTP methods a call may use, in any letter case, or `"unlimited"` for every method. */
  readonly allowedMethods: readonly string[] | "unlimited";
  /** The highest unit price a call may pay, in US dollars, or `"unlimited"` for no price limit. */
  readonly maxUnitPriceUsd: number | "unlimited";
  /** How many calls the lease approves per UTC day, or `"unlimited"` for no daily limit. */
  readonly maxDailyOps: number | "unlimited";
  /** The ids of the checks that must each answer `YES` for a call before the lease approves it. */
  readonly requireCheckPass?: readonly string[];
}

/** A time-limited, revocable permission for an agent to make certain calls without asking. */
export interface CapabilityLease {
  /** The lease's own id, which its daily count and its revocation are kept under. */
  readonly leaseId: string;
  readonly scope: LeaseScope;
  /** When the lease ends, as an ISO 8601 timestamp in UTC. At this instant it has already ended. */
  readonly expiresAt: string;
  /** Always `true`: every lease can be revoked before it expires. */
  readonly revocableImmediately: true;
  /** The version of the permission policy the lease was signed for. It approves nothing under another version. */
  readonly policyVersion: string;
}

/** A lease with its signature. Store it as JSON. */
export interface SignedCapabilityLease extends CapabilityLease {
  /** The id of the key that made `signature`. */
  readonly keyId: string;
  /** The signature, as base64url. */
  readonly signature: string;
}

/** The fields of a lease its owner chooses. `signLease()` adds the id and `revocableImmediately`. */
export type LeaseFields = Pick<CapabilityLease, "scope" | "expiresAt" | "policyVersion">;

/** Where `signLease()` takes its lease id and time from. Tests pass fixed ones. */
export interface SignLeaseOptions {
  /**
   * Returns a fresh lease id: 1 to 64 letters, digits, `.`, `_`, `:` or `-`, starting with a letter or digit.
   * Defaults to `crypto.randomUUID()`. Two leases with one id share a daily count and a revocation.
   */
  readonly generateId?: () => string;
  /** Returns the current time. Defaults to `new Date()`. */
  readonly now?: () => Date;
}

/** The options of `verifyLease()`. */
export interface VerifyLeaseOptions {
  /** A signer that holds the key the lease names. */
  readonly signer: ApprovalSigner;
  /** Returns the current time. Defaults to `new Date()`. */
  readonly now?: () => Date;
}

/**
 * Why `verifyLease()` refused. `malformed`: the record isn't a well-formed signed lease. `unknown_key`: the signature
 * did not verify, and the signer does not hold the key it names, as after a rotation, or can't say whether it does.
 * `invalid_signature`: the signer holds the key and the signature is wrong, so the record was changed after it was
 * signed or was never signed. `expired`: the lease has ended. `signer_failed`: the signer threw.
 */
export type LeaseRejectionCause = "malformed" | "unknown_key" | "invalid_signature" | "expired" | "signer_failed";

/**
 * What `verifyLease()` returns: a copy of the lease once every check passed, or why it refused. With
 * `invalid_signature`, `claimed` holds what the record says. Nobody signed it, so use it only to refuse a call.
 */
export type LeaseCheck =
  | { readonly ok: true; readonly lease: CapabilityLease }
  | { readonly ok: false; readonly cause: "invalid_signature"; readonly claimed: CapabilityLease }
  | { readonly ok: false; readonly cause: Exclude<LeaseRejectionCause, "invalid_signature"> };

// Ties a signature to this record and its layout, so it can't verify as some other signed record of this package.
const LEASE_TAG = "buildanagent.lease.v1";
const ENCODER = new TextEncoder();
// A lease id is written to logs and names a stored count, so it is short and plain, like a key id.
const LEASE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
// A host with an optional leading `*.` and an optional port, such as `*.example.com` or `[::1]:8080`. No scheme or path.
const HOST = /^(?:\*\.)?[^\s*/\\?#@]+$/;
// What an owner writes in place of a limit, so a limit left out by mistake is an error.
const UNLIMITED = "unlimited";
const LEASE_KEYS = ["leaseId", "scope", "expiresAt", "revocableImmediately", "policyVersion"];
const SIGNED_KEYS = [...LEASE_KEYS, "keyId", "signature"];

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const isExactName = (value: unknown): boolean => isText(value) && !value.includes("*");
const isHost = (value: unknown): boolean => typeof value === "string" && HOST.test(value);

const isListOf = (value: unknown, isItem: (item: unknown) => boolean): boolean =>
  Array.isArray(value) && value.every(isItem);
const isFilledListOf = (value: unknown, isItem: (item: unknown) => boolean): boolean =>
  isListOf(value, isItem) && (value as unknown[]).length > 0;

function isTimestamp(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface FieldRule {
  readonly isValid: (value: unknown) => boolean;
  readonly must: string;
  readonly optional?: true;
}

const SCOPE_RULES: Readonly<Record<keyof LeaseScope, FieldRule>> = {
  tools: { isValid: (value) => isFilledListOf(value, isExactName), must: "name at least one tool, without a *" },
  denyTools: { isValid: (value) => isListOf(value, isExactName), must: "name tools without a *", optional: true },
  allowedHosts: {
    isValid: (value) => isFilledListOf(value, isHost),
    must: "name at least one host, with a * only as a leading *. and no scheme or path",
  },
  allowedMethods: {
    isValid: (value) => value === UNLIMITED || isFilledListOf(value, isExactName),
    must: 'name at least one HTTP method, or be "unlimited"',
  },
  maxUnitPriceUsd: {
    isValid: (value) => value === UNLIMITED || (typeof value === "number" && Number.isFinite(value) && value >= 0),
    must: 'be a finite number of dollars, 0 or more, or "unlimited"',
  },
  maxDailyOps: {
    isValid: (value) => value === UNLIMITED || (Number.isSafeInteger(value) && (value as number) >= 1),
    must: 'be a whole number, 1 or more, or "unlimited"',
  },
  requireCheckPass: { isValid: (value) => isListOf(value, isText), must: "list check ids", optional: true },
};

/** The first key of `record` that isn't in `known`. */
const unknownKey = (record: Record<string, unknown>, known: readonly string[]): string | undefined =>
  Object.keys(record).find((key) => !known.includes(key));

function scopeProblem(scope: unknown): string | undefined {
  if (!isRecord(scope)) return "scope must be an object";
  const extra = unknownKey(scope, Object.keys(SCOPE_RULES));
  if (extra !== undefined) return `scope has an unknown field, ${JSON.stringify(extra)}`;
  for (const [field, rule] of Object.entries(SCOPE_RULES)) {
    if (scope[field] === undefined && rule.optional) continue;
    if (!rule.isValid(scope[field])) return `scope.${field} must ${rule.must}`;
  }
  return undefined;
}

/** What is wrong with a lease's fields, or `undefined`. Signing and verifying share it, so neither accepts more. */
function leaseProblem(lease: Record<string, unknown>): string | undefined {
  if (typeof lease.leaseId !== "string" || !LEASE_ID.test(lease.leaseId)) {
    return "leaseId must be 1 to 64 letters, digits, '.', '_', ':' or '-', starting with a letter or digit";
  }
  if (!isTimestamp(lease.expiresAt)) return "expiresAt must be a UTC timestamp such as 2026-12-31T00:00:00.000Z";
  if (lease.revocableImmediately !== true) return "revocableImmediately must be true";
  if (!isText(lease.policyVersion)) return "policyVersion must be a non-empty string";
  return scopeProblem(lease.scope);
}

/** A plain copy of a JSON value, each property read once, so a getter can't show the signature and a check two values. */
const snapshot = (value: unknown): unknown => JSON.parse(canonicalJson(value));

/** The bytes a lease's signature covers: a tag, then the canonical JSON of every field but the key id and signature. */
function leasePayload(lease: CapabilityLease): Uint8Array {
  return ENCODER.encode(JSON.stringify([LEASE_TAG, canonicalJson(lease)]));
}

/**
 * Signs a lease with the signer's current key, and returns the record to store. Call it only once the owner has seen
 * and accepted these exact fields, and never with fields an agent wrote.
 *
 * Throws a `SafetyError`, code `invalid_lease`, for a malformed or unknown field, a limit left out, a `*` in a tool name, a `*` in a
 * host other than a leading `*.`, or an `expiresAt` that has passed. It throws code `invalid_input` for fields with no
 * canonical JSON form.
 */
export async function signLease(
  fields: LeaseFields,
  signer: ApprovalSigner,
  options: SignLeaseOptions = {},
): Promise<SignedCapabilityLease> {
  const invalid = (problem: string) => new SafetyError("invalid_lease", `a lease can't be signed: ${problem}`);
  const copy = snapshot(fields);
  if (!isRecord(copy)) throw invalid("its fields must be an object");
  const extra = unknownKey(copy, ["scope", "expiresAt", "policyVersion"]);
  if (extra !== undefined) throw invalid(`it has an unknown field, ${JSON.stringify(extra)}`);
  const leaseId = (options.generateId ?? (() => crypto.randomUUID()))();
  const candidate = { ...copy, leaseId, revocableImmediately: true };
  const problem = leaseProblem(candidate);
  if (problem !== undefined) throw invalid(problem);
  // Every field has just been checked.
  const lease = candidate as unknown as CapabilityLease;
  if (hasEnded(lease, options.now)) throw invalid("expiresAt must be in the future");
  return { ...lease, keyId: signer.keyId, signature: await signer.sign(leasePayload(lease)) };
}

function hasEnded(lease: CapabilityLease, now: () => Date = () => new Date()): boolean {
  // Written as "not before", so an invalid clock reading (NaN) counts as ended.
  return !(now().getTime() < Date.parse(lease.expiresAt));
}

/** Reads an untrusted record into a plain signed lease, or `undefined` when any field is malformed or unknown. */
function readSigned(record: unknown): SignedCapabilityLease | undefined {
  let copy: unknown;
  try {
    copy = snapshot(record);
  } catch {
    // A value with no canonical JSON form can't be a lease, which was signed over one.
    return undefined;
  }
  if (!isRecord(copy) || unknownKey(copy, SIGNED_KEYS) !== undefined) return undefined;
  if (!isText(copy.keyId) || !isText(copy.signature) || leaseProblem(copy) !== undefined) return undefined;
  return copy as unknown as SignedCapabilityLease;
}

/**
 * Checks a stored lease, failing closed: the record must be well formed with no unknown field, its signature must
 * verify under a key the signer holds, and it must not have expired. It returns `ok: false` with the first cause it
 * found, and never throws for a bad record or a signer that fails.
 *
 * A passing check says the lease is authentic and unexpired. It doesn't say that the lease covers a call, that it
 * matches the current policy version or that nobody revoked it. The harness's permission pipeline checks those.
 */
export async function verifyLease(record: unknown, options: VerifyLeaseOptions): Promise<LeaseCheck> {
  const signed = readSigned(record);
  if (signed === undefined) return { ok: false, cause: "malformed" };
  const { keyId, signature, ...lease } = signed;
  const { signer } = options;
  try {
    // The signature comes first: until it verifies, no other field of the stored lease is trusted.
    if ((await signer.verify(keyId, leasePayload(lease), signature)) !== true) {
      const holdsKey = signer.hasKey?.(keyId) === true;
      return holdsKey ? { ok: false, cause: "invalid_signature", claimed: lease } : { ok: false, cause: "unknown_key" };
    }
    return hasEnded(lease, options.now) ? { ok: false, cause: "expired" } : { ok: true, lease };
  } catch {
    return { ok: false, cause: "signer_failed" };
  }
}
