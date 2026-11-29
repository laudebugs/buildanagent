// Checks how a reader marks a passage and writes its note in one popover on a desktop (BK24), in desktop Chromium
// and, when a WebKit build is installed, desktop WebKit (the engine Safari uses):
//  - a selection opens only the popover at the passage: no notes panel, no "Your notes on this chapter" title, no
//    Export button, no list, and a click in the note field gives it focus inside the click;
//  - the popover sits under the passage's last line, flips above it near the window's foot, stays inside the reading
//    column and the window, and follows the passage when the page scrolls and the window resizes;
//  - the colour chips are a radio group: the arrow keys and a click recolour the new highlight at once, and nothing
//    is stored until Save;
//  - Save, Cancel, Escape and a click outside all close it, focus is never left inside it, a keyboard reader's
//    focus goes back to the note's marker or the passage, and only Save keeps anything ("Note saved.");
//  - a resize across the sheet's width keeps the new note, its text and focus; the popover hides while its passage is
//    scrolled away and returns with it; a marker opened meanwhile drops the new note; and an empty Save keeps a note
//    another tab put on the same passage;
//  - in a 1280x420 window the popover stays below the sticky header, and Alt+Shift+N on a passage below the fold of a
//    paragraph taller than the window scrolls it into view with its popover shown; on an iPhone 14 the sheet's reveal
//    keeps the passage's first line below the header; in a 700x800 window, where the header slides away but the popover
//    is not a sheet, Alt+Shift+N on a passage above the window brings the header back and ends below it;
//  - a highlight's own popover is the same component, and every action is reachable from the keyboard alone;
//  - the popover's roles, names and states, read from the browser's accessibility tree.
// The repo has no axe-core, so the last item is a targeted check of roles, names, labels and states, not an axe run.
//
// It needs Playwright and a built book (`pnpm --filter @buildanagent/manual build`), so `pnpm test` does not run it.
// WebKit is optional: install it with `PLAYWRIGHT_BROWSERS_PATH=<dir> npx playwright install webkit` and run with the
// same variable; without it that part is skipped with a message. `--shots <folder>` saves a screenshot of the new-note
// popover in the light and the dark theme for each browser.
//
//   node scripts/note-popover-check.mjs [--shots <folder>]   (or: pnpm --filter @buildanagent/manual check:note-popover)
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { browserEnv, loadPlaywright, markSelection, selectIn, serveDist } from "./lib/browser-check.mjs";

const playwright = loadPlaywright();
const shotsAt = process.argv.indexOf("--shots");
const shots = shotsAt >= 0 ? process.argv[shotsAt + 1] : undefined;
if (shots) mkdirSync(shots, { recursive: true });
const { server, origin } = await serveDist();
const failures = [];
let count = 0;
const check = (condition, message) => {
  count += 1;
  console.log(`${condition ? "ok" : "NOT OK"} - ${message}`);
  if (!condition) failures.push(message);
};

const NOTE = "Check this against the cost cap in chapter 4.";

