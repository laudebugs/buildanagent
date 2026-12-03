# T94: Test whether clearer listing prompts make the local model call tools more reliably

| Field | Value |
| --- | --- |
| ID | `T94` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-12-01 |
| Depends on | [T81a](../done/T81a-playground-tool-calling-spike.md), [T81i](../done/T81i-playground-hermes-forced-choice.md) |
| Size | M |

## Goal

T81i proposed rewriting the book's terse listing prompts and tool descriptions, because 2 of SmolLM3 3B's 5 failures came on the two shortest prompts, though nobody tested that the prompts caused them. This todo tests that proposal on the playground's default model, Qwen3 1.7B. It ranks the 19 tool-using listings by the evidence that a terse prompt caused a failure, rewrites the prompts of the ranked listings, and runs each rewritten listing 5 times before and 5 times after the rewrite. A rewrite stays only if it measurably helps; the rest are reverted, and a result with no gain is recorded as a research note.

## Context

- [T81a](../done/T81a-playground-tool-calling-spike.md): the 19 listings, the manual JSON bridge, the finish rule and the committed results in `docs/research/book/tool-calling-spike-run/results.jsonl`.
- [T81i](../done/T81i-playground-hermes-forced-choice.md) and [the report](../../research/book/more-small-models-for-the-playground.md): the proposal this todo tests.
- `apps/manual/spikes/tool-calling/classify.ts`: the finish rule in code. The spike measures each listing's first loop, its `continueRun()` resumptions and the loops they start.
- `apps/manual/scripts/tool-calling-guard.mjs`: the memory guard every GPU run goes under.

This todo keeps three sections the template lacks. The decision rule sits before Scope, because it was fixed before any run and judges everything after it. The ranking and the measurement follow Tasks, because they hold the evidence the tasks and the outcome cite.

## The decision rule (fixed on 2026-12-01, before any measurement)

- **What runs.** Qwen3 1.7B (`Qwen3-1.7B-q4f16_1-MLC`) on the manual bridge, at T81a's settings, through `tool-calling-guard.mjs`. Only the rewritten listings run, 5 times on today's `main` (before) and 5 times with the rewrite (after). The committed T81a runs are reported beside them.
- **What counts.** T81a's rule, unchanged: a run finishes when the model calls at least one tool, every call parses and matches its schema, every tool runs, and the model gives a final answer within the step cap.
- **What stays.** A rewrite stays only if its own listing finishes more runs after than before. A tie is no measured help, so it reverts, and so does a drop. If no listing gains, every rewrite reverts and the pull request is a research note.
- **What is reported but does not decide.** Whether each run did what the prompt asks: on `17-plan-buffer`, how many items it packed; on `08-stop-done-tool`, whether it called `ping` and then `finalAnswer`; on `12-budget`, whether it called `lookup`.

## Scope

**In scope**

- The ranking from the committed results of Qwen3 1.7B and 4B, with each listing's prompt, tool descriptions and failure classes.
- Rewrites of the ranked listings' prompts and tool descriptions that keep each example's teaching point and scripted run: the same exchange and the same checks held, with transcripts changed only where a prompt string is echoed.
- The before and after runs, a results file and a result paragraph in the book plan.

**Out of scope**

- The picker, the bridges and product code.
- Other models. Qwen3 4B, where most of the evidence is, is left for a follow-up.

## Tasks

