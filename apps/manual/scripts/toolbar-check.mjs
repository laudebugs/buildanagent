// Checks the phone's toolbar at the window's foot (src/components/SiteHeader.astro, styles/header.css) in Chromium
// against the built book, at 360, 390 and 430px wide with a touch screen, in the light and the dark theme. It checks
// that:
//
// - the header's row holds the wordmark in full, with its "manual" label, beside Search and Menu only;
// - the toolbar is a labelled role="toolbar" at the window's foot, above the safe area, and each tool is a target at
//   least 44px square with its one-word label; a chapter with a runnable listing shows five tools, a chapter without one
//   four (no Try it), and a page that is not a chapter three (no Notes); none is ever disabled;
// - the toolbar hides on a scroll down with the header, returns on the first scroll up, and has no transition under
//   reduced motion; the page's last line and a focused link stop above it;
// - Text and Theme open their panels upward from the toolbar's top edge, mark the tool aria-expanded, and close again;
// - the arrow keys, Home and End move focus between the tools, and only one tool is in the tab order;
// - Contents on a chapter opens the "All chapters" list and moves focus to it, and elsewhere goes to the contents page;
// - Notes opens the notes panel, shows the count of saved notes, and gives focus back on Escape;
// - the selection's bottom sheet and a focused text field put the toolbar out of view, and it comes back after them;
// - the playground covers the toolbar on a phone and makes it inert;
// - without JavaScript, in print and on a desktop the toolbar is not drawn and the page keeps no room for it;
// - axe-core finds no violation with the toolbar shown.
//
// It needs Playwright, Chromium and a built book (`pnpm --filter @buildanagent/manual build`), so it is not part of
// `pnpm test`. Chromium's touch emulation is not a real phone: Safari's own toolbar, its on-screen keyboard and the home
// indicator's safe area are not tested. --shots <folder> saves screenshots at 2x, with the file name prefix --prefix.
//
//   node scripts/toolbar-check.mjs [--shots <folder>] [--prefix <name>]   (or: pnpm --filter @buildanagent/manual check:toolbar)
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { browserEnv, loadPlaywright, selectIn, serveDist, waitForOffer } from "./lib/browser-check.mjs";

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const shots = arg("--shots");
const prefix = arg("--prefix") ?? "after";
if (shots) mkdirSync(shots, { recursive: true });

const { chromium } = loadPlaywright();
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const { server, origin } = await serveDist();
const failures = [];
let label = "";
const check = (condition, message) => {
  console.log(`${condition ? "ok" : "NOT OK"} - [${label}] ${message}`);
  if (!condition) failures.push(`[${label}] ${message}`);
};

/** A chapter with runnable listings, and the "Try it" tool. */
const CHAPTER = "/the-model-gateway/";
const BAR = "[data-tool-bar]";
const TOOL = (selector) => `${BAR} ${selector}`;
const settle = (page) => page.waitForTimeout(400);
const phoneOptions = (width, scheme, extra = {}) => ({
  viewport: { width, height: 780 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  colorScheme: scheme,
  serviceWorkers: "block",
  ...extra,
});

async function open(browser, options, url = CHAPTER) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on("pageerror", (error) => check(false, `no page error (${error.message})`));
  await page.goto(`${origin}${url}`, { waitUntil: "networkidle" });
  await settle(page);
  return { context, page };
}

const box = (page, selector) =>
  page.evaluate((s) => {
    const element = document.querySelector(s);
    if (!element || element.getClientRects().length === 0) return null;
    const r = element.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
  }, selector);
const hidden = (page) => page.evaluate(() => document.documentElement.hasAttribute("data-header-hidden"));
const shownTools = (page) =>
  page.evaluate(
    (bar) =>
      [...document.querySelectorAll(`${bar} .tool-bar__tool`)]
        .filter((tool) => tool.getClientRects().length > 0)
        .map((tool) => {
          const r = tool.getBoundingClientRect();
          return {
            word: tool.querySelector(".tool-bar__label")?.textContent.trim(),
            width: r.width,
            height: r.height,
            disabled: tool.hasAttribute("disabled") || tool.getAttribute("aria-disabled") === "true",
            tabIndex: tool.tabIndex,
          };
        }),
    BAR,
  );
