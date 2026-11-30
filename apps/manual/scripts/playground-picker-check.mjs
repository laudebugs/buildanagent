// Drives the playground's model picker and setup dialog on a built chapter in Chrome, with a stub engine in place of
// WebLLM (book plan BK25). It serves the built book with public/_headers' rules, opens the chapter that lists our
// SDK's 03-tool-loop.ts, and serves the build's engine worker bundled with scripts/lib/stub-webllm.mjs, which writes
// real Cache API entries and requests one weight shard from Hugging Face's address when it loads. The check answers
// that request itself, so it sees exactly when a weight would download, and nothing leaves the local server. In the
// light and the dark theme it fails unless:
// - the picker groups the scripted model (chosen first, by the owner's decision of 2026-11-29) and Qwen's two models,
//   Qwen3 1.7B (recommended) and 4B, each with a mark and the size the build measured, and offers nothing else;
// - a first Run with no stored choice runs the scripted model, with no dialog, no engine worker and no weight request;
// - after the reader chooses Qwen3 1.7B, the keyboard opens the picker on the chosen model, arrow keys choose another and Escape returns to the button;
// - Run on a model not yet downloaded opens the setup dialog, with focus on Cancel, naming the host, the size, what
//   the browser keeps, the licence and its model card, and the storage notice; no engine worker and no weight is
//   requested before the reader confirms, Escape cancels and returns focus to Run, and confirming downloads and runs;
// - the browser remembers the download, and Remove deletes the model's cache entries and returns the picker to
//   "Download needed", after which Run asks again;
// - Escape on the picker's button closes an open list and leaves the panel open, and a press outside the picker or a
//   Tab out of its list closes it;
// - arrowing through Qwen3 4B while 1.7B downloads leaves the download going, and the Run finishes;
// - cached files without the browser's mark show the manage dialog, a cache without the library reads as not
//   downloaded, and neither check fetches anything;
// - another tab's choice and download mark show in the picker at once;
// - a choice made in another tab while the dialog is open makes its Run load nothing and say so, and leaves the newly
//   chosen model alone; after another tab removes a model this page downloaded, Run here asks again;
// - after another tab clears localStorage while the files stay cached, Run here loads the model without the dialog;
// - a confirmed download that was interrupted resumes at the next Run without the dialog, after an unrelated storage
//   event from another tab;
// - a remembered download the browser has deleted asks again, a page without localStorage still works, the scripted
//   choice runs with no dialog, the AI SDK's tabs offer the picker, and OpenAI Agents' and LangChain's tabs show the
//   scripted model without one;
// - every text of the picker and the dialog reaches 4.5:1 on its background, and axe-core finds no violation on the
//   page, the open picker or the dialog.
//
// Build the book first (`pnpm --filter @buildanagent/manual build`), then: `pnpm --filter @buildanagent/manual
// check:playground-picker`. `--playwright <path>` (or PLAYWRIGHT_CORE) names a playwright-core folder where the
// workspace has none, `--channel chrome` runs the installed Chrome, and `--shots <dir>` saves screenshots of the
// picker and the dialog in both themes.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { axeViolations, browserEnv, dist, loadPlaywright } from "./lib/browser-check.mjs";
import { headersFor, parseHeaders } from "./lib/headers.mjs";
import { serveBook } from "./lib/offline-site.mjs";
import { stubWorker, WITH_WEBGPU } from "./playground-local-model-check.mjs";

const CHAPTER = "/call-workflow-loop/";
// A chapter whose runnable tabs include OpenAI Agents, which has no local model yet.
const OTHER_CHAPTER = "/tools/";
const OTHER_LISTING = "verify/openai-agents-sdk/examples/02-function-tool.ts";
const LISTING = "packages/sdk/examples/03-tool-loop.ts";
const MODEL_HOSTS = ["huggingface.co", "hf.co", "raw.githubusercontent.com"];
const RULES = parseHeaders(readFileSync(fileURLToPath(new URL("../public/_headers", import.meta.url)), "utf8"));
const WITHOUT_STORAGE = `Object.defineProperty(window, "localStorage", { configurable: true, get() {
  throw new DOMException("The page has no storage", "SecurityError"); } });`;

/** A download's size in words, as the panel's downloadSize() writes it (src/playground/local-model/model-sizes.ts). */
const downloadSize = (bytes) =>
  bytes >= 1_000_000_000 ? `${(bytes / 1_000_000_000).toFixed(2)} GB` : `${Math.round(bytes / 1_000_000)} MB`;

const isModelHost = (url) => MODEL_HOSTS.some((host) => new URL(url).hostname.endsWith(host));

