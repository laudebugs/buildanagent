# Z7c1: Record in the log whether an action was done

| Field | Value |
| --- | --- |
| ID | `Z7c1` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z2 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7c1-record-tool-outcomes-in-the-log` |
| PR title | `feat(harness): record a tool's outcome in the session log` |
| Size | S (under 200 changed lines) |
| PR | — |

**Dependency note:** `Z2` changed the same runner and schemas. The gate that reads the outcome is `Z7c2`: a change to the log format deserves its own review.

## Goal

Let a program read from the log whether a tool's action was done. Today a tool may return only "OK", and an outcome survives only as text for the model, which a web page's text could imitate. The log's `tool_result` gets an optional outcome that the harness fills in.

## Context

- `packages/harness/src/session/runner.ts`: `#toolResult()` writes the entry and leaves the outcome out. `result.outcome` is there when the tool returned one.
- `packages/sdk/src/tools/pipeline.ts`: when a tool throws, `execute()` returns `details.failure.kind: "execution_error"` and no outcome.
- `packages/harness/src/session/code-call.ts`: `thrownResult()` keeps the outcome of a thrown write only in `details`.
- `packages/agent-safety/src/outcome.ts`: five kinds of outcome: `applied`, `not_applied`, `compensated`, `partial` and `unknown`.
- `packages/harness/src/session/purge.ts`: a purge replaces a result's content and drops its `details`, and keeps the entry's other fields.

**What the owner decided on 2026-12-26:**

- The logged `tool_result` has an optional outcome: done, not done or unknown.
- No outcome means "can't tell".
- The log holds the five existing kinds: `applied`, `not_applied`, `compensated`, `partial` and `unknown`. Readers treat `compensated` as not done and `partial` as unknown.
- On 2026-12-27 the owner added these rules:
  - A client's write whose connection drops after the call was sent records `unknown`, and the model's text stays the same.
  - A sandbox escalation's rerun follows the same rule as every other call.
  - When a tool returns an outcome and also asks a question, the log keeps the outcome.
    - The log entry that records the question holds it, next to the question, while the call waits.
    - After a crash that follows the question, the log keeps `applied`.
    - When the call runs again after its question, the last run's outcome counts, with one exception. If an earlier run reported `applied` and a later one reports `not_applied` or `compensated`, the result says `unknown`. The earlier `applied` stays next to the question.
  - A client that answers a write with an error, or with something that isn't a tool result, leaves `unknown`.
  - A refused call whose result a crash lost keeps `unknown`, and the docs say so.
  - Clients that report an outcome of their own are a todo of their own (`Z7c5`).

**What the format's own rule settles:** the log keeps `formatVersion` 1, because a release that adds an optional field leaves the version alone. `packages/harness/docs/session-format.md` holds that rule.

## Scope

**In scope:**

- Add the optional field to the entry type and both schemas.
- Fill it from `result.outcome` in turns, in the host's code calls and in the repair of an interrupted call.
- Leave it out for a tool that returned none.

**Out of scope** (name the todo that covers it):

- Comparing a reply with the log (`Z7c2`).
- Changing what the model reads.
- A way for a client to report an outcome (`Z7c5`).

## Target files

| File | Change |
| --- | --- |
| `packages/protocol/src/entries.ts`, `scripts/session-entry-schema.ts`, `schema/session-entry.schema.json` | The optional field |
| `packages/harness/src/server/protocol.schema.json` | Copy of the protocol's schema, if it changes |
| `packages/harness/src/session/runner.ts`, `code-call.ts`, `code-call-result.ts`, `resume.ts` | Fill it in |
| `packages/harness/test/session/outcomes.test.ts` (new), `packages/protocol/test/schema.test.ts` | Tests |

## Steps

