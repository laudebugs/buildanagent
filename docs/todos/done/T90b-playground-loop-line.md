# T90b: Say what the local model did in the loop, in the sentence above the checks

| Field | Value |
| --- | --- |
| ID | `T90b` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](../done/T90a-playground-script-only-check-mark.md) |
| Size | S |

## Goal

After a local run, the playground's summary reads "Finished against Qwen3 1.7B on this device, in 3 model calls", then counts the checks. It says nothing about whether the model used its tools, which is what T81a's rule judges and what a reader most wants to know. The owner asked on 2026-11-29 for one line on the loop above the checks, such as "2 tool calls, all valid, answer in 3 steps". This todo extends the summary sentence with the number of tool calls and with what the loop's last model reply was, an answer or a tool call. Where a harness gives a signal for it, the sentence also says whether every call was valid. It comes after [T90a](../done/T90a-playground-script-only-check-mark.md), because both edit that sentence and `host.ts`: T90a added the separate count of skipped checks, and this todo owns the sentence's final wording.

## Context

- [`apps/manual/src/playground/local-model/failures.ts`](../../../apps/manual/src/playground/local-model/failures.ts): `loopWatch()`, which `host.ts` calls on every model call of every harness. It counts calls and tool calls and keeps the last answer, but its `LoopSummary` returns only `calls`, `lastAnswer` and `stopped`.
- [`apps/manual/src/playground/host.ts`](../../../apps/manual/src/playground/host.ts): `ModelReport`, what the page learns of the model's run.
- [`apps/manual/src/scripts/playground-dom.ts`](../../../apps/manual/src/scripts/playground-dom.ts): `renderRun()`'s summary sentence, which this todo extends rather than repeats.
- [`apps/manual/spikes/tool-calling/classify.ts`](../../../apps/manual/spikes/tool-calling/classify.ts): T81a's rule, and `INVALID_INPUT`, which matches our SDK's error text for a call with bad arguments (from `packages/sdk/src/defaults.ts`) in the next request's tool result.

## Scope

**In scope**

- `toolCalls` added to `LoopSummary` and `ModelReport`.
- `renderRun()`'s sentence for a finished local run extended, for example: "Finished against Qwen3 1.7B on this device: 3 model calls, 2 tool calls, all valid, ending in an answer. 4 checks held, 3 script only."
- Validity for each harness that gives a signal: a later request's tool result that matches the harness's own bad-arguments text marks a bad call. The sentence leaves validity out for a harness with no such signal.

**Out of scope** (and which todo covers it)

- The checks' labels and counts: T90a.
- The sentence for a run that stopped early, which already names the reason.

## Tasks

- [x] Add `toolCalls` to `LoopSummary` and `ModelReport`.
- [x] Find each harness's bad-arguments text, and record in this file's Outcome which harnesses give a validity signal.
- [x] Count bad calls in `loopWatch()` from those texts, and extend `renderRun()`'s sentence.

## Acceptance criteria

- [x] A local run of `03-tool-loop.ts` on the stub engine shows the tool-call count and what the last reply was in the summary sentence.
- [x] A run whose tool result carries the bad-arguments text shows the call as not valid.
- [x] `check:playground-local-model` passes.

## Tests

Vitest in `apps/manual/test/`: `loopWatch()` counts tool calls and bad calls from recorded bridge replies and requests; `renderRun()` builds the sentence with and without a validity signal.

## Docs to update

The book plan's todo table, and `apps/manual/README.md` on what a local run shows.

## Risks and open questions

- A harness may word its bad-arguments error in a way that also matches a tool's own error text. The test should include a tool error that is not a bad call.

## Outcome

The summary sentence of a run on a real local model now reads `Finished against <model> on this device: <N model calls>, <tool part>, ending <in an answer | on a tool call>. <check counts>.` `LoopSummary` and `ModelReport` carry `toolCalls`, `loopWatch()` counts bad calls, and `renderRun()` builds the sentence from `loopOf()` and `toolCallsOf()`. Scripted-model runs and the error and timeout summaries are unchanged.

Examples from the passing scenarios:

- "3 model calls, 2 tool calls, ending on a tool call. 5 checks held, 1 not held." (our SDK's `03-tool-loop.ts`, which ends with a deliberate one-step run)
- "4 model calls, 2 tool calls, all valid, ending in an answer. 2 checks held." (LangChain's `08-streaming`)
- "2 model calls, 1 tool call, not valid, ending in an answer. 2 checks held, 1 not held, 7 script only." (our SDK's `05-order-status-tool.ts` against the stub, whose call is refused)

Validity counts only where the next request's tool result separates a bad call from a tool's own error:

| Harness | Text for a call with bad arguments | Validity counted |
| --- | --- | --- |
| Our SDK | `Error: The arguments for tool "weather" are invalid:…` (a tool's own error reads `Error: Tool "weather" failed: …`) | Yes |
| AI SDK | `{"error":"AI_InvalidToolInputError: Invalid input for tool weather: …"}` | Yes |
| LangChain | `Error invoking tool 'weather' with kwargs {"city":5} with error: …` | Yes |
| OpenAI Agents | `An error occurred while running the tool.`, the same text for a tool's own error | No: the two cases cannot be told apart |
| Google ADK | `{"error":"Error in tool 'weather': …"}`, the same text for a tool's own error | No: the two cases cannot be told apart |

"All valid" appears only when every call's result reached the model.

The first wording ended "and a final answer" or "and no final answer". That read oddly on a listing that ends on a deliberate one-step run, such as `03-tool-loop.ts`, so the sentence now says what the last reply was: "ending in an answer" or "ending on a tool call".

Known limit: a loop that ends on a tool call still shows the model's last answer from an earlier loop. The sentence now explains why: it says the loop ended on a tool call.

Evidence: `apps/manual/test/loop-validity.test.ts` holds 12 tests: five produce each harness's text through the SDK's own validation path offline, three cover `loopWatch()` and four cover `renderRun()`. The manual's Vitest run passes 1,204 tests in 57 files, and the scenario script `playground-local-model-check.mjs` passes 13 of 13.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
