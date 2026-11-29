# T90b: Mark the script-only checks in our SDK's examples

| Field | Value |
| --- | --- |
| ID | `T90b` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](T90a-playground-script-only-check-mark.md) |
| Size | M |

## Goal

T90a adds a mark for a check that only the script can pass, shows a marked check as "Script only" in a local run, and marks `05-order-status-tool.ts`. This todo judges every other check in `packages/sdk/examples/`, 181 check calls in 28 files counting `05`'s, and marks or rewrites the ones that depend on the script. A reader who runs any of our SDK's listings on a local model then sees "Not held" only where the model broke something that any model should keep.

## Context

- [T90a](T90a-playground-script-only-check-mark.md): the marking form it chose and its rule for what counts as script-only.
- [`packages/sdk/examples/`](../../../packages/sdk/examples/) and their transcripts in `packages/sdk/results/transcripts/`.
- [X16](../done/X16-live-run-flow-differences.md): its rewrite of `13-triage-agent.ts`'s checks, which already hold on any model.
- [T81a's results](../../research/book/tool-calling-spike-run/results.jsonl): each run's held and failed checks for Qwen3 1.7B and 4B, which show where checks fail today.

## Scope

**In scope**

- Every check in `packages/sdk/examples/` judged, and marked or rewritten where it depends on the script.
- Transcripts re-recorded where a check's message changed, and the chapter notes on changed checks.

**Out of scope** (and which todo covers it)

- The mark and its rendering: T90a.
- The other harnesses: T90c and T90d.

## Tasks

- [ ] Judge every check, using T81a's per-run results to find the ones that fail on Qwen3 1.7B, and keep a table of the decisions in the pull request.
- [ ] Mark or rewrite each script-only check, re-record changed transcripts, and update the chapter notes, with their fact-check rows.
- [ ] Note in the pull request any listing whose checks are all marked, such as `04-scripted-model.ts` or `07-stop-step-cap.ts`, and whether its chapter needs a sentence saying so.
- [ ] Run three listings on Qwen3 1.7B by hand, five times each, and record what the reader sees.

## Acceptance criteria

- [ ] `pnpm test` passes in `packages/sdk`, with every check still judged in Node.
- [ ] A transcript changes only where a check's message changed.
- [ ] In the hand-runs, every marked check reads "Script only", and every unmarked check holds or is explained in the pull request.
- [ ] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

The examples' own runs in `pnpm test`.

## Docs to update

The book plan's todo table, and the chapter notes on any changed check.

## Risks and open questions

- A listing whose checks are all marked shows only skipped checks in a local run, so the loop line becomes its whole result. The pull request should say whether its chapter needs a sentence about that.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
