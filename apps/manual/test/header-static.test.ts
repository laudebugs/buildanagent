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
        widthBased.includes(text) ||
        // The pointer query alone holds the toolbar's rule for a focused field on a touch screen.
        /^(print|\(prefers-reduced-motion: reduce\)|\(scripting: none\)|\(pointer: coarse\))$/.test(text),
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
  const block = /@media \(scripting: none\)\s*\{[^@]*?\.site-header\s*\{([^}]*)\}/.exec(headerCss)?.[1] ?? "";
  assert.match(block, /position: static;/);
  assert.match(block, /height: auto;/);
});

test("the phone menu holds links only: Notes moved to the toolbar", () => {
  assert.doesNotMatch(component, /data-menu-notes/);
  assert.doesNotMatch(script, /notesEntry/);
});

test("the phone toolbar is a labelled toolbar of five tools, each named by its visible word", () => {
  const bar = /<nav class="tool-bar" aria-label="Reading tools" data-tool-bar>([\s\S]*?)<\/nav>/.exec(component);
  assert.ok(bar, "SiteHeader.astro renders the toolbar in a navigation landmark");
  // A nav element cannot take the toolbar role, so the row inside it does.
  assert.match(bar[0], /<div class="tool-bar__tools" role="toolbar" aria-orientation="horizontal">/);
  const body = bar[1] ?? "";
  const labels = [...body.matchAll(/<span class="tool-bar__label">([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(labels, ["Contents", "Text", "Theme", "Try it", "Notes"]);
  // Contents is a link that works without a script; every other tool renders hidden until its script shows it, and
  // only the first tool is in the tab order, as a toolbar's roving focus starts.
  assert.match(body, /<a class="tool-bar__tool" href="\/" data-tool-contents>/);
  const buttons = [...body.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
  assert.equal(buttons.length, 4);
  for (const button of buttons) {
    assert.match(button, /\bhidden\b/, button);
    assert.match(button, /tabindex="-1"/, button);
  }
  // A tool whose visible word is not its whole name keeps that word first in its name (WCAG 2.5.3).
  const names = [...body.matchAll(/<(?:a|button)[^>]*\baria-label="([^"]+)"/g)].map((m) => m[1] ?? "");
  assert.ok(names.length >= 2);
  for (const name of names)
    assert.ok(
      labels.some((label) => name.startsWith(label ?? "?")),
      name,
    );
  // The toolbar sits after the header, not inside it: the header's transform would carry a fixed child with it.
  assert.ok(component.indexOf("</header>") < component.indexOf('<nav class="tool-bar"'));
});

test("the toolbar slides with the header, steps aside for a field or the note sheet, and is not drawn without a script or in print", () => {
  assert.match(headerCss, /:root\[data-header-hidden\] \.tool-bar\s*\{\s*transform: translateY\(100%\);/);
  assert.match(headerCss, /\.notes-pop\[data-sheet\]:popover-open/);
  // The compact row keeps its buttons, so it keeps the kind label for screen readers only.
  assert.match(headerCss, /:root\[data-header-compact\] \.site-header__kind\s*\{\s*position: absolute;/);
  // The touch screen's two field rules, the offset and the toolbar's, name the same fields.
  const coarse = headerCss.slice(headerCss.indexOf("@media (pointer: coarse) {"));
  const fields = [...coarse.matchAll(/:root:has\(([\s\S]*?)\)\s*(?:\{|\.tool-bar)/g)].map((m) =>
    m[1]?.replace(/\s+/g, ""),
  );
  assert.equal(fields.length, 2);
  assert.equal(fields[0], fields[1]);
  // A focused field hides the toolbar only on a touch screen, where it likely raised the on-screen keyboard.
  assert.match(headerCss, /@media \(pointer: coarse\) \{\s*:root:has\(\s*:is\(/);
  assert.match(
    headerCss,
    /\(scripting: none\)\s*\{\s*:root\s*\{\s*--toolbar-height: 0px;\s*--toolbar-space: 0px;\s*\}\s*\.tool-bar\s*\{\s*display: none;/,
  );
  assert.match(headerCss, /@media print\s*\{[^@]*\.tool-bar\s*\{\s*display: none;/);
  assert.match(headerCss, /\(prefers-reduced-motion: reduce\)\s*\{[^}]*\.tool-bar\s*\{\s*transition: none;/);
  assert.match(headerCss, /html\s*\{[^}]*scroll-padding-bottom: var\(--toolbar-space\);/);
  assert.match(headerCss, /body\s*\{\s*padding-block-end: var\(--toolbar-space\);/);
  assert.match(read("src/layouts/BaseLayout.astro"), /viewport-fit=cover/);
});

test("the progress measurements follow the page's layout: the body and a details toggle trigger a remeasure", () => {
  assert.match(script, /observer\.observe\(document\.body\)/);
  assert.match(
    script,
    /"toggle",\s*\(event\) => \{\s*if \(event\.target instanceof HTMLDetailsElement\) refresh\(\);\s*\},\s*\{ capture: true \}/,
  );
});

test("the header is 56px on a desktop and 52px on a phone, the phone toolbar 56px, and the page clears both", () => {
  assert.match(headerCss, /:root\s*\{\s*--header-height: 56px;\s*--toolbar-height: 0px;\s*--toolbar-space: 0px;/);
  assert.match(
    headerCss,
    /\(pointer: coarse\)\s*\{\s*:root\s*\{\s*--header-height: 52px;\s*--toolbar-height: 56px;\s*--toolbar-space: calc\(var\(--toolbar-height\) \+ env\(safe-area-inset-bottom, 0px\)\);/,
  );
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
  assert.match(headerCss, /@media print\s*\{[^@]*\.reading-progress,\s*\.tool-bar\s*\{\s*display: none;/);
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

test("a header too narrow for its desktop row gets the phone row's rules, but keeps its tools and gets no toolbar", () => {
  const PHONE_BLOCK = "@media (max-width: 760px), (pointer: coarse) {";
  const COMPACT_BLOCK = ":root[data-header-compact] {";
  const compact = blocksAfter(headerCss, COMPACT_BLOCK);
  assert.equal(compact.length, 2);
  // Each compact block repeats, exactly, the phone block right before it.
  for (let at = headerCss.indexOf(COMPACT_BLOCK), index = 0; at >= 0; at = headerCss.indexOf(COMPACT_BLOCK, at + 1)) {
    const before = headerCss.lastIndexOf(PHONE_BLOCK, at);
    assert.equal(blocksAfter(headerCss.slice(before), PHONE_BLOCK)[0], compact[index], `compact block ${index}`);
    index += 1;
  }
  // The toolbar and the hiding of the header's own tools are phone-only.
  for (const body of compact) assert.doesNotMatch(body, /tool-bar|\.theme-picker|\.reading-button|\.notes-open/);
  assert.match(script, /setAttribute\("data-header-compact", ""\)/);
});
