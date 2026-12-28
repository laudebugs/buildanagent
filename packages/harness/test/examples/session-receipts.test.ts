// Runs the session-receipts example: one turn with an action leaves one receipt in the app's store.
import assert from "node:assert/strict";
import { openSession, runTurn } from "@buildanagent/harness/session";
import { test } from "vitest";
import { harnessWithReceipts, receiptsById, unstored } from "../../examples/session-receipts.js";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import { assertSeries, receiptSigner } from "../session/receipt-helpers.js";
import { KEY, memoryBackend, say } from "../session/session-helpers.js";

test("the example stores one receipt for a turn, with the secret blanked out", async () => {
  const exportCall = { type: "tool_call" as const, callId: "c1", name: "export", input: { orderId: "order-4417" } };
  const { harness: plain } = await codeCallHarness({
    exportBytes: 100,
    steps: [{ content: [exportCall] }, say("Exported.")],
  });
  const harness = harnessWithReceipts(plain, receiptSigner, ["order-4417"]);
  const session = await openSession({ ...memoryBackend(), key: KEY });
  await runTurn(session, harness, { input: "Export it." });
  const receipts = [...receiptsById.values()];
  assert.equal(receipts.length, 1);
  await assertSeries(receipts);
  assert.ok(!JSON.stringify(receipts).includes("order-4417"));
  assert.deepEqual(unstored, []);
});
