// The playground's SDK tabs name and draw each SDK with the book's own strokes (src/playground/sdk-marks.ts).
import assert from "node:assert/strict";
import { test } from "vitest";
import { NODE_MARK, sdkMark } from "../src/playground/sdk-marks.js";

// The harness folders the book runs or lists: the table must name every one, so a tab never falls back to a bare name.
const HARNESSES = [
  "packages/sdk",
  "verify/claude-agent-sdk",
  "verify/cloudflare-agents",
  "verify/copilot-sdk",
  "verify/google-adk",
  "verify/langchain",
  "verify/openai-agents-sdk",
  "verify/pi",
  "verify/vercel-ai-sdk",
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
  assert.match(NODE_MARK, /^M/);
});
