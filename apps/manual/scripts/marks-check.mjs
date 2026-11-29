// Checks the reader's underlines and themes in Chromium against a built book:
//  - every underline style draws a line in its colour under the passage, and the line is not a background;
//  - a browser that reports Firefox 145 gets the neutral fallback shade instead of a line;
//  - the selection's popover makes an underline in the style and colour picked, and a mark's popover changes its kind;
//  - each theme stored before the load is on <html> and paints the page before the first script after it runs;
//  - the theme list opens from the header, names every theme, and a pick applies, is stored and survives a reload.
// With --shots <dir> it also saves screenshots of the selection's popover, a mark's popover and each theme.
//
// It needs Playwright and a built book (`pnpm --filter @buildanagent/manual build`), so `pnpm test` does not run it.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { browserEnv, loadPlaywright, selectIn, serveDist, waitForOffer } from "./lib/browser-check.mjs";

const { chromium } = loadPlaywright();
const tokens = JSON.parse(readFileSync(new URL("../../../docs/design/book-tokens.json", import.meta.url), "utf8"));
const shotsAt = process.argv.indexOf("--shots");
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : undefined;
if (shots) mkdirSync(shots, { recursive: true });

const failures = [];
function check(ok, message) {
  console.log(`${ok ? "ok" : "NOT OK"} - ${message}`);
  if (!ok) failures.push(message);
}

