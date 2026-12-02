// Checks the built docs in headless Chrome, where the unit tests cannot look:
//
// - axe-core finds no violation on the home page, a written page and a reference page, in light and dark at 390 and
//   1280 px, and on the home page served from a `next.` host, where the banner shows;
// - every result axe leaves undecided is on an allow-list (scripts/browser/guard.ts);
// - every code block that scrolls has its own name;
// - every page it loads answers 200 with the page asked for, never the 404 page;
// - the "Unreleased docs for main" banner shows on `next.localhost` and stays hidden on 127.0.0.1;
// - the favicon, as the site serves it, reads at 16 px in light and dark;
// - "Copy as Markdown" puts the page's Markdown twin on the browser's clipboard after a real click;
// - every label of every figure is at least 12 px at a 358 px width, Lamina PDF's narrowest check;
// - no page breaks the content security policy that `dist/_headers` sets, code is coloured, and search finds pages.
//
// It needs a build (`pnpm --filter @buildanagent/docs build`) and Chrome, so it stays out of `pnpm test`. Without Chrome
// it skips with its reason, except in CI, where it fails. Set CHROME_PATH to pick a browser.
//
//   pnpm --filter @buildanagent/docs check:browser
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Chrome, chooseChrome, type Page } from "./browser/chrome.js";
import { ALLOWED_INCOMPLETE, loadProblem, sortUndecided, type Undecided } from "./browser/guard.js";
import { serveDist } from "./browser/serve.js";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const NEXT_HOST = "next.localhost";
const RUN_LIMIT_MS = 10 * 60_000;

/**
 * The pages axe reads, each with the heading that proves it loaded: the home page, a written page with a figure and
 * code, and a generated reference page.
 */
const AXE_PAGES = [
  { path: "/", h1: "Build An Agent docs" },
  { path: "/concepts/the-gateway/", h1: "The gateway" },
  { path: "/reference/sdk/buildanagent/sdk/functions/run/", h1: "run" },
] as const;
const [HOME, GATEWAY] = AXE_PAGES;
const SCHEMES = ["light", "dark"] as const;
const WIDTHS = [390, 1280] as const;
/** The narrowest width Lamina PDF checks its figure labels at, and the smallest label it allows there. */
const FIGURE_WIDTH = 358;
const MIN_LABEL_PX = 12;
/** The axe rule sets the book's own checks run (apps/manual/scripts/lib/browser-check.mjs). */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];

type Scheme = (typeof SCHEMES)[number];

const failures: string[] = [];
function check(condition: boolean, message: string): void {
  console.log(`${condition ? "ok" : "NOT OK"} - ${message}`);
  if (!condition) failures.push(message);
}

/** Checks that `found` is empty, and lists what it holds under the failed check. */
function checkNone(found: readonly string[], message: string): void {
  check(found.length === 0, message);
  for (const item of found) console.log(`    ${item}`);
}

/**
 * Loads `url` and throws unless it answered 200 with the page asked for, so a page that moved fails the run instead of
 * letting every check pass on the 404 page.
 */
async function open(page: Page, url: string, expectedH1?: string): Promise<void> {
  const status = await page.goto(url);
  const { title, h1 } = await page.evaluate<{ title: string; h1: string }>(`({
    title: document.title,
    h1: (document.querySelector("h1")?.textContent ?? "").replace(/\\s+/g, " ").trim(),
  })`);
  const problem = loadProblem({ url, status, title, h1 }, expectedH1);
  if (problem !== undefined) throw new Error(problem);
}

/** The built pages that hold a figure, from their HTML, so a new figure is checked without a change here. */
function figurePages(): string[] {
  const pages: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name === "index.html" && readFileSync(path, "utf8").includes('class="docs-figure')) {
        pages.push(`/${relative(DIST, dir).split(sep).join("/")}/`.replace(/^\/\/$/, "/"));
      }
    }
  };
  walk(DIST);
  return pages.sort();
}

