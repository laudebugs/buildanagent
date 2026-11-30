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

After a local run, the playground's summary reads "Finished against Qwen3 1.7B on this device, in 3 model calls", then counts the checks. It says nothing about whether the model used its tools, which is what T81a's rule judges and what a reader most wants to know. The owner asked on 2026-11-29 for one line on the loop above the checks, such as "2 tool calls, all valid, answer in 3 steps". This todo extends the summary sentence with the number of tool calls and with what the loop's last model reply was, an answer or a tool call. Where a harness gives an exact signal for both refusals, a call with bad arguments and a call to a tool that does not exist, the sentence also says whether every call was valid. It comes after [T90a](../done/T90a-playground-script-only-check-mark.md), because both edit that sentence and `host.ts`: T90a added the separate count of skipped checks, and this todo owns the sentence's final wording.

## Context

- [`apps/manual/src/playground/local-model/failures.ts`](../../../apps/manual/src/playground/local-model/failures.ts): `loopWatch()`, which `host.ts` calls on every model call of every harness. It counts calls and tool calls and keeps the last answer, but its `LoopSummary` returns only `calls`, `lastAnswer` and `stopped`.
- [`apps/manual/src/playground/host.ts`](../../../apps/manual/src/playground/host.ts): `ModelReport`, what the page learns of the model's run.
- [`apps/manual/src/scripts/playground-dom.ts`](../../../apps/manual/src/scripts/playground-dom.ts): `renderRun()`'s summary sentence, which this todo extends rather than repeats.
- [`apps/manual/spikes/tool-calling/classify.ts`](../../../apps/manual/spikes/tool-calling/classify.ts): T81a's rule, and `INVALID_INPUT`, which matches our SDK's error text for a call with bad arguments (from `packages/sdk/src/defaults.ts`) in the next request's tool result.

## Scope

**In scope**

- `toolCalls` added to `LoopSummary` and `ModelReport`.
- `renderRun()`'s sentence for a finished local run extended, for example: "Finished against Qwen3 1.7B on this device: 3 model calls, 2 tool calls, all valid, ending in an answer. 4 checks held, 3 script only."
- Validity for each harness that gives an exact signal for both refusals: a later request's tool result that matches the harness's own bad-arguments text or unknown-tool text marks a refused call. The sentence leaves validity out for a harness with no such signal.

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

The summary sentence of a run on a real local model now reads `Finished against <model> on this device: <N model calls>, <tool part>[, <validity>], ending <in an answer | on a tool call>. <check counts>.` `LoopSummary` and `ModelReport` carry `toolCalls`, `loopWatch()` counts refused calls, and `renderRun()` builds the sentence from `loopOf()` and `toolCallsOf()`. Two forms differ. A stopped run, where the model never called a tool though offered tools or a reply was cut off at the output limit or unparseable, leaves the ending out, because the report box already says "The model stopped mid-loop: …": "Finished against Qwen3 0.6B on this device: 1 model call, no tool calls. 3 checks held." A local run with 0 model calls keeps its earlier sentence ("…, in 0 model calls: …"). Scripted-model runs and the error and timeout summaries are unchanged.

The scenario script prints these sentences for the passing scenarios. It asserts the loop prefix of each and the full sentence only for 05:

- "3 model calls, 2 tool calls, ending on a tool call." (our SDK's `03-tool-loop.ts`, which ends with a deliberate one-step run)
- "4 model calls, 2 tool calls, all valid, ending in an answer." (LangChain's `08-streaming`)
- "2 model calls, 1 tool call, not valid, ending in an answer. 2 checks held, 1 not held, 7 script only." (our SDK's `05-order-status-tool.ts` against the stub, whose call is refused)

Validity covers two refusals: a call with arguments the SDK rejected, and a call to a tool that does not exist. The sentence reads "valid" for one call with no refusal, "all valid" for several, "not valid" for one refused call and "N not valid" for several with refusals. It counts only where the next request's tool result gives an exact text for both, by distinct `tool_call_id` across requests, so the same history sent twice counts a refusal once:

| Harness | Bad arguments | Unknown tool | Counted |
| --- | --- | --- | --- |
| Our SDK | `Error: The arguments for tool "weather" are invalid:…` | `Error: There is no tool named "forecast". The available tools are: weather.…` | Yes |
| AI SDK | `{"error":"AI_InvalidToolInputError: Invalid input for tool weather: …"}` | `{"error":"AI_NoSuchToolError: Model tried to call unavailable tool 'forecast'. Available tools: weather."}` | Yes |
| LangChain | `Error invoking tool 'weather' with kwargs {"city":5} with error: …` | `Error: forecast is not a valid tool, try one of [weather].` | Yes |
| OpenAI Agents | `An error occurred while running the tool.`, the same text as a tool's own error | None: no result is sent, and the run throws `ModelBehaviorError` "Tool forecast not found in agent Weather." | No: the bad-arguments text matches a tool's own error |
| Google ADK | `{"error":"Error in tool 'weather': …"}`, the same text as a tool's own error | `{"error":"Function forecast is not found in the toolsDict."}`, exact | No: counting the unknown-tool text alone would call a run with bad arguments "all valid" |

A tool's own error, as each SDK wraps it, never matches these texts. Only a successful result that happened to begin with a refusal text would be miscounted, which is contrived. "All valid" appears only when every call's result reached the model.

The first wording ended "and a final answer" or "and no final answer". That read oddly on a listing that ends on a deliberate one-step run, such as `03-tool-loop.ts`, so the sentence now says what the last reply was: "ending in an answer" or "ending on a tool call".

Known limit: a loop that ends on a tool call still shows the model's last answer from an earlier loop. The sentence explains why: it says the loop ended on a tool call.

Evidence: `apps/manual/test/loop-validity.test.ts` holds 21 tests: one for each harness's refusal texts, produced through the SDK's own path offline, plus tests of `loopWatch()` and `renderRun()`. The manual's Vitest run passes 1,213 tests in 57 files, the node script tests pass 184, and the scenario script `playground-local-model-check.mjs` passes 13 of 13.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
