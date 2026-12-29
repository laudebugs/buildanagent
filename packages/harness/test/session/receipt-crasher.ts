// The process that the receipt crash test kills. It runs one turn in which the model exports something, stores each
// receipt as a file, and stops itself with SIGKILL at the point its last argument names. The app's code changes the
// export's input from o1 to o9.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import type { SignedReceipt } from "@buildanagent/agent-safety";
import type { Harness } from "@buildanagent/harness/server";
import { openSession, runTurn } from "@buildanagent/harness/session";
import { fileIndex, fileLock, jsonlStore } from "@buildanagent/harness/session/jsonl";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import { receiptSignerOf } from "./receipt-helpers.js";

const [dir, keyFile, stopAt] = process.argv.slice(2) as [
  string,
  string,
  "in-tool" | "before-store" | "after-store" | "after-refusal",
];
const stop = () => process.kill(process.pid, "SIGKILL");

const { harness: plain } = await codeCallHarness({
  exportBytes: 100,
  onExport: () => stopAt === "in-tool" && stop(),
  steps: [
    { content: [{ type: "tool_call", callId: "c1", name: "export", input: { orderId: "o1" } }] },
    { content: [{ type: "text", text: "Exported." }] },
  ],
});
const harness: Harness = {
  ...plain,
  interceptors: { beforeToolCall: async () => ({ decision: "allow", input: { orderId: "o9" } }) },
  receipts: {
    signer: await receiptSignerOf(readFileSync(keyFile, "utf8")),
    secrets: () => [],
    store(receipt) {
      if (stopAt === "before-store") stop();
      if (stopAt === "after-refusal") {
        writeFileSync(join(dir, "refused.txt"), JSON.stringify(receipt));
        throw new Error("the disk is full");
      }
      const file = join(dir, `${receipt.receiptId}.json`);
      if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as SignedReceipt;
      writeFileSync(file, JSON.stringify(receipt));
      if (stopAt === "after-store") stop();
      return receipt;
    },
    onError: ({ error }) => console.error(error),
  },
};
const session = await openSession({
  store: jsonlStore({ dir: join(dir, "sessions") }),
  index: fileIndex({ dir: join(dir, "pointers") }),
  lock: fileLock({ dir: join(dir, "locks"), leaseMs: 1000, renewMs: 200 }),
  key: { userId: "ada", sessionId: "s1" },
});
await runTurn(session, harness, { input: "Go." });
if (stopAt === "after-refusal") stop();
// A process that reaches this line was not killed, and the test fails on its exit code.
await session.close();
