# T93: Measure SmolLM3 3B on all 95 runs of the Hermes forced-choice bridge

| Field | Value |
| --- | --- |
| ID | `T93` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-12-01 |
| Depends on | [T81i](../done/T81i-playground-hermes-forced-choice.md) |
| Size | S |

## Goal

T81i screened SmolLM3 3B on the Hermes bridge with its forced choice at 14 finished runs of 19, under the go rule of 16, so it got no full measurement. The owner asked on 2026-12-01 for that measurement anyway, to know where SmolLM3 3B stands against the picker's Qwen3 1.7B and 4B. This todo runs the 95 runs under T81a's rule and reports the result beside Qwen3's. It changes no product code: whether to add a model stays the owner's decision.

## Context

- [T81i](../done/T81i-playground-hermes-forced-choice.md): the Hermes bridge, its forced choice, the pins and the screen this todo extends.
- [T81a](../done/T81a-playground-tool-calling-spike.md): the 95-run protocol and the rule, and Qwen3 1.7B's and 4B's results.
- [The report](../../research/book/more-small-models-for-the-playground.md), whose style the new section follows.
- [`tool-calling-guard.mjs`](../../../apps/manual/scripts/tool-calling-guard.mjs), the memory guard that wraps every run.

## Scope

**In scope**

- The token check and the offline text test, then the 95 runs of SmolLM3 3B through `--bridges native` under the guard, one model on the GPU at a time.
- A new section in the report, its fact-check rows T93-1 onwards, and the results, summary and notes files.

**Out of scope** (and which todo covers it)

- Adding SmolLM3 3B to the picker: the owner's decision after this result.
- Any change to the bridge, the runner or the playground.

## Tasks

- [x] Run the token check and the offline text test on this branch.
- [x] Before each start, check free memory and that no other session's GPU run is going.
- [x] Run the 95 runs under the guard, sampling every 5 seconds, and resume after any stop.
- [x] Summarise them with `tool-calling-summary.mjs` and recompute every figure with a script.
- [x] Write the report's section and its fact-check rows, with the comparison to Qwen3 1.7B and 4B.

## Acceptance criteria

- [x] `results-smollm3-full.jsonl` holds 95 measured runs, one per listing and run index, with no `/Users/` path.
- [x] The section gives the finish count, the failure classes and the comparison, and says whether the numbers meet T81a's rule.
- [x] `pnpm fact-check-logs`, `pnpm check:links` and `pnpm check:book` pass.

## Tests

The offline text test in `apps/manual/test/native-formats.test.ts` (80 tests) and the token check (`pnpm --filter @buildanagent/manual native-tokens`), both passed before the first run. The manual's tests ran unchanged.

## Docs to update

The report and its fact-check log, BK25's result paragraph and the plan's todo table.

## Risks and open questions

- The machine swapped through the run, so the medians are indicative.
- Eleven runs timed out, and we did not find the cause of the stalls.

## Outcome

SmolLM3 3B finished 54 of 95 runs (57%), and 52 strictly, so it fails T81a's rule, which asks for 76. Its 41 failures are `no-tool-call` 25, `timeout` 11, `unparseable-call` 3, `runtime-error` 1 and `unknown-tool` 1, and five listings that it never finished hold 25 of them. On the manual JSON bridge, Qwen3 1.7B finished 94 of 95 and Qwen3 4B 81, at medians of 2.4 and 5.3 seconds against SmolLM3 3B's 12.3. The screen's 74% did not hold: three listings that finished on it finished at most two of five here. The numbers give no case for adding SmolLM3 3B to the picker, which keeps Qwen3 1.7B and 4B unless the owner decides otherwise.

The token check and the offline text test passed before the first run. The guard started at 61% free memory, never stopped the run, and the runner's own memory check stopped it once after 42 runs, when swap grew by 1.4 GB. The same command resumed it, and no run was lost.

Evidence: [the report's section](../../research/book/more-small-models-for-the-playground.md#on-the-full-95-runs-smollm3-3b-finished-54-so-it-fails-t81as-rule-and-stays-far-behind-qwen3-17b-and-4b), its fact-check rows T93-1 to T93-23, [`results-smollm3-full.jsonl`](../../research/book/tool-calling-spike-run/results-smollm3-full.jsonl), [`summary-smollm3-full.txt`](../../research/book/tool-calling-spike-run/summary-smollm3-full.txt) and [`run-notes-smollm3-full.txt`](../../research/book/tool-calling-spike-run/run-notes-smollm3-full.txt).

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`). Not done: the todo was filed and finished in one pull request
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm check:links`, `pnpm fact-check-logs`, the manual's `check:book` and its tests (1,275 Vitest and 188 script tests) pass locally. No code changed, so `pnpm typecheck` was not rerun
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
