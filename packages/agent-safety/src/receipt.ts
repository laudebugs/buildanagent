/**
 * The receipt: a signed record of what an agent did in one turn and why, in seven steps from the goal to the reply.
 * Each step holds the hash of the step before it, and the receipt holds the last step's. The signature covers the
 * receipt's own fields, that hash included, so no value can change unnoticed, and a broken hash shows which step did.
 * Anyone with the public key can check a receipt without the session log.
 *
 * A receipt proves that the holder of the private key wrote it, and never that its text was true.
 */
import { SafetyError } from "./errors.js";
import { canonicalTextHash } from "./hash.js";
import {
  isReadableVersion,
  NEWEST_VERSION,
  orderProblem,
  type ReceiptFields,
  type ReceiptStep,
  receiptProblem,
  type SignedReceipt,
  STEP_NAMES,
  type StepName,
} from "./receipt-format.js";
import { plainCopy, receiptJson, repairedCopy, unlessNotJson } from "./receipt-json.js";
import { isRecord, isText, unknownKey } from "./record-checks.js";
import { type ApprovalSigner, isEd25519, type SignatureVerifier } from "./signer.js";

/** Where `signReceipt()` takes its receipt id and time from. Tests pass fixed ones. */
export interface SignReceiptOptions {
  /** Returns a fresh receipt id. Defaults to `crypto.randomUUID()`. */
  readonly generateId?: () => string;
  /** Returns the current time. Defaults to `new Date()`. */
  readonly now?: () => Date;
}

/** The options of `verifyReceipt()`. */
export interface VerifyReceiptOptions {
  /** What holds the public key that the receipt names, such as `ed25519Verifier()` makes. */
  readonly verifier: SignatureVerifier;
}

/**
 * Why `verifyReceipt()` refused. `malformed`: the record isn't a well-formed receipt. `unsupported_version`: the
 * receipt names a later version than this package knows. Nothing else was checked, so update the package and check
 * again. `wrong_step`: one of the seven steps is missing, out of place or changed. `unknown_key`: the signature did not
 * verify, and the verifier doesn't hold the key it names, or can't say whether it does. `invalid_signature`: the
 * verifier holds the key, and the signature doesn't match, so one of the receipt's own fields was changed or the
 * signature is forged. `signer_failed`: the verifier threw.
 */
export type ReceiptRejectionCause =
  | "malformed"
  | "unsupported_version"
  | "wrong_step"
  | "unknown_key"
  | "invalid_signature"
  | "signer_failed";

/**
 * What `verifyReceipt()` returns: a copy of the receipt and its `receiptHash()` once every check passed, or the first
 * cause it found. `missing` and `misplaced` name the first such step. `changed` names a step that differs from what was
 * signed; when several do, it is the last of them.
 */
export type ReceiptCheck =
  | { readonly ok: true; readonly receipt: SignedReceipt; readonly hash: string }
  | {
      readonly ok: false;
      readonly cause: "wrong_step";
      readonly step: ReceiptStep["step"];
      readonly problem: "missing" | "misplaced" | "changed";
    }
  | { readonly ok: false; readonly cause: Exclude<ReceiptRejectionCause, "wrong_step"> };

// Each ties a hash or a signature to its use and layout, so none can stand in for another signed record of this
// package. The receipt's own version is one of the signed fields, so the tags don't change with it.
const RECEIPT_TAG = "buildanagent.receipt.v1";
const STEP_TAG = "buildanagent.receipt-step.v1";
const RECEIPT_HASH_TAG = "buildanagent.receipt-hash.v1";
const ENCODER = new TextEncoder();
const FIELD_NAMES = ["sessionId", "turnId", "userId", "parent", "previousReceiptHash", "steps"];

const taggedHash = (tag: string, value: unknown): Promise<string> =>
  canonicalTextHash(JSON.stringify([tag, receiptJson(value)]));

const stepHash = (step: unknown): Promise<string> => taggedHash(STEP_TAG, step);

