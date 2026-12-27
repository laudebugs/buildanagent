# Z7c5: Let a client that runs a tool report its outcome

| Field | Value |
| --- | --- |
| ID | `Z7c5` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z7c1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7c5-let-clients-report-outcomes` |
| PR title | `feat(protocol): let a client report a tool's outcome` |
| Size | S (under 200 changed lines) |
| PR | — |

**Dependency note:** `Z7c1` added the logged outcome and records `unknown` for a client's failed write. A new field in the protocol deserves its own review.

## Goal

Let an app that runs a tool itself say what the tool did. Today a client answers `tool/call` with content and `isError` only. An order that a client placed therefore has no outcome in the log, and `Z7c2` can only answer "can't tell" about it.

## Context

- `packages/protocol/src/messages.ts`: `ServerResultMap["tool/call"]` is `{ content, isError }`.
- `packages/harness/src/server/answers.ts`: `toolResultOf()` checks the client's answer and drops every other field.
- `packages/harness/src/server/dispatcher.ts`: `settle` marks an error result with `withUnknownOutcome()`, so a write gets `unknown`.
- `packages/harness/src/session/runner.ts`: an outcome that the tool's result holds wins over that mark.
- `packages/agent-safety/src/outcome.ts`: the five kinds and the write outcome's other fields.

**What the owner decided on 2026-12-27:**

- Apps get a way to report the outcome, as a todo of its own.
- A client that closes, answers a write with an error or sends something that isn't a tool result leaves `unknown`. Clients couldn't report an outcome then, so an error result that holds one is an open question below.

## Scope

**In scope:**

- An optional outcome in the client's answer to `tool/call`, in the type and the JSON Schema.
- Checking it, and recording its kind on the call's `tool_result`.

**Out of scope** (name the todo that covers it):

- Comparing a reply with the log (`Z7c2`).

## Target files

| File | Change |
| --- | --- |
| `packages/protocol/src/messages.ts`, `schema/protocol.schema.json`, and the schema's script | The optional field |
| `packages/harness/src/server/protocol.schema.json` | Copy of the protocol's schema |
| `packages/harness/src/server/answers.ts` | Check the field and pass it on |
| `packages/harness/test/server/requests.test.ts`, `packages/protocol/test/schema.test.ts` | Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Add the field and regenerate the schemas.
- [ ] Check it in `toolResultOf()` and pass it on.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A client's write succeeds and reports `applied` | As the owner settles below |
| A client's error result reports `not_applied` | As the owner settles below |
| A client's error result reports no outcome | `unknown` for a write, as today |
| The reported outcome is not one of the five kinds | As the owner settles below |
| The content's text imitates an outcome | It sets nothing |
| A client that doesn't know the field | As the owner settles below |

## Acceptance criteria

- [ ] An outcome reaches the log from the new field only, and never from text.
- [ ] The docs say how far a reader can trust an outcome that a client reported.

## Tests

At least 6 cases, one for each row.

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

- `packages/harness/README.md` and `packages/harness/docs/session-format.md`, which say that a client can't report an outcome.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: how far is a client's outcome trusted?** The harness did not see the tool run, so a faulty or hostile client can report `applied` for an order that was never placed. The answer also settles what an invalid outcome gives, and whether the log shows that the outcome came from a client.
- **Before the start: what does the log record when a client's error result holds a valid outcome, such as `not_applied`?** A: the client's outcome. B: `unknown`, as for any other error.
- **Before the start: how do older clients behave?** They don't send the field, and an older server drops it. The answer settles whether a client says that it supports the field, and what the log records when it doesn't.

Names that neither a question nor a source above covers are proposals.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7c5`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7c5`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