- [x] Get the owner's answers to the questions marked **before the start** below.
- [x] Add the field and regenerate the schemas.
- [x] Fill it in the three places.
- [x] In a model's turn, record `unknown` when a tool with a write effect ends in `execution_error`, and nothing when it never ran (`invalid_input`, `not_run`, a denial).
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A tool returns an outcome | The entry holds it |
| A tool returns only text | The entry has no outcome |
| A page's text imitates an outcome | The entry has no outcome |
| A write tool throws, in a turn or in a code call | The outcome is unknown |
| A write that never started, for example with invalid input | No outcome |
| A read-only tool throws | No outcome |
| The process dies during a write | The repaired entry says unknown |
| A call denied before it ever ran | No outcome; the log holds the denial in `permission_decision`, or in `approval_resolved` when a person denied it |
| A crash before the result of a model's denied write is written | The repaired entry says unknown |
| A client that was sent a write closes, answers with an error or sends no tool result | The outcome is unknown |
| A tool returns an outcome and also asks a question | The question's entry holds it, and the result after the answer |
| The question can't be signed | The error result holds the outcome |
| A crash comes after the question, or between the answer and the result | The outcome stays |
| A call reported `applied` and asked, was asked for again and was then denied | The result keeps `applied` |
| A call runs again after its question | The last run's outcome |
| The last of two or three runs reports `not_applied` or `compensated`, and an earlier one `applied` | The result says unknown; `applied` stays next to the question |
| A sandbox escalation's rerun of a write throws, or a crash cuts it off | The outcome is unknown |
| A log written before this change | It still loads |
| The result is purged | The outcome stays, because it holds no content |

## Acceptance criteria

- [x] Only the harness writes the field, and never from text.
- [x] Logs from before this change load unchanged.

## Tests

At least 10 cases, one for each row.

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

- `packages/harness/docs/session-format.md`, and `docs/plans/build-harness.md` where it lists the entry's fields.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner answered every question on 2026-12-26 and 2026-12-27, as Context says. No question is open.

Names that neither a question nor a source above covers are proposals.

## Implementation Record

A program can now read from the log whether a tool's action was done, because the logged `tool_result` has an optional `outcome`.

**Owner decision, 2026-12-26:** the log holds the five existing kinds and none of their text. Readers treat `compensated` as not done and `partial` as unknown.

**What was built:**

- `outcome` on `ToolResultEntry`, in both JSON Schemas and in the harness's copy.
- A turn records the kind of the outcome the tool returned, and `unknown` for a write that threw. The turn notes the throw where the tool runs, because the write cap can replace the `details` that say so, and a failing hook can have the whole result withheld. An extra `afterToolCall` hook would have moved the log's timestamps, so there is none.
- A code call records the same. What `invokeTool()` returns to the app is unchanged.
- A repaired call says `unknown` for a write, and for a tool the registry no longer has, as its text already did.
- A client's write says `unknown` when the client was sent `tool/call` and then closed, answered with an error or sent no tool result. The dispatcher marks the error result in a `WeakSet`, so neither the model's text nor a public type changed. A call that found no client to ask has no outcome.
- A sandbox escalation's rerun says `unknown` when it threw or a crash cut it off, if its command ran for a write or for a tool the registry no longer has. A rerun that ended has no outcome, because a command returns only text.

- `approval_requested` has the same optional `outcome`, for a tool that returned one and also asked a question. The runner notes the outcome where the tool runs, writes it with the question, and reads it back from the log when the question is answered. The next turn's repair after a crash reads it too. If the question can't be signed, the error result holds the outcome. The signed request and the SDK did not change.
- A call may run again after its question, when the request no longer verifies and a person allows it anew. Its last run then decides the outcome, except that `not_applied` or `compensated` after an earlier `applied` gives `unknown`. The resume reads from the log's questions whether an earlier run applied.
- A client's answer with a content block of the wrong kind now gives an error result. Before, it ended the turn, although the README said otherwise.

**What the entry leaves out:**

- A client that runs a tool can't report an outcome, because `tool/call`'s result has no field for one. A call that succeeded on a client therefore has none.
- Without a hook, only `applied` ever stands next to a question. The SDK asks a tool's question only when the result is no error, and every other kind makes it one. An `afterToolCall` hook that clears `isError` is the exception: the question is then asked, and the other kind stands next to it. That entry keeps the tool's own word, also when an earlier run applied and the result therefore says `unknown`. This was the builder's choice, because the owner's rule covers only the result.
- An MCP tool that throws records `unknown` even when the harness refused it before it reached the server, because every MCP tool declares a write.
- A denied call has no outcome, with two exceptions:
  - A call that had run and asked a question keeps the outcome of its last run, such as `applied`, when it is asked for again and denied.
  - When a crash comes before the result of a model's call is written, the repair can't tell whether the call started. A write then gets `unknown`, even if the log holds its denial.

**Tests:** 55 cases in `packages/harness/test/session/outcomes.test.ts`, 6 in `test/sandbox/escalation.test.ts` and 3 in `test/server/requests.test.ts`. Taking out any one of 26 safeguards in the runner, the dispatcher, the repair and the escalation makes at least one test fail. So does taking out any one of 11 in the code that weighs a call's runs.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7c1`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7c1`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