/** The bytes a receipt's signature covers: its own fields. The key id and the last step's hash are two of them. */
function receiptPayload(receipt: Record<string, unknown>): Uint8Array {
  const { steps: _steps, signature: _signature, ...ownFields } = receipt;
  return ENCODER.encode(JSON.stringify([RECEIPT_TAG, receiptJson(ownFields)]));
}

/**
 * Hashes a whole receipt, its signature included, as 64 lowercase hex digits. The session's next receipt names it as
 * `previousReceiptHash`. Keep the newest one apart from the receipts, and `verifyReceiptSeries()` can tell when the
 * last receipt is missing.
 */
export async function receiptHash(receipt: SignedReceipt): Promise<string> {
  return taggedHash(RECEIPT_HASH_TAG, receipt);
}

const invalid = (problem: string) => new SafetyError("invalid_receipt", `a receipt can't be signed: ${problem}`);

/** The steps in their order, or the error that says which one is out of place. */
function orderedSteps(steps: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(steps)) throw invalid("steps must be a list");
  const wrong = orderProblem(steps);
  if (wrong === "malformed") throw invalid(`steps must be ${STEP_NAMES.join(", ")}, once each and in this order`);
  if (wrong !== undefined) throw invalid(`the step ${wrong.step} is ${wrong.problem}`);
  return steps;
}

/** Adds the hash of each step to the one after it, and returns the steps with the hash of the last. */
async function chained(steps: readonly Record<string, unknown>[]) {
  const linked: Record<string, unknown>[] = [];
  let previousHash: string | null = null;
  for (const step of steps) {
    const linkedStep: Record<string, unknown> = { ...step, previousHash };
    linked.push(linkedStep);
    previousHash = await stepHash(linkedStep);
  }
  // `null` only before the first step, and orderedSteps() let no receipt without steps through. TypeScript can't see
  // that the loop ran, and takes the variable to be `null` still.
  return { linked, lastStepHash: previousHash as unknown as string };
}

/**
 * Builds and signs the receipt of one turn, or of one call that the app's own code made. Blank out secrets first: the
 * receipt keeps every text as you pass it, except that half of a character pair becomes the character U+FFFD. A
 * property name with such a half also gets a number, such as `#1` at its end, so that it can't replace another name.
 *
 * A receipt has no size limit. But `JSON.stringify()` runs out of stack for data nested several thousand levels deep,
 * so store such a receipt with another writer.
 *
 * Throws a `SafetyError`, code `invalid_receipt`, for a missing, unknown or malformed field, for an empty list where
 * the step should say `none`, and for steps out of order or about different calls. A `now()` that returns no valid time
 * gives the same code. So does a signer with a blank key id or signature, or without the mark `"Ed25519"`: a receipt
 * signed with a secret key could be checked only by those who can forge it. A value with no JSON form gives code
 * `invalid_input`.
 */
export async function signReceipt(
  fields: ReceiptFields,
  signer: ApprovalSigner,
  options: SignReceiptOptions = {},
): Promise<SignedReceipt> {
  if (!isEd25519(signer)) throw invalid('the signer must be marked with the algorithm "Ed25519"');
  // Read once, so that the id in the receipt is the one that was checked.
  const { keyId } = signer;
  if (!isText(keyId)) throw invalid("the signer must have a key id that isn't blank");
  const copy = repairedCopy(fields);
  if (!isRecord(copy)) throw invalid("its fields must be an object");
  const extra = unknownKey(copy, FIELD_NAMES);
  if (extra !== undefined) throw invalid(`it has an unknown field, ${JSON.stringify(extra)}`);
  const steps = orderedSteps(copy.steps);
  const linkedBefore = steps.find((step) => Object.hasOwn(step, "previousHash"));
  if (linkedBefore !== undefined) throw invalid(`${linkedBefore.step} has an unknown field, "previousHash"`);
  const { linked, lastStepHash } = await chained(steps);
  const createdAt = (options.now ?? (() => new Date()))();
  if (Number.isNaN(createdAt.getTime())) throw invalid("now() must return a valid time");
  const receipt = {
    ...copy,
    version: NEWEST_VERSION,
    receiptId: (options.generateId ?? (() => crypto.randomUUID()))(),
    createdAt: createdAt.toISOString(),
    steps: linked,
    lastStepHash,
  };
  const problem = receiptProblem(receipt);
  if (problem !== undefined) throw invalid(problem);
  const keyed = { ...receipt, keyId };
  const signature = await signer.sign(receiptPayload(keyed));
  if (!isText(signature)) throw invalid("the signer returned no signature");
  // Every field has just been checked.
  return { ...keyed, signature } as unknown as SignedReceipt;
}

