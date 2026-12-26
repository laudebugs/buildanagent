/**
 * The capability lease: one signed record that lets an agent run some calls without asking, within limits an owner set
 * and until a time the owner chose. The signature covers every field of the lease, in canonical JSON under a tag of its
 * own, so a changed limit breaks it and no other signed record of this package verifies as a lease.
 *
 * This file says whether a lease is authentic and unexpired. What a lease covers is decided where calls are decided,
 * in the harness's permission pipeline.
 */
import type { SignatureVerifier } from "./ed25519-signer.js";
import { SafetyError } from "./errors.js";
import { canonicalJson } from "./hash.js";
import type { ApprovalSigner } from "./signer.js";
import { parseHostPattern, parseHttpMethod } from "./web-scope.js";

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
  /** The lease's own id, which its revocation and, with `expiresAt`, its daily count are kept under. */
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
   * Defaults to `crypto.randomUUID()`. Leases with one id share a revocation, and those
   * that also end at the same time share a daily count.
   */
  readonly generateId?: () => string;
  /** Returns the current time. Defaults to `new Date()`. */
  readonly now?: () => Date;
}

/** The options of `verifyLease()`. */
export interface VerifyLeaseOptions {
  /** What holds the key the lease names: a signer, or `ed25519Verifier()`'s check-only half, which is enough here. */
  readonly signer: SignatureVerifier;
  /** Returns the current time. Defaults to `new Date()`. */
  readonly now?: () => Date;
}

/**
 * Why `verifyLease()` refused. `invalid_signature`: the record names a key the signer holds, and its signature is
 * missing, isn't text or doesn't match, so the lease was changed after it was signed or was never signed.
 * `unknown_key`: the signature did not verify, and the signer does not hold the key it names, as after a rotation, or
 * can't say whether it does. `malformed`: the record isn't a well-formed signed lease, and it names no key the signer
 * holds, or no tool or host that can be read, or was signed as it stands. `expired`: the lease has ended.
 * `signer_failed`: the signer threw.
 */
export type LeaseRejectionCause = "malformed" | "unknown_key" | "invalid_signature" | "expired" | "signer_failed";

/** The tools and hosts a changed lease names. Nobody signed them, so use them only to refuse a call. */
export interface ClaimedLease {
  /** `undefined` when the record's id isn't a lease id. */
  readonly leaseId: string | undefined;
  /**
   * The names that can be read: the tools it says it approves, the tools it forbids and the hosts. There is at least
   * one host, and at least one tool in `tools` or `denyTools`.
   */
  readonly scope: Required<Pick<LeaseScope, "tools" | "denyTools" | "allowedHosts">>;
}

/**
 * What `verifyLease()` returns: a copy of the lease once every check passed, or why it refused. With
 * `invalid_signature`, `claimed` holds the tools and hosts that the record names.
 */
export type LeaseCheck =
  | { readonly ok: true; readonly lease: CapabilityLease }
  | { readonly ok: false; readonly cause: "invalid_signature"; readonly claimed: ClaimedLease }
  | { readonly ok: false; readonly cause: Exclude<LeaseRejectionCause, "invalid_signature"> };

// Ties a signature to this record and its layout, so it can't verify as some other signed record of this package.
const LEASE_TAG = "buildanagent.lease.v1";
const ENCODER = new TextEncoder();
// A lease id is written to logs and names a stored count, so it is short and plain, like a key id.
const LEASE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
// What an owner writes in place of a limit, so a limit left out by mistake is an error.
const UNLIMITED = "unlimited";
const LEASE_KEYS = ["leaseId", "scope", "expiresAt", "revocableImmediately", "policyVersion"];

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const isLeaseId = (value: unknown): value is string => typeof value === "string" && LEASE_ID.test(value);
const isExactName = (value: unknown): value is string => isText(value) && !value.includes("*");
const isHost = (value: unknown): value is string => parseHostPattern(value) !== undefined;
// `["unlimited"]` is a mistake for `"unlimited"`, and would match no call.
const isMethod = (value: unknown): boolean => ![undefined, UNLIMITED.toUpperCase()].includes(parseHttpMethod(value));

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
    must: "name at least one host that a call could reach, with a * only as a leading *. and no scheme or path",
  },
  allowedMethods: {
    isValid: (value) => value === UNLIMITED || isFilledListOf(value, isMethod),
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
  const extra = unknownKey(lease, LEASE_KEYS);
  if (extra !== undefined) return `it has an unknown field, ${JSON.stringify(extra)}`;
  if (!isLeaseId(lease.leaseId)) {
    return "leaseId must be 1 to 64 letters, digits, '.', '_', ':' or '-', starting with a letter or digit";
  }
  if (!isTimestamp(lease.expiresAt)) return "expiresAt must be a UTC timestamp such as 2026-12-31T00:00:00.000Z";
  if (lease.revocableImmediately !== true) return "revocableImmediately must be true";
  if (!isText(lease.policyVersion)) return "policyVersion must be a non-empty string";
  return scopeProblem(lease.scope);
}

/**
 * A plain copy of a JSON value, each property read once, so a getter can't show the signature and a check two values.
 */
const snapshot = (value: unknown): unknown => JSON.parse(canonicalJson(value));

/** The bytes a lease's signature covers: a tag, then the canonical JSON of every field but the key id and signature. */
function leasePayload(lease: object): Uint8Array {
  return ENCODER.encode(JSON.stringify([LEASE_TAG, canonicalJson(lease)]));
}

