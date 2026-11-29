# T81h: Run the native-format bridge on the GPU, with a short check before any full measurement

| Field | Value |
| --- | --- |
| ID | `T81h` |
| Status | `ongoing` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81g](../done/T81g-playground-native-tool-formats.md) |
| Size | M |

## Goal

[T81g](../done/T81g-playground-native-tool-formats.md) builds a bridge that prompts Qwen3.5 2B and MiniCPM5 2B in their own tool-call formats, and proves offline that its prompt matches each official template. This todo tests whether that format helps. Each model whose offline test passed runs the 19 tool-using listings once on the native bridge. A model that meets the owner's go rule then gets the full measurement under T81a's rule, unchanged: 95 runs, and a pass at 76 finished. The result answers T81f's open reading: whether the manual bridge's JSON envelope, rather than the models, caused most of their failures.

## Context

- T81g's Outcome: which models passed its offline test, and whether the test checks WebLLM's own wrapping or a copy.
- [T81a's rule](../done/T81a-playground-tool-calling-spike.md#the-gono-go-rule-the-owner-confirmed-it-on-2026-11-29-before-any-measurement) and its runner, [`apps/manual/scripts/tool-calling-spike.mjs`](../../../apps/manual/scripts/tool-calling-spike.mjs), with its memory guard (`--min-free-gb`, `--max-swap-gb`).
- [T81f's report](../../research/book/more-small-models-for-the-playground.md) and its run notes: the manual-bridge figures to compare against, 48 of 95 for Qwen3.5 2B and 49 for MiniCPM5 2B. On 2026-11-29 a separate sampler, kept outside the repository, stopped that run twice when free memory fell below 25%. The owner closed other apps before the run finished. T81f's todo gives the sampler's thresholds: free memory under 25%, or swap grown by more than 4 GB, checked every 5 seconds.

## Scope

**In scope**

- The short check: each model whose T81g test passed runs the 19 listings once on the native bridge, one model at a time.
- The full measurement, 95 runs, for each model that meets the go rule.
- A short addendum to T81f's report, or a report of its own, with its fact-check rows.

**Out of scope** (and which todo covers it)

- The bridge and the offline test: T81g.
- The other four T81f models: a later todo, if the result shows the format matters.
- Adding any model to the picker: the owner's decision after the result.

## Tasks

- [x] Ask the owner to confirm the go rule before the short check runs, and record the confirmation and its date here. Confirmed 2026-11-29: asked to record 16 of 19 and start, the owner answered "closed all other apps", which this todo takes as the go-ahead, with the rule stated back to the owner in the same reply. Proposed: a model goes on to the full measurement if at least 16 of its 19 runs finish, since 80% of 19 is 15.2. The check is a screen only: with 19 runs, a model that finishes 15 could still pass 95, so the result should say how close a screened-out model came.
- [ ] Run T81g's token check (`pnpm --filter @buildanagent/manual native-tokens`) and confirm it passes for each model before its first GPU run.
- [ ] Commit a sampler with T81f's thresholds under `apps/manual/scripts/`, so the guard is in the repository this time. Have it stop the runner with SIGKILL, since T81f's runner ignored SIGTERM.
- [ ] Run the short check, one model at a time, with `--bridges native`, `--runs 1`, `--min-free-gb 3` and the sampler, into `docs/research/book/tool-calling-spike-run/results-native-formats-check.jsonl` (`--out`).
- [ ] Run the full measurement for each model that meets the go rule, under the same guard, into `results-native-formats.jsonl` beside it.
- [ ] Write the result with its fact-check rows: each model's finished runs against its manual-bridge figure, its failure modes, and whether the remaining four models deserve the same test.

## Acceptance criteria

- [ ] The owner's confirmation of the go rule is recorded before the first short-check run.
- [ ] The short-check file holds 19 measured runs for each model T81g passed. The full file holds 95 measured runs for each model that met the go rule, and none for a model that did not.
- [ ] The result names each model's finished runs on both bridges, and states whether each passes T81a's rule.
- [ ] Every figure in the result has a fact-check row, and `pnpm fact-check-logs` passes.

## Tests

The runner's existing tests, extended to the new results files.

## Docs to update

T81f's report or the new report, its fact-check log, BK25 with the result, and `AGENTS.md`'s `book/` entry if a new report file is added.

## Risks and open questions

- `structural_tag` uses the grammar engine that failed to start twice for `json_object` in T81f. Record any such run with its raw message.
- If both models stay near 50% on the native bridge, the format reading is weakened, and the result should say so.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
