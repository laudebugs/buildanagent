/**
 * The signed pending request: what an agent stores when a tool call waits for a person, and what it checks before the
 * call runs. The signature covers D5's six fields in D5's order (request id, kind, call id, tool name, input hash and
 * the optional policy version). A request bound to a caller also signs the app MAC, and one bound to an approval card
 * signs the card's hash, so a stored pause whose call, tool, input, caller or card changed no longer verifies. A handoff
 * signs its details and the kind of any outcome its tool reported too, and an approval the earlier calls it may repeat.
 * The shapes match build-sdk.md §3.3 field for field, because our SDK re-exports them.
 */
import { constantTimeEqual } from "./bytes.js";
import { approvalCardHash, type CanonicalApprovalCard } from "./card-hygiene.js";
import { SafetyError } from "./errors.js";
import { codedHandoffDetails, type HandoffDetails, isCodedHandoff } from "./handoff-details.js";
import { canonicalInputHash, canonicalJson } from "./hash.js";
import { OUTCOME_KINDS, type OutcomeKind } from "./outcome.js";
import { type ApprovalSigner, isEd25519 } from "./signer.js";

/**
 * An earlier call of the same tool that a waiting call may repeat. It may have taken effect: `unknown` means that nobody
 * knows, and `partial` that only a part of it did.
 */
export interface RepeatedCall {
  /** The id of the earlier call. */
  readonly callId: string;
  /** The tool's name. */
  readonly tool: string;
  /**
   * The input that the earlier call ran with. Show it beside the waiting call's input. For an input with no JSON form,
   * the SDK gives the arguments that the model sent instead.
   */
  readonly input: unknown;
  readonly outcome: "unknown" | "partial";
  /** When the earlier call started, as an ISO 8601 timestamp. */
  readonly at: string;
}

/**
 * A pause waiting for a person: an approval of one tool call, a question about it, or a step in the browser that only a
 * person can do. `signature` signs `id`, `kind`, `callId`, `tool`, `inputHash` and `policyVersion`, and `appHash`,
 * `cardHash`, `handoff`, `outcome` and `repeatOf` when set, under the key `keyId` names. `question`, `reason` and
 * `createdAt` are shown to people and aren't signed, so never let them decide anything.
 */
export interface SignedPendingRequest {
  /** The request's own id, which a `Resolution` names. */
  id: string;
  /** `approval` waits for allow or deny, `clarification` for an answer, and `handoff` for finished or cancelled. */
  kind: "approval" | "clarification" | "handoff";
  /** The id of the tool call that waits. */
  callId: string;
  /** The tool's name. */
  tool: string;
  /** `canonicalInputHash()` of the call's input. */
  inputHash: string;
  /** The version of the policy that asked for the pause, if the host versions its policy. */
  policyVersion?: string;
  /**
   * A MAC of the app data the run held when it paused, such as the signed-in customer, when it held any: the signer's
   * signature over the app's canonical JSON, under the key `keyId` names and a domain tag of its own. The request's
   * signature covers it, so the call runs only for the caller whose app data the host passes back. It is keyed, so
   * reading it reveals nothing about a small value such as a customer id. A request without it, such as one signed
   * before this field existed, binds no app data.
   */
  appHash?: string;
  /**
   * The SHA-256 of the approval card the person was shown, as 64 lowercase hex digits, when the request was signed with
   * one. The request's signature covers it, so the call runs only when the host passes back the same card. A request
   * without it, such as one signed before this field existed, binds no card.
   */
  cardHash?: string;
  /** Where the person takes over and what is in the way. A handoff always has it, and no other kind does. */
  handoff?: HandoffDetails;
  /**
   * The kind of write outcome that the tool reported before it handed off, such as `applied` for an order that is
   * placed. Without it, the tool reported none. Only a handoff can have it.
   */
  outcome?: OutcomeKind;
  /**
   * The earlier calls that this one may repeat, whose outcome is unknown or partial. Only an approval can have them. The
   * request's signature covers them, and unlike the waiting call's own input, theirs is stored here. Without it, the
   * call repeats none that the run knows of.
   */
  repeatOf?: readonly RepeatedCall[];
  /** The question a clarification asks. A handoff never has one. */
  question?: string;
  /** Why the call needs a person, as shown to the approver. A handoff never has one. */
  reason?: string;
  /** The id of the key that made `signature`. */
  keyId: string;
  /** The signature, as base64url. */
  signature: string;
  /** When the request was signed, as an ISO 8601 timestamp. */
  createdAt: string;
}

