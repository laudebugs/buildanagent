// Drives the playground panel on a built chapter in Chromium (book plan BK25, src/scripts/playground.ts). It serves
// the built book with public/_headers' rules and the Worker's html_handling, opens Chapter 3, which shows our SDK's
// tool listing in tabs beside SDKs that have no bundle and SDKs that run only in Node, and checks, in the light theme
// and the dark:
// - each runnable listing gains "Try it", the header shows Playground, and the note sits before the first listing;
// - "Try it" opens the panel on the listing's own tab, whose tip gives the caption's pin, and moves focus into the panel;
// - the tabs that run come first, one line sets the others apart, and Escape dismisses a tip shown by hover;
// - the listing picker's list moves by Home and End and closes on Escape, a press outside it or a Tab out of it;
// - a tab with no bundle and a Node-only tab show their code, their recorded run and a local command, and no Run;
// - Run reports every check as "Held" or "Failed" in words, and the run finishes;
// - the arrow keys and Home and End move the divider, which reports its value; "Hide the chapter" covers the page;
// - Close hides the panel and returns focus to the button that opened it;
// - the note's dismissal survives a reload, and the note still renders when localStorage throws;
// - with the panel closed, a listing with a replay keeps the pair side by side at 1280 pixels and stacked at 600;
// - at 360 pixels the page has no horizontal scroll, with the panel open or closed;
// - while the panel sits beside the chapter, a card stands in for the listing it shows: "Show here" swaps the card for
//   the listing and "Hide it" swaps back, a folded, widened, narrow or closed panel leaves the listing in place, and a
//   link to the listing scrolls to its card.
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
  // These runs check the scripted model; the reader's choice says so, so a browser with WebGPU never asks to download
  // the default local model (check:playground-picker covers that).
  await context.addInitScript(() => localStorage.setItem("manual-playground-model", "scripted"));
  const page = await context.newPage();
  const outside = [];
  await page.route("**/*", (route) => {
    if (route.request().url().startsWith(origin)) return route.continue();
    outside.push(route.request().url());
    return route.abort();
  });
  await openChapter(page, origin);
  assert.ok(await page.isVisible("[data-playground-button]"), "the header shows Playground");
  assert.ok(await page.isVisible(".playground-note"), "the note shows before the first runnable listing");

  // The first runnable listing is our SDK's tab of the tool listing; open it from its own caption.
  const tryIt = page.locator(".playground-try").first();
  const [caption, file] = await tryIt.evaluate((button) => {
    const figure = button.closest("figure");
    return [figure.querySelector(".listing__pin").textContent.trim(), figure.dataset.playgroundFile];
  });
  // The pin the bundle was built from, from the manifest, must be the caption's.
  const manifestPin = await page.evaluate(
    async (path) => (await (await fetch("/playground/manifest.json")).json()).examples[path]?.pin,
    file,
  );
  assert.equal(manifestPin, caption, "the bundle's pin is the caption's");
  assert.equal(await tryIt.getAttribute("aria-expanded"), "false");
  await tryIt.click();
  assert.equal(await tryIt.getAttribute("aria-expanded"), "true", "Try it says its panel is open");
  await page.waitForSelector("#playground:not([hidden])");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "playground-title", "focus moves to the panel");
  const tabs = await page.$$eval("#playground [role=tab]", (all) =>
    all.map((tab) => ({
      selected: tab.getAttribute("aria-selected"),
      text: tab.textContent,
      tip: tab.querySelector(".playground__tab-tip")?.textContent ?? "",
    })),
  );
  assert.ok(tabs.length > 1, "the tool listing's tabs show in the panel");
  const selected = tabs.find((tab) => tab.selected === "true");
  assert.ok(selected?.tip.includes(caption), `the open tab's tip gives the caption's pin, ${caption}`);
  // The tabs that run come first, and one line sets the others apart after them.
  const order = await page.$$eval("#playground [role=tab]", (all) =>
    all.map((tab) => ({
      runs: document.getElementById(tab.getAttribute("aria-controls"))?.dataset.availability === "runnable",
      apart: tab.classList.contains("playground__tab--apart"),
    })),
  );
  const firstApart = order.findIndex((tab) => !tab.runs);
  assert.ok(firstApart > 0, "a runnable tab comes before the tabs that cannot run");
  assert.ok(
    order.slice(firstApart).every((tab) => !tab.runs),
    "no runnable tab comes after one that cannot run",
  );
  assert.deepEqual(
    order.map((tab, i) => tab.apart === (i === firstApart)),
    order.map(() => true),
    "one line, before the first tab that cannot run",
  );
  assert.ok(
    tabs.some((tab) => tab.text.includes("Node only")),
    "a Node-only SDK's tab says so",
  );

  // A Node-only tab says so in a strip under its code, with no Run, and leaves the model row; our SDK's tab comes back.
  const tabButtons = page.locator("#playground [role=tab]");
  await tabButtons.filter({ hasText: "Node only" }).first().click();
  const strip = page.locator("#playground [role=tabpanel]:not([hidden]) .playground__node-strip");
  assert.match((await strip.textContent()) ?? "", /Node only.*Read-only: this SDK starts a process/);
  assert.equal(await page.locator("#playground .playground__controls-group--model").isHidden(), true, "no model row");
  await tabButtons.first().click();
  assert.equal(
    await page.locator("#playground .playground__controls-group--model").isVisible(),
    true,
    "the model row is back",
  );

  // A runnable tab has Run and no command; every other tab shows its code, its recorded run where its listing has
  // one, and its command, and has no Run.
  const panels = await page.$$eval("#playground [role=tabpanel]", (all) =>
    all.map((panel) => ({
      availability: panel.dataset.availability,
      file: panel.querySelector(".playground__path")?.textContent ?? "",
      run: panel.querySelector(".playground__run") !== null,
      code: panel.querySelector(".listing__code") !== null,
      replay: panel.querySelector(".playground__replay") !== null,
      command: panel.querySelector(".playground__command code")?.textContent ?? "",
    })),
  );
  // The panel puts the tabs that run first, so a tab's replay is found by its file, not by its place. Only the tab block
  // the panel opened on counts: the chapter shows the same files again in later blocks, some with a replay.
  const block = await tryIt.evaluate((button) =>
    button.closest(".tabs") === null
      ? undefined
      : [...button.closest(".tabs").querySelectorAll("figure[data-playground-file]")].map((figure) => [
          figure.dataset.playgroundFile,
          figure.closest(".listing-replay") !== null,
        ]),
  );
  assert.ok(block !== undefined, "the chapter's first Try it sits in a tab block");
  const replays = Object.fromEntries(block);
  assert.ok(
    panels.some((panel) => panel.availability === "node-only"),
    "the tool listing has a Node-only tab",
  );
  for (const [i, panel] of panels.entries()) {
    assert.ok(panel.code, `tab ${i} shows its code`);
    assert.equal(panel.run, panel.availability === "runnable", `tab ${i} has Run only if it can run`);
    if (panel.availability === "runnable") continue;
    assert.match(panel.command, /^pnpm --filter \.\/verify\/[a-z-]+ test$/, `tab ${i}'s command`);
    assert.equal(
      panel.replay,
      replays[panel.file] ?? false,
      `tab ${i} shows its recorded run when its listing has one`,
    );
  }

  // Docked at the default width, the header lays itself out for the width beside the panel: at 1280 pixels less the
  // panel it is a phone's header, and nothing in it runs under the panel.
  const header = () =>
    page.$eval(".site-header", (element) => ({
      right: element.getBoundingClientRect().right,
      overflow: element.scrollWidth - element.clientWidth,
      nav: getComputedStyle(element.querySelector(".site-header__nav")).display,
      panel: document.getElementById("playground").getBoundingClientRect().left,
    }));
  const docked = await header();
  assert.ok(docked.right <= docked.panel + 1, "the header ends where the panel begins");
  assert.ok(docked.overflow <= 0, "nothing in the header overflows it");
  assert.equal(docked.nav, "none", "a header too narrow for its desktop row shows the phone row");
  const line = await page.$eval("[data-reading-progress]", (element) => element.getBoundingClientRect().right);
  assert.ok(line <= docked.panel + 1, "the reading progress line ends where the panel begins");

  // The panel's header is as tall as the page's. It and the row under it stay in view while the content scrolls. The
  // row's headings say what each control chooses, and the listing picker names the open listing in two lines.
  // A short window, so the panel's content is taller than the panel.
  await page.setViewportSize({ width: 1280, height: 480 });
  // The page header's height, the panel header's, the space between that header and the row under it, and how far the
  // panel's content overflows the panel. Heights compare within a pixel, since a layout can place a box at a fraction
  // of one.
  const headOf = () =>
    page.evaluate(() => {
      const inner = document.querySelector("#playground .playground__inner");
      const head = document.querySelector("#playground .playground__head").getBoundingClientRect();
      return {
        page: Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height")),
        head: head.height,
        gap: document.querySelector("#playground .playground__controls").getBoundingClientRect().top - head.bottom,
        overflow: inner.scrollHeight - inner.clientHeight,
      };
    });
  const chrome = await headOf();
  const text = (selector) => page.$$eval(selector, (all) => all.map((node) => node.textContent));
  const labels = await text("#playground .playground__controls-label");
  const listing = await text("#playground .playground-listings__toggle .playground-listings__lines > span");
  assert.ok(Math.abs(chrome.head - chrome.page) < 1, `the panel's header is as tall as the page's, at ${chrome.head}`);
  assert.deepEqual(labels, ["Choose an SDK", "Model to run"]);
  assert.equal(listing.length, 2, "the listing picker shows a number and a name");
  assert.match(listing[0], /^Listings? \d/);
  assert.ok(chrome.overflow > 0, "the panel's content scrolls, so the sticky rows have something to stay above");
  const stuck = await page.evaluate(() => {
    const inner = document.querySelector("#playground .playground__inner");
    inner.scrollTop = inner.scrollHeight;
    const top = (selector) =>
      document.querySelector(selector).getBoundingClientRect().top - inner.getBoundingClientRect().top;
    return { head: top("#playground .playground__head"), bar: top("#playground .playground__controls") };
  });
  assert.ok(Math.abs(stuck.head) < 1, `the header stays at the top of the panel, at ${stuck.head}`);
  assert.ok(Math.abs(stuck.bar - chrome.page) < 1, `the row stays under the header, at ${stuck.bar}`);
  await page.evaluate(() => {
    document.querySelector("#playground .playground__inner").scrollTop = 0;
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  const listingToggle = page.locator("#playground .playground-listings__toggle");
  assert.ok(await listingToggle.isEnabled(), "Chapter 3 offers more than one group of listings");
  await listingToggle.click();
  assert.ok((await page.locator("#playground .playground-listings__option").count()) > 0, "the list shows listings");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#playground:not([hidden])").count(), 1, "Escape closes the list, not the panel");
  const list = page.locator("#playground .playground-listings__list");
  assert.equal(await list.isHidden(), true);
  // The arrow keys move through the list; a press outside it, or a Tab out of it, closes it.
  await listingToggle.press("ArrowDown");
  const focusedOption = () =>
    page.evaluate(() => [...document.querySelectorAll(".playground-listings__option")].indexOf(document.activeElement));
  const opened = await focusedOption();
  await page.keyboard.press("End");
  const options = await page.locator("#playground .playground-listings__option").count();
  assert.equal(await focusedOption(), options - 1, `End moves to the last listing, from ${opened}`);
  await page.keyboard.press("Home");
  assert.equal(await focusedOption(), 0, "Home moves to the first listing");
  await page.locator("#playground .playground__body").click({ position: { x: 4, y: 4 } });
  assert.equal(await list.isHidden(), true, "a press outside the list closes it");
  await listingToggle.click();
  await page.keyboard.press("Tab");
  assert.equal(await list.isHidden(), true, "a Tab out of the list closes it");

  // A tab's tip shows on hover, and Escape dismisses it while focus is elsewhere, leaving the panel open.
  const hovered = page.locator("#playground [role=tab]").nth(1);
  await page.focus("#playground-title");
  await hovered.hover();
  const tip = hovered.locator(".playground__tab-tip");
  assert.equal(await tip.isVisible(), true, "hovering a tab shows its tip");
  await page.keyboard.press("Escape");
  assert.equal(await tip.isVisible(), false, "Escape dismisses a tip shown by hover");
  assert.equal(await page.locator("#playground").isHidden(), false, "Escape on a tip leaves the panel open");
  await page.mouse.move(0, 0);

  // The divider's grab area reaches over the chapter's edge, and a pointer over it tints it.
  const grab = await page.locator(".playground__divider").boundingBox();
  await page.mouse.move(grab.x - 4, grab.y + grab.height / 2);
  assert.ok(
    await page.$eval(".playground__divider", (element) => element.matches(":hover")),
    "the pointer just left of the divider takes hold of it",
  );
  assert.notEqual(
    await page.$eval(".playground__divider", (element) => getComputedStyle(element).backgroundColor),
    "rgba(0, 0, 0, 0)",
    "a pointer over the divider tints it",
  );

  // Run the open tab's example and read the results.
  await page.click("#playground [role=tabpanel]:not([hidden]) .playground__run");
  await page.waitForSelector("#playground .playground__checks", { timeout: 30_000 });
  const results = await page.$$eval("#playground [role=tabpanel]:not([hidden]) .playground__check", (all) =>
    all.map((item) => item.querySelector(".playground__verdict")?.textContent),
  );
  assert.ok(results.length > 0 && results.every((verdict) => verdict === "Held" || verdict === "Failed"));
  assert.match(await page.textContent("#playground .playground__status"), /^Finished:/);

  // With the run's results added and a window shorter than the tab, the panel's header must keep the page header's
  // height. A header that shrinks (it lost 15 pixels) leaves a gap under it, so the row beneath must sit flush.
  for (const width of [1280, 700]) {
    await page.setViewportSize({ width, height: 480 });
    // Scrolled to the end, where content showing through a gap would be visible.
    await page.evaluate(() => {
      const inner = document.querySelector("#playground .playground__inner");
      inner.scrollTop = inner.scrollHeight;
    });
    const afterRun = await headOf();
    assert.ok(afterRun.overflow > 0, `at ${width} the tab with its results is taller than the panel`);
    assert.ok(
      Math.abs(afterRun.head - afterRun.page) < 1,
      `at ${width} the panel's header is ${afterRun.head} pixels, the page's ${afterRun.page}`,
    );
    assert.ok(Math.abs(afterRun.gap) < 1, `at ${width} a gap of ${afterRun.gap} opens under the panel's header`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // The divider moves by keyboard and reports where it is.
  const width = () =>
    page.evaluate(() => Math.round(document.getElementById("playground").getBoundingClientRect().width));
  await page.focus(".playground__divider");
  const before = await width();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await width(), before + 32, "the left arrow widens the playground");
  await page.keyboard.press("End");
  assert.equal(await width(), 320, "End narrows it to its minimum");
  const shownNames = () =>
    page.$$eval("#playground [role=tab]", (all) =>
      all.map((tab) => getComputedStyle(tab.querySelector(".playground__tab-name")).display !== "none"),
    );
  assert.deepEqual(
    (await shownNames()).filter(Boolean).length,
    1,
    "a narrow panel names only the open SDK and shows the others as marks",
  );
  await page.keyboard.press("Home");
  assert.equal(await width(), 1280 - 360, "Home widens it until the chapter keeps its minimum");
  assert.ok((await shownNames()).every(Boolean), "a wide panel names every SDK");
  const range = await page.$eval(".playground__divider", (divider) =>
    ["aria-valuemin", "aria-valuenow", "aria-valuemax"].map((name) => Number(divider.getAttribute(name))),
  );
  assert.equal(range[1], range[2], "at its widest the divider reports its maximum");
  await page.keyboard.press("End");
  const narrow = await page.getAttribute(".playground__divider", "aria-valuenow");
  assert.equal(Number(narrow), range[0], "at its narrowest it reports its minimum");
  await page.keyboard.press("Home");

  // A mouse drags the divider: the panel's width follows the pointer's distance from the window's right edge.
  const divider = await page.locator(".playground__divider").boundingBox();
  const y = divider.y + divider.height / 2;
  await page.mouse.move(divider.x + divider.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(1280 - 700, y, { steps: 5 });
  await page.mouse.up();
  assert.equal(await width(), 700, "a mouse drag sets the width");
  // A drag with pointerType "touch" takes the same path. These are synthetic pointer events, so real touch input
  // and touch-action stay untested here.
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

  // Hiding the chapter gives the panel the window and makes the page behind it inert; showing it again docks it.
  const inert = () => page.evaluate(() => document.querySelector("main").inert);
  await page.click(".playground__widen");
  assert.equal(await width(), 1280);
  assert.equal(await inert(), true, "the page under a covering panel is inert");
  await page.click(".playground__widen");
  assert.equal(await width(), 320);
  assert.equal(await inert(), false);

  // Closing while the chapter is hidden resets the button, so the panel reopens docked and saying so.
  await page.click(".playground__widen");
  await page.click(".playground__close");
  await tryIt.click();
  assert.equal(await page.textContent(".playground__widen span"), "Hide the chapter");
  assert.equal(await page.getAttribute(".playground__widen", "aria-label"), "Hide the chapter");

  // Folding leaves a rail that brings the panel back; the chapter gets the width.
  await page.click(".playground__fold");
  assert.equal(await width(), 48, "the folded panel is a rail");
  assert.ok(await page.evaluate(() => document.activeElement?.classList.contains("playground__unfold")));
  await page.click(".playground__unfold");
  assert.equal(await width(), 320, "the rail restores the panel");

  await page.click(".playground__close");
  assert.ok(await page.isHidden("#playground"));
  // The header is fitted again by a ResizeObserver, which runs before the next frame is painted.
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector(".site-header__nav")).display === "flex",
    undefined,
    { timeout: 2000 },
  );
  assert.ok(await tryIt.evaluate((button) => button === document.activeElement), "focus returns to Try it");
  assert.equal(await tryIt.getAttribute("aria-expanded"), "false");

  // The header's button opens it too, and Escape closes it and returns focus there.
  await page.click("[data-playground-button]");
  await page.waitForSelector("#playground:not([hidden])");
  assert.equal(await page.getAttribute("[data-playground-button]", "aria-expanded"), "true");
  await page.keyboard.press("Escape");
  assert.ok(await page.isHidden("#playground"), "Escape closes the panel");
  assert.ok(
    await page.evaluate(() => document.activeElement?.hasAttribute("data-playground-button")),
    "focus returns to the header's button",
  );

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
  assert.equal(await inert(), true, "on a phone the panel covers the page, which is inert");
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
  await blocked.locator(".playground-try").first().click();
  await blocked.waitForSelector("#playground:not([hidden])");
  await blocked.focus(".playground__divider");
  await blocked.keyboard.press("End");
  assert.equal(
    await blocked.evaluate(() => Math.round(document.getElementById("playground").getBoundingClientRect().width)),
    320,
    "the panel opens and resizes when localStorage throws",
  );
  await strict.close();

  // When the manifest cannot load, the page shows no playground at all.
  const broken = await browser.newContext({ colorScheme });
  const missing = await broken.newPage();
  await missing.route(`${origin}/playground/manifest.json`, (route) => route.fulfill({ status: 500, body: "" }));
  await missing.goto(`${origin}${CHAPTER}`);
  await missing.waitForLoadState("networkidle");
  assert.equal(await missing.$(".playground-try"), null, "no Try it without a manifest");
  assert.ok(await missing.isHidden("[data-playground-button]"), "no header button without a manifest");
  await broken.close();
}

/** The card that stands in for the listing the docked playground shows (src/scripts/playground-listing-card.ts). */
async function checkListingCard(browser, origin, colorScheme) {
  const context = await browser.newContext({ colorScheme, viewport: { width: 1280, height: 900 } });
  await context.addInitScript(() => localStorage.setItem("manual-playground-model", "scripted"));
  const page = await context.newPage();
  await openChapter(page, origin);
  const tryIt = page.locator(".playground-try").first();
  // The listing's whole group: its tab block, or the figure alone.
  const card = page.locator(".playground-card");
  const hidden = () =>
    tryIt.evaluate(
      (button) => getComputedStyle(button.closest(".tabs") ?? button.closest("figure")).display === "none",
    );

  assert.equal(await card.count(), 0, "no card while the panel is closed");
  assert.equal(await hidden(), false, "the listing shows while the panel is closed");

  await tryIt.click();
  await page.waitForSelector("#playground:not([hidden])");
  assert.equal(await card.count(), 1, "one card stands in for the listing the panel shows");
  assert.equal(await hidden(), true, "the listing is hidden in the chapter while the panel shows it");
  const text = (await card.textContent()) ?? "";
  assert.match(
    text,
    /^Listings? [\d.]+(–[\d.]+)? · open in the playground/,
    "the card names the listing and says where it is",
  );
  assert.match(text, /SDKs: /, "the card for a tab block names its tabs");
  assert.ok((await card.boundingBox())?.height > 40, "the card takes room in the chapter");

  // A link to the hidden listing, in the form the book writes its references, scrolls to the card instead of to
  // nothing, and the address and history still update. The last such link is the one farthest from the card.
  const inView = () =>
    card.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return box.bottom > 0 && box.top < window.innerHeight;
    });
  const id = await page.evaluate(
    () => document.querySelector(".playground-card").nextElementSibling.querySelector("figure").id,
  );
  const links = page.locator(`a[href="${CHAPTER}#${id}"]`);
  assert.ok((await links.count()) > 1, "the chapter links to the listing the panel shows");
  await links.last().scrollIntoViewIfNeeded();
  assert.equal(await inView(), false, "the card is out of view before the link is followed");
  await links.last().click();
  assert.equal(await inView(), true, "a link to the hidden listing brings its card into view");
  assert.equal(new URL(page.url()).hash, `#${id}`, "following the link updates the address");
  // Arriving at the address by history, with the panel docked, finds the card as well.
  await page.evaluate(() => {
    history.replaceState(null, "", location.pathname);
    window.scrollTo(0, 0);
  });
  assert.equal(await inView(), false);
  await page.evaluate((target) => {
    location.hash = target;
  }, id);
  assert.equal(await inView(), true, "a change of the address to the hidden listing brings its card into view");
  // A click that opens the link elsewhere is left to the browser.
  await page.evaluate(() => {
    history.replaceState(null, "", location.pathname);
    window.scrollTo(0, 0);
  });
  await links.last().scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await links.last().click({ modifiers: ["ControlOrMeta"] });
  assert.equal(
    await page.evaluate(() => window.scrollY),
    before,
    "a Ctrl-click or Cmd-click leaves the page where it is",
  );
  await page.evaluate(() => window.scrollTo(0, 0));

  await card.getByRole("button", { name: /^Show here/ }).click();
  assert.equal(await card.count(), 0, "Show here removes the card");
  assert.equal(await hidden(), false, "Show here shows the listing");
  assert.ok(await page.isVisible("#playground"), "Show here leaves the playground open");
  const hide = page.locator(".playground-card__hide:visible").first();
  assert.equal(await hide.evaluate((node) => node === document.activeElement), true, "focus moves to Hide it");

  await hide.click();
  assert.equal(await card.count(), 1, "Hide it brings the card back");
  assert.equal(await hidden(), true, "Hide it hides the listing");
  assert.equal(
    await card.getByRole("button", { name: /^Show here/ }).evaluate((node) => node === document.activeElement),
    true,
    "focus returns to Show here",
  );

  // A folded or widened panel leaves the listing where it was, because the reader cannot see it in the panel.
  await page.click(".playground__fold");
  assert.equal(await card.count(), 0, "a folded panel shows no card");
  assert.equal(await hidden(), false, "a folded panel leaves the listing in the chapter");
  await page.click(".playground__unfold");
  assert.equal(await card.count(), 1, "unfolding brings the card back");
  await page.getByRole("button", { name: "Hide the chapter" }).click();
  assert.equal(await card.count(), 0, "a panel that covers the chapter shows no card");
  await page.getByRole("button", { name: "Show the chapter" }).click();
  assert.equal(await card.count(), 1, "showing the chapter brings the card back");

  // Closing shows the listing again, and a listing the reader asked to see is hidden again on the next open.
  await card.getByRole("button", { name: /^Show here/ }).click();
  await page.click(".playground__close");
  assert.equal(await card.count(), 0, "closing the panel removes the card");
  assert.equal(await hidden(), false, "closing the panel shows the listing");
  assert.equal(await page.locator(".playground-card__hide:visible").count(), 0, "closing hides Hide it");
  await tryIt.click();
  assert.equal(await card.count(), 1, "the next open shows the card again, not the listing the reader asked to see");
  assert.equal(await hidden(), true);

  // A printed page has no playground beside it, so it keeps the listing and drops the card.
  await page.emulateMedia({ media: "print" });
  assert.equal(await hidden(), false, "print keeps the listing");
  assert.equal(await card.isVisible(), false, "print drops the card");
  await page.emulateMedia({ media: "screen" });

  await page.setViewportSize({ width: 600, height: 900 });
  assert.equal(await card.count(), 0, "a window too narrow to dock the panel shows no card");
  assert.equal(await hidden(), false, "a window too narrow to dock the panel leaves the listing in place");
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await card.count(), 1, "widening the window back brings the card back");
  await page.click(".playground__close");

  // The header's button, pressed while a card stands in for a tab block, keeps the tab the reader chose in the chapter.
  await page.locator(".tabs").first().locator("[role=tab]").nth(1).click();
  const header = page.locator("[data-playground-button]").first();
  const chosen = () => page.locator("#playground [role=tab][aria-selected=true]").first().textContent();
  await header.click();
  const second = await chosen();
  assert.match(second ?? "", /OpenAI/, "the header's button opens on the tab the reader chose");
  assert.equal(await card.count(), 1, "the header's button opens the panel with the card in the chapter");
  await header.click();
  assert.equal(await chosen(), second, "the header's button keeps the tab the reader chose, not the block's first");
  await page.click(".playground__close");

  // A listing outside a tab block has a card of its own, with its file and lines on the line under its title.
  const single = page.locator("figure[data-playground-file]:not(.tabs figure) .playground-try").first();
  await single.click();
  const alone = await card.textContent();
  assert.match(alone ?? "", /^Listing [\d.]+ · open in the playground/, "a listing alone says Listing, not Listings");
  assert.match(alone ?? "", /examples\/.*\.ts · lines? \d/, "the card of a listing alone gives its file and its lines");
  assert.doesNotMatch(alone ?? "", /SDKs: /);
  await context.close();
}

