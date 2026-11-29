// The playground's SDK tabs name and draw each SDK with the book's own strokes (src/playground/sdk-marks.ts).
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { NODE_MARK, sdkMark } from "../src/playground/sdk-marks.js";

// The harness folders the book lists from, read from disk, so a new harness the table does not name fails here
// rather than showing a bare name on its tab.
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const HARNESSES = [
  "packages/sdk",
  ...readdirSync(join(repoRoot, "verify"))
    .filter((name) => existsSync(join(repoRoot, "verify", name, "examples")))
    .map((name) => `verify/${name}`),
];

test("every harness the book runs has its own short name and mark", () => {
  const generic = sdkMark("verify/unknown", "Unknown").path;
  const shorts = new Set<string>();
  for (const harness of HARNESSES) {
    const mark = sdkMark(harness, "fallback");
    assert.notEqual(mark.short, "fallback", harness);
    shorts.add(mark.short);
    // Only our own SDK shares the generic prompt mark: it has no outside mark to draw.
    if (harness !== "packages/sdk") assert.notEqual(mark.path, generic, harness);
  }
  assert.equal(shorts.size, HARNESSES.length, "each short name is its own");
});

test("an unknown harness keeps its own name and gets the generic mark", () => {
  const mark = sdkMark("verify/something-new", "Something New");
  assert.equal(mark.short, "Something New");
  assert.equal(mark.path, sdkMark("packages/sdk", "x").path);
});

test("the Node mark is a path of its own", () => {
  assert.match(NODE_MARK, /^M[\d.]/);
  const others = [...HARNESSES.map((harness) => sdkMark(harness, "x").path), sdkMark("verify/unknown", "x").path];
  assert.ok(!others.includes(NODE_MARK), "no SDK's tab draws the Node mark");
});