/** A fresh context on the chapter that records every request, answers the model's hosts and blocks the rest. */
async function openPage(
  browser,
  origin,
  worker,
  { colorScheme, init = [], search = "", hold, failWeights = 0, chapter = CHAPTER },
) {
  const context = await browser.newContext({ colorScheme, viewport: { width: 1280, height: 900 } });
  for (const script of [WITH_WEBGPU, ...init]) await context.addInitScript(script);
  const requests = [];
  const outside = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url.startsWith(origin)) return route.continue();
    if (isModelHost(url)) {
      // `failWeights` fails the first weight requests, as a network that drops mid-download would.
      if (failWeights > 0) {
        failWeights -= 1;
        return route.abort();
      }
      // `hold`, a promise, keeps the weight request open until it settles, so a check can act mid-download.
      return Promise.resolve(hold).then(() =>
        route.fulfill({ status: 200, contentType: "application/octet-stream", body: "{}" }),
      );
    }
    outside.push(url);
    return route.abort();
  });
  await context.route(`${origin}${worker.url}`, (route) => {
    requests.push(route.request().url());
    return route.fulfill({
      status: 200,
      headers: Object.fromEntries(headersFor(RULES, worker.url)),
      contentType: "text/javascript",
      body: `globalThis.__stubScenario = "ok"; globalThis.__stubWeights = true;\n${worker.text}`,
    });
  });
  const page = await context.newPage();
  await page.goto(`${origin}${chapter}${search}`);
  await page.waitForSelector(".playground-try");
  const counts = () => ({
    worker: requests.filter((url) => new URL(url).pathname === worker.url).length,
    weights: requests.filter((url) => isModelHost(url)).length,
  });
  return { context, page, requests, outside, counts };
}

/** Sets a localStorage item from another tab of the same book, so the page under test gets a `storage` event. */
async function fromAnotherTab(context, origin, key, value) {
  const other = await context.newPage();
  await other.goto(`${origin}/`);
  await other.evaluate(([name, text]) => localStorage.setItem(name, text), [key, value]);
  await other.close();
}

/** Deletes the 1.7B model's Cache API entries from another tab, as that tab's Remove button would, and its mark. */
async function removeFromAnotherTab(context, origin) {
  const other = await context.newPage();
  await other.goto(`${origin}/`);
  await other.evaluate(async () => {
    for (const scope of ["webllm/model", "webllm/config", "webllm/wasm"]) {
      const cache = await caches.open(scope);
      for (const request of await cache.keys()) if (request.url.includes("Qwen3-1.7B")) await cache.delete(request);
    }
    const ready = JSON.parse(localStorage.getItem("manual-playground-model-ready") ?? "{}");
    delete ready["1.7b"];
    localStorage.setItem("manual-playground-model-ready", JSON.stringify(ready));
  });
  await other.close();
}

/** The row under the panel's header, which holds the model picker for whichever tab is open. */
const bar = (tab) => tab.page().locator("#playground .playground__controls");

/** Clicks Run and returns "dialog" when the setup dialog opens first, or else the run's result. */
async function runOutcome(page, tab) {
  await tab.locator(".playground__run").first().click();
  const dialog = page
    .locator("dialog.playground-setup[open]")
    .waitFor({ timeout: 120_000 })
    .then(() => "dialog");
  // The race's loser waits on until its page closes; its rejection then means nothing.
  const finished = result(tab);
  for (const each of [dialog, finished]) each.catch(() => {});
  return Promise.race([dialog, finished]);
}

/**
 * Downloads and runs Qwen3 1.7B and then Qwen3 4B on the page, confirming each dialog, so 1.7B is downloaded but no
 * longer loaded: the Run on 4B ended its worker.
 */
async function downloadBoth(page, tab) {
  const dialog = page.locator("dialog.playground-setup[open]");
  const radio = (key) => bar(tab).locator(`.playground-models__radio[value="${key}"]`);
  for (const [key, label] of [
    ["1.7b", "Qwen3 1\\.7B"],
    ["4b", "Qwen3 4B"],
  ]) {
    await bar(tab).locator(".playground-models__toggle").click();
    await radio(key).check();
    await page.keyboard.press("Escape");
    await tab.locator(".playground__run").first().click();
    await dialog.waitFor();
    await dialog.locator(".playground-setup__download").click();
    assert.match(await result(tab), new RegExp(`^Finished against ${label} on this device`));
  }
}

/** Chooses `key` in the tab's picker and closes the list. */
async function chooseIn(page, tab, key) {
  await bar(tab).locator(".playground-models__toggle").click();
  await bar(tab).locator(`.playground-models__radio[value="${key}"]`).check();
  await page.keyboard.press("Escape");
}

/** Opens the panel on our SDK's tool loop and returns its open tab. */
async function openPanel(page, listing = LISTING) {
  // A listing that is not its group's first tab is hidden until chosen, so press the first visible Try it.
  await page.locator(`figure[data-playground-file="${listing}"] .playground-try >> visible=true`).first().click();
  await page.waitForSelector("#playground:not([hidden])");
  return page.locator("#playground [role=tabpanel]:not([hidden])").first();
}

