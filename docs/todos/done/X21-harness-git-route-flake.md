# X21: Find why `harness`'s refused-push test sometimes loses its 403 under Bun

| Field | Value |
| --- | --- |
| ID | `X21` |
| Status | `done` |
| Plan | [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26) |
| Round / milestone | Round X (CI) |
| Depends on | [X14](../done/X14-harness-unresolved-bun-failures.md) |
| Size | M (a few hours) |

## Goal

[X14](../done/X14-harness-unresolved-bun-failures.md) found one flaky `harness` test, H3, and left its cause as a guess. This todo isolates the mechanism and decides which side should change: Bun, the test, or the proxy's close handling. Afterwards the test passes in every run under Bun and Node, or §3h records why it can't.

## Context

- [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), H3: the test, the runs that failed and the guessed cause.
- `packages/harness/test/credentials/git-route.test.ts` ("a refused push closes its connection instead of reading the rest of its body"): it sends a 256 MiB body, the proxy answers 403 and closes after reading a few kilobytes, and the test asserts that the client received `HTTP/1.1 403`.
- [#525](https://github.com/laudebugs/buildanagent/pull/525): the last flake in `harness` was a real race in the code under test, so rule that out before blaming Bun.

## Scope

**In scope**

- Reproduce the failure on demand (X14 saw it in 2 of 6 parallel runs under Bun and 0 of 6 under Node), then capture the order of events on both sides of the connection.
- Name the cause, and fix whichever side is wrong.
- If the proxy's close handling is at fault, check whether it also affects Node under load.

**Out of scope**

- Other Bun gaps in `harness` (X14 explained them).
- Reporting a Bun bug upstream. The owner decides that, and an agent only drafts the report.

## Tasks

- [ ] Run the test alone, in parallel copies and under CPU load, under both runtimes, and record the failure rate of each. Left open: only the parallel-copies rate was measured (12 or 20 copies at once on 8 cores), because the busy-loop generator failed to start.
- [x] Log when the client sees the 403 and when it sees the reset, and when the proxy writes and closes.
- [x] Write down the cause with the evidence, then fix it or record why it stays.
- [x] Update CI plan §3h's H3 entry and the harness row of the counts table.

## Acceptance criteria

- [x] The mechanism is documented from measurements.
- [x] The test passes 20 of 20 parallel runs under Bun. After the fix, 160 of 160 runs passed under Bun and 160 of 160 under Node, with 12 or 20 copies at once.
- [x] Under Node the test still passes.
- [x] `pnpm check`, `pnpm typecheck` and `pnpm check:links` pass.

## Tests

The test named in Context is the evidence, but it depends on timing, so a deterministic regression test was added: "a refused push's answer survives a client that sends its whole body before it reads". The client holds its reads until its 8 MiB are sent, so a proxy that closes with the body unread resets the connection and the 403 is lost. It fails on the old `refuseAndClose` in 8 of 8 runs under Node and 8 of 8 under Bun, and passes on the new code.

## Docs to update

- [CI plan §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), H3 and the todo table.

## Risks and open questions

- The cause may depend on load, so a quiet machine may never reproduce it.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check` and `pnpm typecheck` pass locally, and the harness suite under Node shows only its 5 known macOS failures (`extensions/skills`, `mcp/stdio`, `sandbox/none`, `sandbox/spawn-env`, `server/stdio`); pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message (round one, high: 4 confirmed, all fixed; round two, low: 0 confirmed)
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
