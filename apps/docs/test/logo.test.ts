import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { docsWordmark, logoMark } from "../src/chrome.js";

// The mark is drawn twice: public/favicon.svg, with heavier strokes for the tab, and the inline drawing in
// SiteTitle.astro. These tests check the structure of both. The browser checks (scripts/browser-check.ts, run by
// `check:browser` and in CI) draw the served favicon at 16 pixels in light and dark and read its pixels.
const favicon = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");
const title = readFileSync(new URL("../src/components/SiteTitle.astro", import.meta.url), "utf8");

test("the favicon is heavy enough for 16 pixels: every stroke is at least 2 pixels wide there", () => {
  const viewBox = /viewBox="0 0 (\d+) \1"/.exec(favicon);
  assert.ok(viewBox, "the favicon is square");
  const scale = 16 / Number(viewBox[1]);
  const widths = [...favicon.matchAll(/stroke-width="([\d.]+)"/g)].map((match) => Number(match[1]));
  assert.equal(widths.length, 3, "a frame, a chevron and a caret");
  for (const width of widths) assert.ok(width * scale >= 2, `a stroke of ${width * scale}px at 16px is too thin`);
});

test("the favicon sets its own colours for light and dark, and draws the caret in a second colour", () => {
  assert.match(favicon, /@media \(prefers-color-scheme: dark\)/);
  const frame = /\.f \{ stroke: (#\w+) \}/.exec(favicon)?.[1];
  const caret = /\.a \{ stroke: (#\w+) \}/.exec(favicon)?.[1];
  assert.ok(frame && caret && frame !== caret, "the frame and the caret take different colours");
  assert.match(favicon, /<title>Build An Agent<\/title>/);
});

test("the header's mark is logo 3 from the shared chrome source, with colours from the docs tokens", () => {
  assert.match(
    logoMark,
    /<rect x="7" y="7" width="50" height="50" rx="11"[^>]*stroke="currentColor"\s+stroke-width="5"/,
  );
  assert.match(logoMark, /d="M21 23L34 32L21 41"[^>]*stroke="currentColor"\s+stroke-width="5"/);
  assert.match(logoMark, /d="M38 43H48"[^>]*stroke="var\(--color-accent\)" stroke-width="5"/);
  assert.match(logoMark, /<svg[^>]*aria-hidden="true"/, "the wordmark names the link, so the drawing is hidden");
  assert.deepEqual(docsWordmark, { name: "Build An Agent", kind: "docs" });
  assert.match(title, /<Fragment set:html=\{logoMark\} \/>/);
  assert.match(title, /\{docsWordmark\.name\}<\/span> <span class="kind">\{docsWordmark\.kind\}<\/span>/);
});
