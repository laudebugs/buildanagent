# T85: Set inline code apart, give tables open rules and banded rows, and let a note box move aside

| Field | Value |
| --- | --- |
| ID | `T85` |
| Status | `done` |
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

- A1: a chip behind inline code in prose, lists, table cells, captions, side notes and boxes, coloured by a new token in every theme, with its text pairs recorded. A listing's notes sit on the code panel's own background, so their code keeps the panel's look.
- B4: a 2px rule above and below each table and a 1px rule under its header, in the muted text colour; column lines in the divider colour; every other body row shaded by a new token; readable in print.
- C1: on a fine pointer and a wide window, a grip bar that drags the note box, moves it 16px per arrow key and puts it back with Home or a double-click. A moved box stays put while the page scrolls and closes only on Escape (from inside it, or with nothing else open), Cancel, Save note or Remove.

**Out of scope**

- The other options on the review page (A2–A4, B1–B3, C2 and C3).
- The phone's note sheet and any coarse pointer, which stay as they are.

## Tasks

- [x] Derive the chip and band colours for the ten themes, record their pairs, and regenerate the token files of the manual, the docs and the site.
- [x] Style inline code and tables, and update the style and contrast tests.
- [x] Add the grip, the drag, the keys and manual dismissal to the note popover, and test them in happy-dom and in Chromium.
- [x] Update the README and the plan's todo table.

## Acceptance criteria

- [x] Body text, soft and muted text and links reach 4.5:1 on the chip, and body text and links on the band, in all ten themes, recorded in `book-tokens.json` and checked by `test/contrast.test.ts`.
- [x] A moved note box keeps its draft through a click and a text selection outside it and through a scroll, and closes on Escape with focus where it goes today.
- [x] `check:note-move` drives the drag, the arrow keys, Home, a double-click, a click and a selection outside, Escape, a scroll and the phone sheet.
- [x] `pnpm check`, `pnpm typecheck`, `pnpm check:links`, `check:book` and the manual's tests pass.

## Tests

`apps/manual/test/` (notes, styles and contrast), the new `scripts/note-move-check.mjs` (`check:note-move`), the existing note and marks browser checks, and the docs and site apps' tests for their regenerated tokens files.

## Docs to update

`apps/manual/README.md` (tokens, inline code, tables and the note popover) and the book plan's todo table.

## Risks and open questions

- A selection made while a moved box is open could open the selection toolbar, whose Add note would replace the draft; the todo decides what happens and documents it.
- A browser without the Popover API never shows the popover, so it never shows the grip either.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

Inline code now sits on a soft chip, a table is open and banded, and on a desktop a reader can drag the note box aside and read elsewhere while writing. The work is in three commits: the chip and the tables with their tokens, the movable box, and this one.

- **Two new tokens, recorded in all ten themes.** `codeChip` colours the chip and `tableBand` shades every other body row. The chip is the page mixed half and half with its `rule` colour and the band the page with 22% of it. High contrast is the exception, because its rule is too dark to mix: its light chip is its `underlineHover` grey, `#F0F0F0`, and its dark chip `#242424`. Every pair passes, with the lowest text pair at 4.71:1 (muted text on Forest dark's chip):

| Theme | Chip | Band | Text / soft / muted / link on the chip | Text / link on the band | Lowest underline on the chip | Chip / band on the page |
| --- | --- | --- | --- | --- | --- | --- |
| Clay and Cream light | `#EFE5D5` | `#F5EDE0` | 13 / 8.6 / 6.38 / 6.47 | 13.95 / 6.94 | 3.15 | 1.13 / 1.05 |
| Clay and Cream dark | `#382A20` | `#30231A` | 11.61 / 8.54 / 5.92 / 8.57 | 12.78 / 9.43 | 4.85 | 1.17 / 1.07 |
| Paper light | `#E8DEC4` | `#EFE6CF` | 9.73 / 5.8 / 4.89 / 6.33 | 10.48 / 6.82 | 3.08 | 1.14 / 1.06 |
| Paper dark | `#31281B` | `#292116` | 11.48 / 8.03 / 4.76 / 8.76 | 12.57 / 9.6 | 5.08 | 1.16 / 1.06 |
| Slate light | `#E1E6ED` | `#E8ECF1` | 12.48 / 7.27 / 4.99 / 7.03 | 13.19 / 7.43 | 3.17 | 1.11 / 1.05 |
| Slate dark | `#202833` | `#1A212B` | 12.18 / 8.48 / 4.75 / 8.66 | 13.28 / 9.43 | 5.22 | 1.16 / 1.07 |
| Forest light | `#DFE8DC` | `#E7EEE5` | 12.83 / 7.5 / 4.93 / 6.42 | 13.64 / 6.82 | 3.16 | 1.12 / 1.05 |
| Forest dark | `#1F2E26` | `#19261F` | 11.67 / 8.13 / 4.71 / 9.37 | 12.88 / 10.34 | 4.99 | 1.18 / 1.07 |
| High contrast light | `#F0F0F0` | `#F7F7F7` | 18.43 / 14.46 / 8.41 / 8.81 | 19.6 / 9.38 | 4 | 1.14 / 1.07 |
| High contrast dark | `#242424` | `#121212` | 15.52 / 12.44 / 8.26 / 8.62 | 18.73 / 10.4 | 5.45 | 1.35 / 1.12 |

- **Decisions.** Seven choices shaped the work.
  - **A lighter chip in dark themes.** The chip is a step lighter than the page, not darker, as the review page drew it, because a darker chip on a dark page barely shows.
  - **The band is its own token.** A dark panel is darker than the page, and the token file records page text only on page colours, so the panel's background cannot serve.
  - **Where the chip stops.** Code on a panel (a listing, its notes, a replay), in a figure's drawing or in a heading keeps that place's own look. The token file records the chip only against page text, so it is the wrong pair on the code panel's background, where a listing's notes sit. Side notes and boxes sit on the page and get the chip.
  - **Print.** A printed table puts the divider rule under each body row, because a printer drops the band.
  - **A free box is a `popover="manual"`,** shown again in the same task after the attribute change. While a box is free, a selection shows no toolbar, because its Add note would replace the draft, and a click on a mark opens nothing. Both return once the box closes or goes back.
  - **Panels over a free box.** The Notes button and Alt+Shift+N open the notes panel over a moved box without closing it, so the draft survives, and the box waits under the modal panel until it closes. An Escape meant for the notes panel, the reading panel, the theme list or the header's menu or search panel, or pressed inside the header, closes only that one. Putting the box back (Home or a double-click) while another popover or the notes panel is open leaves it a manual popover until it closes, because showing it as an auto popover would close the other one.
  - **Edit on a card.** Opening a mark from the panel's Edit while a box is moved drops the box's draft, as opening a mark always dropped a new note.
- **Checks.** The manual's tests, `check:book`, `pnpm check`, `pnpm typecheck`, `pnpm check:links` and the docs and site apps' tests pass. Under the machine's load (a load average near 50 from other sessions), one full run timed out in six slow tests; each passed when run again. `check:note-move` (60 checks after the reviews' fixes), `check:note-popover`, `check:note-editor`, `check:marks`, `check:note-sheet`, `check:notes-panel`, `check:touch-fields` and `notes-browser-check.mjs` pass in Chromium.
- **Not checked.** The worktree has no Playwright, so the browser checks ran on the installed Google Chrome through Playwright 1.59.1 from another local checkout, by a wrapper outside the repo. WebKit and Firefox were not run.
