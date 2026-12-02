// The playground panel's state (book plan BK25, src/playground/panel-state.ts). The panel in a page is
// scripts/playground-panel-check.mjs, which drives it in Chromium.
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  availabilityOf,
  clampWidth,
  closesSheet,
  DEFAULT_PANEL,
  dividerRange,
  docks,
  isManifest,
  isPhone,
  localCommand,
  MIN_CHAPTER,
  MIN_PANEL,
  NODE_ONLY,
  PHONE_SIDE,
  readStored,
  SHEET_CLOSE_DISTANCE,
  SHEET_MAX,
  sheetDrag,
  sheets,
  staysStretched,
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

test("a window as narrow as a phone's shows the sheet, and a wider one does not", () => {
  assert.equal(sheets(390), true);
  assert.equal(sheets(SHEET_MAX), true);
  assert.equal(sheets(SHEET_MAX + 1), false);
  // The sheet takes every window that is too narrow to dock the panel beside the chapter, or fewer; it never leaves a
  // window with neither the sheet nor a panel that covers the page.
  assert.ok(SHEET_MAX < MIN_CHAPTER + MIN_PANEL, "a window between the two still gets a covering panel");
});

test("a phone is a touch screen with a short edge of 600 pixels or less, held either way", () => {
  assert.equal(isPhone({ width: 390, height: 844 }, true), true);
  assert.equal(isPhone({ width: 844, height: 390 }, true), true, "sideways is still a phone");
  assert.equal(isPhone({ width: PHONE_SIDE, height: 900 }, true), true);
  assert.equal(isPhone({ width: PHONE_SIDE + 1, height: 900 }, true), false);
  assert.equal(isPhone({ width: 820, height: 1180 }, true), false, "a tablet is not a phone");
  assert.equal(isPhone({ width: 390, height: 844 }, false), false, "a narrow desktop window has a fine pointer");
});

test("letting go of the handle closes the sheet after a long drag or a quick flick, and settles it otherwise", () => {
  assert.equal(closesSheet(SHEET_CLOSE_DISTANCE, 2000), true, "a long, slow drag closes it");
  assert.equal(closesSheet(SHEET_CLOSE_DISTANCE - 1, 2000), false, "a short, slow drag does not");
  assert.equal(closesSheet(40, 50), true, "a quick flick closes it");
  assert.equal(closesSheet(40, 400), false, "a slow drag of the same length does not");
  assert.equal(closesSheet(10, 5), false, "a twitch is not a flick");
  assert.equal(closesSheet(0, 0), false);
  assert.equal(closesSheet(-30, 100), false, "an upward drag never closes it");
});

test("a drag up stretches the sheet to 95% of the window, and a drag down shrinks it before it moves", () => {
  const rest = { height: 750, drag: 0 };
  assert.deepEqual(sheetDrag(false, 0, 1000), rest);
  assert.deepEqual(sheetDrag(false, -100, 1000), { height: 850, drag: 0 });
  assert.deepEqual(sheetDrag(false, -500, 1000), { height: 950, drag: 0 }, "no taller than 95%");
  assert.deepEqual(sheetDrag(true, 0, 1000), { height: 950, drag: 0 });
  assert.deepEqual(sheetDrag(true, 100, 1000), { height: 850, drag: 0 });
  assert.deepEqual(sheetDrag(true, 300, 1000), { height: 750, drag: 100 }, "past the rest it moves down");
  assert.deepEqual(sheetDrag(false, 40, 1000), { height: 750, drag: 40 });
});

test("a sheet let go past halfway between its two heights stays stretched", () => {
  assert.equal(staysStretched(950, 1000), true);
  assert.equal(staysStretched(860, 1000), true);
  assert.equal(staysStretched(850, 1000), false);
  assert.equal(staysStretched(750, 1000), false);
});
