# T80a: Dock the playground beside the chapter, with entry points and Node-only tabs

| Field | Value |
| --- | --- |
| ID | `T80a` |
| Status | `ongoing` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T79](../done/T79-playground-runner.md) |
| Size | M |

## Goal

Give the runner a home: layout A, the panel the owner chose on 2026-11-28 ("continue, yes, layout A is our choice"). A reader opens it from the header or from a listing's caption, resizes it beside the chapter, runs a listing against the scripted model and sees the checks. The editor comes in T80b, so the code here is read-only.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), "The owner reviewed one design on 2026-11-28": entry points, recorded runs, layout, Node-only tabs.
- [`apps/manual/README.md`](../../../apps/manual/README.md): how listings, tabs and replays render today.
- `apps/manual/src/components/`: `ListingBlock.astro` (the caption), `Replay.astro`, `Tabs.astro`, `SiteHeader.astro`.
- [T80b](../ready/T80b-playground-editor.md) adds the editor; [T79](../done/T79-playground-runner.md) supplies the frame and bridge.

## Scope

**In scope**

- A panel docked beside the chapter with a draggable divider, collapse buttons for each side and arrow-key resizing (a focusable separator with `aria-valuenow`, and the stored width kept in `localStorage` with a try/catch).
- A "Playground" button in the header, and a "Try it" button in the caption of a runnable listing. "Try it" opens the playground on that listing, on the SDK tab the reader is viewing, at the caption's pinned version.
- The recorded replay stays beside every listing, whether or not the playground is open: the owner wrote "If this is dismissed, we should show the result next to the code like we have now in the book". The replay keeps its behaviour and layout, but its buttons gain icons: Restart, Back, Play/Pause and Next keep their text labels and add an icon each (the owner: "add icons to the replay buttons").
- A dismissable side note: the note beside a listing that explains the playground's entry points gets a close control, and the dismissal is remembered in `localStorage` with a try/catch (the owner: "make the side note dismissable").
- Tabs for harnesses that cannot run in a browser (Claude Agent SDK, Copilot, Cloudflare Agents, Pi) stay visible, with read-only code, the replay and a command that runs the example locally.
- The scripted model only, with a "Run" that runs the reader's tool code against it. Whether this inline Run also stays beside the replay is the owner's open question 3; build the panel's Run now and leave the inline one as it is.
- Both themes, using the book's tokens.

**Out of scope**

- The editor (T80b), a local model (T81a to T81c), phones (T84) and other harnesses' bundles (T82, T83).

## Tasks

- [ ] Add the panel, the divider, the collapse buttons and the keyboard resizing, with a layout that gives the chapter its measure when the panel is open.
- [ ] Add the header button and the caption button, and open the panel on the right listing and tab.
- [ ] Mark each listing runnable or not at build time from the bundler's result (T79), and render Node-only tabs with the replay and a command.
- [ ] Add an icon to each replay button, keeping its text label, and make the side note dismissable.
- [ ] Show the checks the frame reports, with a failed check marked in words as well as colour.
- [ ] Write a Playwright check for opening, resizing by keyboard, collapsing and running, in both themes, loaded through `scripts/lib/browser-check.mjs`.
- [ ] Document the panel in `apps/manual/README.md`.

## Acceptance criteria

- [ ] "Try it" opens the panel on the listing the reader pressed, on the open tab.
- [ ] The divider moves with the mouse, with touch and with the arrow keys, and each side collapses and restores.
- [ ] A Node-only tab shows read-only code, its replay and a local-run command, and has no Run button.
- [ ] The replay beside each listing behaves and lays out as before when the panel is closed, and its Restart, Back, Play/Pause and Next buttons show an icon beside their text labels.
- [ ] With the panel closed, a listing that has a replay still renders its `.listing-replay` pair: code and run side by side from 52rem of container width, stacked below that. A browser check, loaded through `apps/manual/scripts/lib/browser-check.mjs`, measures both widths.
- [ ] The SDK tab the playground opens shows the same pin as the listing's caption.
- [ ] The side note can be dismissed, stays dismissed on reload, and the page still renders it if `localStorage` throws.
- [ ] The panel passes the book's contrast checks in both themes and has no horizontal page scroll at 360 pixels wide.
- [ ] `pnpm --filter @buildanagent/manual check:book` and the new Playwright check pass.

## Tests

Vitest tests for the runnable flag and the stored width; a Playwright check, `check:playground-panel`, for the keyboard, the buttons and both themes.

## Docs to update

`apps/manual/README.md`; the book plan's §5 row if the scope shifts.

## Risks and open questions

- The chapter's measure is narrow, so a wide panel may crowd it; the minimum widths need the owner's eye on a real screen.
- The panel's page or route must not live under `/playground/`: the offline worker passes that folder through to the network and the offline list leaves it out, so a panel there would never be saved or served offline.
- The inline scripted Run's fate (the owner's open question 3) may change the caption's buttons.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
