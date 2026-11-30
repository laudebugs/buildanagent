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

**The OpenAI Agents SDK's 14 examples held 76 checks and LangChain's 12 held 62. Of the 138, we marked 31 as script-only, rewrote 34 to hold on any model and left 73.** The rule is T90a's: a check is script-only when it asserts the scripted model's exact exchange, and a marked check is judged in Node like any other. Each rewrite that replaced an exact value keeps the exact check beside it, marked, which adds 28 marked checks. The code now holds 166 checks, 59 of them marked: 87 in OpenAI Agents' examples (33 marked) and 79 in LangChain's (26 marked). The counts skip comment lines. A comment on pull request #553 carries the table of all 138 decisions and the 28 added checks.

| Harness | Judged | Marked | Rewritten | Left | Checks now | Marked now |
| --- | --- | --- | --- | --- | --- | --- |
| OpenAI Agents | 76 | 22 | 13 | 41 | 87 | 33 |
| LangChain | 62 | 9 | 21 | 32 | 79 | 26 |

**Both stand-ins skip a marked check, and a test now says so.** Both already took `check()` from `local-frame.ts` since T81e, so no stand-in changed. `agents-langchain-local.test.ts` bundles each harness's `lib/check.ts` as the playground does, with the stand-in in its place, and runs one failing marked check and one failing unmarked check against a frame that offers a model. The marked one reports as skipped and prints `ok - … # SKIP script only`; the unmarked one reports failing without throwing. The test's runner now records `skipped` too, and the two listing tests expect the new messages.

**Marks went to checks that read the script's replies or the model's own choices.** One rule decides between marked and left. A check is left when the prompt names the value or the only tool, so that any model that follows the prompt holds it: `02-function-tool.ts`'s Lisbon, `09-triage-agent.ts`'s lookup and `03-human-in-the-loop.ts`'s single execution. A check is marked when it needs the model to pick something the prompt never fixes, such as an SQL query, a source, or the spacing of a saved call's JSON, which `10-approval-tamper.ts`'s edit matches as text even though the prompt names A-1. Five kinds of check are marked:

- **Replies only the script sends.** `04`'s output guardrail trips on the word "password", `07`'s output that fails the schema, every exact answer text kept beside a rewrite, and `12`'s check that the subagent read both sources.
- **Calls only the script makes.** `08-max-turns.ts`'s two checks of the thrown error need the model to ask for a tool in its first turn, `12-subagent-as-tool.ts`'s two usage sums need the model to call the subagent and the engine to report usage, and LangChain `11`'s four checks that read `readerModel.calls[1]` or `[3]` shift when a model makes extra calls. `06-session.ts`'s loosened codeword check, which assumes the model repeats the word, is marked beside its exact twin.
- **Computer calls.** All 13 checks of `13-computer-use-approval.ts` in its pause and rejection parts, because a chat-completions model cannot emit a `computer_call`. One of them, "the Pay click has not reached the computer while the run is paused", would hold on any model, since the SDK gates the click. We left it marked: the listing never runs in a local run, and unmarked it would read Held with no pause behind it.
- **Loops and counts that follow the script.** LangChain's `06-recursion-limit.ts` (all four checks, since only the script calls `ping` until the limit), `11`'s sequence of tool runs and the exact hook order, node list and four-message state kept beside `07` and `08`'s rewrites.
- **Arguments the prompt never names.** `03`'s SQL query, `11`'s source, and `10-approval-tamper.ts`, whose edit replaces `"orderId":"A-1"` in the saved call and so needs the model to send that id in that form.

**Thirty-four checks were rewritten to hold on any model.** Thirteen of OpenAI Agents' and 21 of LangChain's. Exact texts became "non-empty text", and exact values became comparisons with what the model itself sent or stored. Examples: `02`'s tool input now compares each call the tool received with the call the model sent plus the default, and its tool result with what the tool returned for that call. LangChain `11` now finds its record by namespace, not by the script's key, and compares recalled text with the stored fact, not with "Fridays". `03-handoff.ts` reads the offered handoffs from the first request, because the script's responder that captured them never runs in a local run. `08-max-turns.ts` stops reading `.state` of an error that may not exist. Five checks that held when the code never ran got a guard: `12-subagent-as-tool.ts`'s negative and three usage checks, and `07-middleware.ts`'s block. LangChain `04` keeps only that `structuredResponse` exists, because the schema already guarantees its fields and checking them would restate it. We left `01`'s `check(true, "assertComplete() passes…")` and `14-realtime-session.ts`'s 15 checks unmarked: no model reply reaches them, and none could break them.

