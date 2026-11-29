// Tests for the T81a runner's timeout and resume logic. No browser runs: a promise that never settles stands in for a
// stalled page.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { evaluateWithin, finishedKeys, PageStalled } from "./tool-calling-spike.mjs";

test("evaluateWithin rejects with PageStalled when the page never answers", async () => {
  const page = { evaluate: () => new Promise(() => {}) };
  await assert.rejects(
    () => evaluateWithin(page, () => 1, undefined, 30),
    (error) => error instanceof PageStalled && /no result after/.test(error.message),
  );
});

test("evaluateWithin returns the page's answer when it comes in time", async () => {
  const page = { evaluate: async (_fn, arg) => arg * 2 };
  assert.equal(await evaluateWithin(page, () => 0, 21, 1000), 42);
});

test("evaluateWithin passes on a page's own rejection", async () => {
  const page = { evaluate: () => Promise.reject(new Error("Target closed")) };
  await assert.rejects(() => evaluateWithin(page, () => 0, undefined, 1000), /Target closed/);
});

test("finishedKeys leaves out runs recorded as unmeasured and keeps the rest", () => {
  const dir = mkdtempSync(join(tmpdir(), "spike-test-"));
  try {
    const file = join(dir, "results.jsonl");
    const rows = [
      { key: "a|01|0", outcome: "finished" },
      { key: "a|01|1", outcome: "runtime-error", detail: "Target page, context or browser has been closed" },
      { key: "a|01|2", outcome: "runtime-error", detail: "the page closed under the run", unmeasured: true },
      { key: "a|01|3", outcome: "runtime-error", detail: "page crashed" },
      { key: "a|01|4", outcome: "finished" },
      { key: "a|01|4", outcome: "runtime-error", detail: "x", unmeasured: true },
    ];
    writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\nnot json\n`);
    assert.deepEqual([...finishedKeys(file)].sort(), ["a|01|0", "a|01|3"]);
    assert.deepEqual([...finishedKeys(join(dir, "missing.jsonl"))], []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
