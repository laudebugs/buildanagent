# T85: Mark a passage and write its note in one popup

| Field | Value |
| --- | --- |
| ID | `T85` |
| Status | `ongoing` |
| Plan | [Book plan](../../plans/build-book.md) (Round T, the manual's reading experience; BK24) |
| Round / milestone | Round T (the manual) |
| Depends on | [T77](../done/T77-manual-marks-and-themes.md) |
| Size | M |

## Goal

Selecting text in a chapter opens one popup that marks the passage and takes its note in the same step. Today the selection toolbar runs over about four rows, and its Add note opens a second popover for the note. The owner picked design E on 2026-11-28: labeled colours, with the note written in the same step.

## Context

- `docs/todos/done/T77-manual-marks-and-themes.md`: the kinds, colours and styles the popup offers.
- `apps/manual/public/scripts/notes.js`: the toolbar, the popover, its draft and its sheet.
- `apps/manual/src/styles/components.css`: the popover's and the sheet's styles.

## Scope

**In scope**

- One popup on a selection: Highlight or Underline, the mark named in text, each colour as a chip with its dot and name, the underline styles for an underline, an optional note, Save and Cancel.
- Save with an empty note stores the plain mark; with text it stores the mark and the note. Ctrl+Enter or Cmd+Enter in the field saves, Escape cancels.
- On a narrow window the popup is a bottom sheet above the on-screen keyboard, with the note field first and a full-width Save.
- The tests and the browser checks for the new flow.

**Out of scope**

- The notes panel and its menu, which keep their own flow.
- The stored value, which stays version 2.

## Tasks

- [ ] Replace the selection toolbar with the popover's draft.
- [ ] Lay out design E and the phone sheet.
- [ ] Update the unit tests, the browser checks, the README and BK24.

## Acceptance criteria

- [ ] A selection, a choice of mark and Save store a mark in one press; a note written in the same popup is stored with it.
- [ ] `pnpm check`, `pnpm typecheck` and the manual's tests and build pass, and the browser checks pass in Chromium.

## Tests

`apps/manual/test/notes.test.ts` and the browser checks in `apps/manual/scripts/`.

## Docs to update

`apps/manual/README.md`, BK24 and the todo table in the book plan, and the book plan's fact-check log.

## Risks and open questions

- A popover opened while a pointer is down closes on its release, so the popup opens once the pointer is up.

## Definition of done

- [ ] Claimed: the first commit moved this file to `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and the manual's tests pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` to `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