/** Whether the toolbar is in view: drawn, visible and not slid below the window. */
const barInView = (page) =>
  page.evaluate((bar) => {
    const element = document.querySelector(bar);
    if (!element || element.getClientRects().length === 0) return false;
    if (getComputedStyle(element).visibility === "hidden") return false;
    return element.getBoundingClientRect().top < innerHeight - 1;
  }, BAR);
const scrollTo = async (page, y) => {
  await page.evaluate((top) => window.scrollTo(0, top), y);
  await settle(page);
};

async function layout(page, width) {
  const row = await page.evaluate(() => {
    const name = document.querySelector(".site-header__wordmark");
    const kind = document.querySelector(".site-header__kind");
    const buttons = [...document.querySelectorAll(".site-header__tools button")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => el.getAttribute("aria-label"));
    return {
      clipped: name.scrollWidth > name.clientWidth,
      kind: kind?.getBoundingClientRect().width ?? 0,
      buttons,
      sideways: document.documentElement.scrollWidth - innerWidth,
    };
  });
  check(!row.clipped && row.kind > 1, `the wordmark shows in full, with its manual label, at ${width}px`);
  check(JSON.stringify(row.buttons) === '["Search","Menu"]', `the row holds only Search and Menu (${row.buttons})`);
  check(row.sideways <= 0, "the page does not scroll sideways");
  check((await box(page, ".notes-open")) === null, "the corner Notes button is not drawn");

  const bar = await page.evaluate((selector) => {
    const element = document.querySelector(selector);
    const r = element.getBoundingClientRect();
    return {
      role: element.querySelector("[role]")?.getAttribute("role"),
      name: element.querySelector("[role]")?.getAttribute("aria-label"),
      landmark: element.localName === "nav" && element.getAttribute("aria-label"),
      top: r.top,
      bottom: r.bottom,
      height: r.height,
      width: r.width,
      variable: getComputedStyle(document.documentElement).getPropertyValue("--toolbar-height").trim(),
      padding: Number.parseFloat(getComputedStyle(document.body).paddingBottom),
      scrollPadding: Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
    };
  }, BAR);
  check(
    bar.role === "toolbar" && bar.name === "Reading tools" && bar.landmark === "Reading tools",
    'the toolbar is a role="toolbar" named Reading tools, inside a navigation landmark of that name',
  );
  check(
    Math.abs(bar.bottom - 780) <= 0.5 && Math.abs(bar.height - 56) <= 0.5 && Math.abs(bar.width - width) <= 0.5,
    `it spans the window's foot, 56px tall (${bar.top}-${bar.bottom}, ${bar.width}px)`,
  );
  check(bar.variable === "56px", `--toolbar-height is 56px (${bar.variable})`);
  check(
    Math.abs(bar.padding - 56) <= 0.5 && Math.abs(bar.scrollPadding - 56) <= 0.5,
    `the page keeps 56px of padding and scroll padding below its content (${bar.padding}, ${bar.scrollPadding})`,
  );
  const tools = await shownTools(page);
  check(
    JSON.stringify(tools.map((tool) => tool.word)) === JSON.stringify(["Contents", "Text", "Theme", "Try it", "Notes"]),
    `a chapter with a runnable listing shows five tools (${tools.map((tool) => tool.word)})`,
  );
  check(
    tools.every((tool) => tool.width >= 44 && tool.height >= 44 && !tool.disabled),
    "each tool is a target at least 44px square, and none is disabled",
  );
  check(tools.filter((tool) => tool.tabIndex === 0).length === 1, "only one tool is in the tab order");
}

async function hiding(page) {
  await scrollTo(page, 0);
  check(await barInView(page), "the toolbar shows at the top of the page");
  await scrollTo(page, 900);
  check((await hidden(page)) && !(await barInView(page)), "a scroll down slides the toolbar away with the header");
  const duration = await page.evaluate((bar) => getComputedStyle(document.querySelector(bar)).transitionDuration, BAR);
  check(duration === "0.2s", `the toolbar slides in 0.2s, as the header does (${duration})`);
  await page.evaluate(() => window.scrollBy(0, -40));
  await settle(page);
  check(!(await hidden(page)) && (await barInView(page)), "the first scroll up brings it back with the header");
  // The page's end: the footer's last line stops above the toolbar.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settle(page);
  await page.evaluate(() => window.scrollBy(0, -40));
  await settle(page);
  const end = await page.evaluate((bar) => {
    const footer = document.querySelector("footer") ?? document.body.lastElementChild;
    return {
      footer: footer.getBoundingClientRect().bottom,
      bar: document.querySelector(bar).getBoundingClientRect().top,
    };
  }, BAR);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settle(page);
  const last = await page.evaluate((bar) => {
    const footer = document.querySelector("footer") ?? document.body.lastElementChild;
    return {
      footer: footer.getBoundingClientRect().bottom,
      bar: document.querySelector(bar).getBoundingClientRect().top,
    };
  }, BAR);
  check(
    last.footer <= last.bar + 0.5 || end.footer <= end.bar + 0.5,
    `at the page's end the footer stops above the toolbar (${last.footer} <= ${last.bar})`,
  );
  await scrollTo(page, 0);
}

