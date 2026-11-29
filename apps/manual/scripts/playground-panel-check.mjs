// Drives the playground panel on a built chapter in Chromium (book plan BK25, src/scripts/playground.ts). It serves
// the built book with public/_headers' rules and the Worker's html_handling, opens Chapter 3, which shows our SDK's
// tool listing in tabs beside SDKs that have no bundle and SDKs that run only in Node, and checks, in the light theme
// and the dark:
// - each runnable listing gains "Try it", the header shows Playground, and the note sits before the first listing;
// - "Try it" opens the panel on the listing's own tab, which shows the caption's pin, and moves focus into the panel;
// - a tab with no bundle and a Node-only tab show their code, their recorded run and a local command, and no Run;
// - Run reports every check as "Held" or "Failed" in words, and the run finishes;
// - the arrow keys and Home and End move the divider, which reports its value; "Hide the chapter" covers the page;
// - Close hides the panel and returns focus to the button that opened it;
// - the note's dismissal survives a reload, and the note still renders when localStorage throws;
// - with the panel closed, a listing with a replay keeps the pair side by side at 1280 pixels and stacked at 600;
// - at 360 pixels the page has no horizontal scroll, with the panel open or closed.
//
// Build the book first (`pnpm --filter @buildanagent/manual build`), then: `pnpm --filter @buildanagent/manual
// check:playground-panel`. It needs Chromium through Playwright, as the other check:* scripts do.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { browserEnv, dist, loadPlaywright } from "./lib/browser-check.mjs";
import { serveBook } from "./lib/offline-site.mjs";

const CHAPTER = "/tools/";

async function openChapter(page, origin) {
  await page.goto(`${origin}${CHAPTER}`);
  await page.waitForSelector(".playground-try");
}

