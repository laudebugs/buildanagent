# T90a: Add a script-only mark for checks, and show marked checks as skipped in a local run

| Field | Value |
| --- | --- |
| ID | `T90a` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81d](../done/T81d-playground-local-model-for-more-sdks.md) |
| Size | M |

## Goal

A reader who runs a listing on the playground's default model, Qwen3 1.7B, sees a column of "Not held" checks even when the model did the job. T81a measured the gap: Qwen3 1.7B finished the agent loop in 94 of 95 runs, but only 30 of those 94 held every check the listing makes ([`results.jsonl`](../../research/book/tool-calling-spike-run/results.jsonl), manual bridge). The checks mix two kinds of claim. Some hold on any model, such as "the model is offered the tool by name" in `05-order-status-tool.ts`. Others hold only because the script forces them, such as "the failed call comes back to the model as an error result" in the same file, whose script sends a bad argument on purpose. This todo adds a mark for the second kind and shows a marked check as "Script only" in a local run, with one line on the loop above the checks. It proves both on `05-order-status-tool.ts`; [T90b](T90b-playground-script-only-checks-in-our-sdk.md), [T90c](T90c-playground-script-only-checks-in-the-ai-sdk.md) and [T90d](T90d-playground-script-only-checks-in-agents-and-langchain.md) then mark the other examples. The owner chose this approach on 2026-11-29 from three a review proposed, with the loop line borrowed from the second.

## Context

- [`apps/manual/src/playground/shims/local-frame.ts`](../../../apps/manual/src/playground/shims/local-frame.ts): the `check()` that reports without throwing in a local run. Our SDK's and the AI SDK's stand-ins re-export it; the OpenAI Agents and LangChain stand-ins re-export `frame-check.ts`'s, which always throws.
- [`apps/manual/public/playground/frame.js`](../../../apps/manual/public/playground/frame.js): `__manualPlayground.check(ok, message)` posts `{ type: "check", ok, message }` to the page, and [`host.ts`](../../../apps/manual/src/playground/host.ts) rebuilds `PlaygroundCheck` from those two fields. The kind has to travel the same way.
- [`apps/manual/src/scripts/playground-dom.ts`](../../../apps/manual/src/scripts/playground-dom.ts): `renderRun()` labels each check "Held", "Failed" or "Not held", and `renderModel()` adds the note "The checks below were written for the scripted model's exact replies".
- [`apps/manual/src/playground/local-model/failures.ts`](../../../apps/manual/src/playground/local-model/failures.ts): `loopWatch()`, which `host.ts` calls on every model call. It already counts calls and tool calls and keeps the last answer, but its `LoopSummary` drops the tool-call count.
- [`apps/manual/test/playground.test.ts`](../../../apps/manual/test/playground.test.ts): `COPIES` checks that `frame-check.ts`'s `check()` matches each harness's `lib/check.ts`.
- [`packages/sdk/examples/lib/check.ts`](../../../packages/sdk/examples/lib/check.ts) and [`verify/vercel-ai-sdk/examples/lib/check.ts`](../../../verify/vercel-ai-sdk/examples/lib/check.ts): the Node `check()`. Its `check` region is a listing in [the testing chapter](../../../apps/manual/src/content/chapters/testing-offline-and-a-first-agent.md) (`#check-helper-ours`, `#check-helper`).
- [`scripts/transcripts/events.ts`](../../../scripts/transcripts/events.ts): the Node transcript recorder reads checks from the `ok - ` lines, so the line a check prints in Node must stay the same.
- [X16](../done/X16-live-run-flow-differences.md): it rewrote two capstones' order- and count-dependent checks so they hold on any model, the same move at a smaller scale.
- [`apps/manual/spikes/tool-calling/classify.ts`](../../../apps/manual/spikes/tool-calling/classify.ts): T81a's rule for a finished loop, and `INVALID_INPUT`, which reads our SDK's error text for a call with bad arguments.

## Scope

**In scope**