async function panels(page, width, scheme) {
  for (const [selector, panelSelector, name] of [
    ["[data-reading-button]", "[data-reading-panel]", "text"],
    ["[data-theme-picker]", "[data-theme-panel]", "theme"],
  ]) {
    await scrollTo(page, 0);
    await page.tap(TOOL(selector));
    await settle(page);
    const state = await page.evaluate(
      ([tool, panel, bar]) => {
        const p = document.querySelector(panel);
        const r = p.getBoundingClientRect();
        const b = document.querySelector(bar).getBoundingClientRect();
        const header = document.querySelector(".site-header").getBoundingClientRect();
        return {
          open: p.matches(":popover-open"),
          expanded: document.querySelector(tool).getAttribute("aria-expanded"),
          bottom: r.bottom,
          top: r.top,
          left: r.left,
          right: r.right,
          barTop: b.top,
          headerBottom: header.bottom,
        };
      },
      [TOOL(selector), panelSelector, BAR],
    );
    check(state.open && state.expanded === "true", `${name}: the tool opens its panel and reports aria-expanded`);
    check(
      Math.abs(state.bottom - state.barTop) <= 1 && state.top >= state.headerBottom - 0.5,
      `${name}: the panel opens upward from the toolbar's top edge (${state.top}-${state.bottom}, bar at ${state.barTop})`,
    );
    check(state.left <= 0.5 && state.right >= width - 0.5, `${name}: the panel spans the window`);
    check(await barInView(page), `${name}: the toolbar stays in view under its panel`);
    if (shots && width === 390) await page.screenshot({ path: join(shots, `${prefix}-toolbar-${scheme}-${name}.png`) });
    await page.keyboard.press("Escape");
    await settle(page);
    check(
      (await page.getAttribute(TOOL(selector), "aria-expanded")) === "false",
      `${name}: Escape closes the panel and the tool reports it`,
    );
  }
}

async function keys(page) {
  await scrollTo(page, 0);
  await page.focus(TOOL("[data-tool-contents]"));
  const order = [];
  for (const key of ["ArrowRight", "ArrowRight", "End", "ArrowRight", "Home", "ArrowLeft"]) {
    await page.keyboard.press(key);
    order.push(await page.evaluate(() => document.activeElement?.querySelector(".tool-bar__label")?.textContent));
  }
  check(
    JSON.stringify(order) === JSON.stringify(["Text", "Theme", "Notes", "Contents", "Contents", "Notes"]),
    `the arrow keys, Home and End move between the tools (${order})`,
  );
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  check(outline !== "none", `the focused tool shows a focus outline (${outline})`);
  await page.evaluate(() => document.activeElement.blur());
}

async function contents(page) {
  await scrollTo(page, 1500);
  await page.evaluate(() => window.scrollBy(0, -40));
  await settle(page);
  await page.tap(TOOL("[data-tool-contents]"));
  await settle(page);
  const state = await page.evaluate(() => {
    const list = document.querySelector(".sidebar__chapters details");
    const r = list.getBoundingClientRect();
    return { open: list.open, focus: list.contains(document.activeElement), top: r.top, url: location.pathname };
  });
  check(
    state.open && state.focus && state.top >= 0 && state.top < 400 && state.url === CHAPTER,
    `Contents on a chapter opens the All chapters list, scrolls to it and focuses it (${JSON.stringify(state)})`,
  );
  await page.evaluate(() => {
    document.querySelector(".sidebar__chapters details").open = false;
  });
}