/** Sets the colour scheme and the window, as a phone (`mobile`) below 600 px. */
async function emulate(page: Page, scheme: Scheme, width: number): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  await page.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 900,
    deviceScaleFactor: 1,
    mobile: width < 600,
  });
}

/**
 * Watches one page for broken policy and script errors: a CSP violation, an uncaught exception or a console error.
 * The listener goes in before any page script, through the protocol, which the policy does not govern.
 */
async function watchProblems(page: Page): Promise<() => string[]> {
  const problems: string[] = [];
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `addEventListener("securitypolicyviolation", (event) => {
      console.error("CSP violation: " + event.violatedDirective + " blocked " + (event.blockedURI || "inline code"));
    });`,
  });
  page.listen((method, params) => {
    if (method === "Runtime.exceptionThrown") {
      const details = params.exceptionDetails as { text: string; exception?: { description?: string } };
      problems.push(`uncaught: ${details.exception?.description ?? details.text}`);
    }
    if (method === "Runtime.consoleAPICalled" && params.type === "error") {
      const args = params.args as { value?: unknown; description?: string }[];
      problems.push(`console error: ${args.map((arg) => String(arg.value ?? arg.description ?? "")).join(" ")}`);
    }
  });
  return () => problems.splice(0);
}

/**
 * Waits for Expressive Code's script, which gives a code block that scrolls sideways a `tabindex` so a keyboard can
 * scroll it. The script waits for a resize observer, 250 ms and an idle moment first, and axe would read the page
 * before then.
 */
const codeSettled = (page: Page) =>
  page.waitFor<boolean>(
    `Array.from(document.querySelectorAll(".expressive-code pre")).every((pre) =>
      (pre.scrollWidth <= pre.clientWidth || pre.getClientRects().length === 0 || pre.hasAttribute("tabindex")) &&
      (pre.getAttribute("role") === "region") === pre.hasAttribute("aria-label"))`,
    "the code blocks' keyboard scrolling and names",
  );

/**
 * The names of the page's code blocks: a block that is a region must have a name no other block shares, and a block
 * that is not one must have none, because ARIA forbids naming an element with no role. Returns what breaks that.
 */
const codeNameProblems = (page: Page) =>
  page.evaluate<string[]>(`(() => {
    const problems = [];
    const seen = new Set();
    for (const pre of document.querySelectorAll(".expressive-code pre")) {
      const name = pre.getAttribute("aria-label");
      if (pre.getAttribute("role") !== "region") {
        if (name !== null) problems.push("a block with no role is named " + name);
      } else if (!name) problems.push("a region has no name");
      else if (seen.has(name)) problems.push("two regions are named " + name);
      else seen.add(name);
    }
    return problems;
  })()`);

/** All undecided axe results across the run, for the summary at its end. */
const undecidedSeen: Undecided[] = [];

/** Runs axe and returns its violations, and its undecided results marked by whether the allow-list covers them. */
async function runAxe(page: Page, axeSource: string): Promise<{ violations: string[]; undecided: Undecided[] }> {
  await codeSettled(page);
  await page.evaluate(`${axeSource};0`);
  const allowed = JSON.stringify(ALLOWED_INCOMPLETE.map(({ rule, within }) => ({ rule, within })));
  return page.evaluate(`axe.run(document, { runOnly: ${JSON.stringify(AXE_TAGS)}, elementRef: true }).then((result) => ({
    violations: result.violations.flatMap((rule) => rule.nodes.map((node) =>
      rule.id + ": " + node.target.join(" ") + " (" + (node.failureSummary ?? "").split("\\n").slice(1).join(" ").trim() + ")")),
    undecided: result.incomplete.flatMap((rule) => rule.nodes.map((node) => ({
      rule: rule.id,
      target: node.target.join(" "),
      allowed: ${allowed}.some((entry) => entry.rule === rule.id && node.element?.closest(entry.within) != null),
    }))),
  }))`);
}

const bannerShown = (page: Page) =>
  page.evaluate<boolean>(`(() => {
    const banner = document.querySelector("[data-unreleased-banner]");
    return banner !== null && !banner.hidden && banner.getBoundingClientRect().height > 0;
  })()`);

