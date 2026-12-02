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

T90e found seven OpenAI Agents and LangChain listings whose code outside a check stops a local run when the model does not do what the script does. The page then says "Its code expects the scripted model's exact replies", and every check after the stop goes unjudged. This todo puts a guard on each read that can throw, so the listing runs to its end on any model and a check says what went wrong.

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

- [x] The scripted run is unchanged: the transcripts differ only in check lines, one check message and no added or dropped check.
- [x] Through the stand-in bridge with a model that never calls a tool, each changed listing ends with no error.
- [x] `pnpm test` passes in both harnesses; `check:book`, `capstone.test.ts` and the manual's tests pass.

## Tests

The examples' own runs in `pnpm test`, and a throwaway stand-in run of each listing over two bridges: the recorded Qwen3 tool loop, and a model whose every reply is an answer.

## Docs to update

The book plan's result paragraph and todo table, `packages/sdk/README.md`'s capstone table, and row 1 of `apps/manual/fact-checks/tools.md`.

## Risks and open questions

T92a and T92b edit the same plan paragraph and table, so expect merge conflicts there.

## Outcome

OUTCOME

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
