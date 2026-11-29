# T90b: Mark the script-only checks in the OpenAI Agents and LangChain examples

| Field | Value |
| --- | --- |
| ID | `T90b` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](T90a-playground-checks-that-hold-on-any-model.md), [T81e](T81e-playground-local-model-for-agents-and-langchain.md) |
| Size | M |

## Goal

T90a marks the checks that only the script can pass in our SDK's and the AI SDK's examples, so a local run shows them as "Script only" instead of "Not held". T81e gives OpenAI Agents and LangChain listings a local model too, and their checks then mix the same two kinds of claim. This todo applies T90a's marking form, unchanged, to `verify/openai-agents-sdk/examples/` (76 check calls in 14 files) and `verify/langchain/examples/` (62 in 12), and wires it through their stand-ins.

## Context

- [T90a](T90a-playground-checks-that-hold-on-any-model.md): the marking form it chose, the rendering and its table of decisions, which this todo follows.
- [T81e](T81e-playground-local-model-for-agents-and-langchain.md): how each harness's stand-in hands the example a local model.
- [`verify/openai-agents-sdk/examples/lib/check.ts`](../../../verify/openai-agents-sdk/examples/lib/check.ts), [`verify/langchain/examples/lib/check.ts`](../../../verify/langchain/examples/lib/check.ts) and their stand-ins in `apps/manual/src/playground/shims/`.
- [X16](../done/X16-live-run-flow-differences.md): LangChain's capstone, `10-triage-agent.ts`, already checks what holds on any model.

## Scope

**In scope**

- T90a's marking form in both harnesses' `lib/check.ts` and stand-ins, with the parity test updated.
- Every check in the two harnesses' examples judged, and marked or rewritten where it depends on the script.
- Transcripts re-recorded where a check's message changed, and the chapter notes on changed checks.

**Out of scope** (and which todo covers it)

- The rendering and the loop line: T90a.
- Google ADK: T83.

## Tasks

- [ ] Add the marking form to both harnesses and their stand-ins.
- [ ] Judge every check in both harnesses' examples, and keep a table of the decisions in the pull request.
- [ ] Re-record changed transcripts and update the chapter notes, with their fact-check rows.
- [ ] Run one listing from each harness on Qwen3 1.7B by hand, and record what the reader sees.

## Acceptance criteria

- [ ] `pnpm test` passes in `verify/openai-agents-sdk` and `verify/langchain`, with every check still judged in Node.
- [ ] A transcript changes only where a check's message changed.
- [ ] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

The examples' own runs in `pnpm test`, and T90a's playground tests extended to one listing from each harness.

## Docs to update

The book plan's todo table, and the chapter notes on any changed check.

## Risks and open questions

None beyond T90a's.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
