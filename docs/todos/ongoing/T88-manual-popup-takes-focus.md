# T88: The selection's popover takes focus as it opens

| Field | Value |
| --- | --- |
| ID | `T88` |
| Status | `ongoing` |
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

- [ ] Move focus into the popover a selection opens, and drop the state for a popover that is only offered.
- [ ] Give the selection back on Escape and Cancel, and keep it from reopening the popover.
- [ ] Wait for Shift's release on a keyboard selection.
- [ ] Update the tests, the browser checks, the README, BK24 and the fact-check log.

## Acceptance criteria

- [ ] After a mouse selection focus is in the field and the draft marks the passage; after a finger's, focus is on the sheet.
- [ ] Escape gives the selection back, and copying it copies the passage.
- [ ] `pnpm check`, `pnpm typecheck` and the manual's tests pass, and the note browser checks pass in Chromium.

## Tests

`apps/manual/test/notes.test.ts` and the browser checks in `apps/manual/scripts/`.

## Docs to update

`apps/manual/README.md`, BK24 and the todo table in the book plan, and the book plan's fact-check log.

## Risks and open questions

- On a touch screen the reader loses the selection's handles and the system's Copy while the sheet is open; Cancel gives them back.

## Definition of done

- [x] Claimed: the first commit moved this file to `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and the manual's tests pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` to `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
