# T77: Add underlines, three highlight colours and four themes to the manual

| Field | Value |
| --- | --- |
| ID | `T77` |
| Status | `done` |
| Plan | [Book plan](../../plans/build-book.md) (Round T, the manual's reading experience; BK24) |
| Round / milestone | Round T (the manual) |
| Depends on | [T70](../done/T70-manual-reading-settings-ui.md) |
| Size | L |

## Goal

A reader of the manual can mark a passage two ways and read it in more themes. The owner approved the options on a design review page on 2026-11-28 and revised them the same day. The approved list has three parts. First, three more highlight colours (coral, violet and teal, seven in all). Second, a second kind of mark, the underline, in four styles (solid, wavy, dotted and double) and eight colours (the seven plus stone). Third, four more themes beside Clay and Cream (Paper, Slate, Forest and High contrast). Midnight was skipped. The underline is stored, anchored, exported, shared and listed like a highlight, and the theme toggle becomes a theme picker.

## Context

- [BK24](../../plans/build-book.md#bk24-a-readers-notes-stay-in-their-browser-proposed): how notes, colours, markers and the stored value work today.
- `docs/design/book-tokens.json`: the single source of the book's colours and their measured contrast; `scripts/generate-tokens.ts` writes `src/styles/tokens.css` from it through `src/design/tokens.ts`.
- `public/scripts/notes.js`: the highlights, their colours, the stored value (version 2), the popover, the panel and the export.
- `public/scripts/theme.js`: the blocking head script that applies a stored theme before the first paint.
- MDN's browser-compat-data for `::highlight()`: Firefox before 146 draws no `text-decoration` from a highlight.

## Scope

**In scope**

- Coral, violet and teal highlights, with their hover and edge shades, in every theme.
- Underlines in four styles and eight colours: chosen in the toolbar, the popover and the panel's menu; stored with the highlight's anchor; listed, exported to Markdown and shared like a highlight; a noted underline keeps its margin marker.
- A fallback for browsers that cannot draw an underline from a highlight.
- Paper, Slate, Forest and High contrast, each with its page, panel, highlight and underline colours, recorded with their contrast in the token file.
- A theme picker in the header that keeps the system-following default, Clay and Cream light and dark, and the no-flash head script.

**Out of scope**

- Midnight and a stone highlight, which the owner skipped.
- Notes that sync between devices (BK24 defers them).
- Printing in a dark theme, which prints as it does today.

## Tasks

- [x] Derive the new themes' remaining colours and the new highlight and underline colours, and record every pair in `book-tokens.json`.
- [x] Generate the theme blocks and test their contrast with the existing checks.
- [x] Store, draw, list, export and share underlines, keeping version 2 values readable.
- [x] Replace the theme toggle with the picker.
- [x] Update the tests, the browser checks, the README, BK24 and the fact-check log.

## Acceptance criteria

- [x] Every text pair reaches 4.5:1 and every underline, edge and accent line reaches 3:1 in all six themes, recorded in `book-tokens.json` and checked by `test/contrast.test.ts`.
- [x] A version 2 value written before this change reads unchanged, and a highlight without a kind stays a highlight.
- [x] A stored theme applies before the first paint, and no stored theme follows the system.
- [x] `pnpm check`, `pnpm typecheck` and the manual's tests and build pass.

## Tests

`apps/manual/test/` (notes, tokens, contrast, styles, build and page scripts) plus the browser checks in `apps/manual/scripts/`.

## Docs to update

`apps/manual/README.md`, BK24 in the book plan, the plan's todo table and the book plan's fact-check log.

## Risks and open questions

- Firefox 140 to 145 draws no underline from a highlight, so those versions need the fallback.
- An older copy of the page, such as one the offline worker kept, writes a highlight back without its kind, so an underline turns into a highlight of the same colour there.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` to `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` to `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

The manual now has seven highlight colours, an underline in four styles and eight colours, and six themes behind a theme picker. `check:marks` passes 30 checks in Chromium, and the note, panel, sheet, editor, settings, reading and touch-field checks pass with their updated expectations.

- **Decisions.** An underline is a version 2 item with `kind` and `style`, and a highlight is stored exactly as before, so the version stays 2 and an older copy of the page still reads every mark. Such a copy draws an underline as a highlight of its colour and drops the two fields if it saves a change. A note leaves an underline's line as it is; its marker carries the note, outlined in the line's colour. Firefox 140 to 145 draws no line from a highlight, so there the script draws every underline in one neutral shade, read from the user agent because no feature query can tell. The themes live in a new `themes.css`, so the docs site's tokens file gains no theme it cannot pick. Without the popover API the theme button switches between light and dark, as the toggle did.
- **Colours changed for contrast.** The proposed amber underline missed 3:1 on its hover shade in Clay and Cream light and on the page in Paper and Slate, so it became `#A87805`, `#A37405` and `#A77705` there. High contrast keeps its lines at 4.5:1, so its amber and coral underlines became `#9A6E04` and `#C5511D`. Every other proposed value passed unchanged ([fact-check rows T77-5 and T77-6](../../plans/reviews/fact-check-build-book.md#t77-underlines-three-highlight-colours-and-four-themes-in-the-manual)).
- **Not checked.** Firefox and WebKit were not run, so the fallback shade and Safari's lines are checked only by the unit tests and MDN's data. `check:header` fails at 761 and 800 pixels on this machine, where the header row is wider than the window; T77 replaced a 36 pixel button with a 36 pixel button, and the same build from `main` fails the same way.
- **Reviews.** The first review (high) confirmed 16 findings: 10 fixed, 6 left with a reason. The fixes hide the theme list where popovers are missing, give a hovered underline a visible shade in Firefox 140 to 145, and name each note marker with its mark. The medium review confirmed 11: 7 fixed, 4 left; a different mark on a marked passage now changes it from the panel too, and a change writes only the part that changed. The low review confirmed 4: 2 fixed, 2 left; a refused change now keeps the toolbar open with its reason. The writing review raised its rubric from 3.4 to 4.0.
