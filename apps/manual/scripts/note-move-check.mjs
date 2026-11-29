// Checks the note box a reader can move aside on a desktop (the owner's pick C1, 2026-11-28), in desktop Chromium and,
// when a WebKit build is installed, desktop WebKit:
//  - on a fine pointer the popover shows a grip bar across its top, a button named "Move note";
//  - dragging the grip moves the box with the pointer, and the box is then free: it stays where it was put while the
//    page scrolls, never hides with its passage, and a click or a text selection elsewhere leaves it open with its draft
//    and offers no new popover;
//  - with the grip focused, the arrow keys move the box 16px at a time; Home, or a double-click on the grip, puts it
//    back under its passage, where a click outside closes it again;
//  - Escape and Save close a free box as they close any other, and the draft survives every move until then;
//  - the Notes button opens the panel over a free box without closing it; an Escape meant for the notes panel or the
//    reading panel closes only that panel; focus moving from the reading panel to the grip closes the panel; and Home
//    with the theme list open puts the box back without closing the list, the box staying a manual popover until it
//    closes;
//  - an Escape from the header's search box, or one for the header's search panel or menu in a 700px window, where
//    those are panels and the box can still be free, closes only that and leaves the box with its draft;
//  - Home in that window, with the reading panel open as a sheet, puts the box back without closing the sheet;
//  - a free box stays inside the window when the window shrinks, and turns into the bottom sheet when it narrows to a
//    phone's width;
//  - on an iPhone 14 (a coarse pointer) and in a narrow window the popover is the bottom sheet it was, with no grip;
//  - with reduced motion the box's shadow appears without a transition.
//
// It needs Playwright and a built book (`pnpm --filter @buildanagent/manual build`), so `pnpm test` does not run it.
//
//   node scripts/note-move-check.mjs   (or: pnpm --filter @buildanagent/manual check:note-move)
import assert from "node:assert/strict";
import { browserEnv, loadPlaywright, selectIn, serveDist } from "./lib/browser-check.mjs";

// The Notes button the reader can see: the corner one, or on a phone the toolbar's (src/components/SiteHeader.astro).
const NOTES_BUTTON = ":is(.notes-open, [data-tool-notes]):visible";

const playwright = loadPlaywright();
const { server, origin } = await serveDist();
const failures = [];
let count = 0;
const check = (condition, message) => {
  count += 1;
  console.log(`${condition ? "ok" : "NOT OK"} - ${message}`);
  if (!condition) failures.push(message);
};

const DRAFT = "A draft that must survive every move.";
const THEME_PANEL = "[data-site-header] [data-theme-panel]";

