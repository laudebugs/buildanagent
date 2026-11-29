import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

// What the sticky header's files promise each other, read from the source: the phone query CSS and script share, the
// header heights, the empty settings slot and the offsets that keep other pieces clear of the header. The browser behaviour
// is checked by scripts/header-check.mjs.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const headerCss = strip(read("src/styles/header.css"));
const layoutCss = strip(read("src/styles/layout.css"));
const script = read("src/scripts/header.ts");
const component = read("src/components/SiteHeader.astro");

test("the script and the stylesheet name the same phone query, and every width media query is that query", () => {
  const query = /const PHONE = "([^"]+)"/.exec(script)?.[1];
  assert.ok(query, "header.ts defines PHONE");
  const media = [...headerCss.matchAll(/@media ([^{]*)\{/g)].map((m) => (m[1] ?? "").trim());
  const widthBased = media.filter((text) => /width|height/.test(text) && !/^print$/.test(text));
  assert.ok(widthBased.length >= 2, "the root height and the phone rules both use the query");
  // Every media query on the viewport's size, in any syntax (min-width, max-width, a range such as width > 40rem), is the one query.
  for (const text of widthBased) assert.equal(text, query);
  assert.ok(
    media.every(
      (text) =>
        widthBased.includes(text) || /^(print|\(prefers-reduced-motion: reduce\)|\(scripting: none\))$/.test(text),
    ),
    `an unexpected media query: ${media}`,
  );
});

test("the reduced-motion rule comes after the rules that set the transitions, so it wins the tie", () => {
  const reduced = headerCss.indexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(reduced > 0);
  for (const rule of [/\.site-header\s*\{[^}]*transition:/, /\.reading-progress\s*\{[^}]*transition:/]) {
    const at = headerCss.search(rule);
    assert.ok(at >= 0 && at < reduced, `${rule} sets a transition before the reduced-motion rule`);
  }
});

test("a header without JavaScript is static, because its wrapped height is not the one the page's scroll padding clears", () => {
  const block = /@media \(scripting: none\)\s*\{\s*\.site-header\s*\{([^}]*)\}/.exec(headerCss)?.[1] ?? "";
  assert.match(block, /position: static;/);
  assert.match(block, /height: auto;/);
});

test("choosing Notes from the phone menu moves focus to the menu button before the menu hides", () => {
  assert.match(script, /setMenu\(false, target === notesEntry\);\s*if \(target === notesEntry\)/);
});

test("the progress measurements follow the page's layout: the body and a details toggle trigger a remeasure", () => {
  assert.match(script, /observer\.observe\(document\.body\)/);
  assert.match(
    script,
    /"toggle",\s*\(event\) => \{\s*if \(event\.target instanceof HTMLDetailsElement\) refresh\(\);\s*\},\s*\{ capture: true \}/,
  );
});

test("the header is 56px on a desktop and 52px on a phone, and the page clears it", () => {
  assert.match(headerCss, /:root\s*\{\s*--header-height: 56px;/);
  assert.match(headerCss, /\(pointer: coarse\)\s*\{\s*:root\s*\{\s*--header-height: 52px;/);
  assert.match(headerCss, /html\s*\{\s*scroll-padding-top: calc\(var\(--header-height\) \+ 12px\);/);
  assert.match(headerCss, /\.site-header\s*\{[^}]*position: sticky;[^}]*top: 0;[^}]*height: var\(--header-height\);/);
});

test("only the sticky header's stylesheet uses a viewport-width query", () => {
  assert.doesNotMatch(layoutCss, /@media[^{]*width/);
  assert.doesNotMatch(strip(read("src/styles/components.css")), /@media[^{]*width/);
});

test("the chapter rails stick below the header", () => {
  const sticky = [...layoutCss.matchAll(/position: sticky;\s*top: ([^;]+);/g)].map((m) => m[1]);
  assert.equal(sticky.length, 2);
  for (const top of sticky) assert.equal(top, "calc(var(--header-height) + 1.5rem)");
});

test("the settings slot is a wrapper laid out as its contents, which the layout fills with the reading settings", () => {
  assert.match(component, /<div class="site-header__slot" data-slot="settings"><slot name="settings" \/><\/div>/);
  assert.match(headerCss, /\.site-header__slot\s*\{\s*display: contents;/);
  assert.match(headerCss, /\.site-header__slot:empty\s*\{\s*display: none;/);
  assert.match(read("src/layouts/BaseLayout.astro"), /<SiteHeader><ReadingSettings slot="settings" \/><\/SiteHeader>/);
});

test("the menu button and the search button name what they control and start hidden", () => {
  for (const attribute of ["data-menu-button", "data-search-toggle"]) {
    const button = new RegExp(`<button[^>]*${attribute}[^>]*>`).exec(component)?.[0] ?? "";
    assert.match(button, /aria-expanded="false"/, attribute);
    assert.match(button, /aria-controls="site-(menu|header-search)"/, attribute);
    assert.match(button, /aria-label="[^"]+"/, attribute);
    assert.match(button, /\bhidden\b/, attribute);
  }
  assert.match(component, /<nav[^>]*id="site-menu"[^>]*hidden/);
  assert.match(component, /id="site-header-search"/);
});

test("the progress line is decoration: a transform on the accent colour, hidden in print", () => {
  const layout = read("src/layouts/ChapterLayout.astro");
  assert.match(layout, /class="reading-progress" aria-hidden="true" data-reading-progress/);
  assert.match(
    headerCss,
    /\.reading-progress__bar\s*\{[^}]*background-color: var\(--color-accent\);[^}]*transform: scaleX\(0\);[^}]*transform-origin: left;/,
  );
  assert.match(headerCss, /@media print\s*\{\s*\.reading-progress\s*\{\s*display: none;/);
  assert.doesNotMatch(headerCss, /\bwidth: \d+%/);
});

test("the header and the progress line loop no timer and ask for no network", () => {
  assert.doesNotMatch(script, /setInterval|setTimeout|fetch\(|XMLHttpRequest|sendBeacon|WebSocket/);
  assert.match(script, /addEventListener\("scroll", schedule, \{ passive: true \}\)/);
});

test("a skip link shows above the header", () => {
  const base = strip(read("src/styles/base.css"));
  const z = (selector: string, css: string) =>
    Number(new RegExp(`${selector}\\s*\\{[^}]*z-index: (\\d+)`).exec(css)?.[1]);
  assert.ok(z("\\.skip-link", base) > z("\\.site-header", headerCss));
  assert.ok(z("\\.reading-progress", headerCss) > z("\\.site-header", headerCss));
});

/** The body of every block opened by `opener`, in order, with its braces balanced. */
function blocksAfter(css: string, opener: string): string[] {
  const bodies: string[] = [];
  for (let start = css.indexOf(opener); start >= 0; start = css.indexOf(opener, start + 1)) {
    let depth = 1;
    let end = start + opener.length;
    while (depth > 0 && end < css.length) {
      const char = css[end];
      if (char === "{") depth += 1;
      if (char === "}") depth -= 1;
      end += 1;
    }
    bodies.push(css.slice(start + opener.length, end - 1).trim());
  }
  return bodies;
}

test("a header too narrow for its desktop row gets the phone rules the window query gives", () => {
  const media = blocksAfter(headerCss, "@media (max-width: 760px), (pointer: coarse) {").filter(
    (body) => !body.startsWith(":root"),
  );
  const compact = blocksAfter(headerCss, ":root[data-header-compact] {");
  assert.ok(media.length > 0);
  assert.deepEqual(compact, media, "each compact block repeats its media block exactly");
  assert.match(script, /setAttribute\("data-header-compact", ""\)/);
});