async function notes(page) {
  await scrollTo(page, 0);
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await selectIn(page, 2, 10, 40);
  await waitForOffer(page);
  // The selection's sheet sits at the window's foot: the toolbar steps out of view while it is open.
  check(
    await page.evaluate(() => document.querySelector(".notes-pop").hasAttribute("data-sheet")),
    "the popover is the sheet",
  );
  check(!(await barInView(page)), "the toolbar is out of view while the selection's sheet is open");
  const tab = await page.evaluate(
    (bar) =>
      [...document.querySelectorAll(`${bar} .tool-bar__tool`)].some((t) =>
        t.checkVisibility?.({ visibilityProperty: true }),
      ),
    BAR,
  );
  check(!tab, "and no tool can take focus meanwhile");
  if (shots) await page.screenshot({ path: join(shots, `${prefix}-toolbar-sheet.png`) });
  await page.click(".notes-pop__act[data-action='save']");
  await settle(page);
  // Opening the sheet scrolled the passage into view, which slid both bars away; the first scroll up brings them back.
  check(
    await page.evaluate((bar) => getComputedStyle(document.querySelector(bar)).visibility === "visible", BAR),
    "the toolbar no longer steps aside once the sheet closes",
  );
  await page.evaluate(() => window.scrollBy(0, -80));
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-header-hidden"));
  await settle(page);
  check(await barInView(page), "and the first scroll up brings it back");
  const count = await page.textContent(TOOL("[data-tool-notes-count]"));
  const name = await page.getAttribute(TOOL("[data-tool-notes]"), "aria-label");
  check(count === "1" && name === "Notes, 1 saved", `the Notes tool counts the saved note (${count}, ${name})`);
  await page.tap(TOOL("[data-tool-notes]"));
  await page.waitForSelector(".notes-dialog[open]");
  check(
    (await page.getAttribute(TOOL("[data-tool-notes]"), "aria-expanded")) === "true",
    "Notes opens the notes panel and reports aria-expanded",
  );
  await page.keyboard.press("Escape");
  await settle(page);
  check(
    (await page.getAttribute(TOOL("[data-tool-notes]"), "aria-expanded")) === "false" &&
      (await page.evaluate(() => document.activeElement?.hasAttribute("data-tool-notes"))),
    "Escape closes the panel and gives focus back to the Notes tool",
  );
  // A text field with focus stands in for the on-screen keyboard: the toolbar steps aside, then comes back.
  await page.tap("[data-search-toggle]");
  await settle(page);
  check(!(await barInView(page)), "a focused text field (the search box) puts the toolbar out of view");
  await page.keyboard.press("Escape");
  await settle(page);
  check(await barInView(page), "the toolbar comes back when the field lets go");
  await page.evaluate(() => localStorage.clear());
}

async function playground(page) {
  await page.tap(TOOL("[data-playground-button]"));
  await page.waitForSelector(".playground:not([hidden])");
  await settle(page);
  const state = await page.evaluate((bar) => {
    const element = document.querySelector(bar);
    const r = element.getBoundingClientRect();
    const covering = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { inert: element.closest("[inert]") !== null, covered: !element.contains(covering) };
  }, BAR);
  check(
    state.inert && state.covered,
    `the open playground covers the toolbar and makes it inert (${JSON.stringify(state)})`,
  );
}

async function otherPages(browser, width) {
  // A chapter without a runnable listing shows four tools, and a page that is not a chapter three.
  const chapters = await (async () => {
    const { context, page } = await open(browser, phoneOptions(width, "light"), "/");
    const hrefs = await page.$$eval(".sidebar__chapters a, main a", (links) => [
      ...new Set(links.map((a) => a.getAttribute("href")).filter((h) => /^\/[a-z-]+\/$/.test(h))),
    ]);
    await context.close();
    return hrefs;
  })();
  let four = null;
  for (const href of chapters) {
    if (["/glossary/", "/sources/", "/search/", "/gallery/"].includes(href)) continue;
    const { context, page } = await open(browser, phoneOptions(width, "light"), href);
    const words = (await shownTools(page)).map((tool) => tool.word);
    await context.close();
    if (!words.includes("Try it")) {
      four = { href, words };
      break;
    }
  }
  check(
    !!four && JSON.stringify(four.words) === JSON.stringify(["Contents", "Text", "Theme", "Notes"]),
    `a chapter with no runnable listing shows four tools, with no Try it (${JSON.stringify(four)})`,
  );
  const { context, page } = await open(browser, phoneOptions(width, "light"), "/glossary/");
  const words = (await shownTools(page)).map((tool) => tool.word);
  check(
    JSON.stringify(words) === JSON.stringify(["Contents", "Text", "Theme"]),
    `the glossary shows three tools, with no Notes (${words})`,
  );
  await Promise.all([page.waitForURL(`${origin}/`), page.tap(TOOL("[data-tool-contents]"))]);
  check(true, "Contents off a chapter goes to the contents page");
  await context.close();
}

