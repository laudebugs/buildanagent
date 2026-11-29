# T89: A slim phone header with the reading tools in a toolbar at the foot

| Field | Value |
| --- | --- |
| ID | `T89` |
| Status | `done` |
| Plan | [Book plan](../../plans/build-book.md) (Round T, the manual's reading experience) |
| Round / milestone | Round T (the manual) |
| Depends on | [T68](../done/T68-manual-sticky-header.md), [T80a](../done/T80a-playground-panel.md), [T88](../done/T88-manual-popup-takes-focus.md) |
| Size | M |

## Goal

On a phone the manual's header is one 52px row that holds the wordmark and five 44px buttons, so the wordmark is cut off, and a floating Notes button covers the text. The owner chose option B on 2026-11-29: a slim top bar and a toolbar at the foot of the window. The top bar keeps the wordmark, Search and Menu. The toolbar holds Contents, Text, Theme, Try it and Notes, each with a one-word label, and it slides away with the header while the reader scrolls down.

## Context

- `apps/manual/src/components/SiteHeader.astro`, `src/styles/header.css` and `src/scripts/header.ts`: the header, its phone rules and its hide-on-scroll script.
- `apps/manual/public/scripts/reading-panel.js`, `theme.js`, `popover-anchor.js` and `notes.js`: the panels the tools open.
- `apps/manual/src/scripts/playground.ts`: the playground's header button.
- `docs/research/book/sticky-header.md`: the header's research report.

## Scope

**In scope**

- The phone row: the wordmark with its "manual" label, Search and Menu; the menu holds links only.
- The toolbar: five labelled tools, each a 44px target, a `role="toolbar"` with roving focus, `aria-expanded` on a tool that opens a panel, the safe area at the foot, and the panels opening upward from it.
- The page's bottom padding and scroll padding, the selection's sheet, the note popover, the update notice, no JavaScript, print and reduced motion.
- The unit tests, the browser checks, a new toolbar check, the README and the fact-check log.

**Out of scope**

- The desktop header, which is unchanged.
- The playground's own phone sheet (T84).

## Tasks

- [x] Move the phone tools from the header's row to a toolbar after the header.
- [x] Show each tool from the script that runs its panel, and hide the Try it tool where no listing runs.
- [x] Hide the toolbar with the header, and step it aside for a text field and the selection's sheet.
- [x] Update the tests and the browser checks, and add `check:toolbar`.
- [x] Update the README, the header report and the fact-check log.

## Acceptance criteria

- [x] At 360, 390 and 430px in Chromium the wordmark shows in full beside Search and Menu, in light and dark.
- [x] The toolbar hides on a scroll down and returns on the first scroll up, with no transition under reduced motion.
- [x] Text and Theme open upward from the toolbar and never cover it, and the selection's sheet never sits under it.
- [x] `pnpm check`, `pnpm typecheck`, the manual's tests and build, `check:links`, `fact-check-logs` and the browser checks pass.

## Tests

`apps/manual/test/header-static.test.ts`, `header-state.test.ts` and `styles.test.ts`, and the browser checks in `apps/manual/scripts/`, with the new `toolbar-check.mjs`.

## Docs to update

`apps/manual/README.md`, `docs/research/book/sticky-header.md`, the book plan's todo table and its fact-check log.

## Risks and open questions

- No real iPhone was run: Safari's own toolbar, its keyboard and the home indicator's safe area are untested.
- The compact range, a wide window whose desktop row overflows, keeps its compact row and gets no toolbar.
- A touch screen wider than 760px, such as a tablet, counts as a phone here and gets the toolbar, as it already got the phone's row.

## Definition of done

- [x] Claimed: the first commit added this file in `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and the manual's tests pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` to `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

On a phone the header's row now holds the whole wordmark with its "manual" label, Search and Menu, and the reading tools sit in a toolbar at the window's foot. Before, the name showed 60px wide at 360px and was cut off; now the wordmark is 161px wide at 360, 390 and 430px.

- **The toolbar.** Contents, Text, Theme, Try it and Notes, each a cell at least 44px square with its icon over a one-word label, in a `nav` landmark named "Reading tools" whose row carries `role="toolbar"`. The row is one tab stop with arrow-key, Home and End movement. Text, Theme and Notes carry `aria-expanded`. Every tool but Contents renders hidden and the script behind its panel shows it, so a chapter with no runnable listing shows four tools and a page that is not a chapter three, never a disabled one.
- **Contents.** It links to the contents page. On a chapter it opens the chapter's own "All chapters" list instead, scrolls it into view and focuses it, because the reader most often wants another chapter, or to close the list and keep reading.
- **Room and hiding.** `--toolbar-height` (56px, 0px off a phone) and `--toolbar-space` (plus the bottom safe area, read through `viewport-fit=cover`) set the body's bottom padding and the root's bottom scroll padding. The toolbar slides with the header on the same attribute, and an open theme list now pins both bars as the reading settings do.
- **The selection's sheet and the keyboard.** While the sheet is open the toolbar steps out of view and out of the tab order, so the sheet keeps the window's foot. On a touch screen it does the same while a text field has focus, since the on-screen keyboard is then likely up; a narrow window with a mouse keeps it.
- **Panels.** Text and Theme open as sheets that rise from the toolbar's top edge, and the note popover and the update notice stop above it. The open playground covers the toolbar on a phone and makes it inert.
- **The compact range** keeps its compact row and all five buttons, with no toolbar: it is a desktop window, usually with a mouse, and its row has room once the links move into the menu.
- **No JavaScript, print, reduced motion.** Without a script, and in print, the toolbar is not drawn and the page keeps no room for it. Reduced motion removes its transition.
- **A fix the checks found.** A mouse press on the note sheet's handle now calls `preventDefault`, because Chromium otherwise began a text selection and a drag of a link under the sheet and cancelled the swipe.
- **Checks.** `check:toolbar` is new. `check:header`, `check:settings`, `check:reading`, `check:note-sheet`, `check:notes-panel`, `check:note-move` and `check:touch-fields` now look for the tool the reader can see. `check:header` passes at 761 and 800px. The WebKit failures left are on `main` too: two keyboard-focus steps in `check:header`, and the keyboard Tab steps of `check:notes-panel` and `check:note-popover` that row T87-5 records.
- **Not tested.** No real iPhone was run, so Safari's own bottom toolbar, its on-screen keyboard and the home indicator's safe area are untested.