/** A panel folded at a wide window opens again as a sheet when the window narrows, so it is never an empty sheet. */
async function checkFoldedThenNarrow(browser, origin, colorScheme) {
  const context = await browser.newContext({ colorScheme, viewport: { width: 1280, height: 900 } });
  await context.addInitScript(() => localStorage.setItem("manual-playground-model", "scripted"));
  const page = await context.newPage();
  await openChapter(page, origin);
  await page.locator(".playground-try").first().click();
  await page.waitForSelector("#playground:not([hidden])");
  await page.click(".playground__fold");
  assert.equal(await page.isHidden(".playground__inner"), true, "the folded panel shows its rail");
  await page.setViewportSize({ width: 500, height: 900 });
  assert.equal(
    await page.isVisible(".playground__inner"),
    true,
    "narrowing the window opens a folded panel as a sheet",
  );
  assert.equal(await page.evaluate(() => document.documentElement.dataset.playgroundFolded), undefined);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.playgroundSheet), "true");
  await page.click(".playground__close");
  await context.close();
}

/** Runs the check with a Playwright module (`chromium` and the rest); throws on the first failure. */
export async function checkPlaygroundPanel(playwright) {
  const { origin, close } = await serveBook(() => dist);
  const browser = await playwright.chromium.launch({ env: browserEnv });
  try {
    for (const scheme of ["light", "dark"]) {
      await checkTheme(browser, origin, scheme);
      await checkListingCard(browser, origin, scheme);
      await checkFoldedThenNarrow(browser, origin, scheme);
    }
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
