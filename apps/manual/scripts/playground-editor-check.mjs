// Drives the playground's editor on a built chapter in Chromium (book plan BK25, T80b). It serves the built book with
// public/_headers' rules, opens Chapter 3's tool listing in the playground and checks, in the light theme and the dark:
// - a page that never opens the playground downloads none of the editor, TypeScript or esbuild (the network log);
// - opening it loads the editor and TypeScript, and still not esbuild, which waits for the first run of an edit;
// - the listing's lines are editable with the book's line numbers, the rest of the file is folded and read-only, and a
//   keystroke there changes nothing;
// - keywords, strings, comments and identifiers have four distinct colours, the book's own token colours;
// - a type error shows a squiggle and a row in the problems strip, and fixing it clears both;
// - a known name opens a completion list that the arrow keys move through and Enter inserts from;
// - hovering a symbol shows its type, and the cursor on an error shows its message;
// - an edit relabels Run, and the line beside it names esbuild and its size; Run downloads it, with progress, compiles
//   the edit and runs it, and an edit to the tool's name changes the result;
// - an import the playground does not have shows as a compile error in the strip, not the console;
// - Reset brings back the book's text, and Tab leaves the editor;
// - a focused editor's ring is exactly 2 CSS px of the accent on every edge, in every palette of themes.css, at device
//   pixel ratios 1 and 2.
//
// Build the book first (`pnpm --filter @buildanagent/manual build`), then: `pnpm --filter @buildanagent/manual
// check:playground-editor`. It needs Chromium through Playwright, as the other check:* scripts do.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { browserEnv, dist, loadPlaywright } from "./lib/browser-check.mjs";
import { serveBook } from "./lib/offline-site.mjs";

const CHAPTER = "/tools/";
const EDITOR_FILES =
  /\/_astro\/(editor|ts-worker|compile-worker)[.-]|\/playground\/.*\/(types|runtime)\.[A-Z0-9]+\.json$|\.wasm$/;

