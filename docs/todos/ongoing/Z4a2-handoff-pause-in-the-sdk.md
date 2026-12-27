# Z4a2: Pause and resume a run for a handoff

| Field | Value |
| --- | --- |
| ID | `Z4a2` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4a1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4a2-handoff-pause-in-the-sdk` |
| PR title | `feat(sdk): pause a run for a handoff` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4a1` adds the signed record that this pause stores.

## Goal

Let a tool stop a run so that a person can act in the browser, and let the run go on afterwards. The person's word alone never counts as proof: the app says what really happened, and without that the model reads that the result is unknown.

## Context

- `packages/sdk/src/loop.ts`: a tool's `pause` stops the run, and `pausedOutcome()` picks the stop reason. `resume.ts` turns an answer into the tool's result.
- `packages/protocol/src/entries.ts`: `turn_end` takes its `stopReason` from the SDK's result type, so the schemas and the switch in `packages/evals/src/from-entries.ts` must change with it.
- `packages/sdk/src/approval-cards.ts`: how a run receives the app's `approvalCard` function.

**What the owner decided on 2026-12-26:**

- A handoff has its own stop reason.
- The person says finished or cancelled. After a login the broker verifies the sign-in, and a payment's result stays unknown until the shop confirms it.

## Scope

**In scope:**

- Add the handoff to `pause` in a tool's result, and its stop reason to the run's result.
- Resume a handoff: check the signature, learn what really happened, and give the model that result.
- When a step also waits for an approval, end with `awaiting_approval` and both requests, as `pausedOutcome()` does for a clarification today.
- Update the schemas and the evals switch, so every package still builds.
- Until `Z4a3` lands, have the harness turn a handoff into an error result, so no session waits on a pause it can't resume.

**Out of scope** (name the todo that covers it):

- The harness, the server's client message and the CLI (`Z4a3`).
- Verifying a login (`Z4b3`).
- Any change to approvals or clarifications.

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/tools/types.ts`, `tools/define.ts`, `result.ts`, `events.ts`, `run.ts` | The pause, the stop reason, the event and the option |
| `packages/sdk/src/loop.ts`, `resume.ts`, `pauses.ts`, `hook-runner.ts`, `capabilities.ts`, `defaults.ts` | Pausing, resuming and the capability name |
| `packages/protocol/scripts/session-entry-schema.ts`, `packages/protocol/schema/session-entry.schema.json`, `packages/protocol/schema/protocol.schema.json` | The stop reason |
| `packages/harness/src/server/protocol.schema.json` | Copy of the protocol's schema |
| `packages/harness/src/session/runner.ts` | Turn a handoff into an error result until `Z4a3` |
| `packages/evals/src/from-entries.ts` | Classify the new stop reason |
| `packages/sdk/test/handoff.test.ts` | (new) Pause, signature and resume |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Add the pause, the stop reason and the resume.
- [ ] Regenerate the schemas and classify the stop reason in evals.
- [ ] Add the interim rule to the harness.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

The rows assume the recommended answers below. Change them if the owner chooses otherwise.

| Input | Expected |
| --- | --- |
| A tool returns a handoff for `bank.example` | The run ends with the new stop reason and a signed request |
| The person says finished, and the app confirms the login | The model reads that the login is confirmed |
| The person says finished, and the app has no function or it throws | The model reads that the result is unknown |
| The person cancels | The model reads that the person cancelled, and the function isn't called |
| A signed field was changed while the session waited | The resume refuses it |
| One step asks for an approval and a handoff | Both requests are signed, and the run ends `awaiting_approval` |
| A tool in a harness session returns a handoff before `Z4a3` lands | The model reads an error, and the session doesn't pause |
| A clarification signed before this change | It still resumes |

## Acceptance criteria

- [ ] No path turns a person's "finished" into a confirmed result without the app.
- [ ] `pnpm typecheck` passes in every package, evals included.

## Tests

At least 10 cases in `packages/sdk/test/handoff.test.ts`, and one harness test for the interim rule.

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

- `packages/sdk/README.md` and `llms.txt` (`--write`).
- `packages/harness/docs/session-format.md`: the new stop reason.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: how does the app report what happened?** A: a function on the run, as `approvalCard` is, that receives the request and returns confirmed, not done or unknown. Without it the result is unknown. B: the run calls the tool again, which could repeat a payment. Recommendation: A.

**Proposed defaults, which the owner has not decided:**

- When a step pauses for a handoff and a clarification, the run ends with the handoff's stop reason and both requests, because the person must act before the answer helps.

Names that neither a question nor a source above covers are proposals.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