- [x] Rank the 19 listings by the evidence that a terse prompt caused a failure. Evidence: [the ranking](#the-ranking-three-listings-carry-evidence-and-one-more-conflicts-with-the-rule).
- [x] Rewrite the ranked listings, and regenerate their transcripts. Evidence: commit `c565400f` changed 08, 12-budget, 17-plan-buffer and `lib/plan-world.ts`; the transcripts changed only in the echoed prompt strings.
- [x] Run each rewritten listing 5 times before and 5 times after on Qwen3 1.7B, one model run at a time, and only when no other session's GPU run is active. Evidence: the runs started after T93's 95-run measurement ended at 04:55 UTC on 2026-12-02, and are in `results-listing-prompts-before.jsonl` and `results-listing-prompts-after.jsonl`.
- [x] Apply the rule; revert what it does not keep. Evidence: no rewrite stays, so commit `c9874d31` reverts all three.
- [x] Record the result in the book plan, with fact-check rows. Evidence: the book plan's T94 paragraph and rows T94-1 to T94-6 in its log.

## The ranking: three listings carry evidence, and one more conflicts with the rule

Three of the 19 tool-using listings failed in the committed runs in a way a prompt could cause, and they rank first. The other 16 finished every run on both Qwen3 sizes, so they offer no evidence either way. Every run counted here is from `results.jsonl` (T81a, the manual bridge, 5 runs per listing) and, for SmolLM3 3B, from T81i's one-run screen in `results-hermes-check.jsonl`.

| Rank | Listing | System prompt / input | Tool descriptions | 1.7B | 4B | SmolLM3 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `17-plan-buffer` | "Pack every item." / "Pack the items." | `plan` "Put the next actions in the executor's buffer"; `act` "Run one action: `pack <item>` or `look`" | 4 finished, 1 `tool-error` | 5 `tool-error` | `tool-error` |
| 2 | `08-stop-done-tool` | "Ping the service, then answer." / "Answer." | `ping` "Check that the service is up"; `finalAnswer` (output tool) | 5 | 5 `no-tool-call` | `no-tool-call` |
| 3 | `12-budget` | a 200-line refund policy / "How long do refunds take?" | `lookup` "Look up a refund rule" | 5 | 1 finished, 4 `no-tool-call` | `timeout` |
| – | `07-stop-step-cap` | "Keep pinging." / "Loop." | `ping` "Check that the service is up" | 5 | 5 | `no-tool-call` |
| – | the other 15 | see each file | see each file | 5 each | 5 each | 14 finished, 1 `timeout` (`07-identity-tool`) |

The evidence for each ranked listing points at the prompt in a different way.

- **`17-plan-buffer`.** Neither prompt names the ten items, so every model invented them: 1.7B planned "pack the items", 4B planned "pack item1" to "pack item3", and SmolLM3 wrote "pack the items". An invented action fails as a `tool-error` once it reaches `act`. Even 1.7B's four finished runs packed nothing: each planned one invented action and then answered.
- **`08-stop-done-tool`.** The input is the one word "Answer.", and 4B answered "The service is up and running." five times without calling `ping`. 1.7B pinged in all five runs but then answered in text, never through `finalAnswer`.
- **`12-budget`.** The system prompt already holds all 200 rules, so 4B answered from it in four runs without calling `lookup`.
- **`07-stop-step-cap` is left out.** Its scripted model never answers, so a model that obeys "keep pinging" hits the cap of 3, which T81a's rule counts as `step-cap`. A clearer prompt can only move this listing away from finishing.

The rewrites named the tool and the action. `08`'s first loop asked "Call ping to check the service, then call finalAnswer with your answer." with the input "Is the service up?". `12-budget` asked "How long do refunds take? Call lookup for the rule before you answer.", and its tool read "Look up one refund rule by its number". `17-plan-buffer` listed the items ("Pack each item: bread, milk, …, twine. Plan the actions, then run each one with act.", input "Pack all ten items."), and both tool descriptions gave `pack bread` as an example.

## The measurement: no rewrite could be shown to help, because two were at ceiling and one was scored a failure for completing the task

| Listing | T81a (2026-11-29) | Before (2026-12-02) | After (2026-12-02) | What the after runs did |
| --- | --- | --- | --- | --- |
| `08-stop-done-tool` | 5 of 5 | 5 of 5 | 5 of 5 | pinged, then answered in text in all 5, as before; none called `finalAnswer` |
| `12-budget` | 5 of 5 | 5 of 5 | 5 of 5 | called `lookup` in all 5, as before |
| `17-plan-buffer` | 4 of 5 | 5 of 5 | 0 of 5 | planned all ten items and packed all ten in all 5, with no invalid action; before, no run packed any |

The rewrite of `17-plan-buffer` made the model do the task. In each after run the model packed all ten items and the run ended `done` with no text; the listing's `act` tool returns `terminate` once every item is packed (`lib/plan-world.ts`). The before runs finished because the model planned one made-up action and then answered. So this listing's count cannot measure the rewrite: T81a's rule scores a completed task as `no-final-answer`. The two other listings were at 5 of 5 already, so no gain could show on Qwen3 1.7B. Only `08`'s behaviour is a true null: it never used `finalAnswer`, before or after.

## Acceptance criteria

- [x] A results file under `docs/research/book/tool-calling-spike-run/` holds every run, with no `/Users/` path. Evidence: `results-listing-prompts-before.jsonl`, `results-listing-prompts-after.jsonl`, `summary-listing-prompts.txt` and `run-notes-listing-prompts.txt`; `grep -c /Users/` finds none.
- [x] The book plan's result paragraph gives the before and after counts per listing and says what stayed. Evidence: T94's paragraph in BK25.
- [x] `pnpm check`, `check:book`, `check:links`, `fact-check-logs`, the manual's tests and the SDK's tests pass. Evidence: the pull request's description lists each run; `docs-check.test.ts` fails on this Mac as it does on `main`.

## Tests

The SDK's offline tests rerun every example and rewrite its transcript, so a rewrite that changed a scripted exchange would show in the transcript diff. The GPU runs stay out of CI by design.

## Docs to update

The book plan's result paragraphs and todo table; chapter prose, fact-check rows and README rows only where a kept rewrite changes a quoted line.

## Risks and open questions

- Qwen3 1.7B already finished 94 of T81a's 95 runs, so most listings cannot gain.
- Five runs per listing cannot separate a one-run change from noise.
- The runner's own memory guard stopped the first after run once, after 4 runs, when swap grew by 1 GB; the same command resumed it, as the runner is built to do.
- `main` moved during the work: L12w (#568) inlined `17-plan-buffer`'s `system` constant and shortened its header comment. The before run used that version, whose prompt strings are the same.

## Outcome

On Qwen3 1.7B, no rewrite could be shown to help: two were at ceiling, and one was scored as a failure for completing the task. None stays, so this pull request is a research note and changes no listing. `08-stop-done-tool` and `12-budget` finished 5 of 5 before and after their rewrites. `17-plan-buffer` fell from 5 of 5 to 0 of 5, although the rewrite turned it from a run that packed nothing into one that packed all ten items with no invalid action. T81a's rule drops it by counting a run that ends `done` with no text as `no-final-answer`. T81i's proposal still stands for Qwen3 4B and SmolLM3 3B, where the evidence is, but a follow-up on `17-plan-buffer` first needs a rule that counts the task done, not only an answer given.

## Definition of done

- [x] Claimed: the first commit (`3cbc9d17`) created this file in `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally, except `docs-check.test.ts`, which fails locally as it does on `main`; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message (round one, `high`: 5 found, 5 fixed in `ab0a38a9`; round two, `low`: 2 found, 2 fixed in `eeebdbb0` and the writing pass that follows it)
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description (first pass: 3 findings, all fixed; second pass, on the copy the review rounds changed: 6 findings, all fixed)
