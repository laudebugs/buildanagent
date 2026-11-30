# X22: Find the pending promise that keeps `live-run.test.mjs` from exiting under Node

| Field | Value |
| --- | --- |
| ID | `X22` |
| Status | `done` |
| Plan | [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26) |
| Round / milestone | Round X (CI) |
| Depends on | [X15](../done/X15-live-run-bun-failures.md) |
| Size | S (one sitting) |

## Goal

[X6](../done/X6-bun-runtime-compatibility.md) and [X15](../done/X15-live-run-bun-failures.md) both noted a Node-side bug in `scripts/ci/live-run.test.mjs`: "a promise left pending after the event loop resolves". The bug has nothing to do with Bun, and both todos left it out of scope. This todo finds the promise, fixes it, and confirms that the file exits on its own under Node.

## Context

- [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 9: the note about the Node-side hang.
- [X15](../done/X15-live-run-bun-failures.md): its outcome says what it left alone and why.
- `scripts/ci/live-run.test.mjs`: the test file.

## Scope

**In scope**

- Reproduce the hang with `node --test scripts/ci/live-run.test.mjs`, and find the promise, timer, socket or child process that is still pending when the last test ends.
- Fix it in the test or in the script it tests, whichever owns the leak.

**Out of scope**

- Bun's failures in this file ([X19](../ready/X19-live-run-bun-source-condition.md)).
- The 2 tests that need Linux's `unshare -rn`.

## Tasks

- [x] Run the file under Node and record whether the process exits, how long it takes and what keeps it alive. Use `process._getActiveHandles()` or `why-is-node-running`, run from the scratchpad and not added as a dependency.
- [x] Fix the leak and rerun until the process exits within a few seconds of the last test.
- [x] Update CI plan §3h gap 9 and the todo table.

## Acceptance criteria

- [x] `node --test scripts/ci/live-run.test.mjs` exits on its own, with the same pass and fail counts as before (52 passing, the 2 `unshare -rn` tests failing).
- [x] If the leak is in a script the workflow runs, a test covers it. Not applicable: the leak was in the test.
- [x] `pnpm check`, `pnpm typecheck` and `pnpm check:links` pass.

## Tests

The file itself is the evidence.

## Docs to update

- [CI plan §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 9 and the todo table.

## Risks and open questions

- The cause may sit in the live-run script and not in the test, in which case the workflow itself leaks a handle.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

The leak was a stub server, not a promise. The test "a proxied example's namespace reaches only its own loopback interface" starts a stub, then `loopbackNamespace()` throws where `unshare -rn` is unavailable (macOS), so `stub.close()` never ran and the stub's listening socket kept Node alive; `lsof` showed one `TCP localhost:… (LISTEN)` in the test process, and running that test alone reproduced the hang. A `try`/`finally` around the namespace call now closes the stub. The file exits about 20 seconds after it starts, with 52 passing and the same 2 `unshare -rn` failures, and no child remains. Under Bun 1.4.4 the file already exited (46 passing, 8 failing, 4.4 seconds), so the leak does not reach Bun; X19 owns those failures.
