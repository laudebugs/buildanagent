# T84: Offer the playground on phones with the scripted model and the smallest local model

| Field | Value |
| --- | --- |
| ID | `T84` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T81c](T81c-playground-model-picker.md) |
| Size | M |

## Goal

Show the playground on a phone as the owner asked: "let's show it on mobile but only show for small models and advise going on desktop for larger models". A phone's sheet offers the scripted model and Qwen3 0.6B, and the larger models read "On a computer". The cutoff is our judgment, so this todo measures what real phones allow.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md): WebGPU ships in Chrome on Android 12 and later with ARM, Qualcomm or Intel GPUs from 121 and in Safari 26 on iOS and iPadOS, as of November 2026. WebLLM's estimate of 1.4 GB for Qwen3 0.6B says nothing about what a phone's browser grants.
- [T81a](../ongoing/T81a-playground-tool-calling-spike.md): whether 0.6B can call tools at all. If it cannot, the sheet offers the scripted model only.
- The book's existing sheets, such as the note sheet (`scripts/note-sheet-check.mjs`) and the reading settings, for the pattern.

## Scope

**In scope**

- A bottom sheet for narrow screens that holds the playground, the picker and the checks, with the larger models marked "On a computer" and not selectable.
- Measurements on at least one iPhone and one Android phone of the tested sizes: whether WebGPU exists, whether Qwen3 0.6B loads, the time to load and to finish a listing, and whether the tab is killed. Record the devices, the OS and browser versions and the dates.
- Editing on a phone, if the T80b editor works there; otherwise the sheet runs listings read-only and says so.
- Setting the cutoff from the measurements: if 0.6B fails on the tested phones, the sheet offers the scripted model only, and the owner decides.

**Out of scope**

- Larger models on phones, and any tablet-specific layout.

## Tasks

- [ ] Build the sheet with the book's tokens, a handle and a swipe-down close.
- [ ] Gate the picker by screen and by WebGPU, and write the "On a computer" wording.
- [ ] Measure on real devices, and write the table into a short report with a fact-check log.
- [ ] Add a Playwright check at a phone viewport with touch input, loaded through `scripts/lib/browser-check.mjs`.

## Acceptance criteria

- [ ] On a phone viewport the sheet opens from "Try it" and the header, runs a listing against the scripted model and has no horizontal scroll.
- [ ] The larger models read "On a computer" and cannot start a download on a phone.
- [ ] The report lists each tested device with its result, and the sheet's cutoff matches it.
- [ ] Every figure has a fact-check row, and `pnpm fact-check-logs` passes.

## Tests

A Playwright check at a phone viewport; the device measurements are run by hand and recorded in the report.

## Docs to update

`apps/manual/README.md`, `AGENTS.md`'s `book/` entry for the report, and the book plan's BK25 with the cutoff.

## Risks and open questions

- A phone's browser may refuse the allocation or kill the tab, so the sheet must fall back to the scripted model in words.
- The owner has no phone measurements yet, so the cutoff may move.
- Safari's seven-day eviction hits phones hardest, and the storage notice must say so.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
