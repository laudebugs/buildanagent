// A process is killed at each point between an action and the note of its receipt. The next process writes exactly one
// receipt for the turn, and the series holds.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SignedReceipt } from "@buildanagent/agent-safety";
import type { Harness } from "@buildanagent/harness/server";
import { openSession, runTurn, type Session } from "@buildanagent/harness/session";
import { fileIndex, fileLock, jsonlStore } from "@buildanagent/harness/session/jsonl";
import { afterAll, test } from "vitest";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import { testEnv } from "../sandbox/home.js";
import { assertSeries, itemsOf, RECEIPT_PRIVATE_KEY, receiptStore } from "./receipt-helpers.js";

const root = mkdtempSync(join(tmpdir(), "harness-receipts-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const crasher = fileURLToPath(new URL("./receipt-crasher.ts", import.meta.url));
const sourceCondition = fileURLToPath(new URL("../permissions/source-condition.mjs", import.meta.url));
const packageDir = fileURLToPath(new URL("../..", import.meta.url));

async function crash(dir: string, stopAt: string): Promise<void> {
  const keyFile = join(dir, "key");
  writeFileSync(keyFile, RECEIPT_PRIVATE_KEY);
  const child = spawn(
    process.execPath,
    ["--conditions=source", "--import", sourceCondition, "--import", "tsx", crasher, dir, keyFile, stopAt],
    { cwd: packageDir, env: testEnv([]), stdio: ["ignore", "ignore", "pipe"] },
  );
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => {
    errors += chunk.toString();
  });
  const signal = await new Promise((resolve) => child.on("exit", (_code, killedBy) => resolve(killedBy)));
  assert.equal(signal, "SIGKILL", errors);
}

/** Opens the session once the dead process's lease has lapsed. */
async function reopen(dir: string): Promise<Session> {
  const options = {
    store: jsonlStore({ dir: join(dir, "sessions") }),
    index: fileIndex({ dir: join(dir, "pointers") }),
    lock: fileLock({ dir: join(dir, "locks"), leaseMs: 1000, renewMs: 200 }),
    key: { userId: "ada", sessionId: "s1" },
  };
  for (const _attempt of Array.from({ length: 100 })) {
    try {
      return await openSession(options);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  return openSession(options);
}

const storedIn = (dir: string): SignedReceipt[] =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as SignedReceipt);

test.each([
  { stopAt: "in-tool", storedBefore: 0, outcome: "unknown" },
  { stopAt: "before-store", storedBefore: 0, outcome: "applied" },
  { stopAt: "after-store", storedBefore: 1, outcome: "applied" },
  { stopAt: "after-refusal", storedBefore: 0, outcome: "applied" },
])(
  "a process killed $stopAt leaves one receipt for its turn, which the next process completes",
  async (crashed) => {
    const dir = mkdtempSync(join(root, "run-"));
    await crash(dir, crashed.stopAt);
    const before = storedIn(dir);
    assert.equal(before.length, crashed.storedBefore);

    const { harness: plain } = await codeCallHarness({
      exportBytes: 100,
      steps: [
        { content: [{ type: "tool_call", callId: "c2", name: "export", input: { orderId: "o2" } }] },
        { content: [{ type: "text", text: "Exported." }] },
      ],
    });
    const kept = receiptStore(before);
    const harness: Harness = { ...plain, receipts: kept.settings };
    const session = await reopen(dir);
    await runTurn(session, harness, { input: "Go on." });
    await session.close();

    assert.deepEqual(kept.failures, []);
    const receipts = kept.all();
    assert.equal(receipts.length, 2);
    await assertSeries(receipts);
    assert.equal(itemsOf(receipts[0], "effect")[0]?.outcome, crashed.outcome);
    const [policy] = itemsOf(receipts[0], "policy");
    assert.deepEqual(policy?.input, { orderId: "o9" }, "the app's code changed the input before the tool ran");
    // The process that crashed knew what was checked, and only a receipt that it signed can still say so.
    const isSigned = crashed.stopAt.startsWith("after");
    assert.equal(itemsOf(receipts[0], "check")[0]?.status, isSigned ? "none" : "lost");
    if (crashed.stopAt === "after-refusal") {
      assert.equal(
        JSON.stringify(receipts[0]),
        readFileSync(join(dir, "refused.txt"), "utf8"),
        "it is the same receipt",
      );
    }
  },
  60_000,
);
