// Drives the playground on a phone-sized touch screen in Chromium (book plan BK25, src/scripts/playground.ts). It serves
// the built book with public/_headers' rules and the Worker's html_handling, and opens Chapter 3 on an emulated phone: a
// 390 by 844 screen with touch input, a coarse pointer and three device pixels to one, in the light theme and the dark.
// apps/manual/README.md ("How to run `check:playground-phone`") lists what it asserts.
//
// Build the book first (`pnpm --filter @buildanagent/manual build`), then: `pnpm --filter @buildanagent/manual
// check:playground-phone`. It needs Chromium through Playwright, as the other check:* scripts do.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { browserEnv, dist, loadPlaywright } from "./lib/browser-check.mjs";
import { serveBook } from "./lib/offline-site.mjs";

const CHAPTER = "/tools/";
const PHONE = { viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 } };
const LOCAL_FILES = /\/playground\/local-model\/|huggingface|mlc-ai/;

/** A touch context on a phone-sized screen, with the choice of model left to the page. */
async function phone(browser, colorScheme, geometry = PHONE) {
  const context = await browser.newContext({
    ...geometry,
    colorScheme,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
  });
  return context;
}

const sheetBox = (page) => page.locator("#playground").boundingBox();

const noSideways = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  );

/** Drags the handle down by `distance` pixels in `steps` touch moves, `pause` milliseconds apart, with real touch events. */
async function swipe(page, distance, steps, pause) {
  const cdp = await page.context().newCDPSession(page);
  const handle = await page.locator(".playground__handle").boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let step = 1; step <= steps; step += 1) {
    await page.waitForTimeout(pause);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y + (distance * step) / steps }],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function checkTheme(browser, origin, colorScheme) {
  // A computer chose a local model earlier; a phone must not take it.
  const context = await phone(browser, colorScheme);
  await context.addInitScript(() => localStorage.setItem("manual-playground-model", "qwen3-4b"));
  const page = await context.newPage();
  const requested = [];
  page.on("request", (request) => requested.push(request.url()));
  await page.goto(`${origin}${CHAPTER}`);
  await page.waitForSelector(".playground-try");
  assert.equal(
    await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
    true,
    "the emulated phone has a coarse pointer",
  );
  assert.ok(await noSideways(page), "the page has no sideways scroll with the playground closed");

  // Try it in a listing's caption opens the sheet.
  const tryIt = page.locator(".playground-try").first();
  await tryIt.tap();
  await page.waitForSelector("#playground:not([hidden])");
  assert.equal(
    await page.evaluate(() => document.documentElement.dataset.playgroundSheet),
    "true",
    "a phone's window shows a sheet",
  );
  const box = await sheetBox(page);
  assert.equal(Math.round(box.width), 390, "the sheet is as wide as the screen");
  assert.equal(Math.round(box.y + box.height), 844, "the sheet sits on the bottom edge");
  assert.ok(Math.abs(box.height - 844 * 0.75) <= 1, `the sheet rests at 75% of the screen (${box.height} tall)`);
  assert.ok(await page.isVisible(".playground__handle"), "the handle shows");
  assert.ok(await page.isVisible(".playground-scrim"), "the scrim shows");
  assert.ok(await page.isHidden(".playground__fold"), "the sheet has no fold button");
  assert.ok(await page.isHidden(".playground__widen"), "the sheet has no widen button");
  assert.ok(await noSideways(page), "the page has no sideways scroll with the sheet open");
  assert.equal(
    await page.evaluate(() => {
      const sheet = document.getElementById("playground");
      return sheet.scrollWidth <= sheet.clientWidth;
    }),
    true,
    "the sheet has no sideways scroll",
  );

  // The picker: the scripted model, and the two local models marked "On a computer" and out of reach.
  const toggle = page.locator("#playground .playground-models__toggle").first();
  assert.match(await toggle.textContent(), /Scripted model/, "a stored local choice does not apply on a phone");
  await toggle.tap();
  const options = await page.$$eval("#playground .playground-models__option", (all) =>
    all.map((option) => ({
      model: option.dataset.model,
      disabled: option.querySelector("input").disabled,
      checked: option.querySelector("input").checked,
      text: option.textContent,
    })),
  );
  const local = options.filter((option) => option.model !== "scripted");
  assert.ok(local.length >= 2, "the picker lists the local models");
  for (const option of local) {
    assert.equal(option.disabled, true, `${option.model} cannot be chosen`);
    assert.match(option.text, /On a computer/, `${option.model} reads "On a computer"`);
    assert.equal(option.checked, false);
  }
  assert.equal(
    options.find((option) => option.model === "scripted")?.checked,
    true,
    "the scripted model is the choice",
  );
  const status = await page.locator("#playground .playground__model").first().textContent();
  assert.match(status, /too large for a phone/, "the status line says why the local models are not offered");
  await page.keyboard.press("Escape");
  assert.ok(await page.isVisible("#playground"), "Escape closes the picker's list, not the sheet");

  // Run the open tab against the scripted model.
  await page
    .locator("#playground [role=tabpanel]:not([hidden]) .playground__run, #playground .playground__run")
    .first()
    .tap();
  await page.waitForSelector("#playground .playground__checks", { timeout: 30_000 });
  assert.match(await page.textContent("#playground .playground__status"), /^Finished:/, "the sheet runs the listing");
  assert.ok(await noSideways(page), "the page has no sideways scroll after a run");
  assert.equal(
    requested.filter((url) => LOCAL_FILES.test(url)).length,
    0,
    "no request fetches a local model or its worker on a phone",
  );

  // Edit in the sheet: a tap puts the cursor in the editable lines, and a keystroke changes them.
  const editable = page.locator("#playground .cm-content").first();
  // The editor loads when its tab first shows, so wait for it: a listing the sheet cannot edit would fail here.
  await editable.waitFor({ timeout: 30_000 });
  await editable.tap();
  await page.keyboard.type("// edited on a phone\n");
  const text = await page.evaluate(() => {
    const host = document.querySelector("#playground [role=tabpanel]:not([hidden]) .playground__editor");
    return [...host.shadowRoot.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n");
  });
  assert.match(text, /edited on a phone/, "a tap and a keystroke edit the listing on a phone");

  // The chapter does not scroll behind the sheet: a scroll gesture on the scrim leaves it where it was.
  const before = await page.evaluate(() => scrollY);
  const gesture = await page.context().newCDPSession(page);
  await gesture.send("Input.synthesizeScrollGesture", { x: 195, y: 60, yDistance: -300, gestureSourceType: "touch" });
  assert.equal(await page.evaluate(() => scrollY), before, "a scroll on the scrim does not move the chapter");
  await gesture.detach();

  // A drag up stretches the sheet to 95% of the screen and no further; a drag down shrinks it back before it closes.
  const sheetHeight = async () => Math.round((await sheetBox(page)).height);
  await swipe(page, -400, 8, 40);
  await page.waitForFunction(
    () =>
      Math.round(document.getElementById("playground").getBoundingClientRect().height) ===
      Math.round(innerHeight * 0.95),
  );
  assert.equal(await sheetHeight(), Math.round(844 * 0.95), "a drag up stretches the sheet to 95%");
  assert.ok(await page.isVisible("#playground"), "a stretched sheet stays open");
  await swipe(page, 160, 8, 40);
  await page.waitForFunction(
    () =>
      Math.round(document.getElementById("playground").getBoundingClientRect().height) ===
      Math.round(innerHeight * 0.75),
  );
  assert.ok(await page.isVisible("#playground"), "a drag down on a stretched sheet shrinks it and does not close it");
  assert.equal(await sheetHeight(), Math.round(844 * 0.75), "the sheet is back at 75%");
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.getElementById("playground")).borderTopLeftRadius),
    "6px",
    "the sheet's corners are 6px",
  );

  // A short, slow drag settles back; a long one, and a quick flick, close the sheet.
  await swipe(page, 40, 8, 80);
  assert.ok(await page.isVisible("#playground"), "a short, slow drag leaves the sheet open");
  // The sheet settles back over 0.2 s, so wait for it to reach the bottom edge.
  await page.waitForFunction(
    () => Math.round(document.getElementById("playground").getBoundingClientRect().bottom) === innerHeight,
  );
  assert.equal(
    Math.round((await sheetBox(page)).y + (await sheetBox(page)).height),
    844,
    "the sheet settles back on the bottom edge",
  );
  await swipe(page, 160, 8, 40);
  await page.waitForSelector("#playground", { state: "hidden" });
  assert.equal(await tryIt.getAttribute("aria-expanded"), "false", "a swipe down closes the sheet");
  assert.ok(await noSideways(page));

  // The toolbar's button reopens it; a flick closes it again.
  // The foot toolbar slides away as the page scrolls down and returns on a scroll up, so scroll up to find it.
  await page.evaluate(() => window.scrollBy(0, -40));
  await page.waitForFunction(() => {
    const box = document.querySelector(".tool-bar__tool[data-playground-button]")?.getBoundingClientRect();
    return box !== undefined && box.bottom <= innerHeight;
  });
  const opener = page.locator("[data-playground-button]:visible").first();
  assert.ok((await opener.count()) > 0, "a phone shows a button for the playground beside Try it");
  await opener.tap();
  await page.waitForSelector("#playground:not([hidden])");
  assert.equal(await opener.getAttribute("aria-expanded"), "true");
  // A flick: shorter than the closing distance, so only its speed closes the sheet. No pause between moves keeps it
  // fast however slowly the browser relays the touch events.
  await swipe(page, 80, 2, 0);
  await page.waitForSelector("#playground", { state: "hidden" });

  // The scrim closes the sheet, and Close does, and focus returns to the button that opened it.
  await tryIt.tap();
  await page.waitForSelector("#playground:not([hidden])");
  await page.touchscreen.tap(195, 60);
  await page.waitForSelector("#playground", { state: "hidden" });
  await tryIt.tap();
  await page.waitForSelector("#playground:not([hidden])");
  await page.locator(".playground__close").tap();
  await page.waitForSelector("#playground", { state: "hidden" });
  assert.equal(
    await page.evaluate(() => document.activeElement?.className.includes("playground-try")),
    true,
    "Close returns focus to Try it",
  );
  await context.close();
}