async function fresh(page) {
  await page.goto(`${origin}/tools/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector(".notes-open", { state: "attached" });
}

/** Brings the n-th long paragraph to `at` of the window's height, then selects `length` characters in it. */
async function selectAt(page, index, at, from = 10, length = 40) {
  await page.evaluate(
    ([i, where]) => {
      const p = [...document.querySelectorAll("article p")].filter((el) => el.textContent.trim().length > 200)[i];
      const top = p.getBoundingClientRect().top + scrollY;
      scrollTo({ top: top - innerHeight * where, behavior: "instant" });
    },
    [index, at],
  );
  const text = await selectIn(page, index, from, length);
  // Attached, not visible: a popover hidden with its passage is a failure the checks name, not a timeout.
  await page.waitForSelector(".notes-pop:popover-open", { state: "attached" });
  return text;
}

/** Selects the same passage again, which opens the popover of the highlight already on it, and clicks its field. */
async function addNoteOn(page) {
  await selectAt(page, 3, 0.3);
  await addNote(page);
}

/**
 * Works in the popover a selection opened: a click in its field, which already holds focus, or Alt+Shift+N, which
 * reopens a popover Escape closed or scrolls a passage out of the window back into view.
 */
async function addNote(page, how = "click") {
  await page.waitForSelector(".notes-pop:popover-open", { state: "attached" });
  if (how === "click") await page.click(".notes-pop__field");
  else await page.keyboard.press("Alt+Shift+N");
}

/**
 * Selects 950 characters from the start of the n-th long paragraph into the next one, with the first paragraph's top at
 * `at` of the window's height: a passage taller than a short window, so the popover presses against the
 * top.
 */
async function selectAcross(page, index, at) {
  await page.evaluate(
    ([i, where]) => {
      const long = [...document.querySelectorAll("article p")].filter((el) => el.textContent.trim().length > 200);
      const [from, to] = [long[i], long[i + 1]];
      scrollTo({ top: from.getBoundingClientRect().top + scrollY - innerHeight * where, behavior: "instant" });
      const texts = (p) => {
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        const all = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.parentElement.closest("[aria-hidden='true'], [data-pagefind-ignore]") && n.data.trim()) all.push(n);
        }
        return all;
      };
      // At most 950 characters, under the 1,000 one highlight holds.
      const nodes = [...texts(from), ...texts(to)];
      const range = document.createRange();
      range.setStart(nodes[0], 0);
      let budget = 950;
      for (const node of nodes) {
        const take = Math.min(node.data.length, budget);
        range.setEnd(node, take);
        budget -= take;
        if (budget <= 0) break;
      }
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    },
    [index, at],
  );
  await page.waitForSelector(".notes-pop:popover-open", { state: "attached" });
}

/** The open popover, the passage it is on, the reading column and what the page holds. */
const read = (page) =>
  page.evaluate(() => {
    const pop = document.querySelector(".notes-pop");
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
    };
    const column = box(document.querySelector("article p"));
    const drawn = [...CSS.highlights.entries()].filter(([name, set]) => !name.startsWith("manual-hover") && set.size);
    const passage = drawn
      .flatMap(([, set]) => [...set])
      .find((range) => range.toString().trim() === pop.querySelector(".notes-pop__quote")?.textContent);
    const lines = passage ? [...passage.getClientRects()].filter((r) => r.width > 0) : [];
    const active = document.activeElement;
    const visibleWith = (pattern) =>
      [...document.querySelectorAll("body *")].some(
        (el) =>
          el.childElementCount === 0 &&
          pattern.test(el.textContent) &&
          el.checkVisibility?.() !== false &&
          el.getClientRects().length > 0,
      );
    return {
      open: pop.matches(":popover-open"),
      hidden: getComputedStyle(pop).visibility === "hidden",
      sheet: pop.hasAttribute("data-sheet"),
      fieldValue: pop.querySelector(".notes-pop__field")?.value ?? "",
      display: getComputedStyle(pop).display,
      label: pop.getAttribute("aria-label"),
      side: pop.getAttribute("data-side"),
      rect: box(pop),
      column,
      first: lines[0] ? { top: lines[0].top, bottom: lines[0].bottom, left: lines[0].left } : null,
      last: lines.at(-1) ? { top: lines.at(-1).top, bottom: lines.at(-1).bottom, left: lines.at(-1).left } : null,
      viewport: { w: document.documentElement.clientWidth, h: innerHeight },
      panelOpen: document.querySelector(".notes-dialog").open,
      titleShown: visibleWith(/Your notes on this chapter/),
      exportShown: visibleWith(/Export/),
      activeTag: active
        ? `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}.${active.className}`
        : "none",
      activeInPop: Boolean(active?.closest(".notes-pop")),
      activeRole: active?.getAttribute("role") ?? "",
      activeText: active?.textContent ?? "",
      painted: Object.fromEntries(drawn.map(([name, set]) => [name, [...set].map((r) => r.toString().trim())])),
      stored: JSON.parse(localStorage.getItem("manual-notes") ?? "null"),
      live: document.querySelector("[data-notes-ui][role='status'].visually-hidden")?.textContent ?? "",
      count: pop.querySelector(".notes-pop__count")?.textContent ?? "",
      markers: document.querySelectorAll(".notes-marker, .notes-dot").length,
    };
  });

const storedNotes = (s) => Object.values(s.stored?.chapters ?? {}).flat();
const paintedCount = (s) => Object.values(s.painted).flat().length;

/** The popover is under the passage (or above it), inside the column and the window. */
function checkPlaced(s, label, side) {
  const near = (a, b) => Math.abs(a - b) <= 1.5;
  if (side === "below") {
    check(
      s.side === "below" && near(s.rect.top, s.last.bottom + 8),
      `${label}: under the passage's last line (${s.rect.top} vs ${s.last?.bottom})`,
    );
  } else {
    check(
      s.side === "above" && near(s.rect.bottom, s.first.top - 8),
      `${label}: above the passage's first line (${s.rect.bottom} vs ${s.first?.top})`,
    );
  }
  check(
    s.rect.left >= Math.max(8, s.column.left) - 0.5 && s.rect.right <= Math.min(s.viewport.w - 8, s.column.right) + 0.5,
    `${label}: inside the reading column and the window (${Math.round(s.rect.left)}..${Math.round(s.rect.right)} in ${Math.round(s.column.left)}..${Math.round(s.column.right)})`,
  );
  check(s.rect.top >= 8 && s.rect.bottom <= s.viewport.h - 8 + 0.5, `${label}: inside the window's height`);
}