/**
 * Signs a lease with the signer's current key, and returns the record to store. Call it only once the owner has seen
 * and accepted these exact fields, and never with fields an agent wrote.
 *
 * Throws a `SafetyError`, code `invalid_lease`, for a malformed or unknown field, a limit left out, a `*` in a tool
 * name, a host or an HTTP method that no call could match, such as `www.example.com:99999`, or an `expiresAt` that has
 * passed. It throws code `invalid_input` for fields with no canonical JSON form.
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

/** An untrusted record as plain data. */
interface StoredRecord {
  readonly data: Record<string, unknown>;
  /** False when the record held a value that JSON can't carry unchanged, such as a `Date`. */
  readonly isExact: boolean;
  /** False when it held a value that JSON can't store at all, so nobody signed the record as it stands. */
  readonly isStorable: boolean;
}

/** Runs `read`, or returns `undefined` when it throws. */
function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/**
 * Copies a value as `JSON.stringify()` reads it, each property once. In place of a value that JSON can't store, or that
 * can't be read, it puts `null` and calls `onUnstorable`, so the rest of the record can still be read.
 */
function plainCopy(value: unknown, onUnstorable: () => void, parents: readonly unknown[] = []): unknown {
  /** Any failure to read one property, too deep a nesting included, costs that property alone. */
  const read = (get: () => unknown): unknown => {
    try {
      return plainCopy(get(), onUnstorable, [...parents, value]);
    } catch {
      onUnstorable();
      return null;
    }
  };
  const isInfinite = typeof value === "number" && !Number.isFinite(value);
  if (isInfinite || ["bigint", "function", "symbol"].includes(typeof value) || parents.includes(value)) {
    onUnstorable();
    return null;
  }
  if (typeof value !== "object" || value === null) return value;
  const { toJSON } = value as { toJSON?: unknown };
  const form: unknown = typeof toJSON === "function" ? toJSON.call(value) : value;
  if (form !== value && (typeof form !== "object" || form === null)) return plainCopy(form, onUnstorable, parents);
  if (Array.isArray(form)) return Array.from(form.keys(), (index) => read(() => form[index]) ?? null);
  const fields = Object.keys(form as object).map(
    (key) => [key, read(() => (form as Record<string, unknown>)[key])] as const,
  );
  return Object.fromEntries(fields.filter(([, copy]) => copy !== undefined));
}

/** Reads a record, or returns `undefined` when it isn't an object. */
function readRecord(record: unknown): StoredRecord | undefined {
  const exact = attempt(() => snapshot(record));
  if (exact !== undefined) return isRecord(exact) ? { data: exact, isExact: true, isStorable: true } : undefined;
  // A value such as `Infinity` was never signed, but the record may still say which calls it claims.
  let isStorable = true;
  const data = attempt(() =>
    plainCopy(record, () => {
      isStorable = false;
    }),
  );
  return isRecord(data) ? { data, isExact: false, isStorable } : undefined;
}

/** What an unverified record names, or `undefined` when no tool or no host in it can be read. */
function claimOf({ leaseId, scope }: Record<string, unknown>): ClaimedLease | undefined {
  if (!isRecord(scope)) return undefined;
  const readable = (list: unknown, isItem: (item: unknown) => item is string): string[] =>
    Array.isArray(list) ? list.filter(isItem) : [];
  const tools = readable(scope.tools, isExactName);
  const denyTools = readable(scope.denyTools, isExactName);
  const allowedHosts = readable(scope.allowedHosts, isHost);
  if (tools.length + denyTools.length === 0 || allowedHosts.length === 0) return undefined;
  // Only a plain id is repeated, because it goes into the log.
  return { leaseId: isLeaseId(leaseId) ? leaseId : undefined, scope: { tools, denyTools, allowedHosts } };
}

/**
 * Checks a stored lease, failing closed: its signature must verify under a key the signer holds, the record must be
 * well formed with no unknown field, and it must not have expired. It returns `ok: false` with the first cause it
 * found, and never throws for a bad record or a signer that fails.
 *
 * A passing check says the lease is authentic and unexpired. It doesn't say that the lease covers a call, that it
 * matches the current policy version or that nobody revoked it. The harness's permission pipeline checks those.
 */
export async function verifyLease(record: unknown, options: VerifyLeaseOptions): Promise<LeaseCheck> {
  const malformed = { ok: false, cause: "malformed" } as const;
  const stored = readRecord(record);
  if (stored === undefined) return malformed;
  const { keyId, signature, ...fields } = stored.data;
  if (!isText(keyId)) return malformed;
  const { signer } = options;
  try {
    // The signature is checked over the record as stored, before its shape. An untouched lease with a field this
    // version doesn't know, which a later version may sign, is therefore malformed and never reads as a changed one.
    const payload = attempt(() => (stored.isStorable ? leasePayload(fields) : undefined));
    const hasSignature = isText(signature);
    const isSigned = hasSignature && payload !== undefined && (await signer.verify(keyId, payload, signature)) === true;
    const isWellFormed = stored.isExact && leaseProblem(fields) === undefined;
    if (!isSigned) {
      const claimed = signer.hasKey?.(keyId) === true ? claimOf(fields) : undefined;
      if (claimed !== undefined) return { ok: false, cause: "invalid_signature", claimed };
      return hasSignature && isWellFormed ? { ok: false, cause: "unknown_key" } : malformed;
    }
    if (!isWellFormed) return malformed;
    // Every field has just been checked.
    const lease = fields as unknown as CapabilityLease;
    return hasEnded(lease, options.now) ? { ok: false, cause: "expired" } : { ok: true, lease };
  } catch {
    return { ok: false, cause: "signer_failed" };
  }
}