async function fresh(page) {
  await page.goto(`${origin}/tools/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector(".notes-open", { state: "attached" });
}

/**
 * Brings the n-th long paragraph to 30% of the window's height, selects a passage in it, which offers the popover, and
 * clicks the popover's note field, which takes it up.
 */
async function addNote(page, index = 2) {
  await page.evaluate((i) => {
    const p = [...document.querySelectorAll("article p")].filter((el) => el.textContent.trim().length > 200)[i];
    scrollTo({ top: p.getBoundingClientRect().top + scrollY - innerHeight * 0.3, behavior: "instant" });
  }, index);
  await selectIn(page, index, 10, 40);
  await page.waitForSelector(".notes-pop:popover-open", { state: "attached" });
  await page.click(".notes-pop__field");
}

const read = (page) =>
  page.evaluate(() => {
    const pop = document.querySelector(".notes-pop");
    const grip = pop.querySelector(".notes-pop__grip");
    const r = pop.getBoundingClientRect();
    const g = grip?.getBoundingClientRect();
    const active = document.activeElement;
    return {
      open: pop.matches(":popover-open"),
      mode: pop.getAttribute("popover"),
      free: pop.hasAttribute("data-free"),
      sheet: pop.hasAttribute("data-sheet"),
      offscreen: pop.hasAttribute("data-offscreen"),
      hidden: getComputedStyle(pop).visibility === "hidden",
      display: getComputedStyle(pop).display,
      rect: { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
      grip: g && g.width > 0 ? { x: g.left + g.width / 2, y: g.top + g.height / 2, width: g.width } : null,
      field: pop.querySelector(".notes-pop__field")?.value ?? "",
      activeInPop: Boolean(active?.closest(".notes-pop")),
      activeClass: active?.className ?? "",
      // A popover offered on another selection would replace this one and its draft.
      replaced: pop.getAttribute("aria-label") !== "Mark the selection",
      stored: JSON.parse(localStorage.getItem("manual-notes") ?? "null"),
      live: document.querySelector("[data-notes-ui][role='status'].visually-hidden")?.textContent ?? "",
      viewport: { w: document.documentElement.clientWidth, h: innerHeight },
      transition: getComputedStyle(pop).transitionDuration,
    };
  });

const storedNotes = (s) => Object.values(s.stored?.chapters ?? {}).flat();
const near = (a, b, slack = 1.5) => Math.abs(a - b) <= slack;

/** Drags the grip by (dx, dy) with the mouse, in steps, as a reader would. */
async function drag(page, dx, dy) {
  const { grip } = await read(page);
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + dx / 2, grip.y + dy / 2, { steps: 5 });
  await page.mouse.move(grip.x + dx, grip.y + dy, { steps: 5 });
  await page.mouse.up();
}

async function run(name, context) {
  const page = await context.newPage();
  await fresh(page);

  // 1. The grip shows on a fine pointer, as a named button across the top.
  await addNote(page);
  await page.fill(".notes-pop__field", DRAFT);
  let s = await read(page);
  const home = s.rect;
  check(s.open && !s.sheet && s.mode === "auto", `${name}: a selection opens the popover under its passage`);
  check(s.grip !== null && s.grip.width >= s.rect.width - 2, `${name}: a grip bar spans the box's top`);
  const tree = await page.locator(".notes-pop__grip").ariaSnapshot();
  check(/button "Move note"/.test(tree), `${name}: the grip is a button named "Move note" (${tree.trim()})`);

  // 2. A drag moves the box with the pointer and frees it, keeping the draft and the field's focus.
  await drag(page, -260, 180);
  s = await read(page);
  check(
    near(s.rect.left, home.left - 260) && near(s.rect.top, home.top + 180),
    `${name}: the drag moved the box by the pointer's path (${Math.round(s.rect.left - home.left)}, ${Math.round(s.rect.top - home.top)})`,
  );
  check(s.free && s.mode === "manual" && s.open, `${name}: the moved box is free and still open (popover=${s.mode})`);
  check(s.field === DRAFT, `${name}: the draft survives the drag`);
  check(
    s.activeClass.includes("notes-pop__field"),
    `${name}: the field keeps focus through the drag (${s.activeClass})`,
  );
  check(/moved/i.test(s.live), `${name}: the live region says the note moved (${s.live})`);
  const moved = s.rect;

  // 3. A scroll leaves the free box where it is, shown, even with its passage out of the window.
  await page.evaluate(() => scrollBy({ top: 1600, behavior: "instant" }));
  await page.waitForTimeout(200);
  s = await read(page);
  check(near(s.rect.top, moved.top) && near(s.rect.left, moved.left), `${name}: a scroll leaves the free box in place`);
  check(!s.offscreen && !s.hidden && s.open, `${name}: the free box stays shown with its passage scrolled away`);

  // 4. A click on the page and a text selection elsewhere keep it open, with its draft, and offer no new popover.
  // The press and release points of a 30-character run of plain text in a long paragraph the box does not cover, so
  // the press lands on the chapter's text, not a link, a glossary term or the box.
  const run = await page.evaluate(() => {
    const box = document.querySelector(".notes-pop").getBoundingClientRect();
    for (const p of document.querySelectorAll("article p")) {
      if (p.textContent.trim().length < 200) continue;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.data.length < 50 || node.parentElement.closest("a, code, .glossary-term, [aria-hidden='true']"))
          continue;
        const range = document.createRange();
        range.setStart(node, 10);
        range.setEnd(node, 40);
        const rects = [...range.getClientRects()];
        if (rects.length !== 1) continue;
        const [r] = rects;
        const inWindow = r.top > 80 && r.bottom < innerHeight - 20;
        const covered = r.bottom > box.top && r.top < box.bottom && r.right > box.left && r.left < box.right;
        if (inWindow && !covered) return { x: r.left + 1, y: r.top + r.height / 2, to: r.right - 1 };
      }
    }
    return null;
  });
  check(run !== null, `${name}: the window shows plain text clear of the box`);
  await page.mouse.click(run.x, run.y);
  await page.waitForTimeout(100);
  s = await read(page);
  check(s.open && s.free && s.field === DRAFT, `${name}: a click on the page leaves the free box open with its draft`);
  // Past the double-click interval, so the press starts a fresh selection rather than a word selection.
  await page.waitForTimeout(600);
  await page.mouse.move(run.x, run.y);
  await page.mouse.down();
  await page.mouse.move(run.to, run.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const selected = await page.evaluate(() => getSelection().toString().length);
  s = await read(page);
  check(selected > 5, `${name}: the reader selected text elsewhere (${selected} characters)`);
  check(
    s.open && s.free && s.field === DRAFT,
    `${name}: a selection elsewhere leaves the free box open with its draft`,
  );
  check(!s.replaced, `${name}: a selection elsewhere offers no new popover while the box is free`);

  // 5. The arrow keys move a focused grip 16px at a time.
  await page.focus(".notes-pop__grip");
  const before = (await read(page)).rect;
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  s = await read(page);
  check(
    near(s.rect.left, before.left + 32, 0.5) && near(s.rect.top, before.top - 16, 0.5),
    `${name}: the arrow keys moved the box 16px a step (${s.rect.left - before.left}, ${s.rect.top - before.top})`,
  );
  check(s.field === DRAFT, `${name}: the draft survives the arrow keys`);

  // 6. Home puts it back under its passage, scrolled into view, and a click outside then closes it again.
  await page.keyboard.press("Home");
  await page.waitForTimeout(100);
  s = await read(page);
  check(!s.free && s.mode === "auto" && s.open, `${name}: Home puts the box back, no longer free`);
  check(s.field === DRAFT, `${name}: the draft survives Home`);
  check(/back/i.test(s.live), `${name}: the live region says the note is back (${s.live})`);
  const passageBottom = await page.evaluate(() => {
    const quote = document.querySelector(".notes-pop__quote").textContent;
    const range = [...CSS.highlights.values()].flatMap((set) => [...set]).find((r) => r.toString().trim() === quote);
    return range ? [...range.getClientRects()].at(-1).bottom : null;
  });
  check(
    passageBottom !== null && (near(s.rect.top, passageBottom + 8) || s.rect.bottom <= passageBottom),
    `${name}: Home placed the box at its passage (${s.rect.top} vs ${passageBottom})`,
  );

  // 7. A double-click on the grip of a moved box puts it back too.
  await drag(page, -200, 120);
  check((await read(page)).free, `${name}: a second drag frees the box again`);
  const { grip } = await read(page);
  await page.mouse.dblclick(grip.x, grip.y);
  await page.waitForTimeout(100);
  s = await read(page);
  check(!s.free && s.mode === "auto" && s.field === DRAFT, `${name}: a double-click on the grip puts it back`);

  // 8. A box put back closes on a click outside, as before.
  await page.mouse.click(8, s.viewport.h - 8);
  await page.waitForTimeout(150);
  s = await read(page);
  check(!s.open && s.display === "none", `${name}: once put back, a click outside closes it`);
  check(storedNotes(s).length === 0, `${name}: the click outside stored nothing`);

  // 8b. The Notes button opens the panel over a free box without closing it; Escape then closes only the panel.
  await addNote(page);
  await page.fill(".notes-pop__field", DRAFT);
  await drag(page, -200, 150);
  await page.click(NOTES_BUTTON);
  await page.waitForSelector(".notes-dialog[open]");
  s = await read(page);
  check(s.open && s.free && s.field === DRAFT, `${name}: the Notes button leaves a free box open with its draft`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  s = await read(page);
  const panelOpen = await page.evaluate(() => document.querySelector(".notes-dialog").open);
  check(!panelOpen, `${name}: Escape closes the notes panel`);
  check(s.open && s.free && s.field === DRAFT, `${name}: and leaves the free box open with its draft`);

  // 8c. Escape meant for the reading panel closes only the reading panel.
  await page.click("[data-reading-button]:visible");
  await page.waitForSelector("#reading-panel:popover-open");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  s = await read(page);
  const readingOpen = await page.evaluate(() => document.querySelector("#reading-panel").matches(":popover-open"));
  check(!readingOpen, `${name}: Escape closes the reading panel`);
  check(s.open && s.free && s.field === DRAFT, `${name}: and leaves the free box open with its draft`);

  // 8d. Home with another popover open puts the box back without closing that popover; the box stays manual until it
  // closes, and it is auto again for the next note. The reading panel can't be that popover at this width. Opening it
  // moves focus inside, and public/scripts/reading-panel.js closes the desktop panel when focus leaves for the page,
  // so it closes as soon as the grip takes focus. (runHeader covers the reading panel's sheet.) Opening the theme list
  // moves no focus, and the list has no focusout rule, so a keyboard reader can reach the grip with it open.
  await page.click("[data-reading-button]:visible");
  await page.waitForSelector("#reading-panel:popover-open");
  await page.focus(".notes-pop__grip");
  const readingAfterFocus = await page.evaluate(() =>
    document.querySelector("#reading-panel").matches(":popover-open"),
  );
  check(!readingAfterFocus, `${name}: focus moving to the grip closes the reading panel, as any focus leaving it does`);
  check((await read(page)).free, `${name}: and leaves the box free`);
  await page.click("[data-theme-picker]:visible");
  await page.waitForSelector(`${THEME_PANEL}:popover-open`);
  await page.focus(".notes-pop__grip");
  await page.keyboard.press("Home");
  await page.waitForTimeout(150);
  s = await read(page);
  const themeOpen = await page.evaluate((sel) => document.querySelector(sel).matches(":popover-open"), THEME_PANEL);
  check(themeOpen, `${name}: Home on the grip leaves the theme list open`);
  check(s.open && !s.free && s.mode === "manual", `${name}: the box is back and stays manual meanwhile (${s.mode})`);
  check(s.field === DRAFT, `${name}: the draft survives going back with the theme list open`);
  // The theme list may lie over the box, so Cancel is pressed from the keyboard.
  await page.focus('.notes-pop__act[data-action="cancel"]');
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  s = await read(page);
  check(!s.open && s.mode === "auto", `${name}: Cancel closes it and it is auto again (${s.mode})`);
  await page.evaluate((sel) => document.querySelector(sel).hidePopover(), THEME_PANEL);

  // 8e. An Escape from the header's search box, which sits in the header at this width, leaves the box open.
  await addNote(page);
  await page.fill(".notes-pop__field", DRAFT);
  await drag(page, -200, 150);
  await page.focus("[data-site-header] input");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  check((await read(page)).open, `${name}: an Escape in the header's search box leaves a free box open`);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  check(!(await read(page)).open, `${name}: a second Escape, from the page, closes it`);

  // 9. Escape closes a free box, stores nothing, and leaves no focus inside it.
  await addNote(page);
  await page.fill(".notes-pop__field", DRAFT);
  await drag(page, 120, 220);
  await page.focus(".notes-pop__field");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  s = await read(page);
  check(!s.open && s.display === "none" && !s.activeInPop, `${name}: Escape closes a free box`);
  check(storedNotes(s).length === 0 && !s.free && s.mode === "auto", `${name}: Escape stores nothing and resets it`);

  // 10. Save on a free box stores the draft.
  await addNote(page);
  await page.fill(".notes-pop__field", DRAFT);
  await drag(page, 150, 200);
  await page.click(".notes-pop__act[data-action='save']");
  await page.waitForTimeout(100);
  s = await read(page);
  check(!s.open && storedNotes(s).some((note) => note.note === DRAFT), `${name}: Save on a free box stores it`);

  // 11. A smaller window keeps a free box inside it; a phone's width turns it into the sheet.
  await addNote(page, 3);
  await page.fill(".notes-pop__field", DRAFT);
  await drag(page, 500, 300);
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(150);
  s = await read(page);
  check(
    s.free && s.rect.right <= s.viewport.w - 8 + 0.5 && s.rect.bottom <= s.viewport.h - 8 + 0.5,
    `${name}: a smaller window keeps the free box inside it (${Math.round(s.rect.right)}x${Math.round(s.rect.bottom)} in ${s.viewport.w}x${s.viewport.h})`,
  );
  await page.setViewportSize({ width: 500, height: 800 });
  await page.waitForTimeout(200);
  s = await read(page);
  check(s.sheet && !s.free && s.mode === "auto" && s.grip === null, `${name}: at a phone's width it is the sheet`);
  check(s.field === DRAFT, `${name}: the draft survives becoming a sheet`);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.close();
}

/**
 * Between the sheet's 40rem and the header's 760px a window shows a free box beside the header's search and menu
 * buttons, whose panels are not popovers: an Escape for either closes only that panel. The reading panel is a sheet
 * at this width, and Home on the grip puts the box back without closing it.
 */
async function runHeader(name, context) {
  const page = await context.newPage();
  await fresh(page);
  for (const [label, button] of [
    ["search panel", "[data-search-toggle]"],
    ["menu", "[data-menu-button]"],
  ]) {
    await addNote(page);
    await page.fill(".notes-pop__field", DRAFT);
    await drag(page, 40, 200);
    let s = await read(page);
    check(s.free && !s.sheet, `${name}: the box is free at this width`);
    await page.click(button);
    const opened = await page.$eval(button, (el) => el.getAttribute("aria-expanded"));
    check(opened === "true", `${name}: the ${label} opens`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    const closed = await page.$eval(button, (el) => el.getAttribute("aria-expanded"));
    s = await read(page);
    check(closed === "false", `${name}: Escape closes the ${label}`);
    check(s.open && s.free && s.field === DRAFT, `${name}: and leaves the free box open with its draft`);
    await page.focus(".notes-pop__field");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    check(!(await read(page)).open, `${name}: Escape from the box then closes it`);
  }

  // Below 760px the reading panel is a sheet and its focusout rule is off, but the box keeps its grip. A screen
  // reader's focus can reach the grip with the sheet open, so Home must leave the sheet open.
  await addNote(page);
  await page.fill(".notes-pop__field", DRAFT);
  await drag(page, 40, 200);
  await page.click("[data-reading-button]:visible");
  await page.waitForSelector("#reading-panel:popover-open");
  const sheet = await page.evaluate(() => document.querySelector("#reading-panel").hasAttribute("data-sheet"));
  check(sheet, `${name}: the reading panel is a sheet at this width`);
  await page.focus(".notes-pop__grip");
  await page.keyboard.press("Home");
  await page.waitForTimeout(150);
  const s = await read(page);
  const reading = await page.evaluate(() => document.querySelector("#reading-panel").matches(":popover-open"));
  check(reading, `${name}: Home on the grip leaves the reading panel's sheet open`);
  check(s.open && !s.free && s.mode === "manual", `${name}: the box is back and stays manual meanwhile (${s.mode})`);
  check(s.field === DRAFT, `${name}: the draft survives going back with the sheet open`);
  await page.focus('.notes-pop__act[data-action="cancel"]');
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  check((await read(page)).mode === "auto", `${name}: Cancel makes the box auto again`);
  await page.close();
}

/** On a phone, and on a narrow window with a mouse, the popover is the bottom sheet, with no grip. */
async function runSheet(name, context) {
  const page = await context.newPage();
  await fresh(page);
  await addNote(page);
  await page.waitForTimeout(150);
  const s = await read(page);
  check(s.open && s.sheet && !s.free && s.mode === "auto", `${name}: a selection opens the bottom sheet`);
  check(s.grip === null, `${name}: the sheet shows no grip`);
  check(near(s.rect.bottom, s.viewport.h, 1) && near(s.rect.width, s.viewport.w, 1), `${name}: on the bottom edge`);
  await page.close();
}

/** With reduced motion the free box's shadow comes without a transition; otherwise it eases in. */
async function runMotion(name, browser) {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion });
    const page = await context.newPage();
    await fresh(page);
    await addNote(page);
    const s = await read(page);
    const still = s.transition.split(",").every((part) => Number.parseFloat(part) === 0);
    check(
      reducedMotion === "reduce" ? still : !still,
      `${name} ${reducedMotion}: the box's transition is ${s.transition}`,
    );
    await context.close();
  }
}

