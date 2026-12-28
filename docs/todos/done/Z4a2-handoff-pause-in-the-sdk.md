# Z4a2: Pause and resume a run for a handoff

| Field | Value |
| --- | --- |
| ID | `Z4a2` |
| Status | `done` |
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

- [x] Get the owner's answers to the questions marked **before the start** below.
- [x] Add the pause, the stop reason and the resume.
- [x] Regenerate the schemas and classify the stop reason in evals.
- [x] Add the interim rule to the harness.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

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

- [x] No path turns a person's "finished" into a confirmed result without the app.
- [x] `pnpm typecheck` passes in every package, evals included.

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

The owner answered both on 2026-12-27. The Implementation Record lists the answers.

- **Before the start: how does the app report what happened?** A: a function on the run, as `approvalCard` is, that receives the request and returns confirmed, not done or unknown. Without it the result is unknown. B: the run calls the tool again, which could repeat a payment. Recommendation: A.

**Proposed default, which the owner accepted:**

- When a step pauses for a handoff and a clarification, the run ends with the handoff's stop reason and both requests, because the person must act before the answer helps.

Names that neither a question nor a source above covers are proposals.

## Implementation Record

A tool can now stop an SDK run so that a person takes over the browser. When the person reports back, the app says what really happened, and the model reads that.

**Owner decisions**, all from 2026-12-27:

1. The app checks what happened, and the tool is never called again to find out. The function is `checkHandoff(request, { input, app, signal })`, with the type `HandoffCheck`. Without it the result is unknown.
2. A step with a handoff and a question stops the run once, with both requests, and the stop reason is `awaiting_handoff`.
3. The function answers `"confirmed"`, `"not_done"` or `"unknown"`.
4. The SDK sets no write outcome for a handoff, only text, because a confirmed login doesn't say what the call did.
5. The function doesn't run after `cancelled`.
6. The model reads one of four fixed texts, and all but the confirmed one are errors.
7. The app can't add a sentence of its own for now.
8. The SDK sets no time limit. The function gets the run's stop signal, and a stopped run records unknown and ends.
9. An answer that doesn't fit leaves the same handoff waiting, with a `resolution_rejected` event. A request that changed ends the run with `request_unverified`: nothing runs, and the stored request is kept.
10. The outcome that a tool reported before a handoff is kept. The signed request carries its kind only, and the model reads it before each of the four texts.
11. A handoff reaches the person whatever the tool reported with it, a plain error included. A question on an error result is still dropped.
12. The harness's server leaves `interactive_handoff_v1` out of its capability list until `Z4a3`.
13. The sentences for the five kinds say that the report came before the person took over.
14. A question that can't be signed gets a text of its own, which says that nobody was asked.
15. A handoff still reaches the person when an `afterToolCall` hook fails, and the model never sees the withheld result.

**What was built:**

- A tool result's `pause` has a second kind, `handoff`, and `RunResult` has `AwaitingHandoffResult`. Several handoffs in one step each get a request, and any that nobody answers keep waiting.
- `packages/sdk/src/handoffs.ts` turns a report into the model's result. `resume.ts` no longer refuses a stored handoff.
- Both schemas, the harness's copy and the evals switch know the stop reason. `CAPABILITIES` lists `interactive_handoff_v1`.
- In the harness, a handoff in a turn or a code call becomes an error result. It keeps the write outcome that the tool reported. A handoff that an `afterToolCall` hook adds is refused too.
- A handoff request has the field `outcome`, signed last in the fourth payload, with `null` for none. `SDK_DEFAULTS.reportedOutcomes` holds a sentence for each of the five kinds.

**Choices by the builder, which the owner was not asked about:**

- A function that throws or answers anything else gives unknown and a `hook_error` with `hook: "checkHandoff"`.
- `HandoffCheck` returns a promise, as `recheck` does. With "a value or a promise", TypeScript rejects an `async` function that returns the plain word.
- The result's `details` hold `requestId`, `report`, `check` and `by`, for logs and user interfaces.
- When a handoff can't be signed, the model reads that nobody was asked and that it should check what the call already did. The text for approvals says that the call was not run, which would be false here.
- A request that still holds `handoff` details counts as a handoff, even when somebody changed its `kind` to `approval`. The run then ends, and nobody is asked again.
- The error text in the harness is ours.
- The field with the reported kind is called `outcome`.
- The sentence for `not_applied` doesn't say "nothing changed", because the person may have changed something since.
- Where nobody took over, as for a request that can't be signed, the sentences leave out "Before the person took over".
- The session header leaves `interactive_handoff_v1` out too, so the log and the server say the same.
- A report on a request that fails its check ends the run, because only a handoff takes a report. This catches a handoff that was rewritten as an approval.
- After the resume, the result's `outcome` stays empty, because the request holds only the kind and a handoff proves none. `details.outcome` holds the kind.
- A question or a handoff that can't be signed keeps the whole outcome on its error result, and the model reads the sentence for its kind first.
- An aborted run records unknown and uses the handoff up, so nobody is asked about it again.
- A handoff that is resumed with other app data ends the run with `app_mismatch`, as an approval does, and keeps waiting.
- A pause of an unknown kind throws `invalid_tool_result`, or `invalid_hook_result` when a hook returned it.
- A request that still holds `outcome` counts as a handoff too.

**Changed from the target files:** `tools/define.ts` needed no change, because no ready-made tool lets the model choose the site. `handoffs.ts` is new in the SDK and in the harness, and `code-call.ts` follows the interim rule too. The reference loop still refuses a stored handoff, because only the SDK's internals can sign one.

**Tests:** 82 cases in `packages/sdk/test/handoff.test.ts`, one for the reference loop and three in the harness. They replace two Z4a1 tests of the refusal. Undoing each of 60 checks made a test fail, 37 of them for code review findings. Seven cases in `unprintable-errors.test.ts` cover an older bug that the review found: a callback that threw a value with no text form made the whole run reject. The payload of a clarification is unchanged, and the tests that pin older signatures still pass.

**Limits:**

- Someone who can edit the stored context can rewrite a handoff as an approval, without its details and its outcome. Without app data, the run asks again unless the app answers with a report, and the tool runs a second time if a person allows it. The README says so.
- `finished` is only what the person says. `Z4b3` checks a login.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a2`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a2`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