/** An exercise's "Edit & run" button opens the sheet on its file, with the exercise card, and the card brings the reader back. */
async function checkExercise(browser, origin, colorScheme) {
  const context = await phone(browser, colorScheme);
  const page = await context.newPage();
  await page.goto(`${origin}${CHAPTER}`);
  const button = page.locator("button.exercise-run:not([hidden])").first();
  await button.waitFor();
  await button.tap();
  await page.waitForSelector("#playground:not([hidden])");
  assert.equal(
    await page.evaluate(() => document.documentElement.dataset.playgroundSheet),
    "true",
    "the exercise opens the sheet",
  );
  const card = page.locator("#playground .exercise-card");
  assert.match(
    (await card.locator(".exercise-card__label").textContent()) ?? "",
    /^Exercise 3\.1$/,
    "the sheet shows the exercise card",
  );
  assert.ok((await card.locator(".exercise-card__step").count()) >= 1, "the card holds the steps");
  await page.locator("#playground .cm-content").first().waitFor({ timeout: 30_000 });
  assert.ok(await noSideways(page), "the sheet with the exercise has no sideways scroll");
  await page.locator("#playground .playground-models__toggle").first().tap();
  assert.equal(
    (await page
      .locator(
        "#playground .playground-models__option[data-model]:not([data-model=scripted])[data-state='On a computer']",
      )
      .count()) >= 2,
    true,
    'the exercise\'s picker marks the local models "On a computer"',
  );
  await page.keyboard.press("Escape");
  // Back to the exercise: the sheet covers the exercise, so it closes and focus returns to the button.
  await page.locator("#playground .exercise-card__back").tap();
  await page.waitForSelector("#playground", { state: "hidden" });
  assert.equal(
    await button.evaluate((node) => node === document.activeElement),
    true,
    "Back to the exercise returns focus to the button that opened the sheet",
  );
  await context.close();
}

