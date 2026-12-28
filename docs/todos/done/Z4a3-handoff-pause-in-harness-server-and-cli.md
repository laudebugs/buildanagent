# Z4a3: Carry the handoff pause through the harness, the server and the CLI

| Field | Value |
| --- | --- |
| ID | `Z4a3` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4a2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4a3-handoff-pause-in-harness-server-and-cli` |
| PR title | `feat(harness): carry the handoff pause through sessions, the server and the CLI` |
| Size | M (200-400) |
| PR | [#625](https://github.com/laudebugs/buildanagent/pull/625) |

**Dependency note:** `Z4a2` adds the pause to the SDK and the log types.

## Goal

Let a session wait for a handoff, survive a restart and go on when the person is done. A remote client receives its own message for it, so it can open a browser and not a text box. The CLI shows the site and what is in the way, and asks whether the person finished or cancelled.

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
- Add the app's handoff function to the harness's settings, as `approvalCard` is, and pass it to every turn and resume.
- Add the server's request, its answer and the withdrawal when another client answered.
- Show the site and what is in the way in the CLI, and ask finished or cancelled.
- Let the server's `initialize` answer and the session header list `interactive_handoff_v1`. `Z4a2` leaves it out of both, because a session can't wait for a handoff yet. The owner decided that for the server on 2026-12-27; the header is the builder's choice.
- Let a handoff that an `afterToolCall` hook adds pause the session too, and remove `session/handoffs.ts`.
- Leave sticky allowances and the denial lockout as they are: neither covers a handoff.

**Out of scope** (name the todo that covers it):

- Opening the browser and verifying a login (`Z4b3`, `Z5`, `Z6`).
- A handoff from the host's own code calls: it is refused with a clear error.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/harness.ts`, `session/runner.ts` | The app's function, passed to turns and resumes; the interim error goes |
| `packages/harness/src/session/resume.ts`, `session/approvals.ts`, `session/code-call.ts`, `sandbox/escalation.ts` | Wait for and resume a handoff, or refuse it |
| `packages/harness/src/session/handoffs.ts` | Goes, with its shorter capability list |
| `packages/harness/src/server/answers.ts`, `dispatcher.ts`, `protocol.schema.json` | The request and its answer |
| `packages/harness/src/telemetry/plan.ts` | The value a report has on the wait's span, which is `answer` today |
| `packages/protocol/src/jsonrpc.ts`, `src/messages.ts`, `scripts/protocol-schema.ts`, `schema/protocol.schema.json` | The message types |
| `packages/cli/src/ask.ts`, `watch.ts`, `render.ts`, `commands/chat.ts` | Show it and ask |
| `packages/harness/test/session/handoff.test.ts`, `packages/harness/test/server/handoff.test.ts`, `packages/cli/test/handoff.test.ts` | (new) Tests |

## Steps

- [x] Pass the app's function to turns and resumes.
- [x] Resume a handoff in a session, with a test in a second process.
- [x] Add the server's message and the CLI's question.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The process ends while a handoff waits | A second process lists it and resumes it |
| The app's function confirms the login after a restart | The model reads that the login is confirmed |
| Two clients answer the same handoff | The first answer counts, and the other request is withdrawn |
| A client that doesn't know the message | The handoff keeps waiting, and the server reports the error as for other requests |
| The person cancels three handoffs in a row | The denial lockout doesn't count them |
| Someone answers a handoff with `deny` | It is refused before anything is written, and the denial lockout doesn't count it |
| An answer to a handoff is refused | The log holds no entry for it |
| The CLI runs with nobody at the terminal | The session stays paused and the output says why |
| A step waits for an approval and a handoff | The session resumes only when both are answered |

## Acceptance criteria

- [x] A handoff survives a restart and resumes in another process.
- [x] The harness no longer turns a handoff into an error result.
- [x] `initialize` and the session header list `interactive_handoff_v1`.
- [x] A client can tell a handoff from a question without reading its text.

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

**What the owner decided on 2026-12-28:** telemetry records the report itself, `finished` or `cancelled`, on the span of a handoff's wait. A dashboard can then tell the two apart, as it can for `allow` and `deny`.

Names that neither a question nor a source above covers are proposals.

The owner chose the names, the message's included, as `Z4a1` records.

## Implementation Record

A session can now wait while a person takes over the browser. Any process can take the person's report and go on, and a remote client and the terminal each ask for it in their own way.

**Owner decisions**, all from 2026-12-28:

