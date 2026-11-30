// Drives the exercises' buttons and the exercise card on built chapters in Chromium (book plan BK25, T86a;
// src/scripts/playground-exercises.ts and src/scripts/playground.ts). It serves the built book with public/_headers'
// rules and the Worker's html_handling and checks, in the light theme and the dark:
// - Chapter 3's first exercise has an "Edit & run" button after its file and another after its listing's link, the
//   second exercise has one, and the paper exercise has none; each accessible name holds the file's or the listing's name;
// - a button opens the playground on that file, with the card (its number, title and steps), no listing picker, and the
//   whole file in the editor; the header's Playground button opens it without the card;
// - a check the reader adds to the file runs beside the file's own and is marked "your check";
// - "Reset file" in the card, enabled once the file is edited, puts the book's file back;
// - "Back to the exercise" returns focus to the button that opened the playground and brings the exercise into view;
// - an exercise whose file has no bundle gets "Run locally", which shows the command, copies it and announces the copy;
// - with JavaScript off, or with the manifest failing, no button shows and the exercises read in full.
//
// Build the book first (`pnpm --filter @buildanagent/manual build`), then: `pnpm --filter @buildanagent/manual
// check:playground-exercises`. It needs Chromium through Playwright, as the other check:* scripts do.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { browserEnv, dist, loadPlaywright } from "./lib/browser-check.mjs";
import { serveBook } from "./lib/offline-site.mjs";

const CHAPTER = "/tools/";
const OPENAI_FILE = "verify/openai-agents-sdk/examples/02-function-tool.ts";
const ADK_FILE = "verify/google-adk/examples/01-function-tool.ts";
// A chapter whose first exercise names a file that runs only in Node.
const NODE_CHAPTER = "/tools-at-scale/";
const NODE_FILE = "verify/claude-agent-sdk/examples/08-deferred-tools.ts";

/** The exercise buttons of a page that are visible, as [file, accessible name] in page order. */
const visibleButtons = (page) =>
  page.$$eval("button.exercise-run:not([hidden])", (buttons) =>
    buttons.map((button) => [button.dataset.exerciseFile, button.getAttribute("aria-label")]),
  );

async function checkExerciseButtons(page, origin) {
  await page.goto(`${origin}${CHAPTER}`);
  await page.waitForSelector("button.exercise-run:not([hidden])");
  const shown = await visibleButtons(page);
  assert.deepEqual(
    shown.map(([file]) => file),
    [OPENAI_FILE, OPENAI_FILE, ADK_FILE],
    "the first exercise has a button for its file and one for its listing, the second one, and the paper exercise none",
  );
  assert.ok(shown[0]?.[1]?.includes("02-function-tool.ts"), "the file's button is named for the file");
  assert.match(shown[1]?.[1] ?? "", /Listing \d+\.\d+/, "the listing's button is named for the listing");
  assert.equal(await page.locator("li.exercise").nth(2).locator("button.exercise-run").count(), 0, "no paper button");
}

async function checkCard(page) {
  const opener = page.locator("li.exercise").first().locator("button.exercise-run").first();
  await opener.scrollIntoViewIfNeeded();
  await opener.click();
  const panel = page.locator("#playground");
  await panel.waitFor({ state: "visible" });
  assert.equal(await opener.getAttribute("aria-expanded"), "true", "the button says the playground is open from it");
  const card = panel.locator(".exercise-card");
  assert.match((await card.locator(".exercise-card__label").textContent()) ?? "", /^Exercise 3\.1$/);
  assert.ok(
    ((await card.locator(".exercise-card__title").textContent()) ?? "").length > 10,
    "the card names the exercise",
  );
  assert.ok((await card.locator(".exercise-card__step").count()) >= 1, "the card holds the steps");
  assert.equal(await card.locator(".exercise-run, [id]").count(), 0, "the copy holds no button or id");
  assert.ok(
    await panel
      .locator(".playground__listing-picker, .listing-picker")
      .first()
      .isHidden()
      .catch(() => true),
  );
  assert.match((await panel.locator(".playground__path").textContent()) ?? "", /02-function-tool\.ts$/);
  // The editor opens on the whole file, so the caption says every line is editable.
  await panel.locator(".playground__locked-note").waitFor({ state: "visible", timeout: 30_000 });
  assert.match((await panel.locator(".playground__locked-note").textContent()) ?? "", /Edit any line/);
  assert.ok(await panel.locator(".exercise-card__reset").isDisabled(), "Reset file waits for an edit");
  return { panel, opener, card };
}

