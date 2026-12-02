# T92c: Run the OpenAI Agents and LangChain listings to their end on any model

| Field | Value |
| --- | --- |
| ID | `T92c` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-12-01 |
| Depends on | [T90e](../done/T90e-playground-script-only-checks-in-agents-and-langchain.md), [T91](../done/T91-playground-assistant-content-parts.md) |
| Size | S |

## Goal

T90e found seven OpenAI Agents and LangChain listings whose code outside a check stops a local run when the model does not do what the script does. The page then says "Its code expects the scripted model's exact replies", and every check after the stop goes unjudged. Each read that can throw now has a guard, so the listing runs to its end on any model and a check says what went wrong.

## Context

- [T90e](../done/T90e-playground-script-only-checks-in-agents-and-langchain.md), "Code outside a check": the seven listings, the lines that stop, and the marks that could then never read Script only.
- [T91](../done/T91-playground-assistant-content-parts.md): the fix to the page's request check that `06-session.ts` needed.
- `apps/manual/src/playground/shims/local-frame.ts`: in a local run a check reports without throwing, and a marked check is not judged.
- `@openai/agents-openai@0.22.0`, `dist/openaiChatCompletionsConverter.mjs`, `toolToOpenAI()`: the chat-completions model throws on any tool that is not a function tool.

## Scope

**In scope**

- `verify/openai-agents-sdk/examples/`: `05-approval-resume.ts`, `07-structured-output.ts`, `09-triage-agent.ts` and `10-approval-tamper.ts`.
- `verify/langchain/examples/11-store-recall-expire.ts`.
- Their transcripts, and every line number and code-line count those edits move.

**Out of scope**

- `13-computer-use-approval.ts`, left as it is (see Outcome).
- `06-session.ts`, which T91 fixed; this todo only re-runs it.
- Our SDK's and the AI SDK's listings: T92a and T92b.

## Tasks

- [x] Guard each read that can throw, and keep every check reachable.
- [x] Decide from the SDK's source whether `13-computer-use-approval.ts` can run to its end locally.
- [x] Re-record the changed transcripts and fix the line numbers and counts they move.
- [x] Run every changed listing, and `06-session.ts`, through the stand-in bridge and on Qwen3 1.7B in the page.

## Acceptance criteria

- [x] The scripted run is unchanged: the transcripts differ only in the line numbers of their events and in one check message.
- [x] On the no-tool stand-in and the bad-reply stand-in, each changed listing ends with no error.
- [x] `pnpm test` passes in both harnesses; `check:book`, `capstone.test.ts` and the manual's tests pass.

## Tests

The examples' own runs in `pnpm test`, and throwaway runs of each listing through the playground's bridge over three stand-in models: the no-tool stand-in, whose every reply is an answer; the replay stand-in, which replays Qwen3 1.7B's recorded tool loop; and the bad-reply stand-in, whose first reply calls a tool the agent lacks, sends bad arguments or makes a correct call.

## Docs to update

The book plan's result paragraph and todo table, `packages/sdk/README.md`'s capstone table, and row 1 of `apps/manual/fact-checks/tools.md`, checked and left unchanged.

## Risks and open questions

None.

## Outcome

**Five listings now run to their end on any model, and a check reports each step the model skipped.** Every read that threw now has a guard, and every check still runs, so the marks T90e listed as unreachable can read Script only. Every run in `05`, `07`, `09` and `10` ends in `.catch(onBadReply)`, a helper in the harness's `lib/check.ts` and its playground stand-in. The SDK throws `ModelBehaviorError` when a reply fails the schema, calls a tool the agent lacks or sends bad tool arguments; `onBadReply` turns only that error into `undefined` and rethrows any other. In a scripted run nothing changed: the transcripts of `05`, `07`, `09` and `10` differ only in the line numbers of their events and in one check message, and LangChain `11`'s did not change.

| Listing | What threw | The guard |
| --- | --- | --- |
| `05-approval-resume.ts` | `first.interruptions[0]` in both parts, from a run that did not pause | Each part keeps the pending call as `pending` and saves, restores and resumes only when it exists; the checks read the resumed run's final output as `answer` |
| `07-structured-output.ts` | the first `runner.run`, outside a `try`, on a reply that fails the schema | `onBadReply` gives `undefined`, so "finalOutput is the parsed, typed object" reads Not held |
| `09-triage-agent.ts` | the same schema error, then `first.interruptions[0]` | Both runs use `onBadReply`. The reject and resume run only when the model paused; otherwise the first run's result is the one checked. "lookup ran and the rejected escalation never did" now needs a pause |
| `10-approval-tamper.ts` | `state.getInterruptions()[0]` | The save, edit, approval and resume run only when the first run paused |
| LangChain `11-store-recall-expire.ts` | `readerModel.calls[1]` and `[3]` | Optional reads; the marked check that read `calls[3]` compares with `=== false`, so a missing call cannot pass it |

