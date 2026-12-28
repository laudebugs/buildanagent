/** The harness's `receipts` setting: what signs each receipt, what stores it, and who hears when that fails. */
import type { ApprovalSigner, SignedReceipt } from "@buildanagent/agent-safety";
import { HarnessError } from "../errors.js";

/** What went wrong with a receipt. The turn or the call it is about has succeeded or failed on its own. */
export interface ReceiptFailure {
  readonly error: unknown;
  /**
   * The finished receipt, when the harness signed one and `store` failed. The harness doesn't store it again, so store
   * it yourself. It is left out when no receipt could be built or signed; the harness then tries again at the
   * session's next turn.
   */
  readonly receipt?: SignedReceipt;
}

/**
 * How a harness writes receipts. A receipt is one signed record of a turn that changed something outside or had a call
 * refused, or of one such call that the host's own code made. `@buildanagent/agent-safety` documents its content.
 */
export interface ReceiptSettings {
  /** Signs each receipt. It must use Ed25519, such as `ed25519Signer()`, so a public key is enough to check one. */
  readonly signer: ApprovalSigner;
  /**
   * Keeps one receipt, apart from the session log, and returns the receipt it holds. After a crash, the harness can pass
   * a second receipt with the same `receiptId` for the same turn. Keep the first one and return it, so that the
   * session's next receipt names it. The turn waits for the store.
   */
  readonly store: (receipt: SignedReceipt) => SignedReceipt | Promise<SignedReceipt>;
  /**
   * The known secrets to blank out, read again each time the harness writes receipts. When it throws or gives something
   * else than a list of texts, no receipt is signed or stored.
   */
  readonly secrets: () => readonly string[] | Promise<readonly string[]>;
  /** Hears of each failure. The harness doesn't await what it returns, and ignores an error it throws. */
  readonly onError: (failure: ReceiptFailure) => void;
}

/** Throws `invalid_permission_config` for a receipt signer that isn't marked `"Ed25519"`. A harness without `receipts` passes. */
export function requireEd25519ReceiptSigner(settings: ReceiptSettings | undefined): void {
  if (settings === undefined || settings.signer?.algorithm === "Ed25519") return;
  throw new HarnessError(
    "invalid_permission_config",
    "receipts.signer must use Ed25519, such as ed25519Signer(), so that a public key is enough to check a receipt",
  );
}