/**
 * The last step that isn't what was signed, or `undefined`. The signature proves the last step's hash, and each proven
 * step holds the hash of the one before it. So the search runs backwards and stops at the first hash that differs.
 */
async function changedStep(
  steps: readonly Record<string, unknown>[],
  lastStepHash: string,
): Promise<StepName | undefined> {
  let signedHash: unknown = lastStepHash;
  for (let index = steps.length - 1; index >= 0; index--) {
    if ((await stepHash(steps[index])) !== signedHash) return STEP_NAMES[index];
    signedHash = steps[index]?.previousHash;
  }
  return undefined;
}

const refused = (cause: Exclude<ReceiptRejectionCause, "wrong_step">): ReceiptCheck => ({ ok: false, cause });

/** Checks the parts that can be read without a key: the version, and that all seven steps stand in their order. */
function layoutRefusal(record: Record<string, unknown>): ReceiptCheck | undefined {
  const { version, steps, lastStepHash, keyId, signature } = record;
  if (Number.isSafeInteger(version) && (version as number) > NEWEST_VERSION) return refused("unsupported_version");
  if (!isReadableVersion(version) || !Array.isArray(steps)) return refused("malformed");
  if (!isText(lastStepHash) || !isText(keyId) || !isText(signature)) return refused("malformed");
  const wrong = orderProblem(steps);
  if (wrong === "malformed") return refused("malformed");
  return wrong === undefined ? undefined : { ok: false, cause: "wrong_step", ...wrong };
}

/**
 * Checks a stored receipt with a public key and nothing else. Every value counts: a changed text, id or time makes it
 * fail. Spaces and the order of an object's fields don't count, because the hashes cover the values. It returns
 * `ok: false` with the first cause it found, and never throws for a bad record or a verifier that fails. It throws a
 * `RangeError` only when the program runs out of stack or memory, which says nothing about the receipt.
 *
 * Show `check.receipt`, never the stored text. A JSON text can hold one name twice, and programs differ on which of the
 * two they show. JavaScript also reads a long number as the nearest one it can hold, so store a long id as text.
 *
 * A passing check says who signed the receipt and that nobody changed it since. The times in it come from the signing
 * app's clock, and only their form is checked. Nobody checks whether the steps agree with each other: a receipt can say
 * that a call was refused and also that it was done.
 */
export async function verifyReceipt(record: unknown, options: VerifyReceiptOptions): Promise<ReceiptCheck> {
  const copy = unlessNotJson(() => plainCopy(record));
  if (!isRecord(copy)) return refused("malformed");
  const refusal = layoutRefusal(copy);
  if (refusal !== undefined) return refusal;
  // layoutRefusal() has checked these.
  const { signature, ...receipt } = copy as {
    signature: string;
    keyId: string;
    lastStepHash: string;
    steps: Record<string, unknown>[];
  };
  const { keyId, steps } = receipt;
  const { verifier } = options;
  const payload = receiptPayload(receipt);
  try {
    if ((await verifier.verify(keyId, payload, signature)) !== true) {
      return refused(verifier.hasKey?.(keyId) === true ? "invalid_signature" : "unknown_key");
    }
  } catch {
    return refused("signer_failed");
  }
  const changed = await changedStep(steps, receipt.lastStepHash);
  if (changed !== undefined) return { ok: false, cause: "wrong_step", step: changed, problem: "changed" };
  const { keyId: _keyId, ...unsigned } = receipt;
  if (receiptProblem(unsigned) !== undefined) return refused("malformed");
  // Every field has just been checked.
  const verified = copy as unknown as SignedReceipt;
  return { ok: true, receipt: verified, hash: await receiptHash(verified) };
}
