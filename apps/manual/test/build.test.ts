import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, test } from "vitest";
import { inExcludedFolder } from "../scripts/offline-build.mjs";
import { connectSources, MODEL_HOSTING } from "../src/playground/local-model/hosting.js";
import { builtBook } from "./built.js";

// Reads the pages test/built-book.ts built once for the whole run: the gallery renders every component in both themes
// with its script-only controls hidden, and no page loads anything from another origin. The build reads one fixture
// chapter, written as Chapter 1, through BOOK_FIXTURE_DIR, so the checks below stay fixed while the book's own chapters
// change. The tests only read the folder; the global setup removes it.
const app = fileURLToPath(new URL("..", import.meta.url));
let out = "";

beforeAll(() => {
  out = builtBook();
});

// The book's own files: the playground's runner frame and bundles (book plan BK25) are no pages of the book, and
// test/playground.test.ts and scripts/playground-check.mjs check them.
function files(extension: string): string[] {
  return readdirSync(out, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(extension))
    .filter((path) => !inExcludedFolder(path));
}

function chapter(): string {
  return readFileSync(join(out, "call-workflow-loop", "index.html"), "utf8");
}

function gallery(): string {
  return readFileSync(join(out, "gallery", "index.html"), "utf8");
}

const COMPONENTS = [
  "chapter-head",
  "figure",
  "stepper",
  "listing",
  "annotation-marker",
  "annotations",
  "tabs",
  "tabs__panel",
  "replay",
  "sidenote",
  "glossary-card",
  "glossary-term",
  "citation",
  "search-box",
  "contents",
  "sidebar",
  "prev-next",
  "theme-picker",
  "theme-panel",
];

test("the gallery shows the page line in its three states", () => {
  const html = gallery();
  for (const line of [
    /Listings on this page are verified against mock models; not yet compared with live APIs\./,
    /Listings on this page are verified against mock models; last compared with live APIs on\s*<time datetime="2026-12-01">1 December 2026<\/time>\./,
    /Listings on this page are verified against mock models only\./,
  ]) {
    assert.match(html, line);
  }
});

test("the gallery renders every component once in the light theme and once in the dark", () => {
  const html = gallery();
  assert.match(html, /<section class="gallery__theme layout" data-theme="light"/);
  assert.match(html, /<section class="gallery__theme layout" data-theme="dark"/);
  // The header's theme list holds a dark sample too, so the page is split at the dark section itself.
  const [light = "", dark = ""] = html.split('<section class="gallery__theme layout" data-theme="dark"');
  for (const name of COMPONENTS) {
    const pattern = new RegExp(`class="([^"]* )?${name}( [^"]*)?"`);
    assert.match(light, pattern, `the light half renders .${name}`);
    assert.match(dark, pattern, `the dark half renders .${name}`);
  }
});

test("the gallery stays out of the search index and out of search engines", () => {
  const html = gallery();
  assert.doesNotMatch(html, /data-pagefind-body/);
  assert.match(html, /<meta name="robots" content="noindex">/);
});

test("without JavaScript the gallery shows no dead controls and every step and event", () => {
  const html = gallery();
  for (const tag of html.match(/<[a-z]+[^>]*data-(step-controls|theme-picker)[^>]*>/g) ?? []) {
    assert.match(tag, /\shidden(\s|>|=)/, `${tag} renders hidden until its script runs`);
  }
  assert.equal((html.match(/class="stepper__step"/g) ?? []).length, 6);
  assert.equal((html.match(/class="replay__event"/g) ?? []).length, 10);
  for (const pre of html.match(/<pre class="listing__code"[^>]*>/g) ?? []) {
    assert.match(pre, /tabindex="0"/, "a listing that scrolls can be scrolled from the keyboard");
  }
});

