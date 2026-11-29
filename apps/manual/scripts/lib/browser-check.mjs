// What the book's Playwright checks and the T81a tool-calling runner share: loading Playwright, the allowlisted
// environment a browser runs with, a static server, the nearest installed tool and text selection helpers.
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The built book, `apps/manual/dist/`. */
export const dist = fileURLToPath(new URL("../../dist/", import.meta.url));

/** The only variables a launched browser inherits: no provider key or other secret passes through. */
export const browserEnv = { PATH: process.env.PATH ?? "", HOME: tmpdir(), LANG: "C.UTF-8" };

const require = createRequire(import.meta.url);

/** Whether `error` says only that a module is not installed, as against a module that is there but fails to load. */
const isMissing = (error) => error?.code === "MODULE_NOT_FOUND" || error?.code === "ERR_MODULE_NOT_FOUND";

const NOT_INSTALLED =
  "Playwright is not installed: add playwright or playwright-core to the workspace, install playwright globally, " +
  "or name a playwright-core folder with --playwright <path> or PLAYWRIGHT_CORE";

/**
 * Playwright: `playwright` or `playwright-core` from the workspace, else the package folder `explicit` names, else
 * `playwright` from npm's global folder, where the cloud sessions install it. Throws when none of them loads.
 */
export function loadPlaywright(explicit) {
  for (const name of ["playwright", "playwright-core"]) {
    try {
      return require(name);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  if (explicit !== undefined) {
    try {
      return createRequire(join(explicit, "x.js"))(explicit);
    } catch (error) {
      if (!isMissing(error)) throw error;
      throw new Error(`${NOT_INSTALLED}; ${explicit} holds no Playwright`, { cause: error });
    }
  }
  let global;
  try {
    global = execFileSync("npm", ["root", "-g"], { encoding: "utf8", env: browserEnv }).trim();
  } catch (error) {
    throw new Error(NOT_INSTALLED, { cause: error });
  }
  try {
    return createRequire(join(global, "x.js"))("playwright");
  } catch (error) {
    if (!isMissing(error)) throw error;
    throw new Error(NOT_INSTALLED, { cause: error });
  }
}

/** The nearest `node_modules/.bin/<name>` above this app. */
export function nearestBin(name) {
  for (let dir = fileURLToPath(new URL("../..", import.meta.url)); dir !== dirname(dir); dir = dirname(dir)) {
    const bin = join(dir, "node_modules", ".bin", name);
    if (existsSync(bin)) return bin;
  }
  throw new Error(`${name} is not installed; run pnpm install`);
}

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

/**
 * Serves the folder `root` on a loopback port and resolves with the server and its origin. A folder serves its
 * index.html. A missing path gets the `fallback` file when one is named, or a plain 404. `port` 0 takes a free port,
 * and `noStore` tells the browser to cache nothing.
 */
export async function serveDir(root, { port = 0, fallback, noStore = false } = {}) {
  const server = createServer((request, response) => {
    let path;
    try {
      path = normalize(decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname));
    } catch {
      response.statusCode = 400;
      response.end("bad request");
      return;
    }
    // `root` may end in a separator (dist/ does) or not; either way a path must sit inside it, not beside it.
    const base = root.endsWith(sep) ? root : root + sep;
    const inside = (candidate) => candidate === base.slice(0, -1) || candidate.startsWith(base);
    let file = join(root, path);
    if (inside(file) && existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!inside(file) || !existsSync(file)) {
      if (fallback === undefined) {
        response.statusCode = 404;
        response.end("not found");
        return;
      }
      file = join(root, fallback);
    }
    response.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    if (noStore) response.setHeader("cache-control", "no-store");
    const stream = createReadStream(file);
    stream.on("error", () => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response.removeHeader("content-type");
      response.removeHeader("cache-control");
      response.statusCode = 404;
      response.end("not found");
    });
    stream.pipe(response);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

/** Serves `dist/` on a free loopback port. A missing path gets 404.html. */
export const serveDist = () => serveDir(dist, { fallback: "404.html" });

/**
 * Selects `length` characters, from `from`, inside the first text node long enough in the n-th long paragraph. The
 * selection collapses first, for two frames, as a reader's press collapses it: a selection that Escape gave back opens
 * no popover again until it changes, so making the same one again needs that change.
 */
export async function selectIn(page, paragraphIndex, from, length) {
  return page.evaluate(
    async ([index, start, count]) => {
      if (getSelection().rangeCount > 0 && !getSelection().isCollapsed) {
        getSelection().removeAllRanges();
        // selectionchange comes in a task of its own, and the page reads the selection a frame after it.
        await new Promise((resolve) => setTimeout(resolve, 50));
        for (let i = 0; i < 2; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const paragraph = [...document.querySelectorAll("article p")].filter((p) => p.textContent.trim().length > 200)[
        index
      ];
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      // A node a reader can select: long enough, shown, and not inside a hidden glossary card, code or a link.
      const usable = (text) =>
        text.data.length >= start + count &&
        !text.parentElement.closest("[aria-hidden='true'], [data-pagefind-ignore], code, a") &&
        text.parentElement.getClientRects().length > 0;
      while (node && !usable(node)) node = walker.nextNode();
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + count);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      // The popover clears the selection as it takes focus, so waitForOffer finds the passage here.
      window.__selected = range.cloneRange();
      return range.toString();
    },
    [paragraphIndex, from, length],
  );
}

/**
 * Brings a phone's header and toolbar back when a scroll down slid them away, as a reader does: a 40px scroll up,
 * well past header-state.ts's 8px threshold. It waits for data-header-hidden to leave <html>, not for a fixed time,
 * because the change lands on the next animation frame, which a loaded machine can delay. It then waits out the 0.2s
 * slide.
 */
export async function showBars(page) {
  if (!(await page.evaluate(() => document.documentElement.hasAttribute("data-header-hidden")))) return;
  await page.evaluate(() => window.scrollBy(0, -40));
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-header-hidden"));
  await page.waitForTimeout(300);
}

/**
 * Clicks the button matching `selector` that the reader can see: a header button on a desktop, or on a phone the
 * toolbar's tool at the window's foot (src/components/SiteHeader.astro), which `showBars` first brings back.
 */
export async function clickShown(page, selector) {
  await showBars(page);
  await page.click(`${selector}:visible`);
}

/** Clicks the Notes button the reader can see: the corner one, or on a phone the toolbar's (see clickShown). */
export const clickNotes = (page) => clickShown(page, ":is(.notes-open, [data-tool-notes])");

/** Waits for the popover that a selection in the article offers. */
export async function waitForOffer(page) {
  // A reader selects what they can see, so a selection made off screen by a script is scrolled into view first: the
  // popover hides while its passage is out of the window.
  await page.evaluate(() => {
    const range =
      getSelection().rangeCount > 0 && !getSelection().isCollapsed ? getSelection().getRangeAt(0) : window.__selected;
    const rect = range?.getBoundingClientRect();
    if (rect && (rect.top < 80 || rect.bottom > innerHeight - 80)) scrollBy(0, rect.top - innerHeight / 3);
  });
  return page.waitForSelector(".notes-pop:popover-open");
}

/**
 * Marks the selected text in one press, as a reader does: waits for the popover, picks the colour (and an underline's
 * kind and style when given), types a note when given, then presses Save and waits for the popover to close.
 */
export async function markSelection(page, color, { kind, style, note } = {}) {
  await waitForOffer(page);
  if (kind) await page.click(`.notes-pop [data-pick='kind:${kind}']`);
  if (style) await page.click(`.notes-pop [data-pick='style:${style}']`);
  if (color) await page.click(`.notes-pop [data-pick='color:${color}']`);
  if (note) await page.fill(".notes-pop__field", note);
  await page.click(".notes-pop__act[data-action='save']");
  await page.waitForSelector(".notes-pop:not(:popover-open)", { state: "attached" });
}

/**
 * axe-core's WCAG 2.1 A and AA and best-practice violations, as "rule: target" lines: across the whole document when no
 * `selector` is given, else inside it. axe runs its page-level rules (`bypass`) and the rules on `html` and `head`
 * (`html-has-lang`, `document-title`, `meta-viewport`) only on the whole document, so a check of a page passes none.
 * The script is evaluated through the debugging protocol, so a page's content security policy does not block it.
 */
export async function axeViolations(page, selector) {
  await page.evaluate(`${readFileSync(require.resolve("axe-core/axe.min.js"), "utf8")};0`);
  const violations = await page.evaluate(
    (include) =>
      window.axe.run(include === null ? document : { include: [include] }, {
        runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"],
      }),
    selector ?? null,
  );
  return violations.violations.flatMap((rule) => rule.nodes.map((node) => `${rule.id}: ${node.target.join(" ")}`));
}
