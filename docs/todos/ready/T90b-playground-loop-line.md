# T90b: Say what the local model did in the loop, in the sentence above the checks

| Field | Value |
| --- | --- |
| ID | `T90b` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](../ongoing/T90a-playground-script-only-check-mark.md) |
| Size | S |

## Goal

After a local run, the playground's summary reads "Finished against Qwen3 1.7B on this device, in 3 model calls", then counts the checks. It says nothing about whether the model used its tools, which is what T81a's rule judges and what a reader most wants to know. The owner asked on 2026-11-29 for one line on the loop above the checks, such as "2 tool calls, all valid, answer in 3 steps". This todo extends the summary sentence with the number of tool calls and whether a final answer came. Where a harness gives a signal for it, the sentence also says whether every call was valid. It comes after [T90a](../ongoing/T90a-playground-script-only-check-mark.md), because both edit that sentence and `host.ts`: T90a adds the separate count of skipped checks, and this todo owns the sentence's final wording.

## Context

- [`apps/manual/src/playground/local-model/failures.ts`](../../../apps/manual/src/playground/local-model/failures.ts): `loopWatch()`, which `host.ts` calls on every model call of every harness. It counts calls and tool calls and keeps the last answer, but its `LoopSummary` returns only `calls`, `lastAnswer` and `stopped`.
- [`apps/manual/src/playground/host.ts`](../../../apps/manual/src/playground/host.ts): `ModelReport`, what the page learns of the model's run.
- [`apps/manual/src/scripts/playground-dom.ts`](../../../apps/manual/src/scripts/playground-dom.ts): `renderRun()`'s summary sentence, which this todo extends rather than repeats.
- [`apps/manual/spikes/tool-calling/classify.ts`](../../../apps/manual/spikes/tool-calling/classify.ts): T81a's rule, and `INVALID_INPUT`, which matches our SDK's error text for a call with bad arguments (from `packages/sdk/src/defaults.ts`) in the next request's tool result.

## Scope

**In scope**

- `toolCalls` added to `LoopSummary` and `ModelReport`.
- `renderRun()`'s sentence for a finished local run extended, for example: "Finished against Qwen3 1.7B on this device: 3 model calls, 2 tool calls, all valid, and a final answer. 4 checks held, 3 script only."
- Validity for each harness that gives a signal: a later request's tool result that matches the harness's own bad-arguments text marks a bad call. The sentence leaves validity out for a harness with no such signal.

**Out of scope** (and which todo covers it)

- The checks' labels and counts: T90a.
- The sentence for a run that stopped early, which already names the reason.

## Tasks

- [ ] Add `toolCalls` to `LoopSummary` and `ModelReport`.
- [ ] Find each harness's bad-arguments text, and record in this file's Outcome which harnesses give a validity signal.
- [ ] Count bad calls in `loopWatch()` from those texts, and extend `renderRun()`'s sentence.

## Acceptance criteria

- [ ] A local run of `03-tool-loop.ts` on the stub engine shows the tool-call count and "a final answer" in the summary sentence.
- [ ] A run whose tool result carries the bad-arguments text shows the call as not valid.
- [ ] `check:playground-local-model` passes.

## Tests

Vitest in `apps/manual/test/`: `loopWatch()` counts tool calls and bad calls from recorded bridge replies and requests; `renderRun()` builds the sentence with and without a validity signal.

## Docs to update

The book plan's todo table, and `apps/manual/README.md` on what a local run shows.

## Risks and open questions

- A harness may word its bad-arguments error in a way that also matches a tool's own error text. The test should include a tool error that is not a bad call.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
