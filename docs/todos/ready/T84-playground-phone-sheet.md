# T84: Offer the playground on phones with the scripted model

| Field | Value |
| --- | --- |
| ID | `T84` |
| Status | `ready` |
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
- The exercise buttons of [T86a](../ongoing/T86a-exercise-buttons-and-the-card.md) open the sheet too, with the exercise card in it, and a step that needs an edit says "On a computer" if the sheet is read-only. T86a ships without this, as the owner chose on 2026-11-30.

**Out of scope**

- Local models on phones, and any tablet-specific layout.
- Measuring a model on real phones. That becomes an optional later todo only if a model small enough for a phone passes T81a's rule on a computer first.

## Tasks

- [ ] Build the sheet with the book's tokens, a handle and a swipe-down close.
- [ ] Gate the picker by screen and by WebGPU, and write the "On a computer" wording.
- [ ] Add a Playwright check at a phone viewport with touch input, loaded through `scripts/lib/browser-check.mjs`.

## Acceptance criteria

- [ ] On a phone viewport the sheet opens from "Try it" and the header, runs a listing against the scripted model and has no horizontal scroll.
- [ ] The local models read "On a computer" and cannot start a download on a phone.

## Tests

A Playwright check at a phone viewport.

## Docs to update

`apps/manual/README.md`, and the book plan's BK25 with the phone sheet's scripted-only list.

## Risks and open questions

- A reader on a phone may expect a local model, so the "On a computer" wording must say why the sheet offers only the scripted model.
- The owner's request named small models on phones; a model small enough for a phone that passes T81a's rule would reopen it, through the optional re-measure under Out of scope.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