async function checkAxe(page: Page, origin: string, nextOrigin: string, axeSource: string, problems: () => string[]) {
  const runs: { url: string; label: string; h1: string; scheme: Scheme; width: number }[] = [];
  for (const { path, h1 } of AXE_PAGES) {
    for (const scheme of SCHEMES) {
      for (const width of WIDTHS) runs.push({ url: origin + path, label: path, h1, scheme, width });
    }
  }
  // The banner adds its own colours to the page, so axe also reads the home page as a `next.` host shows it.
  for (const scheme of SCHEMES) {
    runs.push({ url: `${nextOrigin}/`, label: `${NEXT_HOST}/`, h1: HOME.h1, scheme, width: 390 });
  }
  for (const { url, label, h1, scheme, width } of runs) {
    const at = `${label} ${scheme} ${width}px`;
    await emulate(page, scheme, width);
    await open(page, url, h1);
    const theme = await page.evaluate<string>("document.documentElement.dataset.theme");
    check(theme === scheme, `${at}: the page follows the system theme (got ${theme})`);
    const { violations, undecided } = await runAxe(page, axeSource);
    checkNone(violations, `${at}: axe finds no violation`);
    undecidedSeen.push(...undecided);
    checkNone(
      sortUndecided(undecided).unexpected.map((result) => `${result.rule}: ${result.target}`),
      `${at}: axe leaves ${undecided.length} results undecided, all on the allow-list`,
    );
    checkNone(await codeNameProblems(page), `${at}: each scrolling code block has its own name, and no other has one`);
    checkNone(problems(), `${at}: no CSP violation, exception or console error`);
  }
}

async function checkBanner(page: Page, origin: string, nextOrigin: string) {
  await emulate(page, "light", 1280);
  await open(page, `${nextOrigin}${GATEWAY.path}`, GATEWAY.h1);
  check(await bannerShown(page), `the banner shows on ${NEXT_HOST}`);
  await open(page, `${origin}${GATEWAY.path}`, GATEWAY.h1);
  check(!(await bannerShown(page)), "the banner stays hidden on 127.0.0.1");
}

/**
 * Draws the favicon the site serves at 16 by 16 on a plain ground in each scheme and reads the pixels back. The image
 * loads on a docs page, so it comes through the page's own policy, and the page's emulated scheme picks the colours
 * the SVG's media query sets. The thresholds come from the Playwright render this check replaced in test/logo.test.ts.
 */
