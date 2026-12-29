# Z4a4: Tell the app how each handoff ended

| Field | Value |
| --- | --- |
| ID | `Z4a4` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4a3 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4a4-report-how-a-handoff-ended` |
| PR title | `feat(sdk): tell the app how each handoff ended` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** this part was split from `Z4b7` on 2026-12-28. `Z4b7` locks a browser profile while a person works in it, and it needs this report to unlock the profile again.

## Goal

A tool can hand the browser to a person, and the app then holds the page back from the agent. The app needs to hear when that ends, whatever the ending. This todo adds one function, `onHandoffEnd`, to the SDK, the harness and `runCli()`. Without it, a page stays locked after a cancel, or when nobody was ever asked.

## Context

- `packages/sdk/src/handoffs.ts`: turns a person's report into what the model reads.
- `packages/sdk/src/loop.ts`: signs the requests of a step's handoffs, and resumes a paused run.
- `packages/harness/src/session/code-call.ts`: refuses a handoff from the host's own code.
- `packages/harness/src/session/resume.ts`: settles the calls that a crash left open.

**What the owner decided on 2026-12-28:** the SDK reports every ending of a handoff to the app through one new function: confirmed, not done, unknown, cancelled and never asked.

## Scope

**In scope:**

- Add `onHandoffEnd` to `run()`, `continueRun()`, `createHarness()` and `runCli()`.
- Report each handoff once, however its run ends.
- Say in the docs what a restart does to the report.

**Out of scope** (name the todo that covers it):

- The lock itself, and the check of a sign-in (`Z4b7`).
- A session that the app gives up: nothing in the SDK or the harness can see that, so the app tells the broker (`Z4b7`).

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/handoffs.ts` | The types, and the call of the app's function |
| `packages/sdk/src/loop.ts`, `run.ts`, `tools/pipeline.ts`, `index.ts`, `events.ts` | The option, and the handoffs that nobody is asked about |
| `packages/harness/src/harness.ts`, `session/runner.ts`, `session/code-call.ts`, `session/resume.ts` | The option, passed to turns and resumes, and the endings outside a run |
| `packages/cli/src/options.ts`, `cli.ts`, `host.ts` | The option, passed on |
| `packages/sdk/test/handoff-end.test.ts`, `packages/harness/test/session/handoff-end.test.ts`, `packages/cli/test/handoff.test.ts` | Tests |

## Steps

- [ ] Report the endings that a person's report leads to.
- [ ] Report the handoffs that nobody is asked about.
- [ ] Pass the function through the harness and the CLI, and report the endings outside a run.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The request can't be signed | `not_asked`, once |
| Another call of the step throws a programmer error | `not_asked`, once, and the run still rejects with that error |
| An `afterToolCall` hook takes the handoff off the result | `not_asked`, once |
| The run is stopped before or during `checkHandoff` | `unknown`, once |
| The function throws | A `hook_error`, and the model reads the same text |
| The function never answers, and the run is stopped | The run ends |
| A call from the host's own code hands off | `not_asked`, once |
| The process dies between the answer and the logged result | The handoff waits again, and its next answer is reported too |
| The process dies before the turn that asked has ended | The next turn reports `unknown` |

## Acceptance criteria

- [ ] Each handoff that ends in a run, a resume or a code call is reported exactly once.
- [ ] The report comes before the result reaches the log, so a crash can repeat it and never lose it.
- [ ] No log entry changes.

## Tests

At least 12 SDK cases, 6 session cases and 1 CLI case, all offline.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/sdk/README.md`, `packages/harness/README.md`, `packages/cli/README.md` and their `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

None open. The names and the shape were proposed by the builder and accepted by the coordinator.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a4`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a4`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
