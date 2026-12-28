// A harness that signs a receipt for each turn with an action. The app keeps the receipts in a store of its own, which
// here is a map in memory.
// #region receipts
import type { ApprovalSigner, SignedReceipt } from "@buildanagent/agent-safety";
import { createHarness, type HarnessOptions } from "@buildanagent/harness/server";

/** Where the app keeps its receipts. A real one is a table with the receipt's id as its key. */
export const receiptsById = new Map<string, SignedReceipt>();

/** The receipts that `store` refused, for the app to store later. */
export const unstored: SignedReceipt[] = [];

/** Creates a harness that writes receipts. `signer` comes from `ed25519Signer()`. */
export function harnessWithReceipts(options: HarnessOptions, signer: ApprovalSigner, secrets: readonly string[]) {
  return createHarness({
    ...options,
    receipts: {
      signer,
      // Keep the first receipt with an id: after a crash, the harness may pass the same one again.
      store(receipt) {
        const held = receiptsById.get(receipt.receiptId) ?? receipt;
        receiptsById.set(receipt.receiptId, held);
        return held;
      },
      secrets: () => secrets,
      onError({ error, receipt }) {
        console.error("A receipt was not stored", error);
        if (receipt !== undefined) unstored.push(receipt);
      },
    },
  });
}
// #endregion
