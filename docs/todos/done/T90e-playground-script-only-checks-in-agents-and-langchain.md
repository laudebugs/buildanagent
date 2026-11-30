# T90e: Mark the script-only checks in the OpenAI Agents and LangChain examples

| Field | Value |
| --- | --- |
| ID | `T90e` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](../done/T90a-playground-script-only-check-mark.md), [T81e](../done/T81e-playground-local-model-for-agents-and-langchain.md) |
| Size | M |

## Goal

T81e gives the OpenAI Agents and LangChain listings a local model, and their checks then mix the same two kinds of claim as our SDK's. Both harnesses' stand-ins already take the `check()` that skips marked checks in a local run, from `local-frame.ts`, since T81e. This todo tests that skip in each harness, then judges every check in `verify/openai-agents-sdk/examples/` (76 check calls in 14 example files) and `verify/langchain/examples/` (62 in 12), not counting `lib/`. It marks or rewrites the checks that depend on the script, using [T90a](../done/T90a-playground-script-only-check-mark.md)'s mark as it stands.

## Context

- [T90a](../done/T90a-playground-script-only-check-mark.md): the marking form it chose, its rule for what counts as script-only, and the skip branch in `local-frame.ts`.
- [T81e](../done/T81e-playground-local-model-for-agents-and-langchain.md): how each harness's stand-in hands the example a local model.
- `apps/manual/src/playground/shims/openai-agents-check.ts` and `langchain-check.ts`: both already re-export `local-frame.ts`'s `check()`, which sees the frame's model and skips a marked check in a local run, since T81e.
- [`verify/openai-agents-sdk/examples/`](../../../verify/openai-agents-sdk/examples/) and [`verify/langchain/examples/`](../../../verify/langchain/examples/), with their transcripts.
- [X16](../done/X16-live-run-flow-differences.md): LangChain's capstone, `10-triage-agent.ts`, already checks what holds on any model.

## Scope

**In scope**

- A test that a marked check skips in a local run of each harness's stand-in, which already re-export `local-frame.ts`'s `check()`.
- Every check in the two harnesses' examples judged, and marked or rewritten where it depends on the script.
- Transcripts re-recorded where a check changed, and the chapter notes on changed checks.

**Out of scope** (and which todo covers it)

- The mark and its rendering: T90a. The loop sentence: T90b.
- Our SDK and the AI SDK: T90c and T90d.
- Google ADK: T83.
- Changing example code outside a check: listed here, fixed in a later todo if the owner wants one.

## Tasks

- [x] Add a test that a marked check skips in a local run of each harness's stand-in, which already use `local-frame.ts`'s `check()`.
- [x] Judge every check and keep a table of the decisions in the pull request: marked, rewritten to hold on any model, or left.
- [x] Mark or rewrite each script-only check, re-record the changed transcripts, and update the chapter notes on changed checks, with their fact-check rows.
- [x] List any listing whose code outside a check depends on the script, so that a local run stops early, and any whose checks are all marked. Say for each whether its chapter needs a sentence about it.
- [x] Run one listing from each harness on Qwen3 1.7B by hand, five times each, and record what the reader sees.

## Acceptance criteria

- [x] `pnpm test` passes in `verify/openai-agents-sdk` and `verify/langchain`, with every check still judged in Node.
- [x] A transcript changes only in its checks' messages and line numbers.
- [x] In the hand-runs, every marked check reads "Script only", and every unmarked check holds or is explained in the pull request.
- [x] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

The examples' own runs in `pnpm test`, and the stand-ins' skip test.

## Docs to update

The book plan's todo table, and the chapter notes on any changed check.

## Risks and open questions

- T90c and T90d may be open at the same time. All three edit the book plan's todo table and may edit the testing chapter, so expect merge conflicts there.

## Outcome

**The OpenAI Agents SDK's 14 examples held 76 checks and LangChain's 12 held 62. Of the 138, we marked 22 as script-only, rewrote 41 to hold on any model and left 75.** The rule is T90a's: a check is script-only when it asserts the scripted model's exact exchange, and a marked check is judged in Node like any other. Each rewrite that replaced an exact value keeps the exact check beside it, marked, which adds 28 marked checks. The code now holds 166 checks, 50 of them marked: 87 in OpenAI Agents' examples (28 marked) and 79 in LangChain's (22 marked). The counts skip comment lines. The pull request carries the table of all 138 decisions.

| Harness | Judged | Marked | Rewritten | Left | Checks now | Marked now |
| --- | --- | --- | --- | --- | --- | --- |
| OpenAI Agents | 76 | 17 | 17 | 42 | 87 | 28 |
| LangChain | 62 | 5 | 24 | 33 | 79 | 22 |

**Both stand-ins skip a marked check, and a test now says so.** Both already took `check()` from `local-frame.ts` since T81e, so no stand-in changed. `agents-langchain-local.test.ts` bundles each harness's `lib/check.ts` as the playground does, with the stand-in in its place, and runs one failing marked check and one failing unmarked check against a frame that offers a model. The marked one reports as skipped and prints `ok - … # SKIP script only`; the unmarked one reports failing without throwing. The test's runner now records `skipped` too, and the two listing tests expect the new messages.