/**
 * A person's answer to a pending request: allow or deny for an approval, an answer for a clarification, and a report
 * for a handoff. `finished` is what the person says, so check the site itself before you rely on it.
 */
export type Resolution =
  | { requestId: string; decision: "allow" | "deny"; reason?: string; by?: string }
  | { requestId: string; answer: string; by?: string }
  | { requestId: string; report: "finished" | "cancelled"; by?: string };

/** The fields `signPending()` signs and stores, with the call's input in place of its hash. */
export interface PendingFields {
  readonly kind: "approval" | "clarification" | "handoff";
  readonly callId: string;
  readonly tool: string;
  /** The tool call's input. `signPending()` stores its `canonicalInputHash()`, never the input itself. */
  readonly input: unknown;
  readonly policyVersion?: string;
  /**
   * The caller's app data. `signPending()` signs its canonical JSON with the signer, stores the MAC as `appHash`, and
   * never stores the data itself. Two values are the same app when their RFC 8785 canonical JSON is the same.
   */
  readonly app?: unknown;
  /**
   * The card the person is shown, from `buildCanonicalApprovalCard()`. `signPending()` checks it again, stores its hash
   * as `cardHash`, and never stores the card itself.
   */
  readonly card?: CanonicalApprovalCard;
  /**
   * Where the person takes over. A handoff needs it, and no other kind takes it. `signPending()` stores both addresses
   * in their coded form. A handoff takes no `card`, `question` or `reason`.
   */
  readonly handoff?: HandoffDetails;
  /** The kind of write outcome that the tool reported before it handed off. No other kind of request takes it. */
  readonly outcome?: OutcomeKind;
  /**
   * The earlier calls that this one may repeat. `signPending()` signs their canonical JSON and stores a copy. No other
   * kind than an approval takes them.
   */
  readonly repeatOf?: readonly RepeatedCall[];
  readonly question?: string;
  readonly reason?: string;
}

/** Where `signPending()` takes its request id and time from. Tests pass fixed ones. */
export interface SignPendingOptions {
  /** Returns a fresh request id. Defaults to `crypto.randomUUID()`. */
  readonly generateId?: () => string;
  /** Returns the current time. Defaults to `new Date()`. */
  readonly now?: () => Date;
}

/** The call a host is about to run, which a pending request must match before it runs. */
export interface PendingCall {
  readonly callId: string;
  readonly tool: string;
  readonly input: unknown;
}

/**
 * Why `verifyResolution()` refused. `malformed`: the stored request isn't a well-formed pending request.
 * `unknown_request`: the resolution names another request. `signature_invalid`: the signature is wrong, its key id
 * isn't in the ring, or the signer uses Ed25519, which approvals refuse. `call_mismatch`: the call id or tool differs
 * from the call about to run. `input_changed`: the input differs from the one that was signed. `app_mismatch`: the
 * request is bound to app data, and the host passed none or other data. `card_mismatch`: the request is bound to an
 * approval card and the host passed none or one that differs, or the host passed a card and the request is bound to
 * none. `resolution_mismatch`: the resolution doesn't fit the request's kind.
 */
export type RejectionCause =
  | "malformed"
  | "unknown_request"
  | "signature_invalid"
  | "call_mismatch"
  | "input_changed"
  | "app_mismatch"
  | "card_mismatch"
  | "resolution_mismatch";

/** What `verifyResolution()` returns: the resolution, once every check passed, or why it refused. */
export type ResolutionCheck =
  | { readonly ok: true; readonly resolution: Resolution }
  | { readonly ok: false; readonly cause: RejectionCause };

