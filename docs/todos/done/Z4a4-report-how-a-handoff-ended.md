# Z4a4: Tell the app how each handoff ended

| Field | Value |
| --- | --- |
| ID | `Z4a4` |
| Status | `done` |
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

- [x] Report the endings that a person's report leads to.
- [x] Report the handoffs that nobody is asked about.
- [x] Pass the function through the harness and the CLI, and report the endings outside a run.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The request can't be signed | `not_asked`, once |
| Another call of the step throws a programmer error | `not_asked`, once, and the run still rejects with that error |
| An `afterToolCall` hook takes the handoff off the result | `not_asked`, once |
| The run is stopped before or during `checkHandoff` | `unknown`, once |
| The function throws | A `hook_error`, and the model reads what it would read without the error |
| The function never answers, and the run is stopped | The run ends |
| A call from the host's own code hands off | `not_asked`, once |
| The process dies between the answer and the logged result | The handoff waits again, and its next answer is reported too |
| The process dies before the turn that asked has ended | The next turn reports `unknown` |

## Acceptance criteria

- [x] Each handoff that ends in a run, a resume or a code call is reported exactly once.
- [x] The report on an answered handoff comes before the result reaches the log, so a crash can repeat it and never lose it.
- [x] No entry that the log has today changes. Only a failure of the new function adds something: its message, in `details.error`.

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

## Implementation Record

An app can now pass `onHandoffEnd` and hear how each handoff ended. `Z4b7` needs that to let the agent use a page again.

**Owner decision** (2026-12-28): one new function reports every ending to the app: confirmed, not done, unknown, cancelled and never asked.

**Owner decision** (2026-12-28): every handoff gets a unique id of its own. The tool sees it when it hands the page over, and the app sees it again in `HandoffEnd`.

**What was built:**

- `run()`, `continueRun()`, `createHarness()` and `runCli()` take the function. It gets the handoff's id, the call id, the tool, the handoff's details and the ending. It also gets the host's data as `app` and a `signal`.
- The run tells the app before the call has a result. A crash in between leaves the handoff waiting, so its next answer is reported too. The docs say to write the function so that a second call does no harm.
- The pipeline notes a handoff as soon as its tool returns, before the result is checked. When nobody will be asked, the run reports the handoff before it records the call's result. When a step throws, it reports the noted handoffs that are left.
- The handoff's id is the id of its signed request, made before the request: when the tool first asks `ctx.handoffId()` for it. So no format changed, and a request from an older log has one too.
- A code call reports `not_asked`. When a process died before the asking turn had ended, the next turn settles that call, and it now reports the ending as well.

**Choices by the coordinator:** the split from `Z4b7`, the name and the shape of the function, and two reports being better than none after a crash.

**Choices by the builder, which the owner was not asked about:**

- The function follows the rule of `checkHandoff` for time: the run sets no limit, and an abort ends the wait. It is called after an abort too, with a signal that has already fired.
- A handoff that an `afterToolCall` hook takes off the result or turns into a question counts as `not_asked`. The harness's hooks can turn one into a question and can't take it off, because `composeInterceptors()` drops an undefined field.
- When the asking turn died, the ending is `unknown`, or `cancelled` if the person's latest answer in the log is a cancel.
- After any checkout, also one to the current head, the next turn reports no handoff from before it. An answer to it is still reported. On a branch left behind, that one has ended or still waits. The entries that the turn reads look the same in both cases. The docs name the rule.
- `ctx.handoffId()` is a function, so a call that never asks takes no id from the app's `idGenerator`. `HandoffEnd` has `handoffId` and no `requestId`, because the two would be the same.
- A failure is a `hook_error` event in a run. A code call and a turn that died have no observers, so there the message goes to `details.error` of the logged result, as it does for `approvalCard`. The docs say that the message must hold no secret.
- When the app's `idGenerator` throws, the call is blocked with `signer_failed`, as before. The app still hears `not_asked`, under a random id that nobody else knows.
- With `not_asked`, `handoff` may be missing or malformed, as the tool returned it. The TSDoc says so.
- No capability string was added, because a remote client never sees the function.

**Changed from the target files:** `packages/harness/src/session/handoff-ends.ts` is new. It holds the reports that the harness makes outside a run. In the SDK, `hook-runner.ts`, `tools/types.ts`, `reference-loop.ts` and `readme-globals.ts` changed too.

**Tests:** 39 SDK cases, 27 session cases and 1 CLI case. Undoing each of 43 parts of the change made a test fail, three of them only after a test was made stricter.

**A crash beside a call that waits:** when a person answers one call of a step, the harness first settles the calls that a crash cut off beside it. No report can come from there today: a handoff whose request is in the log still waits, and one without a logged request has no id to report. A test holds that the app hears only of the answered handoff.

**Limits:**

- An app's own `idGenerator` that repeats an id in another run gives two handoffs the same one. The docs name it.
- Nobody can report a session that the app gives up, or a tool that throws after it handed a page over. The docs name both.
- When a process dies before anybody was asked, nothing reports it later. A lock that lives in the process is gone by then. The docs name it.
- A run that throws after it announced a request leaves that handoff waiting. An app without a session log then has the request from `approval_request` alone. The docs name it.
- A function that waits for `invokeTool()` on its own session never ends. The docs forbid it, because the harness can't detect it: telling that call from another caller that waits its turn needs `AsyncLocalStorage`. Portable code may not import that from Node.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a4`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a4`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
