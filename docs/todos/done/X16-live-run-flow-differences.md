# X16: Fix the live runs' flow differences and stop a refused key from reading as a changed flow

| Field | Value |
| --- | --- |
| ID | `X16` |
| Status | `done` |
| Plan | [Book plan §5, BK18](../../plans/build-book.md#bk18-an-occasional-live-run-compares-real-flows-with-the-mock-transcripts-accepted) and [CI plan §4](../../plans/ci.md#4-todos) |
| Round / milestone | Round X (CI) |
| Depends on | [T64](../done/T64-live-run-triage-prompts.md), [T65](../done/T65-live-run-our-packages.md) |
| Size | M (a few hours) |

## Goal

Four of the owner's live runs opened issues for flow differences that have three causes, and none of them is a wrong mock. This todo fixes all three in the repository, so the next run reports only what changed in a flow.

- **The comparison read the order of tool calls.** A model that made two independent calls in another order, or both in one answer, showed as a changed flow (#299, #313, #358, #512).
- **Two capstones asserted an order or a count that only the script fixes.** Our SDK's capstone counted exactly three model calls, and LangChain's asserted that the lookup had run before the pause (#358, #512).
- **The run of 2026-11-29 (#512) failed on its first OpenAI call because OpenAI refused the key as expired** (`expired_secret_key`; the status is probably 401, fact-check row X16-2). The guard charged each refused call its worst-case projection, about $0.0095, and the comparison then read an earlier run's transcript as this run's.

## Context

- Issues #299, #313, #358 and #512, and the logs of their runs (45032548745, 45044490938, 45077519521 and 46290511548), read with `gh run view --log`.
- [`scripts/ci/live-diff.mjs`](../../../scripts/ci/live-diff.mjs): how a flow is compared.
- [`scripts/live/run.mjs`](../../../scripts/live/run.mjs), [`live.ts`](../../../scripts/live/live.ts), [`budget.ts`](../../../scripts/live/budget.ts) and [`proxy.mjs`](../../../scripts/live/proxy.mjs): the run, the cost guard and the transcripts.
- [`.github/workflows/live-run.yml`](../../../.github/workflows/live-run.yml), read only: its report job checks out the committed live transcripts, which leaves main's copy of a transcript the run deleted in the working tree.
- The capstones [`packages/sdk/examples/13-triage-agent.ts`](../../../packages/sdk/examples/13-triage-agent.ts) and [`verify/langchain/examples/10-triage-agent.ts`](../../../verify/langchain/examples/10-triage-agent.ts), and Chapter 6, which notes our capstone's count check.

## Scope

**In scope**

- `live-diff.mjs` compares a run's tool calls as a counted set, and compares no file for an example the run wrote no transcript of
- A provider's 401 or 403 stops its job at no cost, names the status in the report, and leaves the earlier transcript in place
- Our SDK's and LangChain's capstones check what holds on any model, and their mock transcripts are recorded again
- Chapter 6's note and sentence on our capstone's count check

**Out of scope** (and which todo covers it)

- Replacing the expired OpenAI key and starting the next live run: the owner's
- `live-run.yml`: agents don't edit workflows, and no change there is needed
- Issue #423's adapter runs, which need the owner's cloud accounts

## Tasks

- [x] Read each issue and its run's log; separate the refused key from the flow differences
- [x] Compare tool calls as a counted set in `live-diff.mjs`, with tests that fail before the change
- [x] Skip the stale transcript when the report records none, and lead the Markdown with a stopped run
- [x] Record a 401 or 403 at no cost, stop the job and restore the earlier transcript, with a test for every listed example
- [x] Rewrite the two capstones' order- and count-dependent checks and record their transcripts again
- [x] Update Chapter 6, its fact-check log, BK18 and the CI plan's table

## Acceptance criteria

- [x] `node --test scripts/ci/live-run.test.mjs` passes, and its new tests fail against the old code
- [x] `pnpm test` passes in `packages/sdk` and `verify/langchain`, and the transcripts match the examples
- [x] `pnpm check`, `pnpm typecheck`, `pnpm check:links` and `pnpm --filter @buildanagent/manual check:book` pass

## Tests

`scripts/ci/live-run.test.mjs` adds four tests: the counted-set comparison, the stale transcript with a stopped run, the guard's handling of 401, 403 and other statuses, and a 401 stub that every listed example runs against. The capstones' own checks run offline in `pnpm test`.

## Docs to update

BK18 in the book plan, the CI plan's todo table, Chapter 6 and its fact-check log.

## Risks and open questions

Only the owner's next live run can confirm the changes against real models. The guard now records a call refused with 401 or 403 at no cost. That rests on our reading that a provider authenticates a request before it reads the prompt, so it bills nothing for one it refuses; the provider's spend limit stays the hard ceiling either way.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
