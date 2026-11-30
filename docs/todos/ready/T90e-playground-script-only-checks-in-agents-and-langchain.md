# T90e: Mark the script-only checks in the OpenAI Agents and LangChain examples

| Field | Value |
| --- | --- |
| ID | `T90e` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](../ongoing/T90a-playground-script-only-check-mark.md), [T81e](../done/T81e-playground-local-model-for-agents-and-langchain.md) |
| Size | M |

## Goal

T81e gives the OpenAI Agents and LangChain listings a local model, and their checks then mix the same two kinds of claim as our SDK's. This todo switches both harnesses' stand-ins to the `check()` that skips marked checks in a local run, then judges every check in `verify/openai-agents-sdk/examples/` (76 check calls in 14 example files) and `verify/langchain/examples/` (62 in 12), not counting `lib/`. It marks or rewrites the checks that depend on the script, using [T90a](../ongoing/T90a-playground-script-only-check-mark.md)'s mark as it stands.

## Context

- [T90a](../ongoing/T90a-playground-script-only-check-mark.md): the marking form it chose, its rule for what counts as script-only, and the skip branch in `local-frame.ts`.
- [T81e](../done/T81e-playground-local-model-for-agents-and-langchain.md): how each harness's stand-in hands the example a local model.
- `apps/manual/src/playground/shims/openai-agents-check.ts` and `langchain-check.ts`: both re-export `frame-check.ts`'s `check()`, which cannot see the frame's model and always throws, unless T81e has already switched them to `local-frame.ts`'s.
- [`verify/openai-agents-sdk/examples/`](../../../verify/openai-agents-sdk/examples/) and [`verify/langchain/examples/`](../../../verify/langchain/examples/), with their transcripts.
- [X16](../done/X16-live-run-flow-differences.md): LangChain's capstone, `10-triage-agent.ts`, already checks what holds on any model.

## Scope

**In scope**

- Both stand-ins re-export `local-frame.ts`'s `check()`, if T81e has not already done so.
- Every check in the two harnesses' examples judged, and marked or rewritten where it depends on the script.
- Transcripts re-recorded where a check changed, and the chapter notes on changed checks.

**Out of scope** (and which todo covers it)

- The mark and its rendering: T90a. The loop sentence: T90b.
- Our SDK and the AI SDK: T90c and T90d.
- Google ADK: T83.
- Changing example code outside a check: listed here, fixed in a later todo if the owner wants one.

## Tasks

- [ ] Switch both stand-ins to `local-frame.ts`'s `check()`, if T81e has not, with a test that a marked check skips in a local run of each harness.
- [ ] Judge every check and keep a table of the decisions in the pull request: marked, rewritten to hold on any model, or left.
- [ ] Mark or rewrite each script-only check, re-record the changed transcripts, and update the chapter notes on changed checks, with their fact-check rows.
- [ ] List any listing whose code outside a check depends on the script, so that a local run stops early, and any whose checks are all marked. Say for each whether its chapter needs a sentence about it.
- [ ] Run one listing from each harness on Qwen3 1.7B by hand, five times each, and record what the reader sees.

## Acceptance criteria

- [ ] `pnpm test` passes in `verify/openai-agents-sdk` and `verify/langchain`, with every check still judged in Node.
- [ ] A transcript changes only in its checks' messages and line numbers.
- [ ] In the hand-runs, every marked check reads "Script only", and every unmarked check holds or is explained in the pull request.
- [ ] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

The examples' own runs in `pnpm test`, and the stand-ins' skip test.

## Docs to update

The book plan's todo table, and the chapter notes on any changed check.

## Risks and open questions

- T90c and T90d may be open at the same time. All three edit the book plan's todo table and may edit the testing chapter, so expect merge conflicts there.
- If T81e has already pointed both stand-ins at `local-frame.ts`, the first task shrinks to its test.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