**Code outside a check stops a local run in seven listings.** We found six with a model that never calls a tool, run through the stand-in bridge, and the seventh, `06-session.ts`, in the real page. OpenAI Agents: `05-approval-resume.ts` (line 45, then line 58) and `10-approval-tamper.ts` (line 34) read `first.interruptions[0]` or `state.getInterruptions()[0]` from a run that did not pause; `09-triage-agent.ts` does the same at line 72. `07-structured-output.ts` and `09-triage-agent.ts` end in the SDK's error when the reply is not the schema's JSON; `07`'s first block calls `runner.run` at line 12 outside a `try`. `13-computer-use-approval.ts` stops at its first model call ("Hosted tools are not supported with the ChatCompletions API"). `06-session.ts` stops at its second run, below. LangChain: `11-store-recall-expire.ts` reads `readerModel.calls[1]` (line 108) and `[3]` (line 125). These marks can then never read Script only: `05` lines 50 and 65, `06` lines 26, 29 and 32 (and its three unmarked checks), `07` lines 17 and 30, `09` line 82, `10` line 37, LangChain `11` lines 112, 117, 131, 132 and 154, and all of `13`'s. `12-subagent-as-tool.ts`, an OpenAI Agents file, threw inside a marked check's argument; we fixed it with `?? []`. A later todo fixes these seven listings. One listing has every check marked, LangChain's `06-recursion-limit.ts`, so a local run shows only Script only for it. No chapter needs a sentence: the marks inside a listed region come after the testing chapter, which explains the mark.

**Twenty hand-runs on Qwen3 1.7B: fifteen read alike within each of three listings, and the five of a fourth stopped at their second run.** We ran OpenAI Agents' `03-handoff.ts` and LangChain's `07-middleware.ts` and `12-thread-owner.ts` five times each, in headless Chrome, one model run at a time under `tool-calling-guard.mjs`, on a fresh profile and port. The guard never stopped a run, and free memory read 60% to 68% at the starts. The first run downloaded the 986 MB model in 61 seconds and the rest took 5 to 7 seconds. Every marked check read Script only and every unmarked check held.

| Listing | Summary every run | What the reader sees |
| --- | --- | --- |
| `03-handoff.ts` | 2 model calls, 1 tool call, ending in an answer. 3 checks held, 1 script only | The model handed off to the billing agent, so "lastAgent is the specialist" held. Only the specialist's exact text read Script only |
| `07-middleware.ts` | 2 model calls, 1 tool call, valid, ending in an answer. 3 checks held, 1 script only | The model called `restart_service`, so the guarded block check and the loose hook-order check held. Only the exact order read Script only |
| `12-thread-owner.ts` | 2 model calls, no tool calls, ending in an answer. 9 checks held, 2 script only | The server checks held. Ada's two exact replies read Script only |

Five runs of OpenAI Agents' `06-session.ts` each made one model call and stopped at the second run with "the request is malformed". The second run's request replays the session's assistant message as `content: [{ type: "text", … }]`, and `isMessage` in `apps/manual/src/playground/local-model/protocol.ts` (its assistant branch, lines 66 to 70) accepts only a string or null, so `host.ts` answers with that error before any check runs. The same happens on `main`, so this pull request does not regress it; a follow-up todo should fix it.

**Four small edits sit outside a check.** `03-handoff.ts` lost its `offered` capture in the scripted responder and now reads `model.firstCall?.request.handoffs`. LangChain `02-tool-loop.ts` types `calls` as `{ city, unit }` and reads `model.calls[1]?.messages`. LangChain `11-store-recall-expire.ts` finds the written record with `store.search()`, as `written`. OpenAI Agents `06-session.ts` keeps the first run's result as `first`.

**Checks.** `pnpm test` passes in `verify/openai-agents-sdk` (14 examples) and `verify/langchain` (12), with every check judged in Node. The 20 changed transcripts differ from `main` only in check messages, line numbers and the added check events. `packages/sdk/README.md`'s capstone table now reads 81 code lines for OpenAI Agents and 78 for LangChain, which `capstone.test.ts` checks. `playground-local-model-check.mjs` now asserts "4 checks held, 1 script only." for OpenAI Agents' `02-function-tool.ts` and "2 checks held, 2 script only." for LangChain's `08-streaming.ts`. The fact-check rows are T90e-1 to T90e-13.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