/** The options of `verifyResolution()`. */
export interface VerifyResolutionOptions {
  /** A signer that holds the key the request names. */
  readonly signer: ApprovalSigner;
  /** The call about to run, as the host has it now, not as the pending request records it. */
  readonly call: PendingCall;
  /**
   * The app data the host has now. A request that is bound to app data is refused with `app_mismatch` unless the
   * signer, under the request's own key, verifies this data's canonical JSON against the bound MAC, so leaving it
   * out refuses a bound request. A request that binds none ignores it.
   */
  readonly app?: unknown;
  /**
   * The card built from what the call will do now. A request bound to a card is refused with `card_mismatch` unless
   * this card has the signed hash, so leaving it out refuses a bound request. A request signed without a card is
   * refused the same way when you pass one, because nobody saw that card.
   */
  readonly card?: CanonicalApprovalCard;
}

// Ties a signature to this record and its layout, so it can't verify as some other signed record of this package. A
// request with no app MAC keeps the first layout, so every request signed before the MAC existed still verifies; a
// request with one signs a second layout that adds it, which a reader of the first layout refuses.
const PAYLOAD_TAG = "buildanagent.pending.v1";
const APP_PAYLOAD_TAG = "buildanagent.pending.v2";
// A request bound to a card signs a third layout, which always has a place for the app MAC, so the MAC and the card's
// hash can't stand in for each other. The first two layouts are unchanged.
const CARD_PAYLOAD_TAG = "buildanagent.pending.v3";
// A handoff signs a fourth layout, which has a place for the app MAC, each detail and the outcome's kind, set or not.
const HANDOFF_PAYLOAD_TAG = "buildanagent.pending.v4";
// An approval of a call that may repeat others signs a fifth layout, which has a place for the app MAC and the card's
// hash, set or not. A release that doesn't know the layout refuses the request.
const REPEAT_PAYLOAD_TAG = "buildanagent.pending.v5";
// Ties an app MAC to this use, so the signer's signature over an app can't verify as a pending request or any other
// payload it signs.
const APP_MAC_TAG = "buildanagent.app.v1";
const KINDS: readonly string[] = ["approval", "clarification", "handoff"];
/** What an answer to a handoff may hold. Anything else could be read as an approval or as free text. */
const HANDOFF_ANSWER_KEYS: readonly string[] = ["requestId", "report", "by"];
const SHA256_HEX = /^[0-9a-f]{64}$/;
const ENCODER = new TextEncoder();

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "" && value.isWellFormed();
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || isText(value);
}

function isOptionalOutcome(value: unknown): boolean {
  return value === undefined || OUTCOME_KINDS.includes(value as OutcomeKind);
}

const REPEATED_OUTCOMES: readonly unknown[] = ["unknown", "partial"] satisfies readonly RepeatedCall["outcome"][];

/** Whether `value` is a list of at least one earlier call. Says nothing about whether an input has a canonical form. */
function isRepeatList(value: unknown): value is readonly RepeatedCall[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((call: Partial<Record<keyof RepeatedCall, unknown>> | null | undefined) => {
    if (typeof call !== "object" || call === null || call.input === undefined) return false;
    return [call.callId, call.tool, call.at].every(isText) && REPEATED_OUTCOMES.includes(call.outcome);
  });
}

/** Whether a stored `repeatOf` can be checked against the signature: none, or a list with a canonical form. */
function isOptionalRepeatList(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRepeatList(value)) return false;
  try {
    canonicalJson(value);
    return true;
  } catch {
    return false;
  }
}

/** A handoff holds its own fields and nothing that is unsigned or belongs to another kind; other kinds hold none of them. */
function hasFieldsOfItsKind(p: Record<string, unknown>): boolean {
  if (p.kind !== "approval" && p.repeatOf !== undefined) return false;
  if (p.kind !== "handoff") return p.handoff === undefined && p.outcome === undefined;
  const holdsOtherFields = [p.question, p.reason, p.cardHash].some((field) => field !== undefined);
  return !holdsOtherFields && isOptionalOutcome(p.outcome) && isCodedHandoff(p.handoff);
}

