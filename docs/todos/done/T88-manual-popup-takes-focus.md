# T88: The selection's popover takes focus as it opens

| Field | Value |
| --- | --- |
| ID | `T88` |
| Status | `done` |
| Plan | [Book plan](../../plans/build-book.md) (Round T, the manual's reading experience; BK24) |
| Round / milestone | Round T (the manual) |
| Depends on | [T87](../done/T87-manual-one-step-mark-popup.md) |
| Size | S |

## Goal

A selection in a chapter opens the popover with focus already in it, so a reader can type a note at once. T87 left focus and the selection on the page until the reader chose something, so that the passage could still be extended or copied. On 2026-11-28 the owner decided that focus goes into the popover instead. This todo moves focus in, keeps the passage marked while it is there, and gives the selection back on Escape and Cancel, so extending and copying still work.

## Context

- `docs/todos/done/T87-manual-one-step-mark-popup.md`: the popover this todo changes, and why it left focus alone.
- `docs/todos/done/T85-inline-code-tables-movable-note.md`: the movable note box, whose draft must never be dropped by a new selection.
- `apps/manual/public/scripts/notes.js`: the selection handling, the popover and its sheet.

## Scope

**In scope**

- Focus moves into the popover when a mouse, pen, touch or keyboard selection opens it, and the draft marks the passage in place of the selection. Nothing is stored before Save.
- A drag still opens the popover only after the release, and a selection extended with Shift only after Shift's release.
- Escape and Cancel give the selection back, with focus on the page, and that selection opens no popover again until it changes or the reader presses Alt+Shift+N.
- On a touch screen focus goes to the sheet, not the field, so no on-screen keyboard rises unasked.
- The unit tests, the browser checks, the README and BK24.

**Out of scope**

- The notes panel, the click on a mark and the movable box, which keep their behaviour.

## Tasks

- [x] Move focus into the popover a selection opens, and drop the state for a popover that is only offered.
- [x] Give the selection back on Escape and Cancel, and keep it from reopening the popover.
- [x] Wait for Shift's release on a keyboard selection.
- [x] Update the tests, the browser checks, the README, BK24 and the fact-check log.

## Acceptance criteria

- [x] After a mouse selection focus is in the field and the draft marks the passage; after a finger's, focus is on the sheet.
- [x] Escape gives the selection back, and copying it copies the passage.
- [x] `pnpm check`, `pnpm typecheck` and the manual's tests pass, and the note browser checks pass in Chromium, except the `check:note-move` failure that another pull request fixes.

## Tests

`apps/manual/test/notes.test.ts` and the browser checks in `apps/manual/scripts/`.

## Docs to update

`apps/manual/README.md`, BK24 and the todo table in the book plan, and the book plan's fact-check log.

## Risks and open questions

- On a touch screen the reader loses the selection's handles and the system's Copy while the sheet is open; Cancel gives them back. No real phone was run.

## Definition of done

- [x] Claimed: the first commit moved this file to `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and the manual's tests pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` to `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

A selection now opens the popover with focus in it, and the draft marks the passage in place of the browser's selection. Nothing is stored before Save, and Escape or Cancel gives the selection back.

- **Mouse, pen and keyboard.** Focus goes to the note field, so typing starts the note at once; to Cancel when the passage cannot be marked; and to the checked colour on a passage whose mark already has a note. A drag opens the popover once the pointer is up, as before. A selection extended with Shift and an arrow key opens it once Shift is let go, because focus in the popover would end the extending. Alt+Shift+N does what a released drag does, and it also reopens the popover on a selection Escape gave back.
- **Touch.** Focus goes to the popover itself, the sheet on a phone, a `div` given `tabindex="-1"` for this, and not to the field. The sheet opens once a finger's selection has stayed the same for 600 milliseconds, because a finger drags the selection's handles without any pointer events the page could wait for. With focus in the field, the on-screen keyboard could cover half the screen for a reader who may want only a highlight. A tap in the field raises it when they want to write, and the sheet stays above it through `visualViewport` as before. Keeping the selection on a touch screen was tried first and dropped, because WebKit clears the selection when the sheet takes focus (row T88-2). The selection's handles and the system's Copy therefore go while the sheet is open, and Cancel gives them back.
- **Extending and copying.** Escape and Cancel close the popover, put focus back on the page (on the passage's block after a keyboard close) and select the passage again from its positions in the chapter's text, which survive the redraw that splits text nodes around a note's dot. That selection opens nothing until it changes, so the reader can copy it or extend it; a press clears that hold.
- **Kept.** A moved box still ignores new selections and keeps its draft, a click on a mark opens its own popover as before, and the dialog's name and live region are unchanged. The change removes the state for a popover that a selection only offered, and the press handling that kept the selection while it was offered.
- **Checks.** The browser helper `selectIn` now collapses the selection before making a new one, as a reader's press does, and remembers the passage for `waitForOffer`, since the selection is cleared once the popover opens. `check:note-move` still fails "Home on the grip leaves the reading panel open", which another pull request fixes, and the WebKit keyboard Tab checks still fail as row T87-5 records.
- **Reviews.** The high review confirmed 16 findings: 15 fixed, 1 left with a reason. The medium review confirmed 8: 7 fixed, 1 left. The low review found none. The writing review raised 12 findings, fixed 10, and moved the rubric average from 3.6 to 4.0.