/**
 * Each runnable tab of the open panel, or its one listing when it has no tabs: its file, whether it uses the picker in
 * the panel's row, and its model line.
 */
const runnableTabs = (page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '#playground [role=tabpanel][data-availability="runnable"], #playground .playground__body > .playground__tab-content:not([role])',
      ),
    ]
      .filter((panel) => panel.querySelector(".playground__model") !== null)
      .map((panel) => ({
        path: panel.querySelector(".playground__path")?.textContent ?? "",
        // A tab that uses the picker in the panel's row shows a model status line; the others show a plain line.
        picker: panel.querySelector(".playground__model[role=status]") !== null,
        line: panel.querySelector(".playground__model")?.textContent ?? "",
      })),
  );

/** What the picker shows: its button, and each option's model, name, mark, detail and whether it is recommended. */
async function pickerOf(tab) {
  return bar(tab)
    .locator(".playground-models")
    .evaluate((root) => ({
      toggle: root.querySelector(".playground-models__toggle")?.textContent ?? "",
      groups: [...root.querySelectorAll("fieldset")].map((set) => ({
        provider: set.querySelector("legend > span:last-child")?.textContent ?? "",
        badge: set.querySelector("legend .playground-models__badge")?.textContent ?? "",
        models: [...set.querySelectorAll(".playground-models__option")].map((option) => ({
          key: option.dataset.model,
          name: option.querySelector(".playground-models__name")?.textContent,
          mark: option.querySelector(".playground-models__mark")?.textContent,
          detail: option.querySelector(".playground-models__detail")?.textContent,
          recommended: option.querySelector(".playground-models__tag") !== null,
          checked: option.querySelector("input")?.checked,
        })),
      })),
    }));
}

/** The element that has focus, as its class list and text. */
const focused = (page) =>
  page.evaluate(() => ({
    className: document.activeElement?.className ?? "",
    text: document.activeElement?.textContent ?? "",
  }));

/** Every element under `selector` that shows text, with its colour's contrast on the background behind it. */
async function lowContrast(page, selector) {
  return page.evaluate((root) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const rgba = (text) => text.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
    const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const backgroundOf = (node) => {
      for (let at = node; at instanceof Element; at = at.parentElement) {
        const color = rgba(getComputedStyle(at).backgroundColor);
        if ((color[3] ?? 1) > 0.5) return color;
      }
      return [255, 255, 255, 1];
    };
    const low = [];
    for (const node of document.querySelectorAll(`${root}, ${root} *`)) {
      const own = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim() !== "");
      if (!own || node.closest("[hidden]") || getComputedStyle(node).visibility === "hidden") continue;
      const a = luminance(rgba(getComputedStyle(node).color));
      const b = luminance(backgroundOf(node));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) low.push(`${node.className || node.tagName}: ${ratio.toFixed(2)} "${node.textContent.trim()}"`);
    }
    return low;
  }, selector);
}

/** The Cache API keys the stub wrote for the 1.7B model, in every WebLLM scope. */
const cachedKeys = (page) =>
  page.evaluate(async () => {
    const keys = [];
    for (const scope of ["webllm/model", "webllm/config", "webllm/wasm"]) {
      const cache = await caches.open(scope);
      for (const request of await cache.keys()) if (request.url.includes("Qwen3-1.7B")) keys.push(request.url);
    }
    return keys;
  });

/** Waits for the run's result to replace "Running…" and returns it. */
async function result(tab) {
  const status = tab.locator(".playground__results .playground__status:not(:text-matches('^Running'))").first();
  await status.waitFor({ timeout: 120_000 });
  return (await status.textContent()) ?? "";
}