**Marks went to checks that read the script's replies or the model's own choices.** Four kinds:

- **Replies only the script sends.** `04`'s output guardrail trips on the word "password", `07`'s output that fails the schema, every exact answer text kept beside a rewrite, and `12`'s check that the subagent read both sources.
- **Computer calls.** All 13 checks of `13-computer-use-approval.ts` in its pause and rejection parts, because a chat-completions model cannot emit a `computer_call`.
- **Loops and counts that follow the script.** LangChain's `06-recursion-limit.ts` (all four checks, since only the script calls `ping` until the limit), `11`'s sequence of tool runs and the exact hook order, node list and four-message state kept beside `07` and `08`'s rewrites.
- **Arguments the prompt never names.** `03`'s SQL query, `11`'s source, and `10-approval-tamper.ts`, whose edit replaces `"orderId":"A-1"` in the saved call and so needs the model to send that id in that form.

**Forty-one checks were rewritten to hold on any model.** Seventeen of OpenAI Agents' and 24 of LangChain's. Exact texts became "non-empty text", and exact values became comparisons with what the model itself sent or stored. Examples: `02`'s tool input now compares each call the tool received with the call the model sent plus the default, and its tool result with what the tool returned for that call. LangChain `11` now finds its record by namespace, not by the script's key, and compares recalled text with the stored fact, not with "Fridays". `03-handoff.ts` reads the offered handoffs from the first request, because the script's responder that captured them never runs in a local run. `08-max-turns.ts` stops reading `.state` of an error that may not exist. Five checks that held when the code never ran got a guard: `12-subagent-as-tool.ts`'s negative and three usage checks, and `07-middleware.ts`'s block. We left `01`'s `check(true, "assertComplete() passes…")` and `14-realtime-session.ts`'s 15 checks unmarked: no model reply reaches them, and none could break them.

**Code outside a check stops a local run in some listings.** We found these with a model that never calls a tool, run through the stand-in bridge. OpenAI Agents: `05-approval-resume.ts` and `10-approval-tamper.ts` read `first.interruptions[0]` from a run that did not pause, `07-structured-output.ts` and `09-triage-agent.ts` end in the SDK's own error when the reply is not the schema's JSON, and `13-computer-use-approval.ts` stops at its first model call ("Hosted tools are not supported with the ChatCompletions API"), so none of its 13 marks can read Script only. LangChain: `11-store-recall-expire.ts` reads `readerModel.calls[1]` and `[3]`. `12-subagent-as-tool.ts` read an undefined string inside a marked check's argument; we fixed that one, since it sat in the check. Fixing the rest is left to a later todo. One listing has every check marked, LangChain's `06-recursion-limit.ts`, so a local run shows only Script only for it. No chapter needs a sentence: the marks that fall inside a listed region come after the testing chapter, which explains the mark.

**Fifteen hand-runs on Qwen3 1.7B matched within each listing, and a fourth listing did not start.** We ran OpenAI Agents' `03-handoff.ts` and LangChain's `07-middleware.ts` and `12-thread-owner.ts` five times each, in headless Chrome, one model run at a time under `tool-calling-guard.mjs`, on a fresh profile and port. The guard never stopped a run, and free memory read 60% to 68% at the starts. The first run downloaded the 986 MB model in 61 seconds and the rest took 5 to 7 seconds. Every marked check read Script only and every unmarked check held.

| Listing | Summary every run | What the reader sees |
| --- | --- | --- |
| `03-handoff.ts` | 2 model calls, 1 tool call, ending in an answer. 3 checks held, 1 script only | The model handed off to the billing agent, so "lastAgent is the specialist" held. Only the specialist's exact text read Script only |
| `07-middleware.ts` | 2 model calls, 1 tool call, valid, ending in an answer. 3 checks held, 1 script only | The model called `restart_service`, so the guarded block check and the loose hook-order check held. Only the exact order read Script only |
| `12-thread-owner.ts` | 2 model calls, no tool calls, ending in an answer. 9 checks held, 2 script only | The server checks held. Ada's two exact replies read Script only |

Five runs of OpenAI Agents' `06-session.ts` stopped at the first model call with "the request is malformed", which the page's request validation raises (`host.ts`) before any check runs. We did not change that code, and it is left to a later todo.

**Checks.** `pnpm test` passes in `verify/openai-agents-sdk` (14 examples) and `verify/langchain` (12), with every check judged in Node. The 20 changed transcripts differ from `main` only in check messages, line numbers and the added check events. `packages/sdk/README.md`'s capstone table now reads 81 code lines for OpenAI Agents and 78 for LangChain, which `capstone.test.ts` checks. `playground-local-model-check.mjs` now asserts "4 checks held, 1 script only." for OpenAI Agents' `02-function-tool.ts` and "2 checks held, 2 script only." for LangChain's `08-streaming.ts`. The fact-check rows are T90e-1 to T90e-9.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