function checkClosed(s, label) {
  check(!s.open && s.display === "none", `${label}: the popover is closed (${s.display})`);
  check(!s.activeInPop, `${label}: focus is not left inside it (${s.activeTag})`);
}

async function run(name, context) {
  const page = await context.newPage();
  // Records what has focus once the page's own click handlers have run, so a focus() deferred to a frame is caught.
  await page.addInitScript(() => {
    window.addEventListener("click", () => {
      const a = document.activeElement;
      window.__atClick = a ? `${a.tagName.toLowerCase()}#${a.id}` : "none";
    });
  });
  await fresh(page);

  // 1. A selection opens only the popover, with focus in its field and the draft marking the passage in place of the
  //    browser's selection. Escape gives the selection back, with focus on the page, and copying it copies the
  //    passage; Alt+Shift+N opens the popover on it again. A click in the field keeps it there.
  await page.evaluate(() => {
    document.addEventListener("copy", () => {
      window.__copied = getSelection().toString();
    });
  });
  const quote = await selectAt(page, 2, 0.3);
  let s = await read(page);
  check(s.open && s.label === "Mark the selection", `${name}: a selection opens the popover`);
  check(
    s.activeTag.startsWith("textarea#notes-pop-field"),
    `${name}: focus moves into the note field (${s.activeTag})`,
  );
  check(
    (s.painted["manual-hl-amber"] ?? []).includes(quote.trim()) && s.stored === null,
    `${name}: the draft marks the passage at once, and nothing is stored`,
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  s = await read(page);
  check(!s.open && !s.activeInPop, `${name}: Escape closes the popover and focus is back on the page (${s.activeTag})`);
  check(
    (await page.evaluate(() => getSelection().toString())) === quote,
    `${name}: Escape gives the selection back, to extend or copy`,
  );
  await page.keyboard.press("ControlOrMeta+C");
  check((await page.evaluate(() => window.__copied)) === quote, `${name}: copying then copies the passage`);
  await page.waitForTimeout(100);
  check(!(await read(page)).open, `${name}: the selection given back opens no popover by itself`);
  await page.keyboard.press("Alt+Shift+N");
  await page.waitForSelector(".notes-pop:popover-open", { state: "attached" });
  await addNote(page);
  s = await read(page);
  check(!s.panelOpen, `${name}: the notes panel stays closed`);
  check(!s.titleShown, `${name}: no element shows "Your notes on this chapter"`);
  check(!s.exportShown, `${name}: no Export button or text is shown`);
  check(
    (await page.locator(".notes-pop .notes-dialog__list, .notes-pop ol, .notes-pop h2").count()) === 0,
    `${name}: the popover holds no list and no title`,
  );
  check(s.activeTag.startsWith("textarea#notes-pop-field"), `${name}: the note field has focus (${s.activeTag})`);
  check(
    (await page.evaluate(() => window.__atClick)) === "textarea#notes-pop-field",
    `${name}: the field took focus inside the click`,
  );
  check(s.count === "0 / 500", `${name}: the count reads 0 / 500 (${s.count})`);
  check(
    (await page.locator(".notes-pop__hint").textContent()) === "Ctrl+Enter or Cmd+Enter to save, Esc to cancel" &&
      (await page.locator(".notes-pop__hint").isVisible()),
    `${name}: the popover names the keys that save and cancel`,
  );
  check(
    (await page.locator(".notes-pop__mark").textContent()) === "Amber highlight",
    `${name}: the popover names the mark in words`,
  );
  const visibleActions = await page.$$eval(".notes-pop__act", (all) =>
    all.filter((el) => el.getClientRects().length > 0).map((el) => el.textContent),
  );
  check(visibleActions.join("|") === "Save|Cancel", `${name}: the actions are Save and Cancel (${visibleActions})`);
  check(
    (s.painted["manual-hl-amber"] ?? []).includes(quote.trim()) && s.stored === null,
    `${name}: the new highlight is drawn in amber and nothing is stored`,
  );
  checkPlaced(s, `${name} new note`, "below");

  // 2. The accessibility tree: a named dialog, the kinds and the seven named colour radios, a labelled field.
  const tree = await page.locator(".notes-pop").ariaSnapshot();
  for (const line of [
    'dialog "Mark the selection"',
    'radiogroup "Highlight colour"',
    'radio "Amber" [checked]',
    'radio "Green"',
    'radio "Blue"',
    'radio "Pink"',
    'radio "Coral"',
    'radio "Violet"',
    'radio "Teal"',
    'radiogroup "Mark"',
    'radio "Highlight" [checked]',
    'radio "Underline"',
    'textbox "Note (optional)"',
    'button "Save"',
    'button "Cancel"',
  ]) {
    check(tree.includes(line), `${name}: the accessibility tree has ${line}`);
  }
  const a11y = await page.evaluate(() => {
    const pop = document.querySelector(".notes-pop");
    const field = pop.querySelector("textarea");
    const described = document.getElementById(field.getAttribute("aria-describedby") ?? "");
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    const unnamed = [...pop.querySelectorAll("button")]
      .filter((el) => el.getClientRects().length > 0)
      .filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim()));
    return {
      described: described?.textContent ?? null,
      duplicateIds: ids.filter((id, i) => ids.indexOf(id) !== i),
      unnamed: unnamed.length,
      tabStops: [...pop.querySelectorAll(".notes-colors [role='radio']")].filter((el) => el.tabIndex === 0).length,
    };
  });
  check(a11y.described === "0 / 500", `${name}: the field is described by its count`);
  check(a11y.duplicateIds.length === 0, `${name}: no id is repeated (${a11y.duplicateIds})`);
  check(a11y.unnamed === 0, `${name}: every shown button has a name`);
  check(a11y.tabStops === 1, `${name}: the colours are one tab stop`);

  // 3. The colours: the keyboard and a click recolour the new highlight live, and store nothing.
  await page.keyboard.press("Shift+Tab");
  s = await read(page);
  check(
    s.activeRole === "radio" && s.activeText === "Amber",
    `${name}: Shift+Tab from the field reaches the checked colour`,
  );
  await page.keyboard.press("ArrowRight");
  s = await read(page);
  check(
    (s.painted["manual-hl-green"] ?? []).includes(quote.trim()) && !(s.painted["manual-hl-amber"] ?? []).length,
    `${name}: ArrowRight turns the highlight green at once`,
  );
  check(s.activeText === "Green" && s.stored === null, `${name}: focus follows the arrow, and nothing is stored`);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  s = await read(page);
  check((s.painted["manual-hl-teal"] ?? []).includes(quote.trim()), `${name}: ArrowLeft wraps round to teal`);
  await page.click(".notes-pop [role='radio'][data-color='blue']");
  s = await read(page);
  check(
    (s.painted["manual-hl-blue"] ?? []).includes(quote.trim()) && paintedCount(s) === 1 && s.stored === null,
    `${name}: a click turns it blue, and only the one highlight is drawn`,
  );
  check(
    (await page.getAttribute(".notes-pop [data-pick='color:blue']", "aria-checked")) === "true",
    `${name}: the blue dot is checked`,
  );
  await page.focus(".notes-pop__field");
  await page.keyboard.type(NOTE);
  s = await read(page);
  check(s.count === `${NOTE.length} / 500`, `${name}: the count follows the typing (${s.count})`);
  if (shots) {
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(100);
      await page.screenshot({
        path: join(shots, `after-desktop-${scheme}${name.includes("webkit") ? "-webkit" : ""}.png`),
      });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }

  // 4. The popover follows its passage on a scroll and a resize.
  await page.mouse.wheel(0, 60);
  await page.waitForTimeout(250);
  s = await read(page);
  checkPlaced(s, `${name} after a scroll`, "below");
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.waitForTimeout(250);
  s = await read(page);
  checkPlaced(s, `${name} after a resize`, "below");
  check(s.open && s.activeInPop, `${name}: a resize keeps the popover open and focus in it`);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(250);

  // 4b. A resize across the sheet's width, with text typed, turns the popover into the sheet and back, keeping the new
  //     note, its text, its colour and focus.
  for (const [width, sheet] of [
    [600, true],
    [1280, false],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300);
    s = await read(page);
    check(
      s.open && s.sheet === sheet,
      `${name} at ${width}px: the new note is ${sheet ? "a sheet" : "a popover"}, still open`,
    );
    check(s.fieldValue === NOTE, `${name} at ${width}px: the typed text is kept`);
    check(s.activeTag.startsWith("textarea#notes-pop-field"), `${name} at ${width}px: focus stays in the field`);
    check(
      (s.painted["manual-hl-blue"] ?? []).includes(quote.trim()) && s.stored === null,
      `${name} at ${width}px: the blue draft is still drawn and nothing is stored`,
    );
  }
  checkPlaced(s, `${name} back from the sheet`, "below");

  // 4c. With the passage scrolled out of the window the popover hides, still open; it returns with the passage.
  await page.evaluate(() => scrollBy({ top: 2500, behavior: "instant" }));
  await page.waitForTimeout(250);
  s = await read(page);
  check(s.open && s.hidden, `${name}: with the passage scrolled away the popover is hidden but open`);
  await page.evaluate(() => scrollBy({ top: -2500, behavior: "instant" }));
  await page.waitForTimeout(250);
  s = await read(page);
  check(s.open && !s.hidden, `${name}: it shows again when the passage returns`);
  checkPlaced(s, `${name} after the passage returns`, "below");
  check(
    s.fieldValue === NOTE && s.activeTag.startsWith("textarea#notes-pop-field"),
    `${name}: with its text and focus`,
  );

  // 4d. Hidden with its passage away, then narrowed into a sheet: the sheet shows with focus back in the field.
  await page.evaluate(() => scrollBy({ top: 2500, behavior: "instant" }));
  await page.waitForTimeout(250);
  await page.setViewportSize({ width: 600, height: 900 });
  await page.waitForTimeout(300);
  s = await read(page);
  check(s.open && s.sheet && !s.hidden, `${name}: a hidden popover narrowed into a sheet shows`);
  check(
    s.fieldValue === NOTE && s.activeTag.startsWith("textarea#notes-pop-field"),
    `${name}: and focus is back in its field (${s.activeTag})`,
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(300);
  await page.evaluate(() => scrollBy({ top: -2500, behavior: "instant" }));
  await page.waitForTimeout(250);
  s = await read(page);
  checkPlaced(s, `${name} wide again with the passage back`, "below");

  // 5. Escape drops the new note: nothing stored, no highlight, focus back at the passage.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  s = await read(page);
  checkClosed(s, `${name} Escape`);
  check(paintedCount(s) === 0 && s.stored === null, `${name} Escape: no highlight is left and nothing is stored`);
  check(s.activeTag.startsWith("p"), `${name} Escape: focus goes back to the passage's paragraph (${s.activeTag})`);

  // 6. Cancel drops it the same way.
  await selectAt(page, 2, 0.3);
  await addNote(page);
  await page.fill(".notes-pop__field", "Not kept.");
  await page.click(".notes-pop__act[data-action='cancel']");
  await page.waitForTimeout(100);
  s = await read(page);
  checkClosed(s, `${name} Cancel`);
  check(paintedCount(s) === 0 && s.stored === null, `${name} Cancel: no highlight is left and nothing is stored`);

  // 7. A click outside drops it too, and focus stays where the reader clicked.
  await selectAt(page, 2, 0.3);
  await addNote(page);
  await page.fill(".notes-pop__field", "Not kept either.");
  await page.mouse.click(s.viewport.w - 40, 40);
  await page.waitForTimeout(150);
  s = await read(page);
  checkClosed(s, `${name} click outside`);
  check(
    paintedCount(s) === 0 && s.stored === null,
    `${name} click outside: no highlight is left and nothing is stored`,
  );

  // 8. Near the window's foot the popover flips above the passage.
  await selectAt(page, 3, 0.9);
  await addNote(page);
  s = await read(page);
  check(
    s.last.bottom + 8 + s.rect.height > s.viewport.h - 8,
    `${name}: the passage is too near the window's foot for the popover to fit below`,
  );
  checkPlaced(s, `${name} near the foot`, "above");
  // Underline adds the styles row; the popover grows upward and still ends above the passage.
  await page.click(".notes-pop [data-pick='kind:underline']");
  s = await read(page);
  checkPlaced(s, `${name} near the foot, as an underline`, "above");
  await page.keyboard.press("Escape");

  // 9. A passage near the column's right edge keeps the popover inside the column.
  await page.evaluate(() => {
    const p = [...document.querySelectorAll("article p")].filter((el) => el.textContent.trim().length > 200)[2];
    p.scrollIntoView({ block: "center", behavior: "instant" });
  });
  const edge = await page.evaluate(() => {
    const p = [...document.querySelectorAll("article p")].filter((el) => el.textContent.trim().length > 200)[2];
    const right = document.querySelector("article p").getBoundingClientRect().right;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement.closest("[aria-hidden='true'], [data-pagefind-ignore], code, a")) continue;
      for (let i = 0; i + 6 < node.data.length; i += 1) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 6);
        const rects = range.getClientRects();
        if (rects.length === 1 && rects[0].left > right - 120) {
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return rects[0].left;
        }
      }
    }
    return null;
  });
  check(edge !== null, `${name}: found a passage near the column's right edge (${edge})`);
  await addNote(page);
  s = await read(page);
  check(s.rect.left < s.last.left, `${name}: the popover is pulled left of a passage at the column's edge`);
  checkPlaced(s, `${name} at the column's edge`, "below");
  await page.keyboard.press("Escape");

  // 10. Save keeps it with its note, in the colour left checked, and says so.
  const saved = await selectAt(page, 2, 0.3);
  await addNote(page);
  await page.click(".notes-pop [role='radio'][data-color='green']");
  await page.fill(".notes-pop__field", NOTE);
  await page.click(".notes-pop__act[data-action='save']");
  await page.waitForTimeout(150);
  s = await read(page);
  checkClosed(s, `${name} Save`);
  check(s.live === "Note saved.", `${name} Save: the live region says "Note saved." (${s.live})`);
  const first = storedNotes(s)[0];
  check(
    storedNotes(s).length === 1 && first?.note === NOTE && first?.color === "green" && first?.quote === saved.trim(),
    `${name} Save: the highlight is stored once, green, with its note`,
  );
  check(s.markers === 1 && (s.painted["manual-note-green"] ?? []).length === 1, `${name} Save: it has its marker`);

  // 11. The saved highlight opens the same component; Escape closes it through the same path.
  await page.locator(".notes-marker, .notes-dot").first().click();
  await page.waitForSelector(".notes-pop:popover-open");
  s = await read(page);
  check(s.label === "Highlight", `${name}: a highlight's popover is labelled Highlight`);
  check(
    (await page.locator(".notes-pop .notes-colors [role='radio']").count()) === 7,
    `${name}: it has the same seven colour radios`,
  );
  checkPlaced(s, `${name} saved highlight`, "below");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  s = await read(page);
  checkClosed(s, `${name} Escape on a saved note`);
  check(
    s.activeTag.includes("notes-marker") || s.activeTag.includes("notes-dot"),
    `${name}: Escape gives focus to the marker`,
  );

  // 11b. Opening a marker while a new note is open drops the new note and opens the highlight.
  await selectAt(page, 3, 0.3);
  await addNote(page);
  await page.fill(".notes-pop__field", "Typed, then left.");
  await page.focus(".notes-marker, .notes-dot");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  s = await read(page);
  check(s.open && s.label === "Highlight", `${name}: Enter on a marker opens that highlight instead`);
  check(
    paintedCount(s) === 1 && s.fieldValue !== "Typed, then left.",
    `${name}: the new note's draft and text are gone`,
  );
  await page.keyboard.press("Escape");

  // 11c. Another tab notes the same passage while this one has a new note open with an empty field: Save keeps the
  //      other tab's note and colour.
  const passage = await selectAt(page, 3, 0.3);
  await addNote(page);
  const other = await page.context().newPage();
  await other.goto(`${origin}/tools/`);
  await other.waitForSelector(".notes-open", { state: "attached" });
  await selectAt(other, 3, 0.3);
  await markSelection(other, "pink");
  await addNoteOn(other);
  await other.fill(".notes-pop__field", "important");
  await other.click(".notes-pop__act[data-action='save']");
  await other.close();
  await page.click(".notes-pop__act[data-action='save']");
  await page.waitForTimeout(150);
  s = await read(page);
  const both = storedNotes(s).filter((item) => item.quote === passage.trim());
  check(
    both.length === 1 && both[0].note === "important" && both[0].color === "pink",
    `${name}: an empty Save keeps the other tab's note and colour (${JSON.stringify(both.map((i) => [i.note, i.color]))})`,
  );

  // 12. From the keyboard alone: a selection extended with Shift held opens the popover once Shift is let go, with
  //     focus in its field; write, choose a colour, Tab to Save.
  await fresh(page);
  await page.evaluate(() => {
    const p = [...document.querySelectorAll("article p")].filter((el) => el.textContent.trim().length > 200)[2];
    scrollTo({ top: p.getBoundingClientRect().top + scrollY - innerHeight * 0.3, behavior: "instant" });
  });
  await page.keyboard.down("Shift");
  await selectIn(page, 2, 10, 40);
  await page.waitForTimeout(100);
  check(!(await read(page)).open, `${name} keyboard: nothing opens while Shift is held`);
  await page.keyboard.up("Shift");
  await page.waitForSelector(".notes-pop:popover-open", { state: "attached" });
  s = await read(page);
  check(
    s.activeTag.startsWith("textarea#notes-pop-field"),
    `${name} keyboard: letting Shift go puts focus in the popover's field`,
  );
  await page.keyboard.type("From the keyboard.");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  s = await read(page);
  check(s.activeText === "Save", `${name} keyboard: Tab reaches Save (${s.activeText})`);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  s = await read(page);
  checkClosed(s, `${name} keyboard Save`);
  check(
    storedNotes(s)[0]?.note === "From the keyboard." && storedNotes(s)[0]?.color === "teal",
    `${name} keyboard: the note is saved in teal, the colour End chose`,
  );
  check(
    s.activeTag.includes("notes-marker") || s.activeTag.includes("notes-dot"),
    `${name} keyboard: focus goes to the new note's marker (${s.activeTag})`,
  );

  // 13. The quick case is one press: Alt+Shift+N on a selection Escape gave back, then Ctrl+Enter, saves a plain
  //     highlight. A popover step 12 left open is closed first, so the one failure is not reported again here.
  if ((await read(page)).open) await page.keyboard.press("Escape");
  await selectAt(page, 3, 0.3);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+Shift+N");
  await page.keyboard.press("Control+Enter");
  await page.waitForTimeout(150);
  s = await read(page);
  checkClosed(s, `${name} Ctrl+Enter`);
  check(
    storedNotes(s).length === 2 && storedNotes(s).some((item) => item.note === "" && item.color === "teal"),
    `${name} Ctrl+Enter: a plain highlight in the last colour is stored`,
  );
  check(/^Highlighted “/.test(s.live), `${name} Ctrl+Enter: the live region says so (${s.live})`);
  await page.close();
}