async function checkTheme(browser, origin, worker, downloads, colorScheme, shots) {
  const results = [];
  const size17 = downloadSize(downloads["1.7b"].bytes);
  const size4 = downloadSize(downloads["4b"].bytes);
  const session = await openPage(browser, origin, worker, { colorScheme });
  const { page, counts } = session;
  try {
    const tab = await openPanel(page);
    // The page-level rules, such as landmarks and the page's heading order, with the panel open and the list closed.
    assert.deepEqual(await axeViolations(page), [], "axe-core on the playground page");
    // The picker: two groups, three models, the scripted model chosen, 1.7B recommended, the build's sizes.
    const picker = await pickerOf(tab);
    assert.match(picker.toggle, /Model: Scripted model/, picker.toggle);
    assert.deepEqual(
      picker.groups.map((group) => [group.badge, group.provider, group.models.map((model) => model.key)]),
      [
        ["S", "Scripted", ["scripted"]],
        ["Q", "Qwen", ["1.7b", "4b"]],
      ],
    );
    const models = picker.groups.flatMap((group) => group.models);
    assert.deepEqual(
      models.map((model) => [model.name, model.mark, model.recommended, model.checked]),
      [
        ["Scripted model", "S", false, true],
        ["Qwen3 1.7B", "1.7B", true, false],
        ["Qwen3 4B", "4B", false, false],
      ],
    );
    assert.equal(models[1]?.detail, `${size17} · Download needed`);
    assert.equal(models[2]?.detail, `${size4} · Download needed`);
    results.push(
      `${colorScheme}: picker groups Scripted and Qwen, scripted chosen first, 1.7B recommended, ${size17} and ${size4}`,
    );

    // A first Run with no stored choice runs the scripted model: no dialog, no engine, no weight.
    assert.equal(await page.evaluate(() => localStorage.getItem("manual-playground-model")), null);
    await tab.locator(".playground__run").first().click();
    assert.match(await result(tab), /^Finished: \d+ checks held/);
    assert.equal(await page.locator("dialog.playground-setup[open]").count(), 0, "the first Run opened the dialog");
    assert.deepEqual(counts(), { worker: 0, weights: 0 }, "the first Run started the engine or fetched a weight");
    results.push(`${colorScheme}: the first Run, with no choice, runs the scripted model and requests nothing`);

    // The reader chooses Qwen3 1.7B; the steps below start from that choice.
    const toggle = bar(tab).locator(".playground-models__toggle");
    await toggle.click();
    await bar(tab).locator('.playground-models__radio[value="1.7b"]').check();
    await page.keyboard.press("Escape");
    assert.match((await pickerOf(tab)).toggle, /Model: Qwen3 1\.7B.*Download needed/);

    // The keyboard: Enter opens the list on the chosen model, arrows choose, Escape closes and returns to the button.
    await toggle.focus();
    await page.keyboard.press("Enter");
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    const radio = (key) => bar(tab).locator(`.playground-models__radio[value="${key}"]`);
    assert.equal(await radio("1.7b").evaluate((node) => node === document.activeElement), true);
    await page.keyboard.press("ArrowDown");
    assert.equal(await radio("4b").isChecked(), true, "ArrowDown chooses Qwen3 4B");
    assert.equal(await page.evaluate(() => localStorage.getItem("manual-playground-model")), "4b");
    assert.match((await toggle.textContent()) ?? "", /Qwen3 4B/);
    await page.keyboard.press("ArrowUp");
    assert.equal(await radio("1.7b").isChecked(), true, "ArrowUp chooses Qwen3 1.7B again");
    assert.deepEqual(await lowContrast(page, ".playground-models"), [], "picker text below 4.5:1");
    assert.deepEqual(await axeViolations(page, "#playground"), [], "axe-core on the open picker");
    if (shots)
      await bar(tab)
        .locator(".playground-models")
        .screenshot({ path: join(shots, `picker-${colorScheme}.png`) });
    await page.keyboard.press("Escape");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(
      await toggle.evaluate((node) => node === document.activeElement),
      true,
      "Escape returns to the button",
    );
    assert.equal(await page.locator("#playground").isHidden(), false, "Escape in the picker leaves the panel open");
    // With the list open and focus back on its button, Escape closes the list, not the panel.
    await toggle.click();
    await toggle.focus();
    await page.keyboard.press("Escape");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false", "Escape on the button closes the list");
    assert.equal(await page.locator("#playground").isHidden(), false, "Escape on the button leaves the panel open");
    // A press outside the picker, or a Tab out of its list, closes the list.
    await toggle.click();
    await page.locator("#playground .playground__body").click({ position: { x: 4, y: 4 } });
    assert.equal(await toggle.getAttribute("aria-expanded"), "false", "a press outside the picker closes the list");
    await toggle.click();
    // Qwen3 1.7B is chosen, so the list ends with its download's button; Tab from it leaves the picker.
    await bar(tab).locator(".playground-models__about").focus();
    await page.keyboard.press("Tab");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false", "a Tab out of the list closes it");
    results.push(`${colorScheme}: Enter opens on the chosen model, arrows choose and store, Escape returns`);

    // The dialog comes before any download, and nothing of the engine or the weights loads until the reader confirms.
    await page.waitForLoadState("networkidle");
    assert.deepEqual(counts(), { worker: 0, weights: 0 }, "the open picker loaded the engine or a weight");
    const run = tab.locator(".playground__run").first();
    await run.click();
    const dialog = page.locator("dialog.playground-setup[open]");
    await dialog.waitFor();
    const text = (await dialog.textContent()) ?? "";
    assert.match(text, /Download Qwen3 1\.7B to this browser\?/);
    assert.ok(text.includes(`${size17} in ${downloads["1.7b"].files} files`), text);
    assert.match(text, /huggingface\.co, repository mlc-ai\/Qwen3-1\.7B-q4f16_1-MLC, revision 80b3abc/);
    assert.match(text, /raw\.githubusercontent\.com/);
    assert.match(text, /cache in your browser/);
    assert.match(text, /Apache-2\.0, as the model card of Qwen\/Qwen3-1\.7B states/);
    assert.equal(await dialog.locator("a").getAttribute("href"), "https://huggingface.co/Qwen/Qwen3-1.7B");
    assert.match(text, /Your browser may delete the download\. If it does, Run asks again/);
    const focus = await focused(page);
    assert.match(focus.className, /playground-setup__cancel/, "the dialog opens with focus on Cancel");
    await page.waitForTimeout(300);
    assert.deepEqual(counts(), { worker: 0, weights: 0 }, "a weight or the engine loaded before the reader confirmed");
    assert.deepEqual(await lowContrast(page, "dialog.playground-setup"), [], "dialog text below 4.5:1");
    assert.deepEqual(await axeViolations(page, "dialog.playground-setup"), [], "axe-core on the dialog");
    if (shots) await dialog.screenshot({ path: join(shots, `dialog-${colorScheme}.png`) });
    await page.keyboard.press("Escape");
    await page.locator("dialog.playground-setup:not([open])").waitFor({ state: "attached" });
    // The dialog's close event, which returns focus, comes a task after the open attribute goes.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
    assert.equal(
      await run.evaluate((node) => node === document.activeElement),
      true,
      `Escape returns focus to Run, not ${JSON.stringify(await focused(page))}`,
    );
    assert.match(await result(tab), /^Not run: you cancelled the download/);
    assert.deepEqual(counts(), { worker: 0, weights: 0 }, "a cancelled dialog loaded something");
    results.push(`${colorScheme}: dialog before the download, focus on Cancel, Escape cancels, nothing requested`);

    // Confirming downloads, then runs; the browser remembers the download.
    await run.click();
    await dialog.waitFor();
    await dialog.locator(".playground-setup__download").click();
    assert.match(await result(tab), /^Finished against Qwen3 1\.7B on this device/);
    assert.equal(counts().weights, 1, "confirming requested the weight shard");
    assert.equal(counts().worker, 1);
    assert.match((await pickerOf(tab)).toggle, /Qwen3 1\.7B.*Ready/);
    assert.equal((await cachedKeys(page)).length, 5, "the stub cached the model's files");
    const ready = JSON.parse(
      (await page.evaluate(() => localStorage.getItem("manual-playground-model-ready"))) ?? "{}",
    );
    assert.equal(ready["1.7b"], downloads["1.7b"].revision);
    results.push(`${colorScheme}: confirming downloads and runs, and the browser remembers it`);

    // A new page remembers the download; Remove deletes the cache and returns the picker to "Download needed".
    await page.reload();
    await page.waitForSelector(".playground-try");
    const again = await openPanel(page);
    assert.match((await pickerOf(again)).toggle, /Qwen3 1\.7B.*Ready/);
    const reloadedToggle = bar(again).locator(".playground-models__toggle");
    await reloadedToggle.click();
    const about = bar(again).locator(".playground-models__about");
    assert.match((await about.textContent()) ?? "", /Manage the Qwen3 1\.7B download/);
    await about.click();
    await dialog.waitFor();
    assert.match((await dialog.textContent()) ?? "", /Qwen3 1\.7B is downloaded to this browser/);
    await dialog.locator(".playground-setup__remove").click();
    await page.locator("dialog.playground-setup:not([open])").waitFor({ state: "attached" });
    // The dialog's close event, which returns focus, comes a task after the open attribute goes.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
    assert.equal(
      await reloadedToggle.evaluate((node) => node === document.activeElement),
      true,
      "focus returns to the picker's button after Remove",
    );
    assert.deepEqual(await cachedKeys(page), [], "Remove left cache entries behind");
    assert.match((await pickerOf(again)).toggle, /Qwen3 1\.7B.*Download needed/);
    assert.match((await again.locator(".playground__model").textContent()) ?? "", /was removed\. Run asks/);
    assert.equal(await page.evaluate(() => localStorage.getItem("manual-playground-model-ready")), "{}");
    await again.locator(".playground__run").first().click();
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    results.push(`${colorScheme}: Remove deletes the cache, the picker says Download needed, and Run asks again`);
  } finally {
    assert.deepEqual(session.outside, [], "a request tried to leave the local server");
    await session.context.close();
  }
  return results;
}

