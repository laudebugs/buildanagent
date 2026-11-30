# X21: Find why `harness`'s refused-push test sometimes loses its 403 under Bun

| Field | Value |
| --- | --- |
| ID | `X21` |
| Status | `ready` |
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

- [ ] Run the test alone, in parallel copies and under CPU load, under both runtimes, and record the failure rate of each.
- [ ] Log when the client sees the 403 and when it sees the reset, and when the proxy writes and closes.
- [ ] Write down the cause with the evidence, then fix it or record why it stays.
- [ ] Update CI plan §3h's H3 entry and the harness row of the counts table.

## Acceptance criteria

- [ ] The mechanism is documented from measurements, not a guess.
- [ ] The test passes 20 of 20 parallel runs under Bun, or §3h records the cause and why it stays.
- [ ] Under Node the test still passes.
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm check:links` pass.

## Tests

The test above is the evidence. Add a regression test only if the cause is in code under `packages/harness/src`.

## Docs to update

- [CI plan §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), H3 and the todo table.

## Risks and open questions

- **Who decides.** The owner decides whether to report the cause to Bun.
- The cause may depend on load, so a quiet machine may never reproduce it.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
