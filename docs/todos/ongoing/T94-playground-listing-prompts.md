# T94: Test whether clearer listing prompts make the local model call tools more reliably

| Field | Value |
| --- | --- |
| ID | `T94` |
| Status | `ongoing` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-12-01 |
| Depends on | [T81a](../done/T81a-playground-tool-calling-spike.md), [T81i](../done/T81i-playground-hermes-forced-choice.md) |
| Size | M |

## Goal

T81i proposed rewriting the book's terse listing prompts and tool descriptions, because 2 of SmolLM3 3B's 5 failures came on the two shortest prompts, though nobody tested that the prompts caused them. This todo tests that proposal on the playground's default model, Qwen3 1.7B. It ranks the 19 tool-using listings by the evidence that a terse prompt caused a failure, rewrites the prompts of the ranked listings, and runs each rewritten listing 5 times before and 5 times after the rewrite. A rewrite stays only if it measurably helps; the rest are reverted, and a result with no gain is recorded as a research note.

## Context

- [T81a](../done/T81a-playground-tool-calling-spike.md): the 19 listings, the manual JSON bridge, the finish rule and the committed results in `docs/research/book/tool-calling-spike-run/results.jsonl`.
- [T81i](../done/T81i-playground-hermes-forced-choice.md) and [the report](../../research/book/more-small-models-for-the-playground.md): the proposal this todo tests.
- `apps/manual/spikes/tool-calling/classify.ts`: the finish rule in code. The spike measures only each listing's first loop.
- `apps/manual/scripts/tool-calling-guard.mjs`: the memory guard every GPU run goes under.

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

- [ ] Rank the 19 listings by the evidence that a terse prompt caused a failure.
- [ ] Rewrite the ranked listings, and regenerate their transcripts.
- [ ] Run each rewritten listing 5 times before and 5 times after on Qwen3 1.7B, one model run at a time, and only when no other session's GPU run is active.
- [ ] Apply the rule; revert what it does not keep.
- [ ] Record the result in the book plan, with fact-check rows.

## Acceptance criteria

- [ ] A results file under `docs/research/book/tool-calling-spike-run/` holds every run, with no `/Users/` path.
- [ ] The book plan's result paragraph gives the before and after counts per listing and says what stayed.
- [ ] `pnpm check`, `check:book`, `check:links`, `fact-check-logs`, the manual's tests and the SDK's tests pass.

## Tests

The SDK's offline tests rerun every example and rewrite its transcript, so a rewrite that changed a scripted exchange would show in the transcript diff. The GPU runs stay out of CI by design.

## Docs to update

The book plan's result paragraphs and todo table; chapter prose, fact-check rows and README rows only where a kept rewrite changes a quoted line.

## Risks and open questions

- Qwen3 1.7B already finished 94 of T81a's 95 runs, so most listings cannot gain.
- Five runs per listing cannot separate a one-run change from noise.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