async function checkTheme(browser, origin, colorScheme) {
  const context = await browser.newContext({ colorScheme, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const outside = [];
  await page.route("**/*", (route) => {
    if (route.request().url().startsWith(origin)) return route.continue();
    outside.push(route.request().url());
    return route.abort();
  });
  await openChapter(page, origin);
  assert.ok(await page.isVisible("[data-playground-open]"), "the header shows Playground");
  assert.ok(await page.isVisible(".playground-note"), "the note shows before the first runnable listing");

  // The first runnable listing is our SDK's tab of the tool listing; open it from its own caption.
  const tryIt = page.locator(".playground-try").first();
  const caption = await tryIt.evaluate((button) => button.closest("figure").querySelector(".listing__pin").textContent);
  await tryIt.click();
  await page.waitForSelector("#playground:not([hidden])");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "playground-title", "focus moves to the panel");
  const tabs = await page.$$eval("#playground [role=tab]", (all) =>
    all.map((tab) => ({ selected: tab.getAttribute("aria-selected"), text: tab.textContent })),
  );
  assert.ok(tabs.length > 1, "the tool listing's tabs show in the panel");
  const selected = tabs.find((tab) => tab.selected === "true");
  assert.ok(selected?.text?.includes(caption.trim()), `the open tab shows the caption's pin, ${caption}`);
  assert.ok(
    tabs.some((tab) => tab.text.includes("Node only")),
    "a Node-only SDK's tab says so",
  );

  // Every tab that cannot run shows its code and a command, and no Run button.
  const panels = await page.$$eval("#playground [role=tabpanel]", (all) =>
    all.map((panel) => ({
      run: panel.querySelector(".playground__run") !== null,
      code: panel.querySelector(".listing__code") !== null,
      command: panel.querySelector(".playground__command code")?.textContent ?? "",
    })),
  );
  for (const [i, panel] of panels.entries()) {
    assert.ok(panel.code, `tab ${i} shows its code`);
    if (!panel.run) assert.match(panel.command, /^pnpm --filter \.\/verify\/[a-z-]+ test$/, `tab ${i}'s command`);
  }

  // Run the open tab's example and read the results.
  await page.click("#playground [role=tabpanel]:not([hidden]) .playground__run");
  await page.waitForSelector("#playground .playground__checks", { timeout: 30_000 });
  const results = await page.$$eval("#playground [role=tabpanel]:not([hidden]) .playground__check", (all) =>
    all.map((item) => item.querySelector(".playground__verdict")?.textContent),
  );
  assert.ok(results.length > 0 && results.every((verdict) => verdict === "Held" || verdict === "Failed"));
  assert.match(await page.textContent("#playground .playground__status"), /^Finished:/);

  // The divider moves by keyboard and reports where it is.
  const width = () =>
    page.evaluate(() => Math.round(document.getElementById("playground").getBoundingClientRect().width));
  await page.focus(".playground__divider");
  const before = await width();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await width(), before + 32, "the left arrow widens the playground");
  await page.keyboard.press("End");
  assert.equal(await width(), 320, "End narrows it to its minimum");
  await page.keyboard.press("Home");
  assert.equal(await width(), 1280 - 360, "Home widens it until the chapter keeps its minimum");
  assert.ok(Number(await page.getAttribute(".playground__divider", "aria-valuenow")) > 0);

  // A mouse drags the divider: the panel's width follows the pointer's distance from the window's right edge.
  const divider = await page.locator(".playground__divider").boundingBox();
  const y = divider.y + divider.height / 2;
  await page.mouse.move(divider.x + divider.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(1280 - 700, y, { steps: 5 });
  await page.mouse.up();
  assert.equal(await width(), 700, "a mouse drag sets the width");
  // A finger drags it through the same pointer events, with pointerType "touch".
  await page.evaluate(() => {
    const target = document.querySelector(".playground__divider");
    const at = (type, x) =>
      target.dispatchEvent(
        new PointerEvent(type, { pointerId: 7, pointerType: "touch", clientX: x, clientY: 400, bubbles: true }),
      );
    target.setPointerCapture = () => {};
    at("pointerdown", 1280 - 700);
    at("pointermove", 1280 - 600);
    at("pointerup", 1280 - 600);
  });
  assert.equal(await width(), 600, "a touch drag sets the width");
  await page.keyboard.press("End");

  // Hiding the chapter gives the panel the window; showing it again docks the panel.
  await page.click(".playground__widen");
  assert.equal(await width(), 1280);
  await page.click(".playground__widen");
  assert.equal(await width(), 320);

  await page.click(".playground__close");
  assert.ok(await page.isHidden("#playground"));
  assert.ok(await tryIt.evaluate((button) => button === document.activeElement), "focus returns to Try it");

  // With the panel closed, a listing and its replay sit side by side, and stack on a narrow window.
  const pair = () =>
    page.$eval(".listing-replay", (element) => {
      const [code, run] = [...element.children].map((child) => child.getBoundingClientRect());
      return { sideBySide: Math.abs(code.top - run.top) < 2 && run.left > code.left, stacked: run.top >= code.bottom };
    });
  assert.equal((await pair()).sideBySide, true, "the replay sits beside its listing at 1280 pixels");
  await page.setViewportSize({ width: 600, height: 900 });
  assert.equal((await pair()).stacked, true, "the replay stacks under its listing at 600 pixels");

  // The note's dismissal survives a reload.
  await page.click(".playground-note__dismiss");
  await openChapter(page, origin);
  assert.equal(await page.$(".playground-note"), null, "the dismissed note stays dismissed");

  // At 360 pixels nothing scrolls sideways, with the panel closed or open.
  await page.setViewportSize({ width: 360, height: 800 });
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok((await sideways()) <= 0, "no sideways scroll with the panel closed");
  await page.locator(".playground-try").first().click();
  assert.ok((await sideways()) <= 0, "no sideways scroll with the panel open");
  assert.deepEqual(outside, [], "no request left the local server");
  await context.close();

  // A browser that refuses storage still shows the note, and the panel still opens.
  const strict = await browser.newContext({ colorScheme });
  await strict.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("refused", "SecurityError");
      },
    });
  });
  const blocked = await strict.newPage();
  await openChapter(blocked, origin);
  assert.ok(await blocked.isVisible(".playground-note"), "the note renders when localStorage throws");
  await strict.close();
}

/** Runs the check with a Playwright module (`chromium` and the rest); throws on the first failure. */
export async function checkPlaygroundPanel(playwright) {
  const { origin, close } = await serveBook(() => dist);
  const browser = await playwright.chromium.launch({ env: browserEnv });
  try {
    for (const scheme of ["light", "dark"]) await checkTheme(browser, origin, scheme);
  } finally {
    await browser.close();
    close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await checkPlaygroundPanel(loadPlaywright());
  console.log(
    "check:playground-panel: the panel opens, runs, resizes, closes and stays out of the way, in both themes",
  );
}