/** The editor's document text, read through CodeMirror's own view, which lives in a shadow root. */
const docText = (page) =>
  page.evaluate(() => {
    const host = document.querySelector("#playground [role=tabpanel]:not([hidden]) .playground__editor");
    return [...host.shadowRoot.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n");
  });

async function checkTheme(browser, origin, colorScheme) {
  const context = await browser.newContext({ colorScheme, viewport: { width: 1440, height: 900 } });
  // These runs check the scripted model; the reader's choice says so, so a browser with WebGPU never asks to download
  // the default local model (check:playground-picker covers that).
  await context.addInitScript(() => localStorage.setItem("manual-playground-model", "scripted"));
  const page = await context.newPage();
  const requested = [];
  page.on("request", (request) => requested.push(new URL(request.url()).pathname));
  const consoleErrors = [];
  page.on("console", (message) => message.type() === "error" && consoleErrors.push(message.text()));

  await page.goto(`${origin}${CHAPTER}`);
  await page.waitForSelector(".playground-try");
  await page.waitForLoadState("networkidle");
  assert.deepEqual(
    requested.filter((path) => EDITOR_FILES.test(path)),
    [],
    "a page that never opens the playground downloads none of the editor",
  );

  await page.locator(".playground-try").first().click();
  const panel = page.locator("#playground [role=tabpanel]:not([hidden])");
  const content = panel.locator(".cm-content");
  await content.waitFor();
  const opened = requested.filter((path) => EDITOR_FILES.test(path));
  assert.ok(
    opened.some((path) => path.includes("/editor.")),
    "opening loads the editor",
  );
  assert.ok(
    opened.some((path) => /ts-worker/.test(path)),
    "and the TypeScript worker",
  );
  assert.ok(!opened.some((path) => /compile-worker|\.wasm$|runtime\./.test(path)), "but not esbuild");

  // The listing's lines carry the book's numbers, and the context is folded on both sides.
  const [first, last] = (
    await page
      .locator(".playground-try")
      .first()
      .evaluate((b) => b.closest("figure").dataset.playgroundLines)
  )
    .split("-")
    .map(Number);
  const gutter = await panel.locator(".cm-lineNumbers .cm-gutterElement").allTextContents();
  assert.ok(
    gutter.includes(String(first)) && gutter.includes(String(last)),
    `lines ${first}–${last} are numbered as in the book`,
  );
  const folds = await panel.locator(".cm-playground-fold").allTextContents();
  assert.equal(folds.length, 2, "the context is folded above and below");
  assert.match(folds[0], /^Lines 1–\d+, read-only/);
  const original = await docText(page);

  // The toolbar: Run and Reset at the start, Format and Wrap lines at the end, all below the editor.
  const order = await panel
    .locator(".playground__toolbar button")
    .evaluateAll((buttons) => buttons.map((button) => button.textContent.trim()));
  assert.deepEqual(order, ["Run", "Reset", "Format", "Wrap lines"], "the toolbar's buttons, in order");
  const below = await panel.evaluate((tab) => {
    const editor = tab.querySelector(".playground__editor").getBoundingClientRect();
    return tab.querySelector(".playground__toolbar").getBoundingClientRect().top >= editor.bottom;
  });
  assert.ok(below, "the toolbar sits below the editor");
  const sides = await panel.evaluate((tab) => ({
    start: tab.querySelector(".playground__run-row").getBoundingClientRect().right,
    end: tab.querySelector(".playground__editor-tools").getBoundingClientRect().left,
  }));
  assert.ok(sides.start <= sides.end, "Run and Reset sit left of Format and Wrap lines");

  // The bar in the gutter marks exactly the listing's lines, and the caption explains it to every reader.
  const marked = () =>
    panel
      .locator(".cm-lineNumbers .cm-playground-editable-gutter")
      .evaluateAll((cells) => cells.map((cell) => Number(cell.textContent)));
  const span = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  assert.deepEqual(await marked(), span, "the gutter bar marks the listing's lines");
  const caption = panel.locator(".playground__locked-note");
  assert.match(await caption.innerText(), /^Edit the marked lines/);
  // The description must live in the editor's own shadow root: an id reference does not cross the boundary.
  const description = await panel.evaluate((tab) => {
    const root = tab.querySelector(".playground__editor").shadowRoot;
    const id = root.querySelector(".cm-content").getAttribute("aria-describedby");
    return root.getElementById(id)?.textContent ?? "";
  });
  assert.match(description, /^You can edit the listing's lines/, "the editor's description resolves in its root");

  // A keystroke in the read-only context changes nothing.
  await content.click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("x");
  assert.equal(await docText(page), original, "the read-only context refuses a keystroke");

  // Four kinds of token, four colours: the book's own.
  const colours = await page.evaluate(() => {
    const root = document.querySelector("#playground [role=tabpanel]:not([hidden]) .playground__editor").shadowRoot;
    const colourOf = (selector) => {
      const node = root.querySelector(selector);
      return node ? getComputedStyle(node).color : undefined;
    };
    const line = [...root.querySelectorAll(".cm-line")].find((l) => !l.closest(".cm-playground-readonly"));
    return {
      keyword: colourOf(".tok-keyword"),
      string: colourOf(".tok-string"),
      comment: colourOf(".tok-comment"),
      text: line ? getComputedStyle(line).color : undefined,
      bookKeyword: getComputedStyle(document.querySelector("figure .tok-keyword")).color,
    };
  });
  assert.equal(
    new Set([colours.keyword, colours.string, colours.comment, colours.text]).size,
    4,
    JSON.stringify(colours),
  );
  assert.equal(colours.keyword, colours.bookKeyword, "the editor's keywords are the listing's colour");

  // A type error: a squiggle and a strip row, both cleared when the line is fixed.
  // The listing's first line, Chapter 3's `const executed`, ends a statement, so a new line after it is top level.
  await panel.locator(".cm-line", { hasText: "const executed" }).first().click();
  await page.keyboard.press("End");
  await page.keyboard.type('\nconst broken: number = "not a number";');
  assert.deepEqual(await marked(), [...span, last + 1], "an added line joins the marked lines");
  const problem = panel.locator(".playground__problem").first();
  await problem.waitFor({ timeout: 30_000 });
  assert.match(await problem.textContent(), /^Line \d+ Type 'string' is not assignable to type 'number'/);
  assert.ok((await panel.locator(".cm-lintRange-error").count()) > 0, "the error is squiggled");

  // The cursor on the error, which TypeScript marks on the name `broken`, shows its message.
  await page.keyboard.press("Home");
  for (let i = 0; i < "const br".length; i += 1) await page.keyboard.press("ArrowRight");
  await panel.locator(".cm-playground-hint").waitFor({ timeout: 5000 });
  assert.match(await panel.locator(".cm-playground-hint").textContent(), /not assignable/);

  // Fix it: its row goes. The repository's own check also reports an unused name, as the strip still does, until the
  // next step uses it.
  await page.keyboard.press("End");
  for (let i = 0; i < '"not a number";'.length; i += 1) await page.keyboard.press("Backspace");
  await page.keyboard.type("42;");
  await panel
    .locator(".playground__problem", { hasText: "not assignable" })
    .waitFor({ state: "detached", timeout: 30_000 });

  // Completion: the arrow keys move through the list and Enter inserts the choice.
  await page.keyboard.type("\nbroken.toFi");
  const list = panel.locator(".cm-tooltip-autocomplete");
  // The list opens as the reader types; Ctrl+Space, CodeMirror's shortcut, asks for it outright, which keeps the check
  // from racing the worker's answers.
  await page.keyboard.press("Control+Space");
  await list.waitFor({ timeout: 10_000 });
  const options = await list.locator("li").allTextContents();
  assert.ok(
    options.some((option) => option.startsWith("toFixed")),
    `the list offers toFixed: ${options}`,
  );
  // The worker's answers can replace the list as they arrive, so the check waits for a selected item each time.
  const chosen = list.locator("li[aria-selected]");
  await chosen.waitFor({ timeout: 10_000 });
  // CodeMirror ignores the list's keys for a moment after the list opens or changes, so a key pressed at once would
  // move the cursor and close the list; a reader never presses that fast, and the check waits as long.
  await page.waitForTimeout(500);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await chosen.waitFor({ timeout: 10_000 });
  assert.match(await chosen.textContent(), /^toFixed/, "the arrow keys keep a choice selected");
  // CodeMirror ignores Enter for a moment after the list changes, so a fast typist's Enter is a new line; the worker's
  // answers arrive after each keystroke, so the check lets the list settle first.
  await page.waitForTimeout(1000);
  await page.keyboard.press("Enter");
  await page.keyboard.type("(1);");
  assert.match(await docText(page), /broken\.toFixed\(1\);/, "Enter inserts the chosen name");
  await panel.locator(".playground__strip").waitFor({ state: "hidden", timeout: 30_000 });
  assert.equal(await panel.locator(".cm-lintRange-error").count(), 0, "with every problem fixed, no squiggle is left");

  // Hovering a symbol shows its type.
  const symbol = panel.locator(".cm-line").filter({ hasText: "defineTool(" }).first();
  const box = await symbol.boundingBox();
  await page.mouse.move(box.x + 140, box.y + box.height / 2);
  await panel.locator(".cm-tooltip-hover").waitFor({ timeout: 10_000 });
  assert.ok((await panel.locator(".cm-tooltip-hover").textContent()).length > 0, "a hover hint shows a type");

  // An edit relabels Run and names the download beside it.
  const run = panel.locator(".playground__run");
  assert.equal((await run.textContent()).trim(), "Run your edit");
  assert.match(
    await panel.locator(".playground__run-notice").textContent(),
    /^Downloads esbuild first · \d+\.\d MB, once$/,
  );

  // Reset brings the book's text back, and Run its plain label.
  await panel.locator(".playground__reset").click();
  assert.equal(await docText(page), original, "Reset restores the listing");
  assert.equal((await run.textContent()).trim(), "Run");

  // Rename the tool: the scripted model then asks for a tool the run no longer offers, so a check fails.
  await content.click();
  // The tool's name is two lines below the listing's first line, `const executed`.
  const toName = async () => {
    await panel.locator(".cm-line", { hasText: "const executed" }).first().click();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
  };
  await toName();
  await page.keyboard.press("End");
  for (let i = 0; i < 'get_order_status",'.length; i += 1) await page.keyboard.press("Backspace");
  await page.keyboard.type('get_status",');

  // Cancel stops the download and settles the run: the binary is held back two seconds so Cancel acts mid-download.
  const hold = async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    // Cancel ends the worker, which may abort the request before it is let through.
    await route.continue().catch(() => {});
  };
  await page.route("**/*.wasm", hold);
  await run.click();
  await panel.locator(".playground__progress-text").waitFor({ timeout: 5000 });
  assert.match(await panel.locator(".playground__progress-text").textContent(), /^Downloading esbuild · /);
  await panel.locator(".playground__progress button", { hasText: "Cancel" }).click();
  await panel.locator(".playground__status", { hasText: "Download cancelled" }).waitFor({ timeout: 5000 });
  assert.equal(await run.isDisabled(), false, "after Cancel, Run is ready again");
  await page.unroute("**/*.wasm", hold);

  await run.click();
  await panel.locator(".playground__status:not(:empty)").first().waitFor();
  await panel.locator(".playground__checks, .playground__status--error").first().waitFor({ timeout: 60_000 });
  const statusText = await panel.locator(".playground__results").innerText();
  assert.ok(
    /Failed/.test(statusText) || /Stopped/.test(statusText),
    `the renamed tool changes the result: ${statusText}`,
  );
  // Each check is labelled with its line; the tool listing's checks all sit after its lines.
  assert.match(statusText, /line \d+, outside this listing/, "checks after the listing say so");
  assert.ok(
    requested.some((path) => /\.wasm$/.test(path)),
    "the first run of an edit downloads esbuild",
  );
  assert.equal(await panel.locator(".playground__run-notice").textContent(), "esbuild ready");

  // An import the playground lacks is a compile error in the strip.
  // At the top level, after the listing's first line, so the line itself parses.
  await panel.locator(".cm-line", { hasText: "const executed" }).first().click();
  await page.keyboard.press("End");
  await page.keyboard.type('\nawait import("left-pad");');
  await run.click();
  await panel.locator(".playground__status--error").waitFor({ timeout: 30_000 });
  await panel
    .locator(".playground__problem", { hasText: "Compile error" })
    .filter({ hasText: "left-pad" })
    .waitFor({ timeout: 10_000 });

  // Tab leaves the editor, which never traps focus: it binds no Tab key, so focus moves through the fold buttons in
  // the editor and then on to the controls after it.
  await content.click();
  const inEditor = () => page.evaluate(() => document.activeElement?.classList.contains("playground__editor") ?? false);
  const stops = [];
  for (let presses = 0; presses < 4 && (await inEditor()); presses += 1) {
    await page.keyboard.press("Tab");
    stops.push(
      await page.evaluate(() => {
        const host = document.activeElement;
        const inner = host?.shadowRoot?.activeElement;
        return inner ? `editor: ${inner.className}` : `${host?.tagName} ${host?.className ?? ""}`;
      }),
    );
  }
  assert.ok(!(await inEditor()), `Tab moves focus out of the editor: ${stops.join(" → ")}`);
  assert.deepEqual(
    consoleErrors.filter((text) => /Content Security Policy|Refused/.test(text)),
    [],
    "the book's policy refuses nothing the editor does",
  );
  await context.close();

  // When the editor cannot load, the tab keeps the book's code: the editor-only controls stay hidden, and Run still
  // runs the listing as printed.
  const broken = await browser.newContext({ colorScheme, viewport: { width: 1440, height: 900 } });
  try {
    const without = await broken.newPage();
    await without.route(/\/_astro\/editor\.[^/]*\.js$/, (route) => route.abort());
    await without.goto(`${origin}${CHAPTER}`);
    await without.waitForSelector(".playground-try");
    // The blocked request must actually fail before the hidden controls prove anything.
    const failed = without.waitForEvent("requestfailed", (request) => /\/editor\.[^/]*\.js$/.test(request.url()));
    await without.locator(".playground-try").first().click();
    await failed;
    const tab = without.locator("#playground [role=tabpanel]:not([hidden])");
    await tab.locator(".playground__run").waitFor();
    for (const hidden of [".playground__locked-note", ".playground__reset", ".playground__editor-tools"]) {
      assert.ok(await tab.locator(hidden).isHidden(), `${hidden} stays hidden without the editor`);
    }
    assert.equal(
      (await tab.locator(".playground__run").textContent()).trim(),
      "Run",
      "Run still runs the printed listing",
    );
    await tab.locator(".playground__run").click();
    await tab.locator(".playground__checks").waitFor({ timeout: 30_000 });
    // The printed listing's own checks all hold, as its recorded run says.
    assert.match(await tab.locator(".playground__status").first().textContent(), /^Finished: \d+ checks? held\.$/);
  } finally {
    await broken.close();
  }
}

/** Every palette in themes.css, as the `data-theme` values the page accepts. */
const PALETTES = [
  ...readFileSync(fileURLToPath(new URL("../src/styles/themes.css", import.meta.url)), "utf8").matchAll(
    /^:root\[data-theme="([^"]+)"\]/gm,
  ),
].map((match) => match[1]);

