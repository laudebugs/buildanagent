// Tests for the T81a summary's unmeasured rows and for serveDir's path handling. No browser runs.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { serveDir } from "./lib/browser-check.mjs";
import { notMeasured, otherVerdicts, summarise, verdictLines } from "./tool-calling-summary.mjs";

const cell = { runtime: "webllm", bridge: "chat", model: "m", size: "small" };
const row = (extra) => ({ cell, listing: "a", ...extra });

test("notMeasured trusts the explicit field", () => {
  assert.equal(notMeasured({ outcome: "finished", unmeasured: true }), true);
  assert.equal(notMeasured({ outcome: "runtime-error", detail: "the page failed: boom" }), false);
});

test("notMeasured falls back to Playwright's closed-target text on old rows", () => {
  assert.equal(
    notMeasured({ outcome: "runtime-error", detail: "Target page, context or browser has been closed" }),
    true,
  );
  assert.equal(notMeasured({ outcome: "timeout", detail: "Target closed" }), false);
});

test("summarise counts an unmeasured row apart from the runs", () => {
  const [result] = summarise([
    row({ key: "1", outcome: "finished", durationMs: 10 }),
    row({ key: "2", outcome: "runtime-error", detail: "x", unmeasured: true }),
    row({ key: "3", outcome: "timeout" }),
  ]);
  assert.equal(result.runs, 2);
  assert.equal(result.unmeasured, 1);
  assert.equal(result.finished, 1);
  assert.equal(result.share, 0.5);
  assert.deepEqual(result.modes, { timeout: 1 });
});

test("summarise gives a row only to a choice other than the bridge's own, so old and new lines share one", () => {
  const native = { runtime: "webllm", bridge: "native", model: "Qwen3.5-2B", size: "qwen3.5-2b" };
  const withChoice = (choice) => ({ ...native, format: "native", choice });
  const rows = summarise([
    { cell: native, listing: "a", key: "1", outcome: "finished" },
    { cell: withChoice("lazy"), listing: "a", key: "2", outcome: "finished" },
    { cell: withChoice("forced"), listing: "a", key: "3", outcome: "timeout" },
  ]);
  assert.deepEqual(
    rows.map((result) => [result.bridge, result.runs]),
    [
      ["webllm-native", 2],
      ["webllm-native-forced", 1],
    ],
  );
});

test("serveDir serves inside its root, and refuses a path outside it or a malformed one", async () => {
  const parent = mkdtempSync(join(tmpdir(), "serve-test-"));
  const root = join(parent, "root");
  mkdirSync(root);
  writeFileSync(join(root, "a.txt"), "inside");
  writeFileSync(join(parent, "secret.txt"), "outside");
  const { server, origin } = await serveDir(root);
  try {
    const ok = await fetch(`${origin}/a.txt`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "inside");
    assert.equal((await fetch(`${origin}/missing.txt`)).status, 404);
    assert.equal((await fetch(`${origin}/%zz`)).status, 400);
    // fetch would normalise "..", so send the traversal raw, as an attacker would.
    const { request } = await import("node:http");
    const status = await new Promise((resolve, reject) => {
      const req = request(`${origin}/..%2Fsecret.txt`, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 404);
  } finally {
    server.close();
    rmSync(parent, { recursive: true, force: true });
  }
});

test("otherVerdicts judges each extra model at 80% and leaves the Qwen3 sizes to verdict()", () => {
  const rows = summarise([
    ...Array.from({ length: 5 }, (_, i) => ({
      key: `l${i}`,
      cell: { runtime: "webllm", bridge: "manual", model: "lfm", size: "lfm2.5-1.2b" },
      listing: "a",
      outcome: i < 4 ? "finished" : "no-tool-call",
    })),
    {
      key: "q",
      cell: { runtime: "webllm", bridge: "manual", model: "q", size: "1.7b" },
      listing: "a",
      outcome: "finished",
    },
  ]);
  assert.deepEqual(otherVerdicts(rows), [{ model: "lfm", bridge: "webllm-manual", passes: true, allRuns: true }]);
});

test("summarise lists the Qwen3 sizes first, then the other models in the file's order", () => {
  const row = (key, size) => ({
    key,
    cell: { runtime: "webllm", bridge: "manual", model: key, size },
    listing: "a",
    outcome: "finished",
  });
  const rows = summarise([row("m", "ministral3-3b"), row("q", "1.7b"), row("l", "lfm2.5-1.2b")]);
  assert.deepEqual(
    rows.map((r) => r.model),
    ["q", "m", "l"],
  );
});

test("verdictLines prints no Qwen3 verdict for a file of other models, even when none loaded", () => {
  const failed = {
    key: "webllm-manual/x|load",
    cell: { runtime: "webllm", bridge: "manual", model: "x", size: "lfm2.5-1.2b" },
    outcome: "load-error",
    detail: "out of memory",
  };
  assert.deepEqual(verdictLines([failed], summarise([failed])), [
    "A model did not load: webllm-manual/x|load: out of memory",
  ]);
});

test("verdictLines marks an incomplete model provisional and keeps the Qwen3 verdicts when the file has them", () => {
  const run = (key, size, outcome) => ({
    key,
    cell: { runtime: "webllm", bridge: "manual", model: key, size },
    listing: "a",
    outcome,
  });
  const records = [run("lfm", "lfm2.5-1.2b", "finished"), run("q", "1.7b", "finished")];
  const lines = verdictLines(records, summarise(records));
  assert.equal(
    lines[0],
    "lfm: passes with webllm-manual (incomplete, so provisional) (the rule: at least 80% of runs finish)",
  );
  assert.ok(lines.some((line) => line.startsWith("Qwen3 1.7B: passes")));
  assert.equal(lines.at(-1), "Outcome for the picker: the larger ones only: Qwen3 1.7B.");
});
