# T87: Mark a passage and write its note in one popover

| Field | Value |
| --- | --- |
| ID | `T87` |
| Status | `done` |
| Plan | [Book plan](../../plans/build-book.md) (Round T, the manual's reading experience; BK24) |
| Round / milestone | Round T (the manual) |
| Depends on | [T77](../done/T77-manual-marks-and-themes.md), [T85](../done/T85-inline-code-tables-movable-note.md) |
| Size | M |

## Goal

Selecting text in a chapter opens one popover that marks the passage and takes its note in the same step. Today the selection toolbar runs over about four rows, and its Add note opens a second popover for the note. On 2026-11-28 the owner picked the layout with labeled colour chips and the note written in the same step.

## Context

- `docs/todos/done/T77-manual-marks-and-themes.md`: the kinds, colours and styles the popover offers.
- `apps/manual/public/scripts/notes.js`: the toolbar, the popover, its draft and its sheet.
- `apps/manual/src/styles/components.css`: the popover's and the sheet's styles.

## Scope

**In scope**

- One popover on a selection: Highlight or Underline, the mark named in text, each colour as a chip with its dot and name, the underline styles for an underline, an optional note, Save and Cancel.
- Save with an empty note stores the plain mark; with text it stores the mark and the note. Ctrl+Enter or Cmd+Enter in the field saves, Escape cancels.
- On a narrow window the popover is a bottom sheet above the on-screen keyboard, with the note field first and a full-width Save.
- The tests and the browser checks for the new flow.

**Out of scope**

- The notes panel and its menu, which keep their own flow.
- The stored value, which stays version 2.

## Tasks

- [x] Replace the selection toolbar with the popover's draft.
- [x] Lay out the labeled-chip popover and the phone sheet.
- [x] Update the unit tests, the browser checks, the README and BK24.

## Acceptance criteria

- [x] A selection, a choice of mark and Save store a mark in one press; a note written in the same popover is stored with it.
- [x] `pnpm check`, `pnpm typecheck` and the manual's tests and build pass, and the browser checks pass in Chromium.

## Tests

`apps/manual/test/notes.test.ts` and the browser checks in `apps/manual/scripts/`.

## Docs to update

`apps/manual/README.md`, BK24 and the todo table in the book plan, and the book plan's fact-check log.

## Risks and open questions

- A popover opened while a pointer is down closes on its release, so the popover opens once the pointer is up.

## Definition of done

- [x] Claimed: the first commit moved this file to `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and the manual's tests pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` to `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

A selection now opens the popover that a click on a mark opens, laid out with labeled colour chips, and the selection toolbar is gone. The popover names the mark in words, shows every colour as a chip with its dot and name, adds the styles for an underline, and takes an optional note; Save stores the mark, and the note with it when the field holds one. On a phone it is a bottom sheet, with the field first and a full-width Save. The stored value is still version 2.

- **Decisions.** The popover is offered without taking focus or clearing the selection, so a reader can still extend or copy the passage. The first choice, a press in the field or Alt+Shift+N takes it up, and the mark then previews in the text; drawing it earlier would change the article's nodes under the live selection. A drag opens the popover once the pointer is up, because the browser's light dismiss closes a popover shown between a press and its release ([fact-check row T87-2](../../plans/reviews/fact-check-build-book.md#t87-one-popover-marks-a-passage-and-takes-its-note)). A selection of a passage that already holds a mark offers that mark's own popover. Without the Popover API a selection offers nothing, and Alt+Shift+N and the Notes button open the panel with the selected text.
- **Found on the way.** WebKit sized the popover to the window and stretched its rows, on `main` too; `align-content: start` fixes it (row T87-3). A popover flipped above its passage grew over it when Underline added the styles row, so the popover is placed again after every render.
- **Not checked.** Firefox and a real iPhone were not run. The keyboard Tab checks of `check:notes-panel` and `check:note-popover` fail in WebKit on `main` as well (row T87-5), and `check:header` still fails at 761 and 800 pixels as T77 recorded.
- **Reviews.** The high review confirmed 20 findings: 12 fixed, 8 left with a reason. The fixes removed the toolbar's leftovers, merged a duplicated scroll helper, stopped a right-click from holding the popover back and added a touch check of the offered sheet. The medium review confirmed 15: 6 fixed, 9 left. The low review confirmed none. The writing review raised its rubric from 3.2 to 3.6.
- **Merged with T85's movable note box.** T85 landed first and let a reader drag the note popover aside on a desktop. This popover keeps that grip as its first child in both layouts. Dragging a popover that a selection only offered takes it up first, so its draft moves with the box. While a box is moved, a selection offers no popover and Alt+Shift+N opens the notes panel over it, so no new mark replaces its unsaved draft. This todo was T85 until that id went to the movable box; it is now T87.
