# T77: Add underlines, three highlight colours and four themes to the manual

| Field | Value |
| --- | --- |
| ID | `T77` |
| Status | `ongoing` |
| Plan | [Book plan](../../plans/build-book.md) (Round T, the manual's reading experience; BK24) |
| Round / milestone | Round T (the manual) |
| Depends on | [T70](../done/T70-manual-reading-settings-ui.md) |
| Size | L |

## Goal

A reader of the manual can mark a passage two ways and read it in more themes. The owner approved the options on a design review page on 2026-11-28 and revised them the same day: three more highlight colours (coral, violet and teal, seven in all), a second kind of mark, the underline, in four styles (solid, wavy, dotted and double) and eight colours (the seven plus stone), and four more themes beside Clay and Cream (Paper, Slate, Forest and High contrast). Midnight was skipped. The underline is stored, anchored, exported, shared and listed like a highlight, and the theme toggle becomes a theme picker.

## Context

- [BK24](../../plans/build-book.md#bk24-a-readers-notes-stay-in-their-browser-proposed): how notes, colours, markers and the stored value work today.
- `docs/design/book-tokens.json`: the single source of the book's colours and their measured contrast; `src/design/tokens.ts` writes `src/styles/tokens.css` from it.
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

- [ ] Derive the new themes' remaining colours and the new highlight and underline colours, and record every pair in `book-tokens.json`.
- [ ] Generate the theme blocks and test their contrast with the existing checks.
- [ ] Store, draw, list, export and share underlines, keeping version 2 values readable.
- [ ] Replace the theme toggle with the picker.
- [ ] Update the tests, the browser checks, the README, BK24 and the fact-check log.

## Acceptance criteria

- [ ] Every text pair reaches 4.5:1 and every underline, edge and accent line reaches 3:1 in all six themes, recorded in `book-tokens.json` and checked by `test/contrast.test.ts`.
- [ ] A version 2 value written before this change reads unchanged, and a highlight without a kind stays a highlight.
- [ ] A stored theme applies before the first paint, and no stored theme follows the system.
- [ ] `pnpm check`, `pnpm typecheck` and the manual's tests and build pass.

## Tests

`apps/manual/test/` (notes, tokens, contrast, styles, build and page scripts) plus the browser checks in `apps/manual/scripts/`.

## Docs to update

`apps/manual/README.md`, BK24 in the book plan, the plan's todo table and the book plan's fact-check log.

## Risks and open questions

- Firefox 140 to 145 draws no underline from a highlight, so those versions need the fallback.
- An older copy of the page, such as one the offline worker kept, writes a highlight back without its kind, so an underline turns into a highlight of the same colour there.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` to `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` to `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

To be written when the work is done.
