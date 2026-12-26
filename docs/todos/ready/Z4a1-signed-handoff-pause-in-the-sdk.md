# Z4a1: Add a signed handoff pause to agent-safety and the SDK

| Field | Value |
| --- | --- |
| ID | `Z4a1` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4a1-signed-handoff-pause-in-the-sdk` |
| PR title | `feat(sdk): add a signed handoff pause` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z2` changes the same signed request and its payload tags. The harness, the server and the CLI follow in `Z4a2`: together they touch five packages and over 20 files, too many for one pull request.

## Goal

Let a run stop and hand the browser to a person, for a login, a payment or a "prove you're human" page. The pause is a third signed kind beside the approval and the clarification, because the person must do something and not type an answer. This todo builds it in the signing package and the SDK, with the log types that follow from them.

## Context

- `packages/agent-safety/src/pending.ts`: the signed request, which accepts two kinds, and its versioned payload tags. The SDK holds a copy that a test keeps equal.
- `packages/sdk/src/loop.ts` and `resume.ts`: how a tool's `pause` stops a run, and how an answer becomes the tool's result.
- `packages/protocol/src/entries.ts`: `turn_end` takes its `stopReason` from the SDK's result type, so the protocol's schemas and the switch in `packages/evals/src/from-entries.ts` must change with it.
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): asks for this pause. The owner's choice of two kinds on 2026-11-19 was about plan approvals ([SG5](../../plans/close-sdk-gaps.md#sg5-a-plan-approval-keeps-its-own-signature-separate-from-d5s-signed-request-kinds-accepted)).

**What the owner decided on 2026-12-26:**

- A handoff is a third signed kind of pause, with its own stop reason and client message.
- The person says finished or cancelled. After a login the broker verifies the sign-in, and a payment's result stays unknown until the shop confirms it.

## Scope

**In scope:**

- Add the kind `handoff` to the signed request, and to `pause` in a tool's result.
- Add its stop reason to the run's result, and an answer that is either finished or cancelled.
- Resume a handoff: check the signature, ask the app's function what really happened, and give the model that result.
- Update the protocol's entry types, both schemas and the evals switch, so every package still builds.
- Until `Z4a2` lands, have the harness turn a handoff into an error result, so no session waits on a pause it can't resume.

**Out of scope** (name the todo that covers it):

- The harness, the server's client message and the CLI (`Z4a2`).
- Verifying a login and naming the obstacle (`Z4b2`).
- Any change to approvals or clarifications.

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/pending.ts` and its copy in `packages/sdk/src/vendor/` | The third kind and its payload |
| `packages/sdk/src/tools/types.ts`, `tools/define.ts`, `result.ts`, `events.ts` | The pause, the stop reason and the event |
| `packages/sdk/src/loop.ts`, `resume.ts`, `pauses.ts`, `hook-runner.ts`, `capabilities.ts`, `defaults.ts` | Pausing, resuming and the capability name |
| `packages/protocol/src/`, `scripts/`, `schema/` | The entry types and both schemas |
| `packages/evals/src/from-entries.ts` | Classify the new stop reason |
| `packages/sdk/test/handoff.test.ts` | (new) Pause, signature and resume |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Add the kind to the signing package, with a test that stored approvals and clarifications still verify.
- [ ] Copy it into the SDK, and add the pause, the stop reason and the resume.
- [ ] Regenerate the schemas and classify the stop reason in evals.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A tool returns a handoff for `bank.example` | The run ends with the new stop reason and a signed request |
| The person says finished, and the app's function confirms the login | The model reads that the login is confirmed |
| The person says finished, and the app has no function or it throws | The model reads that the result is unknown |
| The person cancels | The model reads that the person cancelled, and the function isn't called |
| A free-text answer to a handoff, or finished for an approval | Refused |
| A signed field was changed while the session waited | The resume refuses it |
| One step asks for an approval and a handoff | Both requests are signed, and the stop reason follows the order the owner chooses |
| A clarification signed before this change | It still resumes |

## Acceptance criteria

- [ ] No path turns a person's "finished" into a confirmed result without the app's function.
- [ ] Requests signed before this change verify unchanged.
- [ ] `pnpm typecheck` passes in every package, evals included.

## Tests

At least 10 cases in `packages/sdk/test/handoff.test.ts` and 4 in agent-safety's signing tests.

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

- `packages/sdk/README.md`, `packages/agent-safety/README.md` and their `llms.txt` (`--write`).
- `docs/plans/build-sdk.md`: the note that the SDK keeps two request kinds, and `close-sdk-gaps.md` SG5: a dated line that points to this decision.
- `packages/harness/docs/session-format.md`: the new stop reason.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below. Names in this todo that no question covers are proposals.

- **Before the start: which fields does the signature cover?** Today a request's `question` and `reason` are unsigned. Recommendation: the site, the kind of obstacle and the partition are signed, so nobody can change them while the session waits. The alternative signs the call alone, as a clarification does.
- **Before the start: how does the app report what happened?** Recommendation: a function on the run, as `approvalCard` is, that receives the request and returns confirmed, not done or unknown. Without it the result is unknown. The alternative runs the tool again, which could repeat a payment.
- **Before the start: what are the public names?** Recommendation: kind `handoff`, stop reason `awaiting_handoff`, and `interactive_handoff_v1` as the capability name that ADR 0064 uses.
- **Which stop reason wins when a step also waits for an approval?** Recommendation: `awaiting_approval` with both requests, as with a clarification today.

Older versions will probably refuse a log with the new stop reason, as `Z2` accepted for its new entry type.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a1`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
