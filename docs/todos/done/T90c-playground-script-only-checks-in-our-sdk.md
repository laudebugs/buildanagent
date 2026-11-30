# T90c: Mark the script-only checks in our SDK's examples

| Field | Value |
| --- | --- |
| ID | `T90c` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](../done/T90a-playground-script-only-check-mark.md) |
| Size | L |

## Goal

[T90a](../done/T90a-playground-script-only-check-mark.md) adds a mark for a check that only the script can pass, shows a marked check as "Script only" in a local run, and marks `05-order-status-tool.ts`. `packages/sdk/examples/` holds 181 check calls in 28 example files, counting `05`'s and not counting `lib/`. T90a already judged `05`'s ten, marking seven, so this todo judges the other 171 and marks or rewrites those that depend on the script. A reader who runs any of our SDK's listings on a local model then sees "Not held" only where the model broke something any model should keep. This todo is size L because each check needs a judgement; a finer split, by chapter, would leave the harness half marked between pull requests.

## Context

- [T90a](../done/T90a-playground-script-only-check-mark.md): the marking form it chose and its rule for what counts as script-only.
- [`packages/sdk/examples/`](../../../packages/sdk/examples/) and their transcripts in `packages/sdk/results/transcripts/`.
- [X16](../done/X16-live-run-flow-differences.md): its rewrite of `13-triage-agent.ts`'s checks, which already hold on any model.
- [T81a's results](../../research/book/tool-calling-spike-run/results.jsonl): each run's held and failed checks for Qwen3 1.7B and 4B, which show where checks fail today.

## Scope

**In scope**

- Every check in `packages/sdk/examples/` judged, and marked or rewritten where it depends on the script.
- Transcripts re-recorded where a check changed, and the chapter notes on changed checks.

**Out of scope** (and which todo covers it)

- The mark and its rendering: T90a. The loop sentence: T90b.
- The other harnesses: T90d and T90e.
- Changing example code outside a check: listed here, fixed in a later todo if the owner wants one.

## Tasks

- [x] Use T81a's per-run results to find the checks that fail on Qwen3 1.7B first.
- [x] Judge every check and keep a table of the decisions in the pull request: marked, rewritten to hold on any model, or left.
- [x] Mark or rewrite each script-only check, re-record the changed transcripts, and update the chapter notes on changed checks, with their fact-check rows.
- [x] List any listing whose code outside a check depends on the script, so that a local run stops early, and any whose checks are all marked. Say for each whether its chapter needs a sentence about it.
- [x] Run three listings on Qwen3 1.7B by hand, five times each, and record what the reader sees.

## Acceptance criteria

- [x] `pnpm test` passes in `packages/sdk`, with every check still judged in Node.
- [x] A transcript changes only in its checks' messages and line numbers.
- [x] In the hand-runs, every marked check reads "Script only", and every unmarked check holds or is explained in the pull request.
- [x] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

The examples' own runs in `pnpm test`.

## Docs to update

The book plan's todo table, and the chapter notes on any changed check.

## Risks and open questions

- A listing whose checks are all marked, such as `04-scripted-model.ts` or `07-stop-step-cap.ts` in our SDK, shows only skipped checks in a local run, so T90b's loop sentence becomes its whole result.
- T90d can run beside this todo. Both edit the book plan's todo table and may edit the testing chapter, so expect merge conflicts there.

## Outcome

**Of the 171 checks outside `05-order-status-tool.ts`, 91 are marked, 15 rewritten and 65 left.** The 27 other numbered examples hold them; with `05`'s ten, 98 of 181 now carry `{ script: true }`. The rule is T90a's. A check is marked when it asserts the script's exact exchange: an exact reply, a step or call count that follows the script's flow, a call id such as `call-1`, or an argument the prompt does not name (the refund amount in `12-approval-gate.ts`, the order in `11-charge-crash-resume.ts`). A check is left when it holds on any model that makes the call the prompt asks for, such as the request's tools and system prompt, or a tool that never ran. The pull request's decision table lists every check with its reason.

**Fifteen checks were rewritten to hold on any model, and each still fails when its code never ran.** Four exact texts became "any non-empty text" (`01`, `03`, `11-prepare-step` and `11-route-by-code`). `02`'s pasted instruction now compares with the draft the writer returned. `03`'s tool input became "a valid input with a unit", its tool-result check stopped throwing when no tool ran, and `07-identity-tool`'s record and second lookup became text matches. `09-stop-triage-output`'s typed object holds for any category. `06-tool-failures`'s redacted run holds for any stop but an error. Four checks that held without the code running got a guard, as T90a's `length > 0` did: `11-prepare-step`'s second request, `12-subagent-as-tool`'s negative, `15-decision-gate`'s request list and `06-tool-failures`'s redacted text. The transcripts changed only in line numbers, because no message changed.

**Seven examples have only marked checks:** `04-scripted-model.ts`, `07-stop-step-cap.ts`, `10-steering.ts`, `11-charge-crash-resume.ts`, `11-scripted-turns.ts`, `12-budget.ts` and `17-plan-buffer.ts`. A local run of the first six shows only Script only, so T90b's loop sentence is its whole result. `11-charge-crash-resume.ts` imports `node:http`, so the playground cannot run it. Four chapters gained one sentence, where their listing shows the mark before the testing chapter explains it: Chapter 1 (`04`), stopping (`07-stop-step-cap.ts`), side effects (`11-charge-crash-resume.ts` and `12-approval-gate.ts`) and the gateway (`12-budget.ts`). The other chapters need none, because their marks sit outside the listed regions and the results panel's note explains them.

**Code outside a check still depends on the script in four listings, and a local run can stop early or hang.** `12-budget.ts` throws "expected a budget stop" unless the model's token counts trip the budget. `11-charge-crash-resume.ts` waits for the model to charge order 42 under a store that never settles, so a run would hang, were the playground able to run it. `11-approval-resume.ts` and `13-triage-agent.ts` read `pending` or `context` from a run that did not pause. None stopped early in the hand-runs of the last three, because Qwen3 1.7B made the call. Fixing them is left to a later todo.

**Hand-runs on Qwen3 1.7B matched across five runs each.** Headless Chrome with WebGPU ran the built book under the memory guard, one browser at a time, with the model cached. `03-tool-loop.ts` read "3 model calls, 2 tool calls, ending on a tool call. 5 checks held, 1 script only", `07-identity-tool.ts` read "8 checks held, 1 script only" and `07-stop-step-cap.ts` read "0 checks held, 5 script only", each time. Every marked check read Script only, and every unmarked check held. Two runs each of three more listings read "12 checks held" (`12-approval-tamper.ts`, all unmarked), "8 checks held, 4 script only" (`11-approval-resume.ts`) and "5 checks held, 1 not held" (`13-triage-agent.ts`), whose typed record did not hold: that is the model failing the example, so the check stays unmarked. Free memory read 52% to 67% at the start of each set, and the guard never stopped a run.

**Checks.** `pnpm test` in `packages/sdk` passes, except `docs-check.test.ts`, which fails on this Mac and on `main` for the reason T90a gave. The manual's Vitest tests pass, with the `COPIES` parity test among them, as do `check:book` and the fact-check log check.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