/** The bottom of the sticky header while it shows, or 0 while a phone's header is slid away. */
const headerBottom = (page) =>
  page.evaluate(() =>
    document.documentElement.hasAttribute("data-header-hidden")
      ? 0
      : (document.querySelector("[data-site-header]")?.getBoundingClientRect().bottom ?? 0),
  );

/**
 * A short desktop window (1280x420): the popover stays below the sticky header, near the header and near the window's
 * foot, and Alt+Shift+N on a passage below the fold of a paragraph taller than the window scrolls the passage, not its
 * paragraph, into view and shows its popover.
 */
async function runShort(name, context) {
  const page = await context.newPage();
  await fresh(page);
  const header = await headerBottom(page);
  check(header >= 50, `${name} short: the sticky header is ${header}px tall`);
  for (const [label, at] of [
    ["just below the header", 0.2],
    ["near the window's foot", 0.85],
  ]) {
    await selectAt(page, 2, at, 10, 40);
    const offered = await page.evaluate(() => document.querySelector(".notes-pop").getBoundingClientRect().top);
    check(
      offered >= header - 0.5,
      `${name} short, ${label}: the offered popover is below the header (${offered} >= ${header})`,
    );
    await addNote(page);
    await page.waitForTimeout(100);
    const s = await read(page);
    check(s.open && !s.hidden, `${name} short, ${label}: the popover shows`);
    check(s.rect.top >= header - 0.5, `${name} short, ${label}: the popover is below the header (${s.rect.top})`);
    await page.keyboard.press("Escape");
  }
  // A passage taller than the window, starting just below the header: the popover flips above it and stops at the
  // header's edge.
  await selectAcross(page, 2, 0.15);
  await addNote(page);
  await page.waitForTimeout(100);
  let tall = await read(page);
  check(
    tall.rect.top >= header - 0.5,
    `${name} short, a tall passage: the popover stops below the header (${tall.rect.top})`,
  );
  await page.keyboard.press("Escape");
  // A paragraph taller than the window: its top in view, the passage below the fold.
  const found = await page.evaluate(() => {
    const tall = [...document.querySelectorAll("article p, article li")].filter(
      (p) => p.getBoundingClientRect().height > innerHeight,
    );
    for (const block of tall) {
      scrollTo({ top: block.getBoundingClientRect().top + scrollY - 100, behavior: "instant" });
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement.closest("[aria-hidden='true'], [data-pagefind-ignore], code, a")) continue;
        for (let i = 0; i + 12 < node.data.length; i += 4) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 12);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0);
          if (rects.length >= 1 && rects[0].top > innerHeight + 40) {
            getSelection().removeAllRanges();
            getSelection().addRange(range);
            return { y: scrollY, top: rects[0].top };
          }
        }
      }
    }
    return null;
  });
  check(found !== null, `${name} short: found a passage below the fold of a paragraph taller than the window`);
  if (found) {
    await addNote(page, "key");
    await page.waitForTimeout(150);
    tall = await read(page);
    const s = tall;
    const y = await page.evaluate(() => scrollY);
    check(s.open && !s.hidden, `${name} short: the popover on that passage opens visible`);
    check(y > found.y, `${name} short: the page scrolled to the passage (${found.y} to ${y})`);
    check(s.activeTag.startsWith("textarea#notes-pop-field"), `${name} short: with focus in its field`);
    check(
      s.first && s.first.top >= header - 0.5 && s.rect.top >= header - 0.5,
      `${name} short: the passage and the popover are below the header`,
    );
    await page.keyboard.press("Escape");
  }
  await page.close();
}