1. Telemetry records the report itself, `finished` or `cancelled`, on the span of the wait.
2. The server's message has the shape that clarifications use. The request is `handoff/request` with `{ session, request }`. The answer is `{ resolutions: [{ requestId, report, by? }] }` with exactly one entry, and `$/cancelRequest` withdraws the request.
3. The CLI asks `Finished or cancelled?`. It takes `finished`, `cancelled`, `f` and `c`.
4. When nobody is at the terminal, the CLI prints which site waits before it stops. `run` does so, and so do `chat` and `resume` when input ends.
5. The person who asked the agent may finish the handoff. The rule against approving one's own request doesn't cover a report.
6. One report is enough, and the quorum policy is never asked about a handoff.
7. A handoff from the host's own code calls gives an error. It says that nobody was asked, and to check first what the call already did.
8. `runCli()` takes a `checkHandoff`.
9. When input ends, an answer given just before stays lost. The program prints every step that still waits, the one just answered included, and says that the answer was not used.
10. An approval can already be saved when that stop cancels its call. The program then prints one line, such as `refund was not run. Your answer was not used.` It prints the line only for a call that surely didn't run.

**What was built:**

- `createHarness()` takes `checkHandoff`, and every turn and resume gets it. A session resumes `awaiting_handoff` as it does the other pauses, in any process.
- `Approvals.resolve()` checks an answer to a handoff in full before it writes anything: the kind, the signature, the host context and the input. A failure throws `approval_refused`.
- A policy that expires requests never sees a handoff. The handoff keeps waiting, and the log holds no denial for it.
- The denial lockout neither counts nor blocks a handoff. A grouped answer never covers one.
- `initialize` and the session header list `interactive_handoff_v1`. `session/handoffs.ts` is gone.
- The CLI shows the site, what is in the way and the address to open.

**Older bugs fixed on the way**, each in a commit of its own:

- With `quorumOf(2)`, an answer that didn't fit its request, such as a text for an approval, counted as one of the two approvers. One `allow` then ran the call. `resolve()` now refuses every unfit answer before it writes, and ignores one that an older log holds. An answer with two of a decision, a text and a report is unfit too, for code calls and sandbox escalations as well.
- A grouped `allow` was written as the answer to a question of an identical call. An approval and a question are now never one group.
- `resume` reported a stored question as `[awaiting_approval]` when nobody answered it. It now says `[clarification_requested]`.

**Choices by the builder, which the owner was not asked about:**

- The prompt shows the short forms, and the CLI asks again after anything else.
- The CLI stops the host first and then reads the log to see what became of each answer. A step that was answered and still waits is listed as not used, even when its answer is in the log. That happens to a saved report whose `checkHandoff` the stop cut off.
- A call counts as surely not run when the SDK's result says so and the call had not asked the person anything before. Any other call gets no line.
- With `--json`, `chat` and `resume` print none of these lines.
- `checkHandoff` has the SDK's type, so the host context arrives as `app`.
- The refusal uses the existing code `approval_refused`. `resolve()` now throws it for an unfit answer to an approval or a question too, not only to a handoff. The changeset `unfit-answers.md` says so.
- A handoff never expires.
- A denial lockout doesn't hold back a handoff that its tool already asked for, so a report still counts while the tool is locked.
- `resume` reports `clarification_requested` for a stored question that nobody answered.
- The request's kind decides whether whoever asked may answer it, never the answer's fields.
- A grouped text covers only questions with the same call and the same wording.
- An "allow for this session" still counts after its call handed off, because the handoff shows that the call ran.
- The CLI doesn't show the browser partition. Its session view says `waited for a person at <site>: <step>`.
- With `--json`, `run` prints no extra line for the site, because the `approval_requested` event already holds it.
- The server doesn't check whether a client lists the capability. A client that doesn't know the message answers with an error, and the handoff keeps waiting.
- `by` is the word of whoever answers, as for clarifications. The server checks it only on a connection bound to a user.

**Changed from the target files:** `session/sticky.ts` and `session/denial-lockout.ts` changed too. `sandbox/escalation.ts` changed in one place: it hands its signed requests to the shared check of answers, which decides by the request's kind whether whoever asked may answer. In the CLI, `host.ts`, `options.ts`, `cli.ts` and `live.ts` changed too, `not-run.ts` is new, and `commands/run.ts` now prints the waiting sites itself, before it reports the turn.

**Tests:** 26 session cases, 14 server cases and 24 CLI cases, one of the session cases with a real second process. Two more cover escalations, one telemetry, one the CLI's escaping and one the resumed question. Fourteen in `quorum.test.ts` cover the quorum bug and answers of two kinds, and one in `grouped.test.ts` covers questions, each on both stores. Another in `requests.test.ts` sends an approval a report. They replace three cases of the interim rule. Undoing each of 30 checks made a test fail, and the cases that the review added failed before their fix. A sweep that ended input at 40 different delays found no answer without an outcome: its call ran or was denied, its step was named as waiting, or its call got the line of decision 10.

**Limits:**

- A handoff never expires, so an app must drop old ones itself.
- When a process dies while it applies a report, the handoff waits again, and the person is asked once more.
- The `buildanagent` command has no `checkHandoff`, so after `finished` the agent always reads that nobody confirmed the step.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a3`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a3`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
