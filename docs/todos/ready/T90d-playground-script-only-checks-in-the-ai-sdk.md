# T90d: Mark the script-only checks in the AI SDK's examples

| Field | Value |
| --- | --- |
| ID | `T90d` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](../ongoing/T90a-playground-script-only-check-mark.md) |
| Size | L |

## Goal

Since T81d, the AI SDK's listings also run on a local model, and their checks mix the same two kinds of claim as our SDK's. `verify/vercel-ai-sdk/examples/` holds 161 check calls in 17 example files, not counting `lib/`. This todo judges every one of them, and marks or rewrites those that depend on the script, using [T90a](../ongoing/T90a-playground-script-only-check-mark.md)'s mark as it stands. It is size L for the same reason as T90c.

## Context

- [T90a](../ongoing/T90a-playground-script-only-check-mark.md): the marking form it chose and its rule for what counts as script-only.
- [T81d](../done/T81d-playground-local-model-for-more-sdks.md): how the AI SDK's stand-in hands the example a local model.
- [`verify/vercel-ai-sdk/examples/`](../../../verify/vercel-ai-sdk/examples/) and their transcripts in `verify/vercel-ai-sdk/results/transcripts/`.

## Scope

**In scope**

- Every check in `verify/vercel-ai-sdk/examples/` judged, and marked or rewritten where it depends on the script.
- Transcripts re-recorded where a check changed, and the chapter notes on changed checks.

**Out of scope** (and which todo covers it)

- The mark and its rendering: T90a. The loop sentence: T90b.
- The other harnesses: T90c and T90e.
- Changing example code outside a check: listed here, fixed in a later todo if the owner wants one.

## Tasks

- [ ] Judge every check and keep a table of the decisions in the pull request: marked, rewritten to hold on any model, or left.
- [ ] Mark or rewrite each script-only check, re-record the changed transcripts, and update the chapter notes on changed checks, with their fact-check rows.
- [ ] List any listing whose code outside a check depends on the script, so that a local run stops early, and any whose checks are all marked. Say for each whether its chapter needs a sentence about it.
- [ ] Run three listings on Qwen3 1.7B by hand, five times each, and record what the reader sees.

## Acceptance criteria

- [ ] `pnpm test` passes in `verify/vercel-ai-sdk`, with every check still judged in Node.
- [ ] A transcript changes only in its checks' messages and line numbers.
- [ ] In the hand-runs, every marked check reads "Script only", and every unmarked check holds or is explained in the pull request.
- [ ] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

The examples' own runs in `pnpm test`.

## Docs to update

The book plan's todo table, and the chapter notes on any changed check.

## Risks and open questions

- T90c can run beside this todo. Both edit the book plan's todo table and may edit the testing chapter, so expect merge conflicts there.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