/** The screen decides what is a phone: sideways is still a phone, and a tablet is not. */
async function checkScreens(browser, origin) {
  const picker = async (geometry) => {
    const context = await phone(browser, "light", geometry);
    const page = await context.newPage();
    await page.goto(`${origin}${CHAPTER}`);
    await page.waitForSelector(".playground-try");
    await page.locator(".playground-try").first().tap();
    await page.waitForSelector("#playground:not([hidden])");
    await page.locator("#playground .playground-models__toggle").first().tap();
    const states = await page.$$eval(
      "#playground .playground-models__option[data-model]:not([data-model=scripted])",
      (all) => all.map((option) => option.dataset.state),
    );
    const sheet = await page.evaluate(() => document.documentElement.dataset.playgroundSheet);
    await context.close();
    return { states, sheet };
  };
  const sideways = await picker({ viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 } });
  assert.ok(sideways.states.length >= 2, "the picker lists the local models");
  assert.ok(
    sideways.states.every((state) => state === "On a computer"),
    "a phone held sideways is still a phone",
  );
  assert.equal(sideways.sheet, "false", "a sideways window is wider than a sheet");
  const tablet = await picker({ viewport: { width: 820, height: 1180 }, screen: { width: 820, height: 1180 } });
  assert.ok(tablet.states.length >= 2, "the picker lists the local models");
  assert.ok(
    tablet.states.every((state) => state !== "On a computer"),
    "a tablet is not a phone, so the local models stay on offer",
  );
}

/** Runs the check with a Playwright module (`chromium` and the rest); throws on the first failure. */
export async function checkPlaygroundPhone(playwright) {
  const { origin, close } = await serveBook(() => dist);
  const browser = await playwright.chromium.launch({ env: browserEnv });
  try {
    for (const scheme of ["light", "dark"]) {
      await checkTheme(browser, origin, scheme);
      await checkExercise(browser, origin, scheme);
    }
    await checkScreens(browser, origin);
  } finally {
    await browser.close();
    close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await checkPlaygroundPhone(loadPlaywright());
  console.log(
    "check:playground-phone: the sheet opens, runs the scripted model, edits and closes by touch, and offers no local model",
  );
}