/** A phone: the sheet's reveal scroll keeps a long passage's first line below the header that showed as it opened. */
async function runPhone(name, context) {
  const page = await context.newPage();
  // Records each page scroll made while the sheet is open: whether the header showed when it began, and where the
  // passage's first line ended up. The header slides away after a downward scroll, so a later reveal may use the room.
  await page.addInitScript(() => {
    window.__reveals = [];
    const scrollBy = window.scrollBy.bind(window);
    window.scrollBy = (...args) => {
      const shown = !document.documentElement.hasAttribute("data-header-hidden");
      scrollBy(...args);
      if (!document.querySelector(".notes-pop[data-sheet]:popover-open")) return;
      const ranges = [...CSS.highlights.values()].flatMap((set) => [...set]);
      const first = Math.min(...ranges.map((range) => range.getClientRects()[0]?.top ?? Number.POSITIVE_INFINITY));
      window.__reveals.push({ shown, first });
    };
  });
  await fresh(page);
  // Two paragraphs, far more than fits above the sheet, so the reveal's limit on the first line is what binds. An
  // upward scroll after the selection brings the header back before the sheet opens.
  await selectAcross(page, 2, 0.4);
  // The sheet reveals its passage a frame after it opens, so that scroll ends before the upward one.
  await page.waitForTimeout(300);
  await page.evaluate(() => scrollBy({ top: -40, behavior: "instant" }));
  await page.waitForTimeout(300);
  const header = await headerBottom(page);
  check(header > 0, `${name}: the phone header shows before the sheet opens (${header}px)`);
  // The sheet opened on the selection, before that scroll; Escape closes it and gives the selection back, which opens
  // nothing until it changes. The same selection made again, after it collapses as a new press would, opens the sheet
  // now that the header shows.
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const range = getSelection().getRangeAt(0).cloneRange();
    getSelection().removeAllRanges();
    await new Promise((resolve) => setTimeout(resolve, 100));
    getSelection().addRange(range);
  });
  await page.waitForSelector(".notes-pop:popover-open");
  await page.waitForTimeout(400);
  const reveals = await page.evaluate(() => window.__reveals);
  const whileShown = reveals.filter((reveal) => reveal.shown);
  check(
    whileShown.length > 0,
    `${name}: the sheet's reveal scrolled while the header showed (${JSON.stringify(reveals)})`,
  );
  check(
    whileShown.every((reveal) => reveal.first >= header + 16 - 1),
    `${name}: each such reveal keeps the first line below the header (${whileShown.map((r) => Math.round(r.first))} >= ${header} + 16)`,
  );
  await page.close();
}