In `05`, part b's first check now needs the pause too, and its message says so: "the run pauses, and after reject() the tool never executes".

**`13-computer-use-approval.ts` stays as it is.** A local run must use the SDK's chat-completions model, because the page's fetch shim answers only `/chat/completions`. That model's `toolToOpenAI()` throws for any tool whose type is not `function`, before any request leaves, and the computer tool is a hosted tool. A guard would therefore turn one clear SDK error into a run whose only judged check fails for the same reason: every check of parts a and b is marked, and part c's check of the offered tools would read Not held. The error the page shows now names the cause; a guard would hide it behind a `try` around each of the file's four runs, two of them inside listed regions.

**The marks T90e listed are reachable, except `13`'s.** On the no-tool stand-in these marks read Script only: `05` lines 51 and 67, `07` lines 19 and 32, `09` line 88, `10` line 39, LangChain `11` lines 112, 117, 131, 132 and 154, and `06-session.ts` lines 26, 29 and 32. Line numbers are the checks' new ones.

**`06-session.ts` runs to its end since T91.** On the no-tool stand-in it now reads 3 checks held and 3 script only, with no error.

**Stand-in runs: every changed listing ends with no error.** On the no-tool stand-in the counts read:

| Listing | Held | Not held | Script only |
| --- | --- | --- | --- |
| `05-approval-resume.ts` | 1 | 5 | 2 |
| `07-structured-output.ts` | 1 | 1 | 2 |
| `09-triage-agent.ts` | 1 | 3 | 1 |
| `10-approval-tamper.ts` | 0 | 1 | 1 |
| LangChain `11-store-recall-expire.ts` | 4 | 7 | 8 |
| `06-session.ts` | 3 | 0 | 3 |

The bad-reply stand-in answers each listing's first call with a tool the agent lacks (`refund_order`), with bad arguments (`{ order: 5 }`), or with a correct `issue_refund` call. All twelve runs of `05`, `07`, `09` and `10` ended with no error; with the misnamed tool, `05` read 1 held, 5 not held and 2 script only, and `10` read 1 not held and 1 script only.

**Hand-runs on Qwen3 1.7B: 25 runs of five listings, and every one reached its end.** These runs came before the review moved every run onto `onBadReply`; Qwen3 never sent a bad reply in them, so the paths they took are unchanged. We ran each listing five times in headless Chrome against the built book, one model run at a time under `tool-calling-guard.mjs`, on a fresh profile and port. The memory guard stopped `09`'s first attempt after one run, when free memory fell to 22% while another session's run was loaded; we re-ran its five runs alone. `07-structured-output.ts` is on no page, so only the stand-in bridge ran it.

| Listing | Every run | What the reader sees |
| --- | --- | --- |
| `05-approval-resume.ts` | 4 model calls, 2 tool calls. 6 checks held, 2 script only | The model asked for the refund in both parts, so both resumes ran |
| `10-approval-tamper.ts` | 2 model calls, 1 tool call. 1 check held, 1 script only | The run paused before the refund |
| `09-triage-agent.ts` | 2 model calls, 1 tool call. 2 checks held, 2 not held, 1 script only | The model looked up the customer and answered with a typed record, `billing` and `medium`, without escalating. The two escalation checks read Not held; before this todo the run stopped there with a TypeError |
| LangChain `11-store-recall-expire.ts` | 6 model calls, 3 tool calls, all valid. Runs 2 and 4: 11 checks held, 8 script only. Runs 1, 3 and 5: 9 held, 2 not held, 8 script only | In runs 1, 3 and 5 the expired record stayed in the store after the second recall, so the two checks of its deletion read Not held |
| `06-session.ts` | 2 model calls, no tool calls. 3 checks held, 3 script only | The second request carried the first turn |

**Line numbers and counts.** The OpenAI capstone grew from 81 to 84 code lines, so `packages/sdk/README.md`'s capstone table now reads 84. Its lookup tool still sits on lines 15 and 16, which row 1 of the tools chapter's fact-check cites. No chapter sentence quotes a line of these files. Exercise 1 of the approvals chapter still matches `10-approval-tamper.ts`: inside the guard the listing reads `first.interruptions` and approves `state.getInterruptions()[0]`, the two expressions the exercise names.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
