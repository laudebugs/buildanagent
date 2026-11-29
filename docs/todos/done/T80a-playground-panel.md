# T80a: Dock the playground beside the chapter, with entry points and Node-only tabs

| Field | Value |
| --- | --- |
| ID | `T80a` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T79](T79-playground-runner.md) |
| Size | M |

## Goal

Give the runner a home: layout A, the panel the owner chose on 2026-11-28 ("continue, yes, layout A is our choice"). A reader opens it from the header or from a listing's caption, resizes it beside the chapter, runs a listing against the scripted model and sees the checks. The editor comes in T80b, so the code here is read-only.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), "The owner reviewed one design on 2026-11-28": entry points, recorded runs, layout, Node-only tabs.
- [`apps/manual/README.md`](../../../apps/manual/README.md): how listings, tabs and replays render today.
- `apps/manual/src/components/`: `ListingBlock.astro` (the caption), `Replay.astro`, `Tabs.astro`, `SiteHeader.astro`.
- [T80b](../ready/T80b-playground-editor.md) adds the editor; [T79](T79-playground-runner.md) supplies the frame and bridge.

## Scope

**In scope**

- A panel docked beside the chapter with a draggable divider, collapse buttons for each side and arrow-key resizing (a focusable separator with `aria-valuenow`, and the stored width kept in `localStorage` with a try/catch).
- A "Playground" button in the header, and a "Try it" button in the caption of a runnable listing. "Try it" opens the playground on that listing, on the SDK tab the reader is viewing, at the caption's pinned version.
- The recorded replay stays beside every listing, whether or not the playground is open: the owner wrote "If this is dismissed, we should show the result next to the code like we have now in the book". The replay keeps its behaviour and layout, but its buttons gain icons: Restart, Back, Play/Pause and Next keep their text labels and add an icon each (the owner: "add icons to the replay buttons").
- A dismissable side note: the note beside a listing that explains the playground's entry points gets a close control, and the dismissal is remembered in `localStorage` with a try/catch (the owner: "make the side note dismissable").
- Tabs for harnesses that cannot run in a browser (Claude Agent SDK, Copilot, Cloudflare Agents, Pi) stay visible, with read-only code, the replay and a command that runs the example locally.
- The scripted model only, with a "Run" that runs the reader's tool code against it. Whether this inline Run also stays beside the replay is the owner's open question 3; build the panel's Run now and leave the inline one as it is. *Done as written: the inline scripted Run is unchanged, and its fate stays with the owner's open question 3.*
- Both themes, using the book's tokens.

**Out of scope**

- The editor (T80b), a local model (T81a to T81c), phones (T84) and other harnesses' bundles (T82, T83).

## Tasks

- [x] Add the panel, the divider, the collapse buttons and the keyboard resizing, with a layout that gives the chapter its measure when the panel is open.
- [x] Add the header button and the caption button, and open the panel on the right listing and tab.
- [x] Mark each listing runnable or not from the bundler's result (T79), and render Node-only tabs with the replay and a command. *Decided by the owner on 2026-11-29 ("Yes"):* the build marks only file and harness (`data-playground-file`, `data-playground-harness`). The page decides runnability at runtime from `/playground/manifest.json`, which is the bundler's own result, so a new bundle needs no page rebuild.
- [x] Add an icon to each replay button, keeping its text label, and make the side note dismissable.
- [x] Show the checks the frame reports, with a failed check marked in words as well as colour.
- [x] Write a Playwright check for opening, resizing by keyboard, collapsing and running, in both themes, loaded through `scripts/lib/browser-check.mjs`.
- [x] Document the panel in `apps/manual/README.md`.

## Acceptance criteria

- [x] "Try it" opens the panel on the listing the reader pressed, on the open tab.
- [x] The divider moves with the mouse, with touch and with the arrow keys, and each side collapses and restores. The check drags it with the mouse and with touch-type pointer events (synthetic, so real touch input is untested) and moves it by keyboard. Hide the chapter and Show the chapter collapse and restore the chapter side, and the fold button and the rail's restore button collapse and restore the panel side; Close and the Playground button close and reopen the panel. Met.
- [x] A Node-only tab shows read-only code, its replay and a local-run command, and has no Run button.
- [x] The replay beside each listing behaves and lays out as before when the panel is closed, and its Restart, Back, Play/Pause and Next buttons show an icon beside their text labels.
- [x] With the panel closed, a listing that has a replay still renders its `.listing-replay` pair: code and run side by side from 52rem of container width, stacked below that. A browser check, loaded through `apps/manual/scripts/lib/browser-check.mjs`, measures both widths.
- [x] The SDK tab the playground opens shows the same pin as the listing's caption.
- [x] The side note can be dismissed, stays dismissed on reload, and the page still renders it if `localStorage` throws.
- [ ] The panel passes the book's contrast checks in both themes and has no horizontal page scroll at 360 pixels wide. *Partly met.* `src/styles/playground.css` uses only the book's tokens (`--panel-*` and `--color-accent`) and adds no colour pair of its own; the existing contrast test records a pair for every text colour of a panel, and the focus ring in `--color-accent` on the panel's background. No test measures the panel as built. There is no sideways scroll at 360 pixels, which the check asserts with the panel open and closed.
- [x] `pnpm --filter @buildanagent/manual check:book` and the new Playwright check pass. `check:book` passed again on 2026-11-28 while this file moved; `check:playground-panel` passed locally in both themes when `f275e71f` landed, was rerun after the drag steps and passed, and was rerun after `70b10fa8` and passed again, in both themes.