- A mark for a script-only check in the four harnesses' `lib/check.ts` and in `frame-check.ts` and `local-frame.ts`, so T90b to T90d need no further mechanism. The two candidate forms are a sibling function, `checkScript(cond, msg)`, and an option, `check(cond, msg, { script: true })`.
- In Node, in the live run and in a playground run on the scripted model, a marked check behaves exactly like `check()`: it prints `ok - <msg>` and throws when it fails.
- In a local run, a marked check is not judged. It prints `ok - <msg> # SKIP script only`, TAP's skip form, and is reported to the page as skipped.
- `frame.js` and `host.ts` carry the kind, `PlaygroundCheck` holds it, and `renderRun()` shows a fourth label, "Script only", in muted text beside "Held", "Failed" and "Not held".
- One line above the checks in a local run, such as "Qwen3 1.7B made 3 model calls and 2 tool calls, and gave a final answer". It comes from `loopWatch()`, which sees every harness's calls, with the tool-call count added to `LoopSummary` and `ModelReport`.
- `renderModel()`'s note reworded to match.
- `05-order-status-tool.ts`'s checks marked, with the testing chapter's text on `check()` and any note on a changed `05` check.

**Out of scope** (and which todo covers it)

- Marking the other examples: T90b (our SDK), T90c (the AI SDK) and T90d (OpenAI Agents and LangChain).
- Google ADK: T83 builds its playground, and its examples take the mark there.
- Treating marked checks differently in the live run: a later todo, if the owner wants one. Here a marked check is judged there as in Node.
- Counting held checks in the T81a or T81f verdicts: the rule stays as the owner confirmed it.

## Tasks

- [ ] Pick the marking form and record the choice and the reason in this file's Outcome. Weigh how the `check` region reads in the book, since the testing chapter shows it.
- [ ] Add the mark to the four `lib/check.ts` files, `frame-check.ts` and `local-frame.ts`, and update `COPIES` in `test/playground.test.ts` to compare the new code.
- [ ] Carry the kind from `frame.js` through `host.ts` to `PlaygroundCheck`, and render "Script only" in `renderRun()`.
- [ ] Add the tool-call count to `LoopSummary` and `ModelReport`, and render the loop line.
- [ ] Decide whether the loop line can also say that every call was valid, as T81a's rule asks. For our SDK, a later request's tool result that matches `INVALID_INPUT` marks a bad call. Record which harnesses give such a signal, and leave validity out of the line for any that don't.
- [ ] Mark `05-order-status-tool.ts`'s script-only checks, rewriting any that can hold on any model without losing the lesson, and re-record its transcript if a message changed.
- [ ] Update the testing chapter's text on `check()` and any note on a changed `05` check, with fact-check rows in the chapter's log.
- [ ] Run `05-order-status-tool.ts` on Qwen3 1.7B by hand five times, and record what the reader sees.

## Acceptance criteria

- [ ] `pnpm test` passes in all four harnesses, with every check, marked ones included, still judged in Node.
- [ ] A transcript changes only where a check's message changed.
- [ ] In the five hand-runs of `05-order-status-tool.ts`, every marked check reads "Script only", and every unmarked check holds or is explained in the pull request.
- [ ] On the scripted model, the playground shows every check of `05-order-status-tool.ts` as "Held", as today.
- [ ] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

- Vitest in `apps/manual/test/`: a marked check on the scripted model throws on failure; in a local run it prints the skip line and reports skipped without judging its condition; `renderRun()` shows the four labels; `loopWatch()` counts tool calls from recorded bridge replies.
- `check:playground-local-model`: `05-order-status-tool.ts` against the stub engine shows at least one "Script only" check.
- The examples' own runs in `pnpm test`.

## Docs to update

- The book plan's BK25 todo paragraph and its todo table.
- `apps/manual/README.md`, on what a local run shows.
- The testing chapter and its fact-check log.

## Risks and open questions

- The mark changes a listing the book shows, so the testing chapter must explain it where `check()` first appears.
- A check left unmarked may still fail on a weak model now and then. The label then reads "Not held", which is correct.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
