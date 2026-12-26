# Z4a2: Carry the handoff pause through the harness, the server and the CLI

| Field | Value |
| --- | --- |
| ID | `Z4a2` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4a1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4a2-handoff-pause-in-harness-server-and-cli` |
| PR title | `feat(harness): carry the handoff pause through sessions, the server and the CLI` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4a1` adds the pause to the signing package, the SDK and the log types.

## Goal

Let a session wait for a handoff, survive a restart and go on when the person is done. A remote client receives its own message for it, so it can open a browser and not a text box. The CLI shows the site and the reason, and asks whether the person finished or cancelled.

## Context

- `packages/harness/src/session/resume.ts`: the set of pauses a session can resume.
- `packages/harness/src/server/answers.ts` and `dispatcher.ts`: how approvals and clarifications reach a client and come back.
- `packages/protocol/src/jsonrpc.ts`: `SERVER_REQUEST_METHODS`, the messages the server may send.
- `packages/cli/src/ask.ts`, `watch.ts` and `render.ts`: how the CLI asks today.

**What the owner decided on 2026-12-26:**

- A handoff has its own stop reason and its own client message.
- The person says finished or cancelled.

## Scope

**In scope:**

- Store, list and resume a waiting handoff in a session, across a restart.
- Add the server's request, its answer and the withdrawal when another client answered.
- Show the site and the reason in the CLI, and ask finished or cancelled.
- Leave sticky allowances and the denial lockout as they are: neither covers a handoff.

**Out of scope** (name the todo that covers it):

- Opening the browser and verifying a login (`Z4b2`, `Z5`, `Z6`).
- A handoff from the host's own code calls: it is refused with a clear error.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/harness.ts`, `session/resume.ts`, `session/code-call.ts`, `sandbox/escalation.ts` | Wait for and resume a handoff, or refuse it |
| `packages/harness/src/server/answers.ts`, `dispatcher.ts`, `protocol.schema.json` | The request and its answer |
| `packages/protocol/src/jsonrpc.ts`, `messages.ts`, `schema/` | The message types |
| `packages/cli/src/ask.ts`, `watch.ts`, `render.ts`, `commands/chat.ts` | Show it and ask |
| `packages/harness/test/session/handoff.test.ts`, `packages/cli/test/` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Resume a handoff in a session, with a test in a second process.
- [ ] Add the server's message and the CLI's question.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The process ends while a handoff waits | A second process lists it and resumes it |
| Two clients answer the same handoff | The first answer counts, and the other request is withdrawn |
| A client that doesn't know the message | The handoff keeps waiting, and the server reports the error as for other requests |
| The person cancels three handoffs in a row | The denial lockout doesn't count them |
| The CLI runs with nobody at the terminal | The session stays paused and the output says why |
| A step waits for an approval and a handoff | The session resumes only when both are answered |

## Acceptance criteria

- [ ] A handoff survives a restart and resumes in another process.
- [ ] The harness no longer turns a handoff into an error result.
- [ ] A client can tell a handoff from a question without reading its text.

## Tests

At least 8 session and server cases and 3 CLI cases, all offline.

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

- `packages/harness/README.md`, `packages/cli/README.md`, their `llms.txt` (`--write`) and the guides that list the pauses.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below. Names in this todo that no question covers are proposals.

- **Before the start: what is the message called?** Recommendation: `handoff/request`, after `approval/request` and `clarification/request`.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
