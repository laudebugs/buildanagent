# Z15: End an aborted run whose gate never answers

| Field | Value |
| --- | --- |
| ID | `Z15` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z14 |
| ADRs | None |
| Branch | `todo/Z15-end-an-aborted-run-whose-gate-never-answers` |
| PR title | `fix(sdk): end an aborted run whose gate never answers` |
| Size | S (under 200 changed lines) |
| PR | — |

## Goal

Aborting a run should end it. Today, a gate that never answers holds the run even after an abort, so an app that aborts and then waits for the result waits forever. An app's gate may ask a policy server or a shop for a price, so a connection that hangs is enough. This todo has an abort end the wait, as it already does for a `recheck`.

## Context

- `Z14` found the fault and didn't cause it. A probe on 2026-12-28 aborted a run while one function never answered. The run didn't end for `beforeToolCall`, an allow's `confirm`, `approvalCard`, `transformContext`, `beforeModelCall`, `afterModelCall`, `afterToolCall` or `shouldStop`. It ended for a `recheck`, on an ask, on an allow and in `continueRun()`.
- `packages/sdk/src/hook-runner.ts`: `unlessAborted()` ends a wait when the signal fires. `recheck()` and `#waitFor()` use it. `#guard()` and `#confirm()` call the hooks without it.
- `packages/harness/src/session/runner.ts`: the turn's writer takes no more entries once the turn has ended, so a late decision can't reach the log.

## Scope

**In scope:**

- An abort ends the wait for `beforeToolCall`, for an allow's `confirm` and for `approvalCard`. The call doesn't run.
- The same for the other hooks, if the owner wants it (see the questions below).

**Out of scope:**

- A time limit for hooks without an abort. The README tells apps to set their own.
- Tools that ignore the signal. A tool may have changed something, so the run waits for its result.

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/hook-runner.ts` | End the wait on an abort |
| `packages/sdk/test/abort.test.ts` | Tests |
| `packages/sdk/README.md` | Say what an abort ends |

## Steps

- [ ] Get the owner's answers to the questions below.
- [ ] Write a failing test for each function that can hold the run.
- [ ] End the wait, and give the call the result that other calls of an aborted run get.
- [ ] Check that a late answer changes nothing: no event, no log entry and no lease count that stays.
- [ ] Update the docs and TSDoc, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A gate never answers, and the run is aborted | The run ends `aborted`, and the call doesn't run |
| A `confirm` never answers, and the run is aborted | The same, and earlier calls of the step keep their results |
| A gate answers or throws after the abort | Nothing changes, and there is no unhandled rejection |
| A lease counts the call after the abort | The count is given back |
| A gate answers in time | As before |

## Acceptance criteria

- [ ] An aborted run ends, whatever its gate does.
- [ ] A call whose gate hadn't answered doesn't run.

## Tests

One test for each edge case, with a scripted model. One harness test shows that a late decision writes nothing and leaves no count.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/sdk/README.md` and its `llms.txt` (`--write`).
- The TSDoc of `Interceptors` and `Run.abort()`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

For the owner:

- Should an abort also end the wait for the other hooks, such as `transformContext` and `shouldStop`? That is the same fault, but it isn't about permissions.
- When `afterToolCall` never answers, the tool has already run. Should the result go into the conversation without the hook's changes, or be withheld as it is when that hook fails?

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z15`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z15`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