async function checkFavicon(page: Page, origin: string) {
  const drawn: number[][] = [];
  for (const scheme of SCHEMES) {
    await emulate(page, scheme, 1280);
    await open(page, `${origin}/`, HOME.h1);
    const icon = await page.evaluate<string | null>(
      `document.querySelector('link[rel~="icon"]')?.getAttribute("href")`,
    );
    check(icon === "/favicon.svg", `${scheme}: the page names /favicon.svg as its icon (got ${icon})`);
    const ground = scheme === "light" ? "rgb(255,255,255)" : "rgb(0,0,0)";
    const flat = await page.evaluate<number[]>(`(async () => {
      const image = new Image();
      image.src = "/favicon.svg";
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 16;
      canvas.height = 16;
      const draw = canvas.getContext("2d");
      draw.fillStyle = ${JSON.stringify(ground)};
      draw.fillRect(0, 0, 16, 16);
      draw.drawImage(image, 0, 0, 16, 16);
      return Array.from(draw.getImageData(0, 0, 16, 16).data);
    })()`);
    drawn.push(flat);
    const pixels: [number, number, number][] = [];
    for (let i = 0; i < flat.length; i += 4) pixels.push([flat[i] ?? 0, flat[i + 1] ?? 0, flat[i + 2] ?? 0]);
    const luminance = ([r, g, b]: [number, number, number]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const background = luminance(pixels[0] ?? [0, 0, 0]);
    const ink = pixels.filter((pixel) => Math.abs(luminance(pixel) - background) >= 0.5).length;
    check(ink >= 40 && ink <= 160, `${scheme}: the 16 px favicon has 40 to 160 ink pixels (got ${ink})`);
    // At 16 px one pixel is 4 units of the 64-unit viewBox. The frame's inner edge is 9.5 units in, the chevron spans
    // x 18.5 to 36.5 and the caret sits at y 40.5 to 45.5, so pixel (11, 4), the point (46, 18), is at least 1.5 px
    // from every stroke, and the ground shows there.
    const inside = pixels[4 * 16 + 11] ?? [0, 0, 0];
    check(Math.abs(luminance(inside) - background) < 0.1, `${scheme}: the favicon's frame stays open inside`);
    check(
      pixels.some(([r, , b]) => r - b >= 40),
      `${scheme}: the caret keeps its accent colour at 16 px`,
    );
  }
  check(drawn[0]?.join() !== drawn[1]?.join(), "the favicon draws differently in light and dark");
}

/**
 * Clicks "Copy as Markdown" with a real mouse event, so the click carries the user activation the clipboard needs, then
 * reads the clipboard back and compares it with the twin the page names. The clipboard starts with other text, so a
 * stale value cannot pass.
 */
async function checkClipboard(page: Page, origin: string) {
  await emulate(page, "light", 1280);
  await page.send("Browser.grantPermissions", {
    origin,
    permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
  });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await open(page, `${origin}${GATEWAY.path}`, GATEWAY.h1);
  await page.evaluate(`navigator.clipboard.writeText("before the click")`);
  const point = await page.waitFor<{ x: number; y: number }>(
    `(() => {
      const button = document.querySelector(".twin-copy");
      if (button === null || button.hidden) return null;
      button.scrollIntoView({ block: "center" });
      const box = button.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    })()`,
    "the Copy as Markdown button",
  );
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  }
  const status = await page.waitFor<string>(
    `(() => { const text = document.querySelector(".twin-status")?.textContent ?? ""; return text.trim(); })()`,
    "the copy status",
  );
  check(status === "Copied", `the button reports "Copied" (got "${status}")`);
  const { copied, twin } = await page.evaluate<{ copied: string; twin: string }>(`(async () => ({
    copied: await navigator.clipboard.readText(),
    twin: await (await fetch(document.querySelector(".twin-copy").dataset.twin)).text(),
  }))()`);
  check(twin.startsWith("# ") && copied === twin, `the clipboard holds the twin's ${twin.length} characters`);
}

/** Measures every figure label as drawn: the computed font size times the scale from the SVG to the screen. */
async function checkFigureLabels(page: Page, origin: string) {
  const pages = figurePages();
  check(pages.length > 0, `${pages.length} built pages hold a figure`);
  for (const scheme of SCHEMES) {
    await emulate(page, scheme, FIGURE_WIDTH);
    for (const path of pages) {
      await open(page, origin + path);
      const labels = await page.evaluate<{ figure: string; text: string; px: number }[]>(`
        Array.from(document.querySelectorAll(".docs-figure svg.fig text"), (text) => {
          const matrix = text.getScreenCTM();
          const scale = Math.hypot(matrix.a, matrix.b);
          return {
            figure: text.closest("svg").dataset.figure,
            text: text.textContent.trim(),
            px: parseFloat(getComputedStyle(text).fontSize) * scale,
          };
        })`);
      const small = labels.filter((label) => label.px < MIN_LABEL_PX - 0.01);
      const smallest = Math.min(...labels.map((label) => label.px));
      check(
        labels.length > 0 && small.length === 0,
        `${path} ${scheme} ${FIGURE_WIDTH}px: ${labels.length} figure labels, the smallest ${smallest.toFixed(2)} px`,
      );
      for (const label of small) console.log(`    ${label.figure}: "${label.text}" at ${label.px.toFixed(2)} px`);
    }
  }
}

