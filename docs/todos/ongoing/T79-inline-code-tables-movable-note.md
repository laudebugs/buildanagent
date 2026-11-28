# T79: Set inline code apart, give tables open rules and banded rows, and let a note box move aside

| Field | Value |
| --- | --- |
| ID | `T79` |
| Status | `ongoing` |
| Plan | [Book plan](../../plans/build-book.md) (Round T, the manual's reading experience; BK24) |
| Round / milestone | Round T (the manual) |
| Depends on | [T77](../done/T77-manual-marks-and-themes.md) |
| Size | M |

## Goal

Three changes make the manual easier to read. On 2026-11-28 the owner reviewed a design page ([manual reading options](https://claude.ai/artifact/NWgB734zTKTSQBEfvVBuWz)) and answered "A1, B4, C1". First, inline code takes a soft chip, a background just darker than the page, because today only its font tells it apart from the prose. Second, a table loses its rule under every row and gains heavy rules above and below, light lines between columns and a shade on every other body row. Third, on a desktop the note box gets a grip bar, so a reader can drag it aside and read other parts of the chapter while writing, in the owner's words "if we want to read other parts of the text".

## Context

- The review page's source, with every option drawn in the book's own Clay and Cream tokens: A1 (soft chip), B4 (open, banded) and C1 (grip bar) are the picks.
- `docs/design/book-tokens.json` and `src/design/tokens.ts`: every colour comes from the token file, with its measured contrast in all ten themes (T77).
- `src/styles/base.css` and `components.css`: today's inline code rule and the `.table__scroll` rules.
- `public/scripts/notes.js`: the note popover, a `popover="auto"` that closes on a click outside and hides while its passage is off screen.

## Scope

**In scope**

- A1: a chip behind inline code in prose, lists, table cells, captions and notes, coloured by a new token in every theme, with its text pairs recorded.
- B4: a 2px rule above and below each table and a 1px rule under its header, in the muted text colour; column lines in the divider colour; every other body row shaded by a new token; readable in print.
- C1: on a fine pointer and a wide window, a grip bar that drags the note box, moves it 16px per arrow key and puts it back with Home or a double-click. A moved box stays put while the page scrolls and closes only on Escape, Cancel, Save note and Remove.

**Out of scope**

- The other options on the review page (A2–A4, B1–B3, C2 and C3).
- The phone's note sheet and any coarse pointer, which stay as they are.

## Tasks

- [ ] Derive the chip and band colours for the ten themes, record their pairs, and regenerate the token files of the manual, the docs and the site.
- [ ] Style inline code and tables, and update the style and contrast tests.
- [ ] Add the grip, the drag, the keys and manual dismissal to the note popover, and test them in happy-dom and in Chromium.
- [ ] Update the README and the plan's todo table.

## Acceptance criteria

- [ ] Body text, soft and muted text and links reach 4.5:1 on the chip, and body text and links on the band, in all ten themes, recorded in `book-tokens.json` and checked by `test/contrast.test.ts`.
- [ ] A moved note box keeps its draft through a click and a text selection outside it and through a scroll, and closes on Escape with focus where it goes today.
- [ ] `check:note-popover` drives the drag, the arrow keys, Home, a double-click, a click and a selection outside, Escape, a scroll and the phone sheet.
- [ ] `pnpm check`, `pnpm typecheck`, `pnpm check:links`, `check:book` and the manual's tests pass.

## Tests

`apps/manual/test/` (notes, styles, contrast and tokens) and `scripts/note-popover-check.mjs`; the docs app's tests for its regenerated tokens file.

## Docs to update

`apps/manual/README.md` (tokens, inline code, tables and the note popover) and the book plan's todo table.

## Risks and open questions

- A selection made while a moved box is open could open the selection toolbar, whose Add note would replace the draft; the todo decides what happens and documents it.
- A browser without the Popover API never shows the popover, so it never shows the grip either.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