/** The ring's thickness in CSS px, and how far from the host's border box the check looks for it. */
const RING = 2;
const OUTSIDE = 4;
const INSIDE = 1;

/**
 * Looks at the pixels of a focused editor in every palette, at one device pixel ratio. The ring is drawn on the host, so
 * it surrounds the gutter too, and CodeMirror's own background would cover any part of it inside the host's box. On each
 * edge, every line of pixels that crosses the host's border must hold exactly RING x ratio accent pixels: fewer means a
 * missing or thin ring, more means a thick one or some other accent element beside the edge.
 */
async function checkRing(browser, origin, ratio) {
  const context = await browser.newContext({ deviceScaleFactor: ratio, viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(`${origin}${CHAPTER}`);
    await page.waitForSelector(".playground-try");
    await page.locator(".playground-try").first().click();
    const panel = page.locator("#playground [role=tabpanel]:not([hidden])");
    await panel.locator(".cm-content").click();
    const host = panel.locator(".playground__editor");
    const root = await host.evaluateHandle((node) => node.shadowRoot);
    assert.ok(await root.evaluate((shadow) => shadow.querySelector(".cm-editor.cm-focused")), "the editor is focused");
    assert.equal(
      await root.evaluate((shadow) => getComputedStyle(shadow.querySelector(".cm-editor")).outlineStyle),
      "none",
      "CodeMirror draws no second ring inside the editor's root",
    );
    await host.scrollIntoViewIfNeeded();
    // A blank page decodes the strips on a canvas, and resolves the accent token to the pixel colour a canvas paints.
    const decoder = await context.newPage();
    try {
      assert.ok(PALETTES.length >= 10, `themes.css lists the palettes: ${PALETTES.join(", ")}`);
      for (const palette of PALETTES) {
        await page.evaluate((name) => document.documentElement.setAttribute("data-theme", name), palette);
        const geometry = await host.evaluate((node) => {
          const box = node.getBoundingClientRect();
          return {
            left: Math.round(box.left + scrollX),
            top: Math.round(box.top + scrollY),
            right: Math.round(box.right + scrollX),
            bottom: Math.round(box.bottom + scrollY),
            accent: getComputedStyle(document.documentElement).getPropertyValue("--color-accent"),
          };
        });
        const mid = {
          x: Math.round((geometry.left + geometry.right) / 2),
          y: Math.round((geometry.top + geometry.bottom) / 2),
        };
        const depth = OUTSIDE + INSIDE;
        const strips = {
          top: { x: mid.x - 20, y: geometry.top - OUTSIDE, width: 40, height: depth },
          bottom: { x: mid.x - 20, y: geometry.bottom - INSIDE, width: 40, height: depth },
          left: { x: geometry.left - OUTSIDE, y: mid.y - 20, width: depth, height: 40 },
          right: { x: geometry.right - INSIDE, y: mid.y - 20, width: depth, height: 40 },
        };
        const shots = {};
        for (const [edge, clip] of Object.entries(strips)) {
          shots[edge] = (await page.screenshot({ clip, fullPage: true, animations: "disabled" })).toString("base64");
        }
        const painted = await decoder.evaluate(
          async ({ shots: strips64, accent }) => {
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            canvas.width = canvas.height = 1;
            ctx.fillStyle = accent.trim();
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
            const result = {};
            for (const [edge, base64] of Object.entries(strips64)) {
              const image = new Image();
              image.src = `data:image/png;base64,${base64}`;
              await image.decode();
              canvas.width = image.width;
              canvas.height = image.height;
              ctx.drawImage(image, 0, 0);
              const { data } = ctx.getImageData(0, 0, image.width, image.height);
              const horizontal = edge === "top" || edge === "bottom";
              const lines = horizontal ? image.width : image.height;
              const across = horizontal ? image.height : image.width;
              // Accent pixels along each line that crosses the edge. A small tolerance absorbs antialiased edges.
              const near = (value, want) => Math.abs(value - want) <= 8;
              const counts = [];
              for (let line = 0; line < lines; line++) {
                let count = 0;
                for (let step = 0; step < across; step++) {
                  const [x, y] = horizontal ? [line, step] : [step, line];
                  const at = (y * image.width + x) * 4;
                  if (near(data[at], r) && near(data[at + 1], g) && near(data[at + 2], b)) count++;
                }
                counts.push(count);
              }
              result[edge] = { fewest: Math.min(...counts), most: Math.max(...counts) };
            }
            return result;
          },
          { shots, accent: geometry.accent },
        );
        for (const [edge, { fewest, most }] of Object.entries(painted)) {
          assert.ok(
            fewest === RING * ratio && most === RING * ratio,
            `${palette} at ${ratio}x: the ring is ${RING * ratio} accent pixels thick on the ${edge} edge: ${JSON.stringify(painted)}`,
          );
        }
      }
    } finally {
      await decoder.close();
    }
  } finally {
    await context.close();
  }
}

/** Runs the check with a Playwright module (`chromium` and the rest); throws on the first failure. */
export async function checkPlaygroundEditor(playwright, { channel } = {}) {
  const { origin, close } = await serveBook(() => dist);
  const browser = await playwright.chromium.launch({ env: browserEnv, ...(channel === undefined ? {} : { channel }) });
  try {
    for (const scheme of ["light", "dark"]) await checkTheme(browser, origin, scheme);
    for (const ratio of [1, 2]) await checkRing(browser, origin, ratio);
  } finally {
    await browser.close();
    close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { playwright: { type: "string", default: process.env.PLAYWRIGHT_CORE }, channel: { type: "string" } },
  });
  await checkPlaygroundEditor(
    loadPlaywright(values.playwright === undefined ? undefined : resolve(values.playwright)),
    {
      channel: values.channel,
    },
  );
  console.log("check:playground-editor: the editor edits, checks, completes, hints, compiles and runs, in both themes");
}