/** The policy's browser checks: code keeps its colours under the policy, and search loads its index and finds pages. */
async function checkCodeAndSearch(page: Page, origin: string, problems: () => string[]) {
  for (const scheme of SCHEMES) {
    await emulate(page, scheme, 1280);
    await open(page, `${origin}${GATEWAY.path}`, GATEWAY.h1);
    const colours = await page.evaluate<number>(`new Set(Array.from(
      document.querySelectorAll(".expressive-code pre code span"), (span) => getComputedStyle(span).color)).size`);
    check(colours >= 3, `${scheme}: code shows ${colours} token colours under the policy`);
    await page.evaluate(`document.querySelector("site-search button[data-open-modal]").click()`);
    await page.waitFor<boolean>(`document.querySelector("site-search input") !== null`, "the search field");
    await page.evaluate(`(() => {
      const input = document.querySelector("site-search input");
      input.value = "approval";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    const results = await page.waitFor<number>(
      `document.querySelectorAll("site-search .pagefind-ui__result").length`,
      "search results",
      20_000,
    );
    check(results > 0, `${scheme}: search for "approval" lists ${results} results`);
    checkNone(problems(), `${scheme}: search runs with no CSP violation, exception or console error`);
  }
}

async function main(): Promise<number> {
  if (!existsSync(join(DIST, "index.html")) || !existsSync(join(DIST, "_headers"))) {
    console.error("No built docs: run pnpm --filter @buildanagent/docs build first.");
    return 1;
  }
  const choice = chooseChrome(process.env);
  if (choice.kind !== "run") {
    console[choice.kind === "fail" ? "error" : "log"](
      `${choice.kind === "fail" ? "FAILED" : "SKIPPED"}: ${choice.reason}`,
    );
    return choice.kind === "fail" ? 1 : 0;
  }
  const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  const { server, port } = await serveDist(DIST);
  const chrome = Chrome.launch(choice.path, [NEXT_HOST]);
  const stop = () => {
    chrome.kill();
    server.close();
  };
  const onSignal = (signal: NodeJS.Signals) => {
    stop();
    process.exit(128 + (signal === "SIGINT" ? 2 : 15));
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  // An error that escapes the checks still ends the process here, and `stop` uses no `await`, so it runs.
  process.once("exit", stop);
  const limit = setTimeout(() => {
    console.error(`FAILED: the checks ran past ${RUN_LIMIT_MS / 60_000} minutes`);
    stop();
    process.exit(1);
  }, RUN_LIMIT_MS);
  try {
    const { product } = (await chrome.send("Browser.getVersion")) as { product: string };
    console.log(`# ${product} at ${choice.path}`);
    const origin = `http://127.0.0.1:${port}`;
    const nextOrigin = `http://${NEXT_HOST}:${port}`;
    const page = await chrome.newPage();
    const problems = await watchProblems(page);
    console.log("# axe, in both themes at 390 and 1280 px");
    await checkAxe(page, origin, nextOrigin, axeSource, problems);
    console.log("# the next. banner");
    await checkBanner(page, origin, nextOrigin);
    console.log("# the favicon at 16 px");
    await checkFavicon(page, origin);
    console.log("# Copy as Markdown and the clipboard");
    await checkClipboard(page, origin);
    console.log(`# figure labels at ${FIGURE_WIDTH} px`);
    await checkFigureLabels(page, origin);
    console.log("# code colours and search under the policy");
    await checkCodeAndSearch(page, origin, problems);
    checkNone(problems(), "no other page logged a CSP violation, exception or console error");
    const { counts } = sortUndecided(undecidedSeen);
    console.log(`# axe left ${undecidedSeen.length} results undecided over all runs, by rule:`);
    for (const [rule, count] of counts) console.log(`#   ${rule}: ${count}`);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    console.error(`NOT OK - ${failures.at(-1)}`);
  } finally {
    clearTimeout(limit);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    stop();
  }
  console.log(failures.length === 0 ? "\nAll browser checks passed." : `\n${failures.length} browser checks failed.`);
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = await main();
