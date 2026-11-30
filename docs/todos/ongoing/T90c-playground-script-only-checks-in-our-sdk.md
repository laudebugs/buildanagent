# T90c: Mark the script-only checks in our SDK's examples

| Field | Value |
| --- | --- |
| ID | `T90c` |
| Status | `ongoing` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](../done/T90a-playground-script-only-check-mark.md) |
| Size | L |

## Goal

[T90a](../done/T90a-playground-script-only-check-mark.md) adds a mark for a check that only the script can pass, shows a marked check as "Script only" in a local run, and marks `05-order-status-tool.ts`. `packages/sdk/examples/` holds 181 check calls in 28 example files, counting `05`'s and not counting `lib/`. T90a already judged `05`'s ten, marking seven, so this todo judges the other 171 and marks or rewrites those that depend on the script. A reader who runs any of our SDK's listings on a local model then sees "Not held" only where the model broke something any model should keep. This todo is size L because each check needs a judgement; a finer split, by chapter, would leave the harness half marked between pull requests.

## Context

- [T90a](../done/T90a-playground-script-only-check-mark.md): the marking form it chose and its rule for what counts as script-only.
- [`packages/sdk/examples/`](../../../packages/sdk/examples/) and their transcripts in `packages/sdk/results/transcripts/`.
- [X16](../done/X16-live-run-flow-differences.md): its rewrite of `13-triage-agent.ts`'s checks, which already hold on any model.
- [T81a's results](../../research/book/tool-calling-spike-run/results.jsonl): each run's held and failed checks for Qwen3 1.7B and 4B, which show where checks fail today.

## Scope

**In scope**

- Every check in `packages/sdk/examples/` judged, and marked or rewritten where it depends on the script.
- Transcripts re-recorded where a check changed, and the chapter notes on changed checks.

**Out of scope** (and which todo covers it)

- The mark and its rendering: T90a. The loop sentence: T90b.
- The other harnesses: T90d and T90e.
- Changing example code outside a check: listed here, fixed in a later todo if the owner wants one.

## Tasks

- [ ] Use T81a's per-run results to find the checks that fail on Qwen3 1.7B first.
- [ ] Judge every check and keep a table of the decisions in the pull request: marked, rewritten to hold on any model, or left.
- [ ] Mark or rewrite each script-only check, re-record the changed transcripts, and update the chapter notes on changed checks, with their fact-check rows.
- [ ] List any listing whose code outside a check depends on the script, so that a local run stops early, and any whose checks are all marked. Say for each whether its chapter needs a sentence about it.
- [ ] Run three listings on Qwen3 1.7B by hand, five times each, and record what the reader sees.

## Acceptance criteria

- [ ] `pnpm test` passes in `packages/sdk`, with every check still judged in Node.
- [ ] A transcript changes only in its checks' messages and line numbers.
- [ ] In the hand-runs, every marked check reads "Script only", and every unmarked check holds or is explained in the pull request.
- [ ] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

The examples' own runs in `pnpm test`.

## Docs to update

The book plan's todo table, and the chapter notes on any changed check.

## Risks and open questions

- A listing whose checks are all marked, such as `04-scripted-model.ts` or `07-stop-step-cap.ts` in our SDK, shows only skipped checks in a local run, so T90b's loop sentence becomes its whole result.
- T90d can run beside this todo. Both edit the book plan's todo table and may edit the testing chapter, so expect merge conflicts there.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