## Tests

Vitest tests for the runnable flag and the stored width; a Playwright check, `check:playground-panel`, for the keyboard, the buttons and both themes.

## Docs to update

`apps/manual/README.md`; the book plan's §5 row if the scope shifts.

## Risks and open questions

- The chapter's measure is narrow, so a wide panel may crowd it; the minimum widths need the owner's eye on a real screen.
- The panel's page or route must not live under `/playground/`: the offline worker passes that folder through to the network and the offline list leaves it out, so a panel there would never be saved or served offline.
- The inline scripted Run's fate (the owner's open question 3) may change the caption's buttons.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

Done on 2026-11-28 (commit `f275e71f`, layout A, which the owner chose that day). A reader opens the playground from a listing's Try it button or the header's Playground button, runs the example against the scripted model in T79's sandboxed frame, and reads each check as Held or Failed. [`apps/manual/README.md`](../../../apps/manual/README.md), "The panel docks beside the chapter", describes it.

- **Decisions beyond the brief.** The build only marks each file listing with `data-playground-file` and `data-playground-harness`. The page script fetches `/playground/manifest.json` and decides which listings run, so a new bundle needs no page rebuild. The panel docks when the window is at least 680 pixels wide (the chapter keeps 360 and the panel 320 at least), and covers the page below that or when the reader hides the chapter. The default width is 560 pixels, the arrow keys move 32, and the width is kept in `localStorage` under `manual-playground-width`. A tab is runnable, not here yet, or Node only; the Node-only list (`verify/claude-agent-sdk`, `verify/copilot-sdk`, `verify/cloudflare-agents`, `verify/pi`) lives in `src/playground/panel-state.ts`. A tab that cannot run shows its code, its recorded run and `pnpm --filter ./<harness> test`.
- **Partly met.** The contrast criterion rests on the book's tokens, whose pairs the contrast test measures. No test measures the panel itself.
- **Collapse, met later.** The first version had no collapse button for each side; `70b10fa8` added the fold button and the rail, so that criterion is met.
- **Also beyond the brief.** Escape inside the panel closes it, and Copy command offers a fallback when the clipboard is refused. The Console log sits in a collapsed section.
- **Left as it was.** The inline scripted Run beside a listing is unchanged, per the owner's open question 3.
- **Decision, 2026-11-29.** The task said to mark each listing runnable at build time. The build marks file and harness, and the page decides at load time from the playground's manifest, which is the bundle step's own output, so the page never offers to run a listing whose bundle did not build. The owner answered "Yes" on 2026-11-29.
- **Review fixes.** `70b10fa8` made the page `inert` while the panel covers it, added `aria-expanded` and `aria-controls` to the openers, named Try it "Try it: <name>". It gave the divider its real `aria-valuemin` and `aria-valuemax`. A drag now starts only on the main button, and the width is stored when it ends. A runnable tab shows the manifest's pin. The shared tab keys and icons moved into `src/scripts/tab-keys.ts` and `src/components/icons.ts`.
- **Verification.** `check:playground-panel` drives Chapter 3 in Chromium in both themes: the manifest's pin against the caption, the panel opening on the right tab, a Node-only tab, the open tab's Run and replay, keyboard resizing, hiding the chapter and the page's `inert`, the fold and the restore, `aria-expanded`, the header button and Escape, the panel with storage that throws, a failing manifest, the note across a reload, the listing-replay pair at 1280 and 600 pixels, and no sideways scroll at 360. It passed locally in Chrome when `f275e71f` landed, after the drag steps, and after `70b10fa8`.
- **The owner's follow-up, 2026-11-29.** The divider's grab area is 1rem wide and reaches half a rem over the chapter's edge, and a pointer over it, a drag or keyboard focus tints it and thickens its grip. The header now lays itself out for the width it has: with the panel docked at 1280 pixels it is 720 pixels wide and shows the phone's row (`data-header-compact`, in the README's header section). Measuring the header showed its desktop row also overflowed every window from 761 to about 1,210 pixels before this work, and the same mark fixes that. `check:header` now asserts that nothing in the row overflows the header, and its axe run caught the Try it label at 4.43:1, which now takes `--color-link`.
- **The panel's recorded run.** The panel shows a tab's recorded run as a static list of all its events, without the step controls, which stay with the run beside the listing.
- **Open.** The two code-review rounds and the copy review in the Definition of done run on the pull request.