/**
 * A 700x800 window: a phone header (it slides away) with the desktop popover. With the header slid away and the passage
 * scrolled above the window, Alt+Shift+N scrolls up, which brings the header back; the passage and the popover must end
 * below it, visible, with focus in the field.
 */
async function runMid(name, context) {
  const page = await context.newPage();
  await fresh(page);
  await selectAt(page, 2, 0.5);
  await page.evaluate(() => scrollBy({ top: 600, behavior: "instant" }));
  await page.waitForTimeout(400);
  const hidden = await page.evaluate(() => document.documentElement.hasAttribute("data-header-hidden"));
  check(hidden, `${name} 700px: the header has slid away after a downward scroll`);
  await addNote(page, "key");
  await page.waitForTimeout(500);
  const header = await headerBottom(page);
  const s = await read(page);
  check(header > 0, `${name} 700px: the upward scroll brought the header back (${header}px)`);
  check(!s.sheet && s.open && !s.hidden, `${name} 700px: the popover shows, not a sheet`);
  check(
    s.first && s.first.top >= header + 16 - 1,
    `${name} 700px: the passage's first line is below the header (${s.first?.top} >= ${header} + 16)`,
  );
  check(s.rect.top >= header - 0.5, `${name} 700px: the popover is below the header (${s.rect.top})`);
  check(s.activeTag.startsWith("textarea#notes-pop-field"), `${name} 700px: focus is in the field (${s.activeTag})`);
  // A downward scroll slides the header away with the passage near the top; a short upward one brings it back a
  // frame after the scroll. The popover is placed again then: it never sits over the header that came back.
  await page.evaluate(() => scrollBy({ top: 60, behavior: "instant" }));
  await page.waitForTimeout(400);
  await page.evaluate(() => scrollBy({ top: -12, behavior: "instant" }));
  await page.waitForTimeout(400);
  const back = await headerBottom(page);
  const after = await read(page);
  check(back > 0, `${name} 700px: a short upward scroll brought the header back (${back}px)`);
  check(
    after.hidden || after.rect.top >= back - 0.5,
    `${name} 700px: the popover is then hidden with its passage or below the header (top ${after.rect.top}, hidden ${after.hidden})`,
  );
  await page.close();
}

async function launch(type, name) {
  const browser = await type.launch({ env: browserEnv });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  try {
    await run(name, context);
    const short = await browser.newContext({ viewport: { width: 1280, height: 420 }, colorScheme: "light" });
    await runShort(name, short);
    const mid = await browser.newContext({ viewport: { width: 700, height: 800 }, colorScheme: "light" });
    await runMid(name, mid);
    const { defaultBrowserType: _ignored, ...phone } = playwright.devices["iPhone 14"];
    await runPhone(`${name.split(" ")[0]} iPhone 14`, await browser.newContext(phone));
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
console.log(`all ${count} note-popover checks passed`);
