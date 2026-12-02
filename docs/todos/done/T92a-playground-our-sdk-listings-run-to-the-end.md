# T92a: Let our SDK's listings run to the end on any local model

| Field | Value |
| --- | --- |
| ID | `T92a` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-12-01 |
| Depends on | [T90c](../done/T90c-playground-script-only-checks-in-our-sdk.md) |
| Size | S |

## Goal

T90c marked the checks in our SDK's examples that only the scripted model can pass, and listed five listings whose code outside a check still needs the scripted exchange. On a local model that never calls a tool, those listings stopped early with a TypeError or the example's own error, or would have waited forever, and the page then said "Its code expects the scripted model's exact replies". This todo replaces each such read with a guard that records a check and carries on, so the run reaches its end and its checks say what went wrong.

## Context

- [T90c](../done/T90c-playground-script-only-checks-in-our-sdk.md), "Code outside a check": the five listings and the line of each read.
- [`apps/manual/src/playground/shims/sdk-check.ts`](../../../apps/manual/src/playground/shims/sdk-check.ts): in a local run, `scripted()` ignores its script and calls the frame's model.
- [`apps/manual/src/playground/shims/local-frame.ts`](../../../apps/manual/src/playground/shims/local-frame.ts): there, `check()` records a failed check and goes on, so TypeScript's `asserts` narrowing after a check does not hold at run time.

## Scope

**In scope**

- `12-budget.ts`, `12-approval-tamper.ts`, `11-approval-resume.ts`, `13-triage-agent.ts` and `11-charge-crash-resume.ts`, and two more that a model which never calls a tool stopped: `09-stop-triage-output.ts` and `12-subagent-as-tool.ts`.
- Their transcripts, and the chapter count of marked checks with its fact-check rows.

**Out of scope**

- The other harnesses' listings: T92b and T92c.
- Reads that throw only on other model behaviour, such as a tool error result that is not JSON (see Outcome).

## Tasks

- [x] Run every numbered example of our SDK through the playground's bundle and the manual bridge with a stand-in model that only ever answers in text, and list the runs that stop.
- [x] Replace each read that stopped a run with a guard; skip a block that cannot go on (nothing to resume) behind a check that says why.
- [x] Re-record the transcripts and fix the counts and fact-check rows the change moved.
- [x] Hand-run the changed listings on Qwen3 1.7B in the built book.

## Acceptance criteria

- [x] Every numbered example of our SDK runs to its end with the stand-in model.
- [x] The scripted transcripts change only in line numbers, one check message and one added check.
- [x] `pnpm test` in `packages/sdk` and `apps/manual`, `check:book` and the fact-check log check pass.

## Tests

The examples' own runs in `packages/sdk`'s `pnpm test`; the stand-in run is a throwaway test, not committed.

## Docs to update

The book plan's todo table and result paragraph; the testing chapter's count of marked checks.

## Risks and open questions

A model that pauses but asks for a different order still runs the tamper block, whose checks then fail as Not held, as they should.

## Outcome

**Seven of our SDK's 28 numbered examples stopped early on a model that never calls a tool, and all 28 now run to the end.** We bundled each example as the playground's build does and ran it through the manual bridge against a stand-in model that answers every request in text. Before the change, five stopped with an error: `12-approval-tamper.ts`, `11-approval-resume.ts`, `12-budget.ts`, `09-stop-triage-output.ts` and `12-subagent-as-tool.ts`. A sixth, `11-charge-crash-resume.ts`, waited until the test's 20-second timeout. The seventh, `13-triage-agent.ts`, finished but resumed a run that had never paused. T90c had not listed `09-stop-triage-output.ts` and `12-subagent-as-tool.ts`; both called `includes()` on `JSON.stringify(undefined)`.

**Each read now has a guard that records a check and goes on, or skips a block behind a check that says why.**

- `12-approval-tamper.ts`: `pause()` returns the request only from a paused run. The edit block runs only when the check "the pause has a request, which every edit below needs" holds, and the unedited control resumes only a paused run.
- `11-approval-resume.ts`: the request comes only from a paused run, and `decide()` returns before the resume when there is none, right after the check that names the missing request.
- `13-triage-agent.ts`: a run that did not pause is not resumed, so its four later checks read the first run and fail as Not held.
- `12-budget.ts`: the line that threw `expected a budget stop` became the marked check "the run stops on the budget", and the numbers of a budget stop are read only after one.
- `11-charge-crash-resume.ts`: the wait for the dying store's `settle()` races the abandoned run, so a run that never charges ends the wait.
- `09-stop-triage-output.ts` and `12-subagent-as-tool.ts`: an undefined request reads as `null` or `[]`, so the checks fail as Not held.

**The stand-in run now ends every listing, and each listing's checks say what the model failed to do.**

| Listing | Held | Not held | Script only |
| --- | --- | --- | --- |
| `12-approval-tamper.ts` | 0 | 4 | 0 |
| `11-approval-resume.ts` | 1 | 5 | 2 |
| `13-triage-agent.ts` | 2 | 4 | 0 |
| `12-budget.ts` | 0 | 0 | 4 |
| `11-charge-crash-resume.ts` | 0 | 0 | 12 |
| `09-stop-triage-output.ts` | 1 | 1 | 6 |
| `12-subagent-as-tool.ts` | 2 | 1 | 6 |

The scripted transcripts changed only in line numbers, the tamper check's message and `12-budget.ts`'s added check, so 106 of our 189 checks now carry `{ script: true }`.

**Two hand-runs each on Qwen3 1.7B in the built book matched.** `12-approval-tamper.ts` read "12 checks held", `11-approval-resume.ts` "10 checks held, 2 script only", `13-triage-agent.ts` "5 checks held, 1 not held" (the typed record, as in T90c), `12-budget.ts` "0 checks held, 4 script only", `09-stop-triage-output.ts` "2 checks held, 6 script only" and `12-subagent-as-tool.ts` "3 checks held, 6 script only". On `12-budget.ts` the model's run never stopped on the budget, so before this change that listing ended with the example's own error. `11-charge-crash-resume.ts` imports `node:http`, so the playground never bundles it. The memory guard stopped four sets while other sessions' runs held memory, and each finished when rerun.

**Two reads remain that throw only on other model behaviour, and this todo leaves them.** `07-identity-tool.ts` parses its tool's result with `JSON.parse`, which throws if that result is an error message. `11-route-by-code.ts` throws when the model branch ends with any stop reason other than `done`. A model that never calls a tool trips neither.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
