// What the receipt tests share: a signing key, a store in memory, and a harness that writes receipts to it.
import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import {
  type ApprovalSigner,
  ed25519Signer,
  ed25519Verifier,
  type ReceiptStepFields,
  receiptHash,
  type SignedReceipt,
  verifyReceiptSeries,
} from "@buildanagent/agent-safety";
import type { ReceiptFailure, ReceiptSettings } from "@buildanagent/harness/server";
import type { SessionEntry } from "@buildanagent/harness/session";

// The key ring's id for the test key.
const KEY_ID = "r1";
const PAIR = generateKeyPairSync("ed25519");
/** The test's private key as PKCS#8 text, so that a second process can sign with it. */
export const RECEIPT_PRIVATE_KEY = PAIR.privateKey.export({ type: "pkcs8", format: "pem" }) as string;

const rawPublicKey = (key: KeyObject): Uint8Array =>
  // An Ed25519 public key in SPKI form ends with its 32 raw bytes.
  new Uint8Array(key.export({ type: "spki", format: "der" }).subarray(-32));

/** The receipt signer for a private key as PKCS#8 text. */
export function receiptSignerOf(privateKeyText: string): Promise<ApprovalSigner> {
  const privateKey = createPrivateKey(privateKeyText);
  return ed25519Signer({
    publicKeys: { [KEY_ID]: rawPublicKey(createPublicKey(privateKey)) },
    current: KEY_ID,
    privateKey: new Uint8Array(privateKey.export({ type: "pkcs8", format: "der" })),
  });
}

export const receiptSigner = await receiptSignerOf(RECEIPT_PRIVATE_KEY);
export const receiptVerifier = await ed25519Verifier({ [KEY_ID]: rawPublicKey(PAIR.publicKey) });

/** The receipts an app has stored, and the errors it heard of. It keeps the first receipt with an id. */
export function receiptStore(held: readonly SignedReceipt[] = []) {
  const receipts = new Map(held.map((receipt) => [receipt.receiptId, receipt]));
  const failures: ReceiptFailure[] = [];
  const settings: ReceiptSettings = {
    signer: receiptSigner,
    async store(receipt) {
      const held = receipts.get(receipt.receiptId) ?? receipt;
      receipts.set(receipt.receiptId, held);
      return held;
    },
    secrets: () => [],
    onError: (failure) => void failures.push(failure),
  };
  return { settings, failures, all: () => [...receipts.values()] };
}

type Item = Record<string, unknown>;

/** The items of one of the five middle steps of a receipt. */
export function itemsOf(receipt: SignedReceipt | undefined, name: ReceiptStepFields["step"]): Item[] {
  const step = receipt?.steps.find((candidate) => candidate.step === name) as Item | undefined;
  assert.ok(step !== undefined, `the receipt has the step ${name}`);
  return step.calls as Item[];
}

export const notesIn = (path: readonly SessionEntry[]) => path.filter((entry) => entry.type === "receipt_written");

/** Checks one session's receipts as an auditor would: every signature, and the chain from the first to the last. */
export async function assertSeries(receipts: readonly SignedReceipt[]): Promise<void> {
  const last = receipts.at(-1);
  assert.ok(last !== undefined, "there is a receipt");
  const check = await verifyReceiptSeries(receipts, {
    verifier: receiptVerifier,
    lastReceiptHash: await receiptHash(last),
  });
  assert.deepEqual(check, { ok: true });
  assert.equal(new Set(receipts.map(({ receiptId }) => receiptId)).size, receipts.length);
}