async function without(browser) {
  // Without JavaScript the toolbar is not drawn and the page keeps no room for it.
  const plain = await open(browser, phoneOptions(390, "light", { javaScriptEnabled: false }));
  const state = await plain.page.evaluate(
    (bar) => ({
      drawn: document.querySelector(bar).getClientRects().length > 0,
      padding: Number.parseFloat(getComputedStyle(document.body).paddingBottom),
      links: document.querySelector(".site-header__nav").getBoundingClientRect().height > 0,
    }),
    BAR,
  );
  check(
    !state.drawn && state.padding === 0 && state.links,
    `without JavaScript there is no toolbar and the links show (${JSON.stringify(state)})`,
  );
  if (shots) await plain.page.screenshot({ path: join(shots, `${prefix}-toolbar-no-js.png`) });
  await plain.context.close();

  const printed = await open(browser, phoneOptions(390, "light"));
  await printed.page.emulateMedia({ media: "print" });
  check(
    !(await printed.page.evaluate((bar) => document.querySelector(bar).getClientRects().length > 0, BAR)),
    "print does not draw the toolbar",
  );
  await printed.context.close();

  const still = await open(browser, phoneOptions(390, "light", { reducedMotion: "reduce" }));
  const duration = await still.page.evaluate(
    (bar) => getComputedStyle(document.querySelector(bar)).transitionDuration,
    BAR,
  );
  check(duration === "0s", `with reduced motion the toolbar has no transition (${duration})`);
  await scrollTo(still.page, 900);
  check(!(await barInView(still.page)), "with reduced motion it still hides on a scroll down");
  await still.context.close();

  const desk = await open(browser, { viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  const deskState = await desk.page.evaluate(
    (bar) => ({
      drawn: document.querySelector(bar).getClientRects().length > 0,
      padding: Number.parseFloat(getComputedStyle(document.body).paddingBottom),
      aa: document.querySelector(".site-header [data-reading-button]").getClientRects().length > 0,
    }),
    BAR,
  );
  check(
    !deskState.drawn && deskState.padding === 0 && deskState.aa,
    "a desktop draws no toolbar and keeps its own buttons",
  );
  await desk.context.close();

  // The compact range: a window over 760px whose desktop row overflows keeps its compact row and gets no toolbar.
  const compact = await open(browser, { viewport: { width: 800, height: 800 }, serviceWorkers: "block" });
  const compactState = await compact.page.evaluate(
    (bar) => ({
      compact: document.documentElement.hasAttribute("data-header-compact"),
      drawn: document.querySelector(bar).getClientRects().length > 0,
    }),
    BAR,
  );
  check(!compactState.drawn, `an 800px window draws no toolbar (compact row: ${compactState.compact})`);
  await compact.context.close();
}

async function axe(page, name) {
  await page.addScriptTag({ content: axeSource });
  const result = await page.evaluate(() =>
    axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] }),
  );
  const bad = result.violations.map((v) => `${v.id} (${v.nodes.length})`);
  check(bad.length === 0, `${name}: axe-core finds no violation${bad.length ? `: ${bad.join(", ")}` : ""}`);
}

const browser = await chromium.launch({ env: browserEnv });
for (const width of [360, 390, 430]) {
  for (const scheme of ["light", "dark"]) {
    label = `chromium ${width}px ${scheme}`;
    const { context, page } = await open(browser, phoneOptions(width, scheme));
    try {
      if (shots && width === 390) await page.screenshot({ path: join(shots, `${prefix}-toolbar-${scheme}.png`) });
      await layout(page, width);
      await hiding(page);
      await panels(page, width, scheme);
      await keys(page);
      await contents(page);
      if (width === 390) {
        await axe(page, "phone");
        await notes(page);
        await playground(page);
      }
    } catch (error) {
      check(false, `the run stopped: ${error.message.split("\n")[0]}`);
    }
    await context.close();
  }
}
label = "chromium other pages";
try {
  await otherPages(browser, 390);
  await without(browser);
} catch (error) {
  check(false, `the run stopped: ${error.message.split("\n")[0]}`);
}
await browser.close();
server.close();
if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nAll toolbar checks passed.");