/** True when `value` has the shape of a pending request; a store's record is untrusted until this and the signature pass. */
function isWellFormed(value: unknown): value is SignedPendingRequest {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    [p.id, p.callId, p.tool, p.keyId, p.signature, p.createdAt].every(isText) &&
    KINDS.includes(p.kind as string) &&
    typeof p.inputHash === "string" &&
    SHA256_HEX.test(p.inputHash) &&
    [p.policyVersion, p.question, p.reason].every(isOptionalText) &&
    isOptionalText(p.appHash) &&
    isOptionalRepeatList(p.repeatOf) &&
    (p.cardHash === undefined || (typeof p.cardHash === "string" && SHA256_HEX.test(p.cardHash))) &&
    hasFieldsOfItsKind(p)
  );
}

/**
 * The bytes a pending request's signature covers: a JSON array of a fixed tag, then the request id, kind, call id,
 * tool name, input hash and policy version, in that order, with `null` for an absent policy version. A request bound
 * to app data signs a second tag and adds the app hash last. A request bound to a card signs a third tag and adds the
 * app hash, or `null` when it has none, and then the card's hash. A handoff signs a fourth tag and adds the app hash or
 * `null`, then its site, obstacle, partition, external address or `null`, and outcome kind or `null`. An approval of a
 * call that may repeat others signs a fifth tag and adds the app hash or `null`, the card's hash or `null`, and the
 * canonical JSON of `repeatOf`. Every field is a
 * well-formed string, so `JSON.stringify` writes the same bytes on every runtime.
 */
export function pendingPayload(
  fields: Pick<
    SignedPendingRequest,
    | "id"
    | "kind"
    | "callId"
    | "tool"
    | "inputHash"
    | "policyVersion"
    | "appHash"
    | "cardHash"
    | "handoff"
    | "outcome"
    | "repeatOf"
  >,
): Uint8Array {
  const { id, kind, callId, tool, inputHash, policyVersion, appHash, cardHash, handoff, outcome, repeatOf } = fields;
  const head = [id, kind, callId, tool, inputHash, policyVersion ?? null];
  let payload = [PAYLOAD_TAG, ...head];
  if (handoff !== undefined) {
    const { site, obstacle, partition, externalUrl } = handoff;
    const details = [site, obstacle, partition, externalUrl ?? null];
    payload = [HANDOFF_PAYLOAD_TAG, ...head, appHash ?? null, ...details, outcome ?? null];
  } else if (repeatOf !== undefined) {
    payload = [REPEAT_PAYLOAD_TAG, ...head, appHash ?? null, cardHash ?? null, canonicalJson(repeatOf)];
  } else if (cardHash !== undefined) {
    payload = [CARD_PAYLOAD_TAG, ...head, appHash ?? null, cardHash];
  } else if (appHash !== undefined) {
    payload = [APP_PAYLOAD_TAG, ...head, appHash];
  }
  return ENCODER.encode(JSON.stringify(payload));
}

function bad(what: string): SafetyError {
  return new SafetyError("invalid_pending", `a pending request's ${what}`);
}

/** Checks each field that signing takes as it is, and that the request holds only fields of its kind. */
function checkFields(fields: PendingFields, id: unknown): void {
  if (!isText(id)) throw bad("id must be a non-empty, well-formed string");
  if (!KINDS.includes(fields.kind)) throw bad(`kind must be "approval", "clarification" or "handoff"`);
  for (const field of ["callId", "tool"] as const) {
    if (!isText(fields[field])) throw bad(`${field} must be a non-empty, well-formed string`);
  }
  for (const field of ["policyVersion", "question", "reason"] as const) {
    if (!isOptionalText(fields[field])) throw bad(`${field} must be a non-empty, well-formed string when it is set`);
  }
  checkFieldsOfKind(fields);
}

