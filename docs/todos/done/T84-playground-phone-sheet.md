# T84: Offer the playground on phones with the scripted model

| Field | Value |
| --- | --- |
| ID | `T84` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T81c](../done/T81c-playground-model-picker.md) |
| Size | M |

## Goal

Show the playground on a phone as the owner asked: "let's show it on mobile but only show for small models and advise going on desktop for larger models". A phone's sheet offers the scripted model only, and the local models read "On a computer". Qwen3 0.6B was the one model small enough for a phone, and it failed T81a's measurement: 2 of 95 runs finished, against the 80% the rule asks ([the report](../../research/book/tool-calling-on-small-browser-models.md)).

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md): WebGPU ships in Chrome on Android 12 and later with ARM, Qualcomm or Intel GPUs from 121 and in Safari 26 on iOS and iPadOS, as of November 2026. WebLLM's estimate of 1.4 GB for Qwen3 0.6B says nothing about what a phone's browser grants.
- [T81a](../done/T81a-playground-tool-calling-spike.md): Qwen3 0.6B fails, Qwen3 1.7B and 4B pass, so the picker offers 1.7B and 4B on a computer and the scripted model on a phone.
- The book's existing sheets, such as the note sheet (`scripts/note-sheet-check.mjs`) and the reading settings, for the pattern.

## Scope

**In scope**

- A bottom sheet for narrow screens that holds the playground, the picker and the checks, with the local models marked "On a computer" and not selectable.
- Editing on a phone, if the T80b editor works there; otherwise the sheet runs listings read-only and says so.
- The exercise buttons of [T86a](../done/T86a-exercise-buttons-and-the-card.md) open the sheet too, with the exercise card in it, and a step that needs an edit says "On a computer" if the sheet is read-only. T86a ships without this, as the owner chose on 2026-11-30.

**Out of scope**

- Local models on phones, and any tablet-specific layout.
- Measuring a model on real phones. That becomes an optional later todo only if a model small enough for a phone passes T81a's rule on a computer first.

## Tasks

- [x] Build the sheet with the book's tokens, a handle and a swipe-down close.
- [x] Gate the picker by screen and by WebGPU, and write the "On a computer" wording.
- [x] Add a Playwright check at a phone viewport with touch input, loaded through `scripts/lib/browser-check.mjs`.

## Acceptance criteria

- [x] On a phone viewport the sheet opens from "Try it" and the header, runs a listing against the scripted model and has no horizontal scroll.
- [x] The local models read "On a computer" and cannot start a download on a phone.

## Tests

A Playwright check at a phone viewport.

## Docs to update

`apps/manual/README.md`, and the book plan's BK25 with the phone sheet's scripted-only list.

## Risks and open questions

- A reader on a phone may expect a local model, so the "On a computer" wording must say why the sheet offers only the scripted model.
- The owner's request named small models on phones; a model small enough for a phone that passes T81a's rule would reopen it, through the optional re-measure under Out of scope.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

**What changed (2026-11-30).** A window 640 pixels wide or narrower shows the playground as a bottom sheet under a scrim. The sheet has a handle that closes it on a swipe down, and it hides the fold and widen buttons and the divider. A phone, a touch screen whose shorter edge is 600 pixels or less, gets the scripted model only: the picker lists Qwen3 1.7B and 4B as "On a computer", greyed out, and the status line says they are too large for a phone. A local choice stored by a computer does not apply there, no GPU check runs, and no request fetches a model or its worker.

**Evidence.** `check:playground-phone` passed five runs in a row before the merge of T86a, and two after it, with the exercise flow added in headless Chrome, in both themes, with `playwright-core` 1.64.1 from another checkout. The existing `check:playground-panel`, `check:playground-picker` (24 checks), `check:playground-local-model` (13 scenarios) and `check:playground-editor` still pass. Unit tests cover the sheet's width rule, the phone rule and the swipe's closing rule. Writing the check found one bug: the scrim, a child of the body, went inert with the page behind the sheet, so a tap on it did nothing.

**Exercises.** T86a shipped without the phone sheet and left it to this todo. Its exercise buttons need no change: on a phone, a button opens the sheet on the exercise's file with the exercise card above the editor on the whole file, and "Back to the exercise" closes the sheet and returns focus to the button. A step that needs an edit can run there, because the editor works in the sheet. `check:playground-phone` covers this.

**What did not run.** No real phone has run any of this. The check emulates a phone's screen, pointer and touch events in desktop Chrome, not its memory, its GPU or its browser chrome. A phone with a hardware keyboard, an on-screen keyboard that covers the sheet's lower half, and Safari on iOS are untested.
