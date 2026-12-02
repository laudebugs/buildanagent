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

T90c marked the checks in our SDK's examples that only the scripted model can pass, and listed five listings whose code outside a check still needs the scripted exchange. On a local model that never calls a tool, those listings stopped early with a TypeError or the example's own error, or would have waited forever, and the page then said "Its code expects the scripted model's exact replies". This todo replaces each such read with a guard that records a check and carries on. The run then reaches its end, and its checks say what went wrong.

## Context

- [T90c](../done/T90c-playground-script-only-checks-in-our-sdk.md), "Code outside a check": the five listings and the line of each read.
- [`apps/manual/src/playground/shims/sdk-check.ts`](../../../apps/manual/src/playground/shims/sdk-check.ts): in a local run, `scripted()` ignores its script and calls the frame's model.
- [`apps/manual/src/playground/shims/local-frame.ts`](../../../apps/manual/src/playground/shims/local-frame.ts): there, `check()` records a failed check and goes on, so TypeScript's `asserts` narrowing after a check does not hold at run time.

## Scope

**In scope**

- `12-budget.ts`, `12-approval-tamper.ts`, `11-approval-resume.ts`, `13-triage-agent.ts` and `11-charge-crash-resume.ts`, and two more that a model which never calls a tool stopped: `09-stop-triage-output.ts` and `12-subagent-as-tool.ts`.
- `07-identity-tool.ts`, which a call to a missing tool stopped (found in review).
- Their transcripts, and the chapter count of marked checks with its fact-check rows.

**Out of scope**

- The other harnesses' listings: T92b and T92c.
- `11-route-by-code.ts`'s throw on a cut-off answer (see Outcome).

## Tasks

- [x] Run every numbered example of our SDK through the playground's bundle and the manual bridge with a stand-in model that only ever answers in text, and list the runs that stop.
- [x] Replace each read that stopped a run with a guard; skip a block that cannot go on (nothing to resume) behind a check that says why.
- [x] Re-record the transcripts and fix the counts and fact-check rows the change moved.
- [x] Hand-run the changed listings on Qwen3 1.7B in the built book.

## Acceptance criteria

- [x] Every numbered example of our SDK runs to its end with the stand-in model.
- [x] The scripted transcripts change only in line numbers, one check message and two added checks.
- [x] `pnpm test` in `packages/sdk` and `apps/manual`, `check:book` and the fact-check log check pass.

## Tests

The examples' own runs in `packages/sdk`'s `pnpm test`; the stand-in run is a throwaway test, not committed.

## Docs to update

The book plan's todo table and result paragraph; the testing chapter's count of marked checks.

## Risks and open questions

A model that pauses but asks for a different order still runs the tamper block, whose checks then fail as Not held, as they should.

## Outcome

**Seven of our SDK's 28 numbered examples stopped early on a model that never calls a tool, and an eighth on a model that calls a tool the agent lacks; all 28 now run to the end.** We bundled each example as the playground's build does and ran it through the manual bridge against a stand-in model that answers every request in text. The eighth, `07-identity-tool.ts`, came from review and is in the list of guards below. Before the change, five stopped with an error: `12-approval-tamper.ts`, `11-approval-resume.ts`, `12-budget.ts`, `09-stop-triage-output.ts` and `12-subagent-as-tool.ts`. A sixth, `11-charge-crash-resume.ts`, waited until the test's 20-second timeout. The seventh, `13-triage-agent.ts`, finished but resumed a run that had never paused. T90c had not listed `09-stop-triage-output.ts` and `12-subagent-as-tool.ts`; both called `includes()` on `JSON.stringify(undefined)`.

**Each read has a guard that records a check and goes on, or skips a block behind a check that says why.**

- `12-approval-tamper.ts`: `pause()` returns the request only from a paused run. The edit block runs only when the check "the pause has a request, which every edit below needs" holds, and the unedited control resumes only a paused run.
- `11-approval-resume.ts`: the request comes only from a paused run. When there is none, `decide()` records the check "a run that did not pause has no request to answer, so the resume is skipped" and returns before the resume.
- `13-triage-agent.ts`: a run that did not pause is not resumed, so its four later checks read the first run and fail as Not held.
- `12-budget.ts`: the line that threw `expected a budget stop` became the marked check "the run stops on the budget", and the numbers of a budget stop are read only after one.
- `11-charge-crash-resume.ts`: the wait for the dying store's `settle()` races the abandoned run, so a run that never charges ends the wait.
- `07-identity-tool.ts`: review found that a call to a tool the agent lacks gives an error result that is not JSON, and `JSON.parse` threw. The parse now yields `undefined` for such a result, so the record check fails as Not held.
- `09-stop-triage-output.ts` and `12-subagent-as-tool.ts`: an undefined request reads as `null` or `[]`, so the checks fail as Not held.

**The stand-in run ends every listing, and each listing's checks say what the model failed to do.**

| Listing | Held | Not held | Script only |
| --- | --- | --- | --- |
| `12-approval-tamper.ts` | 0 | 4 | 0 |
| `11-approval-resume.ts` | 1 | 7 | 2 |
| `13-triage-agent.ts` | 2 | 4 | 0 |
| `12-budget.ts` | 0 | 0 | 4 |
| `11-charge-crash-resume.ts` | 0 | 0 | 12 |
| `09-stop-triage-output.ts` | 1 | 1 | 6 |
| `12-subagent-as-tool.ts` | 2 | 1 | 6 |

A second harness from review ran all 28 examples against four stand-ins: prose only, a call to `no_such_tool`, a call with wrong arguments and a call cut off mid-JSON. All 112 runs reached their end. The scripted transcripts changed only in line numbers, the tamper check's message and two added checks. One is marked, in `12-budget.ts`, and one unmarked, in `11-approval-resume.ts`, so 106 of our 190 checks now carry `{ script: true }`.

**Two hand-runs each on Qwen3 1.7B in the built book matched.** `12-approval-tamper.ts` read "12 checks held", `11-approval-resume.ts` "10 checks held, 2 script only", `13-triage-agent.ts` "5 checks held, 1 not held" (the typed record, as in T90c), `12-budget.ts` "0 checks held, 4 script only", `09-stop-triage-output.ts` "2 checks held, 6 script only" and `12-subagent-as-tool.ts` "3 checks held, 6 script only". On `12-budget.ts` the model's run never stopped on the budget, so before this change that listing ended with the example's own error. `11-charge-crash-resume.ts` imports `node:http`, so the playground never bundles it. The memory guard stopped four sets while other sessions' runs held memory, and each finished when rerun. After review's fixes, two more runs each read the same for `11-approval-resume.ts` and `12-budget.ts`, and `07-identity-tool.ts` read "8 checks held, 1 script only", as in T90c.

**One read remains that can throw, and this todo leaves it.** `11-route-by-code.ts` throws when its model branch ends with a stop reason other than `done`. That branch offers no tools, so only an answer cut off at the output-token limit can end it otherwise.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