async function checkEditAndReset(page, panel, card) {
  const editor = panel.locator(".playground__editor");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type('\ncheck(true, "my own check");');
  await panel.locator(".exercise-card__reset:not([disabled])").waitFor();
  await panel.locator(".playground__run").click();
  const checks = panel.locator(".playground__checks");
  await checks.waitFor({ timeout: 90_000 });
  const mine = checks.locator("li", { hasText: "my own check" });
  assert.equal(await mine.count(), 1, "the reader's check runs");
  assert.match((await mine.textContent()) ?? "", /your check/);
  assert.ok((await checks.locator("li").count()) > 1, "the file's own checks run beside it");
  assert.equal(await checks.locator("li", { hasText: "your check" }).count(), 1, "only the reader's check is marked");
  await card.locator(".exercise-card__reset").click();
  await panel.locator(".exercise-card__reset[disabled]").waitFor();
  const text = (await panel.locator(".playground__editor").textContent()) ?? "";
  assert.ok(!text.includes("my own check"), "Reset file puts the book's file back");
}

async function checkBack(page, opener, card) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await card.locator(".exercise-card__back").click();
  await page.waitForFunction(() => document.activeElement?.classList.contains("exercise-run"));
  assert.equal(
    await opener.evaluate((button) => button === document.activeElement),
    true,
    "focus returns to the button that opened the playground",
  );
  const inView = await page
    .locator("li.exercise")
    .first()
    .evaluate((item) => {
      const { top, bottom } = item.getBoundingClientRect();
      return bottom > 0 && top < window.innerHeight;
    });
  assert.ok(inView, "the exercise is in view");
}

async function checkHeaderOpen(page) {
  await page.locator("#playground .playground__close, #playground [aria-label='Close the playground']").first().click();
  await page.locator("[data-playground-button]").first().click();
  await page.locator("#playground").waitFor({ state: "visible" });
  assert.equal(await page.locator(".exercise-card").count(), 0, "the header's button opens it without a card");
}

async function checkRunLocally(page, origin) {
  await page.goto(`${origin}${NODE_CHAPTER}`);
  await page.waitForSelector("button.exercise-run--local:not([hidden])");
  const button = page.locator("button.exercise-run--local").first();
  assert.equal(await button.getAttribute("data-exercise-file"), NODE_FILE);
  assert.match((await button.getAttribute("aria-label")) ?? "", /08-deferred-tools\.ts/);
  await button.click();
  const group = page.locator(`#${await button.getAttribute("aria-controls")}`);
  await group.waitFor({ state: "visible" });
  assert.match(
    (await group.locator("code").textContent()) ?? "",
    /^pnpm --filter \.\/verify\/claude-agent-sdk exec node scripts\/run-examples\.mjs examples --only 08-deferred-tools$/,
  );
  await group.locator(".exercise-pop__copy").click();
  assert.match((await group.locator("[role=status]").textContent()) ?? "", /Copied|Could not copy/);
  await page.keyboard.press("Escape");
  assert.ok(await group.isHidden(), "Escape closes the command");
  assert.equal(
    await button.evaluate((node) => node === document.activeElement),
    true,
    "and returns focus to the button",
  );
}

async function checkTheme(browser, origin, colorScheme) {
  const context = await browser.newContext({ colorScheme, viewport: { width: 1280, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const page = await context.newPage();
  await checkExerciseButtons(page, origin);
  const { panel, opener, card } = await checkCard(page);
  await checkEditAndReset(page, panel, card);
  await checkBack(page, opener, card);
  await checkHeaderOpen(page);
  await checkRunLocally(page, origin);
  await context.close();

  // No JavaScript: every button stays hidden and the exercises read as text.
  const plain = await browser.newContext({ colorScheme, javaScriptEnabled: false });
  const bare = await plain.newPage();
  await bare.goto(`${origin}${CHAPTER}`);
  assert.equal(await bare.locator("button.exercise-run:visible").count(), 0, "no button without JavaScript");
  assert.ok(
    ((await bare.locator("li.exercise").first().textContent()) ?? "").length > 100,
    "the exercise reads in full",
  );
  await plain.close();

  // A manifest that fails turns the buttons off too.
  const broken = await browser.newContext({ colorScheme });
  const missing = await broken.newPage();
  await missing.route(`${origin}/playground/manifest.json`, (route) => route.fulfill({ status: 500, body: "" }));
  await missing.goto(`${origin}${CHAPTER}`);
  await missing.waitForLoadState("networkidle");
  assert.equal(await missing.locator("button.exercise-run:visible").count(), 0, "no button without a manifest");
  await broken.close();
}

/** Runs the check with a Playwright module (`chromium` and the rest); throws on the first failure. */
export async function checkPlaygroundExercises(playwright) {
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
  await checkPlaygroundExercises(loadPlaywright());
  console.log(
    "check:playground-exercises: an exercise's buttons, card, Reset and way back work, and are off without JavaScript or a manifest, in both themes",
  );
}