/** The cases that do not depend on the theme: eviction, no storage, the scripted choice and the other harnesses. */
async function checkEdges(browser, origin, worker) {
  const results = [];
  // The browser remembers a download whose files it has since deleted: Run asks again, and requests no weight first.
  {
    const remembered = `localStorage.setItem("manual-playground-model-ready", JSON.stringify({ "1.7b": "80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc" }));`;
    const choice = `localStorage.setItem("manual-playground-model", "1.7b");`;
    const session = await openPage(browser, origin, worker, { colorScheme: "light", init: [choice, remembered] });
    const tab = await openPanel(session.page);
    assert.match((await pickerOf(tab)).toggle, /Ready/);
    await tab.locator(".playground__run").first().click();
    await session.page.locator("dialog.playground-setup[open]").waitFor();
    assert.equal(session.counts().weights, 0, "an evicted model's weights loaded before the dialog");
    assert.equal(await session.page.evaluate(() => localStorage.getItem("manual-playground-model-ready")), "{}");
    results.push("evicted: a remembered download the browser deleted asks again, with no weight requested");
    await session.context.close();
  }
  // An arrow key that passes through another model while a download runs leaves the download going.
  {
    let release;
    const hold = new Promise((done) => {
      release = done;
    });
    const choice = `localStorage.setItem("manual-playground-model", "1.7b");`;
    const session = await openPage(browser, origin, worker, { colorScheme: "light", init: [choice], hold });
    const tab = await openPanel(session.page);
    const toggle = bar(tab).locator(".playground-models__toggle");
    await tab.locator(".playground__run").first().click();
    const dialog = session.page.locator("dialog.playground-setup[open]");
    await dialog.waitFor();
    await dialog.locator(".playground-setup__download").click();
    await bar(tab)
      .locator(".playground-models__toggle", { hasText: /Downloading/ })
      .waitFor();
    await toggle.click();
    await session.page.keyboard.press("ArrowDown");
    assert.equal(await bar(tab).locator('.playground-models__radio[value="4b"]').isChecked(), true);
    await session.page.keyboard.press("ArrowUp");
    assert.equal(await bar(tab).locator('.playground-models__radio[value="1.7b"]').isChecked(), true);
    assert.match((await toggle.textContent()) ?? "", /Qwen3 1\.7B.*Downloading/, "the arrows ended the download");
    release();
    assert.match(await result(tab), /^Finished against Qwen3 1\.7B on this device/);
    assert.equal(session.counts().worker, 1, "the arrows started a second engine worker");
    results.push("arrows: passing through Qwen3 4B mid-download leaves the 1.7B download going, and the Run finishes");

    // The files stay but the browser's mark is gone: the picker's cache check, which fetches nothing, offers Remove.
    const page = session.page;
    const forget = () => page.evaluate(() => localStorage.removeItem("manual-playground-model-ready"));
    const about = async () => {
      await page.reload();
      await page.waitForSelector(".playground-try");
      const again = await openPanel(page);
      await bar(again).locator(".playground-models__toggle").click();
      await bar(again).locator(".playground-models__about").click();
      await page.locator("dialog.playground-setup[open]").waitFor();
      return (await page.locator("dialog.playground-setup").textContent()) ?? "";
    };
    await forget();
    const weights = session.counts().weights;
    assert.match(await about(), /Qwen3 1\.7B is downloaded to this browser/, "cached files without the mark");
    assert.equal(session.counts().weights, weights, "the cache check fetched a weight");
    assert.match((await page.evaluate(() => localStorage.getItem("manual-playground-model-ready"))) ?? "", /1\.7b/);
    await page.keyboard.press("Escape");
    results.push("unmarked: cached files without the browser's mark show the manage dialog, and nothing is fetched");

    // A partial cache, here without the compiled library, reads as not downloaded, so the dialog asks first.
    await page.evaluate(async () => {
      const cache = await caches.open("webllm/wasm");
      for (const request of await cache.keys()) if (request.url.includes("Qwen3-1.7B")) await cache.delete(request);
    });
    await forget();
    assert.match(await about(), /Download Qwen3 1\.7B to this browser\?/, "a partial cache read as downloaded");
    assert.equal(session.counts().weights, weights, "a partial cache fetched a weight before the dialog");
    await page.keyboard.press("Escape");
    results.push("partial: a cache without the library reads as not downloaded, and the dialog asks first");
    await session.context.close();
  }
  // Another tab's choice and download show in this page's picker at once.
  {
    const session = await openPage(browser, origin, worker, { colorScheme: "light" });
    const tab = await openPanel(session.page);
    await fromAnotherTab(session.context, origin, "manual-playground-model", "4b");
    await bar(tab)
      .locator(".playground-models__toggle", { hasText: /Qwen3 4B.*Download needed/ })
      .waitFor();
    assert.equal(await bar(tab).locator('.playground-models__radio[value="4b"]').isChecked(), true);
    const ready = JSON.stringify({ "4b": "a5c9fab855e3ccbdfed2e7e69683d75f30332161" });
    await fromAnotherTab(session.context, origin, "manual-playground-model-ready", ready);
    await bar(tab)
      .locator(".playground-models__toggle", { hasText: /Qwen3 4B.*Ready/ })
      .waitFor();
    results.push("another tab: its choice and its download mark show in this page's picker at once");
    await session.context.close();
  }
  // A switch while the dialog is open: confirming downloads nothing, and the newly chosen model is left alone.
  {
    const choice = `localStorage.setItem("manual-playground-model", "1.7b");`;
    const session = await openPage(browser, origin, worker, { colorScheme: "light", init: [choice] });
    const { page } = session;
    const tab = await openPanel(page);
    await tab.locator(".playground__run").first().click();
    const dialog = page.locator("dialog.playground-setup[open]");
    await dialog.waitFor();
    assert.match((await dialog.textContent()) ?? "", /Download Qwen3 1\.7B/);
    await fromAnotherTab(session.context, origin, "manual-playground-model", "4b");
    await bar(tab)
      .locator(".playground-models__toggle", { hasText: /Qwen3 4B/ })
      .waitFor();
    await dialog.locator(".playground-setup__download").click();
    assert.equal(await result(tab), "Not run: you chose another model.");
    assert.deepEqual(session.counts(), { worker: 0, weights: 0 }, "the dialog's model loaded after the switch");
    assert.match((await pickerOf(tab)).toggle, /Qwen3 4B.*Download needed/, "the newly chosen model changed state");
    assert.equal(await page.evaluate(() => localStorage.getItem("manual-playground-model-ready")), null);
    results.push(
      "switched: a switch while the dialog is open loads nothing, and the Run says another model was chosen",
    );
    await session.context.close();
  }
  // Another tab removes a model this page downloaded, deleting its files: this page's next Run checks the cache and asks.
  {
    const session = await openPage(browser, origin, worker, { colorScheme: "light" });
    const { page } = session;
    const tab = await openPanel(page);
    await downloadBoth(page, tab);
    await removeFromAnotherTab(session.context, origin);
    await chooseIn(page, tab, "1.7b");
    await bar(tab)
      .locator(".playground-models__toggle", { hasText: /Qwen3 1\.7B.*Download needed/ })
      .waitFor();
    const weights = session.counts().weights;
    assert.equal(await runOutcome(page, tab), "dialog", "the removed model ran without the dialog");
    assert.match((await page.locator("dialog.playground-setup").textContent()) ?? "", /Download Qwen3 1\.7B/);
    assert.equal(session.counts().weights, weights, "the removed model downloaded again before the dialog");
    await page.keyboard.press("Escape");
    results.push("removed elsewhere: after another tab deletes a model this page downloaded, Run asks again");
    await session.context.close();
  }
  // Another tab clears localStorage but the files stay cached: this page's next Run loads them without the dialog.
  {
    const session = await openPage(browser, origin, worker, { colorScheme: "light" });
    const { page } = session;
    const tab = await openPanel(page);
    await downloadBoth(page, tab);
    const other = await session.context.newPage();
    await other.goto(`${origin}/`);
    await other.evaluate(() => localStorage.clear());
    await other.close();
    await chooseIn(page, tab, "1.7b");
    const outcome = await runOutcome(page, tab);
    assert.match(outcome, /^Finished against Qwen3 1\.7B on this device/, "cleared storage made Run ask again");
    results.push("cleared storage: with the files still cached, Run loads the model without the dialog");
    await session.context.close();
  }
  // A confirmed download is interrupted, and another tab chooses and downloads Qwen3 4B: the next Run resumes 1.7B.
  {
    const choice = `localStorage.setItem("manual-playground-model", "1.7b");`;
    const session = await openPage(browser, origin, worker, { colorScheme: "light", init: [choice], failWeights: 1 });
    const { page } = session;
    const tab = await openPanel(page);
    assert.equal(await runOutcome(page, tab), "dialog");
    await page.locator("dialog.playground-setup[open] .playground-setup__download").click();
    assert.match(await result(tab), /^Stopped with an error: /, "the interrupted download did not fail");
    await fromAnotherTab(session.context, origin, "manual-playground-model", "4b");
    await bar(tab)
      .locator(".playground-models__toggle", { hasText: /Qwen3 4B/ })
      .waitFor();
    const ready = JSON.stringify({ "4b": "a5c9fab855e3ccbdfed2e7e69683d75f30332161" });
    await fromAnotherTab(session.context, origin, "manual-playground-model-ready", ready);
    await chooseIn(page, tab, "1.7b");
    const outcome = await runOutcome(page, tab);
    assert.match(outcome, /^Finished against Qwen3 1\.7B on this device/, "the interrupted download asked again");
    results.push(
      "interrupted: a confirmed download resumes at the next Run without the dialog, after another tab's events",
    );
    await session.context.close();
  }
  // No localStorage: the picker still chooses and Run still asks.
  {
    const session = await openPage(browser, origin, worker, { colorScheme: "light", init: [WITHOUT_STORAGE] });
    const tab = await openPanel(session.page);
    assert.match((await pickerOf(tab)).toggle, /Scripted model/);
    await bar(tab).locator(".playground-models__toggle").click();
    await bar(tab).locator('.playground-models__radio[value="4b"]').check();
    assert.match((await pickerOf(tab)).toggle, /Qwen3 4B/);
    await tab.locator(".playground__run").first().click();
    await session.page.locator("dialog.playground-setup[open]").waitFor();
    assert.match((await session.page.locator("dialog.playground-setup").textContent()) ?? "", /Qwen3-4B/);
    results.push("no localStorage: the picker chooses and Run asks before the download");
    await session.context.close();
  }
  // The scripted choice runs at once, with no dialog and no engine; the other harnesses' tabs name the scripted model and leave the picker out of the row.
  {
    const session = await openPage(browser, origin, worker, { colorScheme: "light" });
    const tab = await openPanel(session.page);
    await bar(tab).locator(".playground-models__toggle").click();
    await bar(tab).locator('.playground-models__radio[value="scripted"]').check();
    await tab.locator(".playground__run").first().click();
    assert.match(await result(tab), /^Finished: \d+ checks held/);
    assert.equal(await session.page.locator("dialog.playground-setup[open]").count(), 0);
    assert.deepEqual(session.counts(), { worker: 0, weights: 0 });
    // The AI SDK's tabs use the picker as our SDK's do.
    const tabs = await runnableTabs(session.page);
    const aiSdk = tabs.filter((t) => t.path.startsWith("verify/vercel-ai-sdk/"));
    assert.ok(aiSdk.length > 0, "the chapter's tabs include an AI SDK listing");
    for (const t of aiSdk) assert.ok(t.picker, `${t.path} does not use the picker`);
    await session.context.close();
    // OpenAI Agents and LangChain tabs show the scripted model and no picker.
    const other = await openPage(browser, origin, worker, { colorScheme: "light", chapter: OTHER_CHAPTER });
    await openPanel(other.page, OTHER_LISTING);
    const others = (await runnableTabs(other.page)).filter((t) => !t.picker);
    assert.ok(others.length > 0, "the chapter's tabs include an OpenAI Agents listing");
    for (const t of others) {
      assert.match(t.path, /^verify\/(openai-agents-sdk|langchain)\//);
      assert.match(t.line, /scripted model\. Only our SDK's and the AI SDK's listings/);
    }
    await other.context.close();
    results.push(
      `scripted: no dialog, no engine; ${aiSdk.length} AI SDK tabs show the picker, ${others.length} other harness tabs the scripted model`,
    );
  }
  // Without WebGPU the local models are off and the scripted model is chosen.
  {
    const noGpu = `Object.defineProperty(Navigator.prototype, "gpu", { configurable: true, get: () => undefined });`;
    const session = await openPage(browser, origin, worker, { colorScheme: "light", init: [noGpu] });
    const tab = await openPanel(session.page);
    await bar(tab).locator('.playground-models__radio[value="scripted"]:checked').waitFor({ state: "attached" });
    assert.equal(await bar(tab).locator('.playground-models__radio[value="1.7b"]').isDisabled(), true);
    assert.match((await pickerOf(tab)).groups[1]?.models[0]?.detail ?? "", /Needs WebGPU/);
    results.push("no WebGPU: the local models are off and the scripted model is chosen");
    await session.context.close();
  }
  return results;
}

export async function checkPicker(playwright, { channel, shots } = {}) {
  const manifest = JSON.parse(readFileSync(`${dist}playground/manifest.json`, "utf8"));
  const downloads = manifest.localModel?.models;
  assert.deepEqual(Object.keys(downloads ?? {}), ["1.7b", "4b"], "the manifest carries each model's download");
  const worker = { url: manifest.localModel.worker.url, text: await stubWorker() };
  if (shots) mkdirSync(shots, { recursive: true });
  const { origin, close } = await serveBook(() => dist);
  const browser = await playwright.chromium.launch({ env: browserEnv, ...(channel === undefined ? {} : { channel }) });
  try {
    const results = [];
    for (const colorScheme of ["light", "dark"]) {
      results.push(...(await checkTheme(browser, origin, worker, downloads, colorScheme, shots)));
    }
    results.push(...(await checkEdges(browser, origin, worker)));
    return results;
  } finally {
    await browser.close();
    close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    // pnpm passes the `--` of `pnpm check:… -- --channel chrome` through; it separates nothing here.
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      playwright: { type: "string", default: process.env.PLAYWRIGHT_CORE },
      channel: { type: "string" },
      shots: { type: "string" },
    },
  });
  const playwright = loadPlaywright(values.playwright === undefined ? undefined : resolve(values.playwright));
  const results = await checkPicker(playwright, {
    channel: values.channel,
    shots: values.shots === undefined ? undefined : resolve(values.shots),
  });
  for (const line of results) console.log(`ok - ${line}`);
  console.log(`check:playground-picker: ${results.length} checks passed against a stub engine`);
}