/** `codedHandoffDetails()` later checks that a handoff has details, and what they say. */
function checkFieldsOfKind(fields: PendingFields): void {
  if (fields.repeatOf !== undefined) {
    if (fields.kind !== "approval") throw bad(`repeatOf is only for the kind "approval"`);
    if (!isRepeatList(fields.repeatOf)) throw bad("repeatOf must list at least one earlier call with all its fields");
  }
  if (fields.kind !== "handoff") {
    for (const field of ["handoff", "outcome"] as const) {
      if (fields[field] !== undefined) throw bad(`${field} is only for the kind "handoff"`);
    }
    return;
  }
  if (!isOptionalOutcome(fields.outcome)) throw bad("outcome must be one of the five outcome kinds when it is set");
  for (const field of ["question", "reason", "card"] as const) {
    if (fields[field] !== undefined) throw bad(`${field} can't be set on a handoff, which shows only its details`);
  }
}

/** Throws `invalid_pending` for a signer that uses Ed25519. `signedToolApproval()` shares it. Not exported from the package. */
export function refuseEd25519(signer: ApprovalSigner): void {
  if (!isEd25519(signer)) return;
  throw new SafetyError(
    "invalid_pending",
    "a pending request can't be signed with an Ed25519 key; use a signer with a secret key, such as hmacSigner()",
  );
}

/** The bytes the signer signs to MAC an app: a tag, then the app's canonical JSON. Throws `invalid_input` for an app with no canonical form. */
export function appPayload(app: unknown): Uint8Array {
  return ENCODER.encode(JSON.stringify([APP_MAC_TAG, canonicalJson(app)]));
}

/**
 * Signs a pending request for a tool call. It hashes the input with `canonicalInputHash()`, signs the fields
 * `pendingPayload()` lists with the signer's current key, and returns the request to store. The input itself isn't stored.
 *
 * Throws a `SafetyError`, code `invalid_pending`, for a blank or malformed field, a field that doesn't belong to the
 * request's kind, an Ed25519 signer or a `now()` that returns no valid time. An input with no canonical JSON form gives
 * code `invalid_input`. A card that `buildCanonicalApprovalCard()` would not have built gives that function's codes.
 */
export async function signPending(
  fields: PendingFields,
  signer: ApprovalSigner,
  options: SignPendingOptions = {},
): Promise<SignedPendingRequest> {
  refuseEd25519(signer);
  const id = (options.generateId ?? (() => crypto.randomUUID()))();
  checkFields(fields, id);
  const createdAt = (options.now ?? (() => new Date()))();
  if (Number.isNaN(createdAt.getTime())) throw new SafetyError("invalid_pending", "now() must return a valid time");
  const handoff = fields.kind === "handoff" ? codedHandoffDetails(fields.handoff) : undefined;
  const inputHash = await canonicalInputHash(fields.input);
  const signed = { id, kind: fields.kind, callId: fields.callId, tool: fields.tool, inputHash };
  const withPolicy = fields.policyVersion === undefined ? signed : { ...signed, policyVersion: fields.policyVersion };
  const appHash = fields.app === undefined ? undefined : await signer.sign(appPayload(fields.app));
  const withApp = appHash === undefined ? withPolicy : { ...withPolicy, appHash };
  const cardHash = fields.card === undefined ? undefined : await approvalCardHash(fields.card);
  const withCard = cardHash === undefined ? withApp : { ...withApp, cardHash };
  const withHandoff = handoff === undefined ? withCard : { ...withCard, handoff };
  const withOutcome = fields.outcome === undefined ? withHandoff : { ...withHandoff, outcome: fields.outcome };
  // Parsed back from the text that is signed, so a later change of an input can't make the request stale.
  const bound =
    fields.repeatOf === undefined
      ? withOutcome
      : { ...withOutcome, repeatOf: JSON.parse(canonicalJson(fields.repeatOf)) as readonly RepeatedCall[] };
  const signature = await signer.sign(pendingPayload(bound));
  return {
    ...bound,
    ...(fields.question === undefined ? {} : { question: fields.question }),
    ...(fields.reason === undefined ? {} : { reason: fields.reason }),
    keyId: signer.keyId,
    signature,
    createdAt: createdAt.toISOString(),
  };
}