test("every id on the gallery page is unique", () => {
  const ids = [...gallery().matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual(repeated, []);
});

function pages(): { path: string; html: string }[] {
  return files(".html").map((path) => ({ path, html: readFileSync(join(out, path), "utf8") }));
}

test("no page loads a font, script, stylesheet or image from another origin", () => {
  for (const { path, html } of pages()) {
    for (const tag of html.match(/<(link|script|img|source|iframe|video|audio)\b[^>]*>/g) ?? []) {
      assert.doesNotMatch(tag, /\s(src|href|srcset)="(https?:)?\/\//, `${path}: ${tag}`);
    }
  }
});

test("no built stylesheet imports or points at another origin", () => {
  for (const path of files(".css")) {
    assert.doesNotMatch(readFileSync(join(out, path), "utf8"), /@import|url\(\s*["']?(https?:)?\/\//, path);
  }
});

// Inline styles and scripts would need hashes or 'unsafe-inline' in the content security policy.
test("no page inlines a stylesheet", () => {
  for (const { path, html } of pages()) assert.doesNotMatch(html, /<style/, path);
});

test("no page inlines a script", () => {
  for (const { path, html } of pages()) assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/, path);
});

test("no page links to a site page that does not exist", () => {
  const built = new Set(files(".html").map((path) => `/${path.replace(/index\.html$/, "")}`));
  for (const { path, html } of pages()) {
    for (const [, href = ""] of html.matchAll(/<a\b[^>]*\shref="(\/[^"#?]*)/g)) {
      if (href.startsWith("/fonts/") || href.startsWith("/pagefind/")) continue;
      assert.ok(built.has(href), `${path} links to ${href}, which the build does not write`);
    }
  }
});

test("the chapter page and each gallery theme are layout containers, so the columns follow their width", () => {
  assert.match(chapter(), /class="page layout"/);
  assert.equal((gallery().match(/class="gallery__theme layout"/g) ?? []).length, 2);
});

test("a chapter page's sidebar holds two navigation landmarks, its headings before the whole contents", () => {
  const html = chapter();
  assert.match(
    html,
    /<div class="sidebar"><nav class="sidebar__section sidebar__on-page" aria-label="On this page"><h2 class="sidebar__heading label">On this page<\/h2><ol class="sidebar__toc"><li><a href="#/,
  );
  assert.match(
    html,
    /<nav class="sidebar__section sidebar__chapters" aria-label="All chapters"><details><summary>All chapters<\/summary>/,
  );
  // The sidebar comes before the article, so the page's navigation keeps its place in the reading and tab order.
  assert.ok(html.indexOf('class="sidebar"') < html.indexOf('class="article"'));
});

test("the built stylesheet carries the generated tokens and the self-hosted font faces", () => {
  const css = files(".css")
    .map((path) => readFileSync(join(out, path), "utf8"))
    .join("\n");
  assert.match(css, /--panel-background:\s*#f3eadb/);
  assert.match(css, /--panel-background:\s*#17110d/);
  for (const family of ["Instrument Serif", "Literata", "Manual Code"]) {
    assert.match(css, new RegExp(`font-family:\\s*"?${family}"?`), `the CSS declares ${family}`);
  }
});

test("a chapter page shows its number from the outline and its numbered source list", () => {
  const html = chapter();
  assert.match(html, /<p class="chapter-head__label label">Chapter 1<\/p>/);
  assert.match(
    html,
    /<span class="number figure__number label">Figure 1\.1<\/span> A call, a workflow and a loop differ in who decides/,
  );
  assert.match(html, /\[<a href="\/sources\/#anthropic-building-effective-agents"[^>]*class="cite">1<\/a>\]/);
  assert.match(
    html,
    /<section class="chapter-sources"[^>]*><h2 id="sources">Sources<\/h2><ol><li><a href="\/sources\/#anthropic-building-effective-agents">Building effective agents<\/a>, Anthropic<\/li><li><a href="\/sources\/#wang-voyager">Voyager: An Open-Ended Embodied Agent with Large Language Models<\/a>, Guanzhi Wang et al\. \(arXiv:2305\.16291\)<\/li><\/ol><\/section>/,
  );
});

test("a chapter's first [[paper:id]] links the name and shows its blurb, and a later one links the name alone", () => {
  const html = chapter();
  assert.match(
    html,
    /<a href="\/sources\/#wang-voyager" title="Voyager: [^"]*" class="paper-ref" id="paper-wang-voyager">Voyager<\/a><span class="paper-ref__blurb"> \(a May 2023 arXiv paper by Wang et al\. [^)]*\)<\/span> kept each skill/,
  );
  assert.match(html, /and <a href="\/sources\/#wang-voyager" title="[^"]*" class="paper-ref">Voyager<\/a> reused them/);
});

test("the sources page shows a paper's blurb and links each chapter that cites it to its first mention there", () => {
  const html = readFileSync(join(out, "sources", "index.html"), "utf8");
  const entry = html.match(/<li id="wang-voyager">[\s\S]*?<\/li><\/ul><\/div>/)?.[0] ?? "";
  assert.match(
    entry,
    /<p class="paper-blurb"[^>]*><strong>Voyager<\/strong>: a May 2023 arXiv paper by Wang et al\. [^<]*GPT-4\.\s*<\/p>/,
  );
  assert.match(
    entry,
    /<span class="cited-in__label"[^>]*>Cited in<\/span>[\s\S]*<a class="cited-in__link" href="\/call-workflow-loop\/#paper-wang-voyager"[^>]*>\s*Chapter 1, [^<]+<\/a>/,
  );
  // A source no fixture chapter names has no "Cited in".
  const other = html.match(/<li id="anthropic-building-effective-agents">[\s\S]*?<\/li>/)?.[0] ?? "";
  assert.doesNotMatch(other, /cited-in/);
});

test("a chapter page shows a listing cut from a verify/ example, with the pin its harness's package.json holds", () => {
  const html = chapter();
  const manifest = JSON.parse(readFileSync(join(app, "../../verify/vercel-ai-sdk/package.json"), "utf8"));
  assert.match(html, /<a href="\/call-workflow-loop\/#lst-one-call" class="xref">Listing 1\.1<\/a> makes one call/);
  assert.match(
    html,
    /<span class="listing__number number">Listing 1\.1<\/span><span class="listing__title">One model call/,
  );
  assert.ok(html.includes('<span class="listing__path">verify/vercel-ai-sdk/examples/01-generate-text.ts</span>'));
  assert.ok(html.includes(`<span class="listing__pin">ai@${manifest.dependencies.ai}</span>`));
  // The live run compares none of this chapter's files, so each listing and the page say only mock models verify them.
  assert.ok(html.includes('<span class="listing__verified">Verified against mock models only</span>'));
  assert.match(
    html,
    /<p class="listing-verification"[^>]*>\s*Listings on this page are verified against mock models only\.\s*<\/p>/,
  );
  assert.doesNotMatch(html, /compared with live APIs/);
  assert.match(
    html,
    /<span class="line__number" aria-hidden="true">9<\/span><span class="tok-keyword">const<\/span> <span class="tok-punctuation">\{<\/span> model<span class="tok-punctuation">,<\/span> requests <span class="tok-punctuation">\}<\/span>/,
  );
});

test("a chapter page builds with inline code that its listings and their packages' .d.ts files hold", () => {
  const html = chapter();
  // `generateText` and `result.finishReason` are in the listed region, and `stopWhen` and `Agent` in the tabs'
  // regions; only the .d.ts of ai, which the listed file imports, exports `streamText`.
  assert.match(html, /makes one call with <code>generateText<\/code>, and <code>result\.finishReason<\/code> says/);
  assert.match(html, /<code>streamText<\/code> streams the answer instead/);
  assert.match(html, /where <code>stopWhen<\/code> and <code>Agent<\/code> set who decides/);
});

test("a chapter page shows SDK tabs and a replay that read in full without JavaScript, and loads their script", () => {
  const html = chapter();
  const tabs = html.slice(html.indexOf('<div class="tabs" data-label="SDK">'));
  assert.deepEqual(
    [...tabs.matchAll(/<h2 class="tabs__heading"[^>]*>([^<]+)<\/h2>/g)].map((m) => m[1]),
    ["AI SDK", "OpenAI Agents SDK"],
  );
  assert.ok(tabs.includes('<span class="listing__path">verify/openai-agents-sdk/examples/02-function-tool.ts</span>'));
  const transcript = JSON.parse(
    readFileSync(join(app, "../../verify/vercel-ai-sdk/results/transcripts/01-generate-text.json"), "utf8"),
  );
  const replay = html.slice(
    html.indexOf('id="lst-one-call-replay"'),
    html.indexOf("</section>", html.indexOf('id="lst-one-call-replay"')),
  );
  assert.ok(
    replay.includes(
      ["verify/", "vercel-ai-sdk/", "results/", "transcripts/", "01-generate-text.json"]
        .map((part) => `<span class="replay__segment">${part}</span>`)
        .join(""),
    ),
    "the transcript's path wraps only between its names",
  );
  assert.match(
    replay,
    /<div class="replay__scroll" tabindex="0" role="group" aria-label="Events of Recorded run of Listing 1\.1" data-step-scroll(?:="")?>/,
  );
  const checks = transcript.events.filter((event: { kind: string }) => event.kind === "check").length;
  assert.equal((replay.match(/data-kind="check"/g) ?? []).length, checks, "every check of the run is listed");
  assert.match(replay, /data-step-controls[^>]* hidden/);
  assert.match(html, /<script type="module" src="\/_astro\/[^"]+\.js"><\/script>/, "the page loads its script by URL");
});

test('a box marked top has a level-2 title, listed in the page\'s "On this page"', () => {
  const html = chapter();
  assert.match(
    html,
    /<aside class="box" aria-labelledby="where-steps-go"><h2 class="box__heading" id="where-steps-go">/,
  );
  const toc = html.slice(
    html.indexOf('<ol class="sidebar__toc">'),
    html.indexOf("</ol>", html.indexOf("sidebar__toc")),
  );
  assert.match(
    toc,
    /<a href="#how-the-loop-stops">How the loop stops<\/a><\/li><li><a href="#where-steps-go">Where each step goes<\/a>/,
  );
});

test("the contents list every chapter in the outline, linking only the written ones", () => {
  const html = readFileSync(join(out, "index.html"), "utf8");
  assert.equal((html.match(/class="contents__chapter"/g) ?? []).length, 19);
  assert.match(html, /<a href="\/call-workflow-loop\/">Use the least autonomy that works/);
  assert.match(html, /<span class="contents__planned">Tools: schemas/);
});

test("the contents page holds the resume link hidden, with no address, inside a paragraph that keeps its height", () => {
  const html = readFileSync(join(out, "index.html"), "utf8");
  const slot = html.match(/<p class="resume" data-resume>[\s\S]*?<\/p>/)?.[0] ?? "";
  assert.ok(slot, "the contents page has the resume paragraph");
  const link = slot.match(/<a\b[^>]*>/)?.[0] ?? "";
  assert.match(link, /class="resume__link"/);
  assert.match(link, /data-resume-link/);
  assert.match(link, /\shidden(\s|>|=)/, "the link stays hidden until the script finds a place");
  assert.doesNotMatch(link, /\shref=/, "a hidden link has no address until the script sets one");
  assert.match(slot, /<span class="resume__action label">Resume reading <span data-resume-chapter><\/span><\/span>/);
  assert.match(slot, /<span class="resume__where" data-resume-where><\/span>/);
  assert.ok(html.indexOf("data-resume") < html.indexOf('class="contents"'), "the link sits above the contents");
  const css = files(".css")
    .map((path) => readFileSync(join(out, path), "utf8"))
    .join("\n");
  assert.match(css, /\.resume\{min-height:calc\(/, "the paragraph reserves the link's height");
});

test("a chapter page names its slug for the reading script, and every page loads that script as a same-origin module", () => {
  assert.match(chapter(), /<article class="article" data-pagefind-body data-reading-chapter="call-workflow-loop">/);
  for (const { path, html } of pages()) {
    assert.match(html, /<script type="module" src="\/scripts\/reading\.js"><\/script>/, path);
  }
  assert.ok(existsSync(join(out, "scripts", "reading.js")));
});

test("every page loads the reading-settings script blocking in <head>, before its stylesheet and any font preload", () => {
  for (const { path, html } of pages()) {
    const head = html.slice(0, html.indexOf("</head>"));
    const tag = head.indexOf('<script src="/scripts/reading-settings.js"></script>');
    assert.ok(tag > 0, `${path}: a classic script, with no type, async or defer, in <head>`);
    const stylesheet = head.indexOf('rel="stylesheet"');
    assert.ok(stylesheet < 0 || tag < stylesheet, `${path}: before the stylesheet`);
    assert.doesNotMatch(head, /rel="preload"[^>]*as="font"/, `${path}: the script preloads the chosen pairing's fonts`);
  }
  assert.ok(existsSync(join(out, "scripts", "reading-settings.js")));
});

test("only a chapter page loads the notes script, as a same-origin module, and no built page holds its interface", () => {
  const tag = /<script type="module" src="\/scripts\/notes\.js"><\/script>/;
  assert.match(chapter(), tag);
  for (const { path, html } of pages()) {
    if (!html.includes("data-reading-chapter=")) assert.doesNotMatch(html, tag, path);
    assert.doesNotMatch(html, /notes-(pop|open|dialog)|data-notes-ui/, `${path}: only the script adds the notes UI`);
  }
  assert.ok(existsSync(join(out, "scripts", "notes.js")));
});

test("the site header links to the glossary and the sources, and both pages exist", () => {
  const html = readFileSync(join(out, "index.html"), "utf8");
  assert.match(html, /<a href="\/glossary\/">Glossary<\/a>/);
  assert.match(html, /<a href="\/sources\/">Sources<\/a>/);
  assert.match(readFileSync(join(out, "glossary", "index.html"), "utf8"), /<dt id="agent-loop">/);
  assert.match(
    readFileSync(join(out, "sources", "index.html"), "utf8"),
    /<li id="anthropic-building-effective-agents">/,
  );
});

test("a chapter inlines its generated figure on a scrolling panel, named for screen readers, with no font or style", () => {
  const html = chapter();
  assert.match(
    html,
    /<figure id="fig-who-decides"[^>]*><div class="panel figure__panel"><div class="figure__stage figure__stage--scroll panel--grid" tabindex="0" role="group" aria-labelledby="fig-who-decides--caption"><svg [^>]*data-figure="who-decides" role="img" aria-label="Three columns of boxes/,
  );
  assert.match(html, /<p class="figure__scroll-hint">Scroll sideways to see the whole figure →<\/p>/);
  assert.match(html, /<figcaption class="figure__caption" id="fig-who-decides--caption">/);
  assert.match(html, /<g id="who-decides--loop">/);
  for (const { path, html: page } of pages()) assert.doesNotMatch(page, /data:font|<!-- Generated by/, path);
});

// The analogy figure's colours come only from fig-* classes and its note from .figure__breaks, both over tokens that
// tokens.css defines for each theme, so a page that shows it in one theme shows it in the other.
test("a chapter shows an analogy illustration with its caption link and break note, styled in both themes", () => {
  const html = chapter();
  assert.match(html, /<figure id="fig-ticket-rail" class="numbered figure"[^>]*data-analogy="kitchen-ticket-rail">/);
  assert.match(html, /data-figure="ticket-rail" role="img" aria-label="Three order tickets hang from a rail\./);
  assert.match(
    html,
    / \(<a href="#fig-ticket-rail--breaks" class="figure__breaks-link">where the analogy breaks<\/a>\)/,
  );
  assert.match(
    html,
    /<p id="fig-ticket-rail--breaks" class="figure__breaks"><span class="label">Where it breaks<\/span> A cook/,
  );
  const css = files(".css")
    .map((path) => readFileSync(join(out, path), "utf8"))
    .join("\n");
  assert.match(css, /\.figure__breaks\{[^}]*color:var\(--color-text-soft\)/);
  assert.match(css, /\.fig-paper\{[^}]*fill:var\(--panel-background\)/);
  assert.match(css, /\[data-theme=dark\]\{[^}]*--color-text-soft:#d9c9b6[^}]*--panel-background:#17110d/);
});

test("the gallery shows the generated figure once per theme, each copy with its own ids", () => {
  const html = gallery();
  assert.match(html, /<g id="light-who-decides--loop">/);
  assert.match(html, /<g id="dark-who-decides--loop">/);
  assert.match(html, /tabindex="0" role="group" aria-labelledby="light-figure-generated-caption"/);
});

// Isometric figures (BK11): an HTML fragment inlined with no iframe, complete without JavaScript, and its motion in an
// external module. The content security policy tests below also cover their markup.

test("a chapter inlines each isometric figure whole, with its alt text, caption and stage, and no iframe", () => {
  const html = chapter();
  assert.doesNotMatch(html, /<iframe/);
  for (const [id, number, alt] of [
    ["tally-counter", "1.3", "A hand tally counter on a small bench"],
    ["loop-bench", "1.4", "An isometric bench with three stations"],
  ] as const) {
    assert.match(
      html,
      new RegExp(
        `<figure id="fig-${id}"[^>]*><div class="panel figure__panel"><div class="figure__stage figure__stage--scroll panel--grid" tabindex="0" role="group" aria-labelledby="fig-${id}--caption"><p class="visually-hidden">${alt}`,
      ),
    );
    assert.match(html, new RegExp(`<div class="iso-figure" data-figure="${id}"><div class="iso-plate">`));
    assert.match(html, new RegExp(`data-corner="fig">Figure ${number.replace(".", "\\.")}</span>`));
    assert.match(html, new RegExp(`<figcaption class="figure__caption" id="fig-${id}--caption">`));
  }
  // The first paint already shows the first step: its part lit and its readout written.
  assert.match(html, /data-corner="readout" data-readout="">step 1 of 3 · context<\/span>/);
  assert.match(html, /data-iso-step="0" data-iso-readout="step 1 of 3 · context"><g class="iso-solid" data-lit="">/);
  // The controls exist only once the external module builds them, so no dead button shows without JavaScript.
  assert.doesNotMatch(html, /iso-figure__controls/);
  for (const card of html.match(/<div class="iso-figure"[\s\S]*?<\/figure>/g) ?? [])
    assert.doesNotMatch(card, /<button/);
});

test("the gallery shows the isometric sample once per theme, each copy's ids prefixed", () => {
  const html = gallery();
  for (const theme of ["light", "dark"]) {
    assert.match(html, new RegExp(`<g data-part="context\\.lamp" id="${theme}-loop-bench--lamp-context"`));
    assert.match(html, new RegExp(`<g data-part="tool\\.lamp" id="${theme}-loop-bench--lamp-tool"`));
  }
});

test("every id on a chapter page is unique, the isometric figures' included", () => {
  const ids = [...chapter().matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(ids.includes("loop-bench--lamp-model"), "the sample centerpiece's lamps carry ids");
  assert.deepEqual(
    ids.filter((id, index) => ids.indexOf(id) !== index),
    [],
  );
});

test("the isometric figures' motion ships as an external module, and their colours as the anatomy stylesheet", () => {
  const scripts = files(".js").map((path) => readFileSync(join(out, path), "utf8"));
  assert.ok(scripts.some((text) => text.includes("data-iso-step") && text.includes("prefers-reduced-motion")));
  const css = files(".css")
    .map((path) => readFileSync(join(out, path), "utf8"))
    .join("\n");
  assert.match(css, /--anatomy-paper:var\(--panel-background\)/);
  assert.match(css, /\.iso-fill\{fill:var\(--anatomy-paper\)/);
});

// The content security policy in public/_headers, as the deploy serves it from main. Each directive's sources, by
// directive name.
function policy(): Map<string, string[]> {
  const headers = readFileSync(join(app, "public", "_headers"), "utf8");
  const line = headers.split("\n").find((text) => text.trim().startsWith("Content-Security-Policy:")) ?? "";
  const directives = line.slice(line.indexOf(":") + 1).split(";");
  return new Map(
    directives
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name = "", ...sources]) => [name, sources]),
  );
}

test("the built site carries main's _headers and a 404 page for not_found_handling", () => {
  assert.equal(readFileSync(join(out, "_headers"), "utf8"), readFileSync(join(app, "public", "_headers"), "utf8"));
  assert.match(readFileSync(join(out, "404.html"), "utf8"), /<h1 class="chapter-head__title">Page not found<\/h1>/);
  assert.match(readFileSync(join(out, "404.html"), "utf8"), /<meta name="robots" content="noindex">/);
});

test("every response asks for HTTPS for a year, subdomains included, without joining the preload list", () => {
  const headers = readFileSync(join(app, "public", "_headers"), "utf8");
  const all = headers.slice(headers.indexOf("\n/*\n"), headers.indexOf("\n/_astro/*"));
  assert.match(all, /^ {2}Strict-Transport-Security: max-age=31536000; includeSubDomains$/m);
  const rules = headers
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .join("\n");
  assert.doesNotMatch(rules, /preload/);
  for (const name of ["X-Content-Type-Options: nosniff", "Referrer-Policy: strict-origin-when-cross-origin"]) {
    assert.ok(all.includes(`  ${name}\n`), name);
  }
});

test("the theme picker opens a mode switch and every palette, each named and shown in its light and dark colours", () => {
  const html = gallery();
  const button =
    html.match(/<button[^>]*data-theme-picker[^>]*popovertarget="light-theme"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.match(button, /aria-label="Theme"/, "theme.js names the theme in use; the markup starts with the plain name");
  assert.match(button, /popovertarget="light-theme"/);
  assert.equal((button.match(/aria-hidden="true"/g) ?? []).length, 1, "its icon is hidden from screen readers");
  assert.doesNotMatch(button, />\s*Theme\s*</, "the button holds no visible text");
  const panel = html.match(/<div class="theme-panel" id="light-theme"[\s\S]*?<\/div>\s*(?=<\/div>)/)?.[0] ?? "";
  assert.match(panel, /popover="auto"/);
  assert.match(panel, /<legend class="theme-panel__title">Palette<\/legend>/);
  assert.match(panel, /<legend class="theme-panel__title">Mode<\/legend>/);
  const modes = [...panel.matchAll(/name="light-theme-mode" value="([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(modes, ["light", "dark", "device"]);
  const options = [...panel.matchAll(/name="light-theme-palette" value="([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(options, ["clay", "plum", "amethyst", "ocean", "forest", "contrast"]);
  const names = [...panel.matchAll(/<span data-theme-name>([^<]+)<\/span>/g)].map((match) => match[1]?.trim());
  assert.deepEqual(names, [
    "Light",
    "Dark",
    "Match this device",
    "Clay and Cream",
    "Plum",
    "Amethyst",
    "Ocean",
    "Forest",
    "High contrast",
  ]);
  for (const palette of ["plum", "amethyst", "ocean", "forest", "contrast"]) {
    for (const scheme of ["light", "dark"]) {
      assert.match(
        panel,
        new RegExp(`<span data-theme="${palette}-${scheme}">Aa</span>`),
        `${palette} shows its ${scheme} sample`,
      );
    }
  }
  const css = files(".css")
    .map((path) => readFileSync(join(out, path), "utf8"))
    .join("");
  assert.match(css, /:root\[data-theme=forest-dark\],\[data-theme=forest-dark\]\{color-scheme:dark;/);
  assert.match(css, /:root\[data-theme=forest-light\],\[data-theme=forest-light\]\{color-scheme:light;/);
});

test("every page ends with a footer whose links to the repository and the author's profiles open in a new window", () => {
  const links = [
    "https://github.com/laudebugs/buildanagent",
    "https://x.com/laudebugs",
    "https://github.com/laudebugs",
  ];
  for (const { path, html } of pages()) {
    const footer = html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)?.[0] ?? "";
    assert.ok(
      html.indexOf("</main>") < html.indexOf(footer) && footer !== "",
      `${path}: no footer after the main text`,
    );
    for (const href of links)
      assert.ok(footer.includes(`href="${href}"`), `${path}: the footer does not link to ${href}`);
    const anchors = footer.match(/<a\b[^>]*>/g) ?? [];
    assert.equal(anchors.length, links.length, `${path}: the footer holds ${anchors.length} links`);
    assert.equal(
      footer.match(/\(opens in a new window\)/g)?.length,
      links.length,
      `${path}: a footer link lacks the screen-reader hint`,
    );
    for (const anchor of anchors) {
      assert.match(anchor, /target="_blank"/, `${path}: ${anchor} does not open a new window`);
      assert.match(anchor, /rel="noopener noreferrer"/, `${path}: ${anchor} lacks rel="noopener noreferrer"`);
    }
  }
});

test("the content security policy allows the book's own origin and the local model's hosts, with no inline code", () => {
  const csp = policy();
  assert.deepEqual(csp.get("default-src"), ["'none'"]);
  assert.deepEqual(csp.get("script-src"), ["'self'", "'wasm-unsafe-eval'"]);
  // Pagefind's stylesheet draws its search icon as a data: SVG.
  assert.deepEqual(csp.get("img-src"), ["'self'", "data:"]);
  for (const name of ["style-src", "font-src", "worker-src", "manifest-src", "form-action"]) {
    assert.deepEqual(csp.get(name), ["'self'"], name);
  }
  // The playground's local model fetches its weights and library from these hosts (test/playground.test.ts).
  assert.deepEqual(csp.get("connect-src"), ["'self'", ...connectSources(MODEL_HOSTING)]);
  assert.deepEqual(csp.get("base-uri"), ["'none'"]);
  assert.deepEqual(csp.get("frame-ancestors"), ["'none'"]);
  for (const [name, sources] of csp) {
    for (const source of sources) {
      assert.doesNotMatch(source, /^'(unsafe-inline|unsafe-eval|unsafe-hashes|strict-dynamic)'$|^'(sha|nonce)/, source);
      // A scheme or host would let another origin in. The exceptions are img-src's data: and connect-src's model hosts,
      // which the assertion above pins exactly.
      const allowed = (name === "img-src" && source === "data:") || (name === "connect-src" && source !== "'self'");
      if (!allowed) assert.doesNotMatch(source, /:/, `${name} ${source}`);
    }
  }
});

// What a browser would block under that policy: an inline style attribute or event handler, a javascript: URL, an
// object or frame, or a form that posts elsewhere. The inline <script> and <style> rules are the tests above.
test("no built page holds markup the content security policy would block", () => {
  for (const { path, html } of pages()) {
    assert.doesNotMatch(html, /<[a-z][^>]*\sstyle=/i, `${path}: an inline style attribute`);
    assert.doesNotMatch(html, /<[a-z][^>]*\son[a-z]+=/i, `${path}: an inline event handler`);
    assert.doesNotMatch(html, /\s(href|src|action|formaction)="\s*javascript:/i, `${path}: a javascript: URL`);
    assert.doesNotMatch(html, /<(object|embed|iframe|frame|base)\b/i, `${path}: an element the policy blocks`);
    for (const [, action = ""] of html.matchAll(/<form\b[^>]*\saction="([^"]*)"/g)) {
      assert.match(action, /^\/[^/]/, `${path}: a form posts to ${action}`);
    }
  }
});

// Pagefind writes its files after astro build, so this build has none; the policy's worker-src and 'wasm-unsafe-eval'
// are for its pagefind-worker.js and its WebAssembly index.
test("every script the pages load is a same-origin file", () => {
  for (const { path, html } of pages()) {
    for (const [, src = ""] of html.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)) {
      assert.match(src, /^\/[^/]/, `${path}: ${src}`);
      if (src.startsWith("/pagefind/")) continue;
      assert.ok(existsSync(join(out, src)), `${path} loads ${src}, which the build does not write`);
    }
  }
});

// The manual shows the same tab icon as the landing page, so the file must stay a byte-for-byte copy of the site's.
// The policy's img-src 'self' covers it, because the page and the icon share an origin.
test("every built page links the favicon, and the build ships the site's file unchanged", () => {
  const site = readFileSync(fileURLToPath(new URL("../../site/public/favicon.svg", import.meta.url)));
  assert.ok(existsSync(join(app, "public", "favicon.svg")), "public/favicon.svg is missing");
  assert.ok(
    readFileSync(join(app, "public", "favicon.svg")).equals(site),
    "public/favicon.svg differs from the site's",
  );
  assert.ok(readFileSync(join(out, "favicon.svg")).equals(site), "the build's favicon.svg differs from the site's");
  for (const { path, html } of pages()) {
    assert.match(html, /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml"\s*\/?>/, `${path}: no icon link`);
  }
});