async function launch(type, name) {
  const browser = await type.launch({ env: browserEnv });
  try {
    await run(name, await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" }));
    await runHeader(`${name} 700px`, await browser.newContext({ viewport: { width: 700, height: 900 } }));
    await runSheet(`${name} 500px`, await browser.newContext({ viewport: { width: 500, height: 800 } }));
    const { defaultBrowserType: _ignored, ...phone } = playwright.devices["iPhone 14"];
    await runSheet(`${name.split(" ")[0]} iPhone 14`, await browser.newContext(phone));
    await runMotion(name, browser);
  } finally {
    await browser.close();
  }
}

try {
  await launch(playwright.chromium, "chromium desktop");
  let webkitReady = false;
  try {
    const probe = await playwright.webkit.launch({ env: browserEnv });
    await probe.close();
    webkitReady = true;
  } catch (error) {
    // Only a missing build is a skip; any other launch failure fails the run.
    if (!/Executable doesn't exist/.test(String(error?.message))) throw error;
    console.log(
      "SKIPPED - webkit desktop: no WebKit build is installed (PLAYWRIGHT_BROWSERS_PATH=<dir> npx playwright install webkit)",
    );
  }
  if (webkitReady) await launch(playwright.webkit, "webkit desktop");
} finally {
  server.close();
}
assert.equal(failures.length, 0, `${failures.length} checks failed:\n${failures.join("\n")}`);
console.log(`all ${count} note-move checks passed`);