function fitsKind(pending: SignedPendingRequest, resolution: Resolution): boolean {
  if (pending.kind === "approval") {
    return "decision" in resolution && (resolution.decision === "allow" || resolution.decision === "deny");
  }
  if (pending.kind === "handoff") {
    const isReport = "report" in resolution && (resolution.report === "finished" || resolution.report === "cancelled");
    return isReport && Object.keys(resolution).every((key) => HANDOFF_ANSWER_KEYS.includes(key));
  }
  return "answer" in resolution && typeof resolution.answer === "string";
}

/**
 * A request bound to app data needs the host's app to verify under the request's own key; a request that binds none
 * accepts any. An app with no canonical form can't match, and the check never throws.
 */
async function appMatches(pending: SignedPendingRequest, app: unknown, signer: ApprovalSigner): Promise<boolean> {
  if (pending.appHash === undefined) return true;
  if (app === undefined) return false;
  try {
    return await signer.verify(pending.keyId, appPayload(app), pending.appHash);
  } catch {
    return false;
  }
}

const isSameHash = (a: string, b: string): boolean => constantTimeEqual(ENCODER.encode(a), ENCODER.encode(b));

/**
 * A request and the host must both have a card, with one hash, or neither. A card the builder would not make can't
 * match.
 */
async function cardMatches(pending: SignedPendingRequest, card: CanonicalApprovalCard | undefined): Promise<boolean> {
  if (pending.cardHash === undefined) return card === undefined;
  if (card === undefined) return false;
  try {
    return isSameHash(await approvalCardHash(card), pending.cardHash);
  } catch {
    return false;
  }
}

async function inputMatches(pending: SignedPendingRequest, input: unknown): Promise<boolean> {
  try {
    return isSameHash(await canonicalInputHash(input), pending.inputHash);
  } catch {
    // An input with no canonical form can't be the one that was signed, which had one.
    return false;
  }
}

/**
 * Checks a resolution against its stored pending request before the call runs, failing closed. It accepts only when
 * the request is well formed, the resolution names it, the signature verifies under a key the signer holds, a request
 * bound to app data gets the same app data back, the call id and tool match the call about to run, that call's input
 * hashes to the signed hash, the host's card is the one the request is bound to, and the resolution fits the request's
 * kind. The app is checked right after the signature, so a host resuming as another caller is told so whatever else is
 * wrong with the request. Otherwise it returns `ok: false` with the first cause it found, and never throws for bad
 * input.
 *
 * A passing check says the request is authentic and unchanged. It doesn't say current policy still allows the call:
 * check that separately, just before the call runs.
 */
export async function verifyResolution(
  pending: unknown,
  resolution: Resolution,
  options: VerifyResolutionOptions,
): Promise<ResolutionCheck> {
  if (!isWellFormed(pending)) return { ok: false, cause: "malformed" };
  if (typeof resolution !== "object" || resolution === null || resolution.requestId !== pending.id) {
    return { ok: false, cause: "unknown_request" };
  }
  // The signature comes first: until it verifies, no other field of the stored request is trusted.
  const { signer } = options;
  if (isEd25519(signer) || !(await signer.verify(pending.keyId, pendingPayload(pending), pending.signature))) {
    return { ok: false, cause: "signature_invalid" };
  }
  // Once the signature holds, the bound app is trusted, so it is checked before the call and the input: a request
  // refused for any other reason would otherwise be asked again, and signed for whoever resumed it.
  if (!(await appMatches(pending, options.app, signer))) return { ok: false, cause: "app_mismatch" };
  const { call } = options;
  if (call.callId !== pending.callId || call.tool !== pending.tool) return { ok: false, cause: "call_mismatch" };
  if (!(await inputMatches(pending, call.input))) return { ok: false, cause: "input_changed" };
  if (!(await cardMatches(pending, options.card))) return { ok: false, cause: "card_mismatch" };
  if (!fitsKind(pending, resolution)) return { ok: false, cause: "resolution_mismatch" };
  return { ok: true, resolution };
}

/**
 * Runs current policy for an approved call just before it runs, after its pending request has verified. Resolve to
 * `"allow"` to let the call run, or to `{ deny }` with a reason the model reads, so a policy that changed since the
 * pause can still stop the call.
 */
export type Recheck = (pending: SignedPendingRequest, input: unknown) => Promise<"allow" | { deny: string }>;
