# Z7c1: Record in the log whether an action was done

| Field | Value |
| --- | --- |
| ID | `Z7c1` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z2 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7c1-record-tool-outcomes-in-the-log` |
| PR title | `feat(harness): record a tool's outcome in the session log` |
| Size | S (under 200 changed lines) |
| PR | — |

**Dependency note:** `Z2` changes the same runner and schemas. The gate that reads the outcome is `Z7c2`: a change to the log format deserves its own review.

## Goal

Let a program read from the log whether a tool's action was done. Today a tool may return only "OK", and an outcome survives only as text for the model, which a web page's text could imitate. The log's `tool_result` gets an optional outcome that the harness fills in.

## Context

- `packages/harness/src/session/runner.ts`: `#toolResult()` writes the entry and leaves the outcome out, although `result.outcome` is at hand.
- `packages/agent-safety/src/outcome.ts`: five kinds of outcome: `applied`, `not_applied`, `compensated`, `partial` and `unknown`.
- `packages/harness/src/session/purge.ts`: a purge replaces a result's content and drops its `details`, and keeps the entry's other fields.

**What the owner decided on 2026-12-26:**

- The logged `tool_result` has an optional outcome: done, not done or unknown.
- No outcome means "can't tell".

## Scope

**In scope:**

- Add the optional field to the entry type and both schemas.
- Fill it from `result.outcome` in turns, in the host's code calls and in the repair of an interrupted call.
- Leave it out for a tool that returned none.

**Out of scope** (name the todo that covers it):

- Comparing a reply with the log (`Z7c2`).
- Changing what the model reads.

## Target files

| File | Change |
| --- | --- |
| `packages/protocol/src/entries.ts`, `scripts/session-entry-schema.ts`, `schema/` | The optional field |
| `packages/harness/src/session/runner.ts`, `code-call-result.ts`, `resume.ts` | Fill it in |
| `packages/harness/test/session/`, `packages/protocol/test/` | Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Add the field and regenerate the schemas.
- [ ] Fill it in the three places.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A tool returns an outcome | The entry holds it |
| A tool returns only text | The entry has no outcome |
| A page's text imitates an outcome | The entry has no outcome |
| A write tool throws | The outcome is unknown |
| The process dies during a write | The repaired entry says unknown |
| A denied call | No outcome; the denial is in `permission_decision` |
| A log written before this change | It still loads |
| The result is purged | The outcome stays, because it holds no content |

## Acceptance criteria

- [ ] Only the harness writes the field, and never from text.
- [ ] Logs from before this change load unchanged.

## Tests

At least 8 cases, one for each row.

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

The owner decides each question below. Names in this todo that no question covers are proposals.

- **Before the start: which values does the log hold?** A: the five existing kinds. Readers then treat `applied` as done, `not_applied` and `compensated` as not done, and `partial` and `unknown` as unknown. B: the three words alone, which lose that a write was undone. Recommendation: A, with the kind alone and none of its text.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7c1`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7c1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