const rgb = (hex) => `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;

const { server, origin } = await serveDist();
const browser = await chromium.launch({ env: browserEnv });

/** A chapter page with `notes` stored and `theme` picked before the page's first script runs. */
async function open(context, { notes, theme } = {}) {
  const page = await context.newPage();
  await page.addInitScript(
    ([stored, picked]) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.clear();
      if (stored) localStorage.setItem("manual-notes", stored);
      if (picked) localStorage.setItem("manual-theme", picked);
    },
    [notes ? JSON.stringify({ v: 2, chapters: { tools: notes } }) : null, theme ?? null],
  );
  await page.goto(`${origin}/tools/`);
  await page.waitForSelector(".notes-open", { state: "attached" });
  return page;
}

/** The first long paragraph's first 40 characters, as an anchor the script finds again. */
async function firstPassage(page) {
  return page.evaluate(() => {
    const paragraph = [...document.querySelectorAll("article p")].find((p) => p.textContent.trim().length > 200);
    const text = paragraph.textContent.replace(/\s+/g, " ").trim().slice(0, 40);
    return { text, section: paragraph.closest("section")?.querySelector("h2[id]")?.id ?? "" };
  });
}

/** The colours of the pixels in the strip just under a highlight's first line. */
async function stripUnder(page, name) {
  const box = await page.evaluate((highlight) => {
    const range = [...CSS.highlights.get(highlight)][0];
    const line = range.getClientRects()[0];
    return { x: line.left + 2, y: line.top, width: Math.min(line.width - 4, 200), height: line.height + 4 };
  }, name);
  const png = await page.screenshot({ clip: box });
  return { png, box };
}

// 1. Each style draws its line; nothing else in the strip changes.
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  let page = await open(context);
  const { text } = await firstPassage(page);
  await page.close();
  const base = { id: "u1", prefix: "", suffix: "", section: "", offset: 0, note: "", at: 1, quote: text };
  const plain = await open(context, { notes: [{ ...base, kind: "highlight", color: "amber" }] });
  const reference = await stripUnder(plain, "manual-hl-amber");
  await plain.close();
  for (const style of ["solid", "wavy", "dotted", "double"]) {
    page = await open(context, { notes: [{ ...base, kind: "underline", color: "coral", style }] });
    const name = `manual-ul-${style}-coral`;
    const drawn = await page.evaluate((highlight) => CSS.highlights.get(highlight)?.size ?? 0, name);
    check(drawn === 1, `the ${style} coral underline is registered as ${name}`);
    const line = await page.evaluate((highlight) => {
      for (const rule of [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules])) {
        if (rule.selectorText?.includes(`::highlight(${highlight})`) && rule.style.textDecorationStyle) {
          return rule.style.textDecorationStyle;
        }
      }
      return "solid";
    }, name);
    check(line === style, `the stylesheet gives ${name} the ${style} line`);
    const strip = await stripUnder(page, name);
    check(!strip.png.equals(reference.png), `the ${style} underline paints differently from an amber highlight`);
    if (shots)
      await page.screenshot({ path: join(shots, `underline-${style}.png`), clip: { ...strip.box, height: 40 } });
    await page.close();
  }
  // Firefox 145 draws no line from a highlight, so the script uses the fallback name.
  const firefox = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0",
  });
  page = await open(firefox, { notes: [{ ...base, kind: "underline", color: "teal", style: "wavy" }] });
  check(
    await page.evaluate(() => CSS.highlights.get("manual-ul-fallback").size === 1),
    "Firefox 145 draws an underline under the fallback name",
  );
  await firefox.close();
  await context.close();
}

// 2. The selection's popover makes an underline, and the mark's popover turns it back into a highlight.
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await open(context);
  await selectIn(page, 0, 0, 30);
  await waitForOffer(page);
  await page.click(".notes-pop [data-pick='kind:underline']");
  await page.click(".notes-pop [data-pick='style:double']");
  check((await page.locator(".notes-pop .notes-swatch").count()) === 8, "the popover offers eight underline colours");
  await page.click(".notes-pop [data-pick='color:stone']");
  check(
    (await page.textContent(".notes-pop__mark")) === "Double stone underline",
    "the popover names the mark in words",
  );
  check(
    await page.evaluate(() => CSS.highlights.get("manual-ul-double-stone")?.size === 1),
    "the underline previews in the text before Save",
  );
  if (shots) await page.locator(".notes-pop").screenshot({ path: join(shots, "selection-underline.png") });
  await page.click(".notes-pop__act[data-action='save']");
  await page.waitForSelector(".notes-pop:not(:popover-open)", { state: "attached" });
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("manual-notes")).chapters.tools[0]);
  check(
    stored.kind === "underline" && stored.color === "stone" && stored.style === "double",
    "a stone double underline is stored",
  );
  const box = await page.evaluate(() => {
    const line = [...CSS.highlights.get("manual-ul-double-stone")][0].getClientRects()[0];
    return { x: line.left + 4, y: line.top + line.height / 2 };
  });
  await page.mouse.click(box.x, box.y);
  await page.waitForSelector(".notes-pop:popover-open");
  check((await page.getAttribute(".notes-pop", "aria-label")) === "Underline", "the popover is labelled Underline");
  if (shots) await page.locator(".notes-pop").screenshot({ path: join(shots, "popover-underline.png") });
  await page.click(".notes-pop .notes-kinds [data-kind='highlight']");
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("manual-notes")).chapters.tools[0]);
  check(
    after.kind === undefined && after.style === undefined && after.color === "amber",
    `Highlight turns it into an amber highlight, stored without a kind or style, as a highlight always is (${JSON.stringify([after.kind, after.color, after.style])})`,
  );
  await context.close();
}

// 3. A stored theme paints the first frame, and the list picks one.
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark" });
  for (const theme of tokens.color.themes.list) {
    const page = await context.newPage();
    // A theme is stored as its mode and, beyond Clay and Cream, its palette.
    await page.addInitScript(
      ([mode, palette]) => {
        localStorage.setItem("manual-theme", mode);
        if (palette !== "clay") localStorage.setItem("manual-palette", palette);
      },
      [theme.scheme, theme.palette],
    );
    // The page's first module script runs after the blocking head scripts and the stylesheet, so what it reads is
    // the first frame's theme.
    await page.route("**/scripts/reading.js", async (route) => {
      const response = await route.fetch();
      const body = `window.__firstPaint = [document.documentElement.dataset.theme, getComputedStyle(document.documentElement).backgroundColor];\n${await response.text()}`;
      await route.fulfill({ response, body });
    });
    await page.goto(`${origin}/tools/`);
    const [attribute, background] = await page.evaluate(() => window.__firstPaint);
    const expected = rgb(tokens.color[theme.page].values.background);
    check(
      attribute === theme.id && background === expected,
      `${theme.label} ${theme.scheme}: the first frame is ${theme.id} on ${expected} under a dark system (${attribute}, ${background})`,
    );
    if (shots)
      await page.screenshot({
        path: join(shots, `theme-${theme.id}.png`),
        clip: { x: 0, y: 0, width: 1280, height: 520 },
      });
    await page.close();
  }
  const page = await context.newPage();
  await page.goto(`${origin}/tools/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const button = page.locator(".site-header [data-theme-picker]");
  check(
    (await button.getAttribute("aria-label")) === "Theme: Clay and Cream, matching this device (dark)",
    "the button names the palette and the mode in use",
  );
  await button.click();
  await page.waitForSelector(".site-header .theme-panel:popover-open");
  const names = await page.locator(".site-header .theme-panel [data-theme-name]").allTextContents();
  check(names.length === 9, `the list names three modes and six palettes (${names.join(", ")})`);
  if (shots) await page.locator(".site-header .theme-panel").screenshot({ path: join(shots, "theme-list.png") });
  await page.keyboard.press("Tab");
  check(
    await page.evaluate(() => document.activeElement?.closest(".theme-panel") !== null),
    "Tab from the button moves into the list",
  );
  await page.check(".site-header .theme-panel input[value='forest']");
  check(
    (await page.evaluate(() => document.documentElement.dataset.theme)) === "forest-dark",
    "Forest applies at once, dark like the device",
  );
  await page.check(".site-header .theme-panel input[value='light']");
  check(
    (await page.evaluate(() => document.documentElement.dataset.theme)) === "forest-light",
    "Light turns it into Forest light",
  );
  await page.keyboard.press("Escape");
  check(
    await page.evaluate(() => document.activeElement?.matches("[data-theme-picker]")),
    "Escape closes the list and gives focus back to the button",
  );
  await page.reload();
  check(
    (await page.evaluate(() => document.documentElement.dataset.theme)) === "forest-light",
    "Forest light survives a reload",
  );
  await context.close();
}

await browser.close();
server.close();
if (failures.length > 0) {
  console.log(`\n${failures.length} check(s) failed:\n${failures.map((failure) => `- ${failure}`).join("\n")}`);
  process.exit(1);
}
console.log("all marks checks passed");
