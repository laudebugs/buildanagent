// The playground panel's state (book plan BK25, src/playground/panel-state.ts). The panel in a page is
// scripts/playground-panel-check.mjs, which drives it in Chromium.
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  availabilityOf,
  clampWidth,
  DEFAULT_PANEL,
  dividerRange,
  docks,
  isManifest,
  localCommand,
  MIN_CHAPTER,
  MIN_PANEL,
  NODE_ONLY,
  readStored,
  storedWidth,
  WIDTH_KEY,
  writeStored,
} from "../src/playground/panel-state.js";

const memory = (): Storage => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  } as Storage;
};
const refusing = {
  getItem: () => {
    throw new DOMException("refused", "SecurityError");
  },
  setItem: () => {
    throw new DOMException("full", "QuotaExceededError");
  },
} as unknown as Storage;

test("the panel keeps between its minimum and the width that leaves the chapter its own", () => {
  assert.equal(clampWidth(undefined, 1280), DEFAULT_PANEL);
  assert.equal(clampWidth(100, 1280), MIN_PANEL);
  assert.equal(clampWidth(5000, 1280), 1280 - MIN_CHAPTER);
  assert.equal(clampWidth(600.4, 1280), 600);
});

test("a window too narrow for both gives the panel all of it, as an overlay", () => {
  const narrow = MIN_CHAPTER + MIN_PANEL - 1;
  assert.equal(docks(narrow), false);
  assert.equal(clampWidth(400, narrow), narrow);
});

test("a window with room for both docks the panel beside the chapter", () => {
  assert.equal(docks(MIN_CHAPTER + MIN_PANEL), true);
});

test("the divider reports its range as the panel's limits, in percent of the window", () => {
  assert.deepEqual(dividerRange(1000), { min: 32, max: 64 });
  assert.deepEqual(dividerRange(MIN_CHAPTER + MIN_PANEL - 1), { min: 100, max: 100 });
});

test("the stored width is read back, and anything else counts as none", () => {
  const storage = memory();
  assert.equal(storedWidth(storage), undefined);
  assert.equal(writeStored(storage, WIDTH_KEY, "612"), true);
  assert.equal(storedWidth(storage), 612);
  storage.setItem(WIDTH_KEY, "wide");
  assert.equal(storedWidth(storage), undefined);
});

test("a browser that refuses storage reads as empty, without throwing", () => {
  assert.equal(readStored(refusing, WIDTH_KEY), null);
  assert.equal(readStored(undefined, WIDTH_KEY), null);
});

test("a browser that refuses storage reports a write as refused, without throwing", () => {
  assert.equal(writeStored(refusing, WIDTH_KEY, "1"), false);
  assert.equal(writeStored(undefined, WIDTH_KEY, "1"), false);
});

test("a browser that refuses storage has no stored width", () => {
  assert.equal(storedWidth(refusing), undefined);
});

test("a manifest with a frame and well-formed examples turns the playground on", () => {
  assert.ok(isManifest({ frame: "/playground/frame", examples: { "a.ts": { bundle: "/b.js", pin: "x@1" } } }));
  assert.ok(isManifest({ frame: "/playground/frame", examples: {} }));
});

test("anything else leaves the playground off", () => {
  assert.ok(!isManifest(null));
  assert.ok(!isManifest({ frame: 1, examples: {} }));
  assert.ok(!isManifest({ frame: "/f", examples: { "a.ts": { bundle: "/b.js" } } }));
});

test("a listing runs, waits for its bundle, or runs only in Node", () => {
  const manifest = { frame: "/f", examples: { "packages/sdk/examples/05.ts": { bundle: "/b.js", pin: "x@1" } } };
  assert.equal(availabilityOf(manifest, "packages/sdk/examples/05.ts", "packages/sdk"), "runnable");
  assert.equal(availabilityOf(manifest, "verify/google-adk/examples/01.ts", "verify/google-adk"), "not-yet");
  for (const harness of NODE_ONLY)
    assert.equal(availabilityOf(manifest, `${harness}/examples/01.ts`, harness), "node-only");
});

test("the local command runs the harness's examples from a clone", () => {
  assert.equal(localCommand("verify/pi"), "pnpm --filter ./verify/pi test");
});
