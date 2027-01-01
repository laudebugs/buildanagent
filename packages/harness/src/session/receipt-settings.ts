/** The harness's `receipts` setting: what signs each receipt, what stores it, and who hears when that fails. */
import type { ApprovalSigner, SignedReceipt } from "@buildanagent/agent-safety";
import { HarnessError } from "../errors.js";

/** How long the harness waits for each answer of the app's functions when `timeoutMs` is left out. */
export const DEFAULT_RECEIPT_TIMEOUT_MS = 5000;
const MAX_RECEIPT_TIMEOUT_MS = 60_000;

/** What went wrong with a receipt. The turn or the call it is about has succeeded or failed on its own. */
export interface ReceiptFailure {
  /**
   * What the app's function threw. A `HarnessError` with the code `receipt_timeout` says that it gave no answer. One
   * with the code `receipt_purged` says that `store` never gets a receipt it had refused, because a purge deleted data
   * that the receipt may hold. It names the receipt by its id, and `receipt` is then left out.
   */
  readonly error: unknown;
  /**
   * The finished receipt, when the harness signed one and `store` failed. The session log keeps it, and the harness
   * passes the same receipt to `store` again at the end of each later turn until `store` has it. It is left out when no
   * receipt could be built or signed; the harness then tries again at the session's next turn.
   */
  readonly receipt?: SignedReceipt;
}

/**
 * How a harness writes receipts. A receipt is one signed record of a turn that may have changed something outside or had a
 * call refused, or of one such call that the host's own code made. `@buildanagent/agent-safety` documents its content.
 */
export interface ReceiptSettings {
  /** Signs each receipt. It must use Ed25519, such as `ed25519Signer()`, so a public key is enough to check one. */
  readonly signer: ApprovalSigner;
  /**
   * Keeps one receipt, apart from the session log, and returns the receipt it holds. After a crash or a failure, the
   * harness can pass a receipt with the same `receiptId` again. Keep the first one and return it, so that the session's
   * next receipt names it. The turn waits for the store, up to `timeoutMs`.
   */
  readonly store: (receipt: SignedReceipt) => SignedReceipt | Promise<SignedReceipt>;
  /**
   * The known secrets to blank out. The harness reads them again each time it writes receipts, before a turn waits for a
   * person, and before a tool runs with an input that your code changed. When it throws or gives something else than a
   * list of texts, no new receipt is signed or stored, and no text is saved.
   */
  readonly secrets: () => readonly string[] | Promise<readonly string[]>;
  /**
   * Hears of each failure. A receipt that `store` keeps refusing is reported once by each process, and one that a purge
   * deleted before `store` had it is reported once. One receipt can bring two failures: its own, and that the log
   * couldn't keep what a later try needs. The harness doesn't await what it returns, and ignores an error it throws.
   */
  readonly onError: (failure: ReceiptFailure) => void;
  /**
   * How long the harness waits for each answer of `secrets`, the signer and `store`, in milliseconds: a whole number
   * from 1 to 60,000. Default 5,000. After it, the turn goes on, and `onError` gets an error with the code
   * `receipt_timeout`. Aborting the turn leaves its receipts one more second in all.
   */
  readonly timeoutMs?: number;
}

/**
 * Throws `invalid_permission_config` for a receipt signer that isn't marked `"Ed25519"` and for a limit that can't be
 * used. A harness without `receipts` passes.
 */
export function validateReceiptSettings(settings: ReceiptSettings | undefined): void {
  if (settings === undefined) return;
  if (settings.signer?.algorithm !== "Ed25519") {
    throw new HarnessError(
      "invalid_permission_config",
      "receipts.signer must use Ed25519, such as ed25519Signer(), so that a public key is enough to check a receipt",
    );
  }
  const { timeoutMs = DEFAULT_RECEIPT_TIMEOUT_MS } = settings;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_RECEIPT_TIMEOUT_MS) {
    throw new HarnessError(
      "invalid_permission_config",
      `receipts.timeoutMs must be a whole number from 1 to ${MAX_RECEIPT_TIMEOUT_MS}, not ${String(timeoutMs)}`,
    );
  }
}
