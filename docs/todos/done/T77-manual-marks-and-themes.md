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

A reader of the manual can mark a passage two ways and read it in more themes. The owner approved the options on a design review page on 2026-11-28 and revised them the same day. The approved list has three parts. First, three more highlight colours (coral, violet and teal, seven in all). Second, a second kind of mark, the underline, in four styles (solid, wavy, dotted and double) and eight colours (the seven plus stone). Third, four more palettes beside Clay and Cream (Paper, Slate, Forest and High contrast). Midnight was skipped. Later that day, after seeing design options, the owner asked for every palette in light and dark and for the mode (light, dark or matching the device) to be its own control, design D. The underline is stored, anchored, exported, shared and listed like a highlight, and the theme toggle becomes a mode switch beside the palette list.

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
- Paper, Slate, Forest and High contrast, each in light and dark with its page, panel, highlight and underline colours, recorded with their contrast in the token file.
- A theme picker in the header: a mode switch (light, dark or matching the device) and the five palettes, keeping the system-following default, a stored light or dark from before, and the no-flash head script.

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

- [x] Every text pair reaches 4.5:1 and every underline, edge and accent line reaches 3:1 in all ten themes, recorded in `book-tokens.json` and checked by `test/contrast.test.ts`.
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

The manual now has seven highlight colours, an underline in four styles and eight colours, and ten themes, five palettes in light and dark, behind a mode switch and a palette list. `check:marks` passes in Chromium, and the note, panel, sheet, editor, settings, reading and touch-field checks pass with their updated expectations.

- **Decisions.** An underline is a version 2 item with `kind` and `style`, and a highlight is stored exactly as before, so the version stays 2 and an older copy of the page still reads every mark. Such a copy draws an underline as a highlight of its colour and drops the two fields if it saves a change. A note leaves an underline's line as it is; its marker carries the note, outlined in the line's colour. Firefox 140 to 145 draws no line from a highlight, so there the script draws every underline in one neutral shade, read from the user agent because no feature query can tell. The themes live in a new `themes.css`, so the docs site's tokens file gains no theme it cannot pick. The mode stays in `manual-theme`, where a stored light or dark from before still reads as Clay and Cream, and the palette goes in a new `manual-palette` key. Without the popover API the theme button switches the mode between light and dark.
- **Colours changed for contrast.** The proposed amber underline missed 3:1 on its hover shade in Clay and Cream light and on the page in Paper and Slate, so it became `#A87805`, `#A37405` and `#A77705` there. High contrast keeps its lines at 4.5:1, so its amber and coral underlines became `#9A6E04` and `#C5511D`. Forest light's amber underline needed the same change, to `#A77705`. The four sets T77 proposed for design D, Paper dark, Slate dark, Forest light and High contrast dark, pass every check the owner's sets pass. Every other proposed value passed unchanged ([fact-check rows T77-5, T77-6 and T77-9](../../plans/reviews/fact-check-build-book.md#t77-underlines-three-highlight-colours-and-four-themes-in-the-manual)).
- **Not checked.** Firefox and WebKit were not run, so the fallback shade and Safari's lines are checked only by the unit tests and MDN's data. `check:header` fails at 761 and 800 pixels on this machine, where the header row is wider than the window; T77 replaced a 36 pixel button with a 36 pixel button, and the same build from `main` fails the same way.
- **Reviews.** The first review (high) confirmed 16 findings: 10 fixed, 6 left with a reason. The fixes hide the theme list where popovers are missing, give a hovered underline a visible shade in Firefox 140 to 145, and name each note marker with its mark. The medium review confirmed 11: 7 fixed, 4 left; a different mark on a marked passage now changes it from the panel too, and a change writes only the part that changed. The low review confirmed 4: 2 fixed, 2 left; a refused change now keeps the toolbar open with its reason. The writing review raised its rubric from 3.4 to 4.0.
- **Design D.** After the reviews the owner asked for every palette in light and dark and for the mode to be its own control. That change added four colour sets, replaced the seven-choice list with a mode switch and five palettes, moved the palette into its own storage key and renamed the theme ids to `<palette>-<mode>`. A high review of that change confirmed 10 findings: 6 fixed and 4 left with a reason. The fixes ring the focused mode with a band of page colour so it shows on the checked segment, tag each radio with its group, find a palette's light and dark themes by scheme, give the browser bar the picked theme's colour, require each theme's focus-ring pairs in the contrast test, and add a fact-check row for the owner's request.
