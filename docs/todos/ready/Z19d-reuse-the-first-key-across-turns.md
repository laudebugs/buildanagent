# Z19d: Reuse the first key for a safe retry across turns

| Field | Value |
| --- | --- |
| ID | `Z19d` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z19c |
| ADRs | None |
| Branch | `todo/Z19d-reuse-the-first-key-across-turns` |
| PR title | `feat(harness): reuse the first key for a safe retry across turns` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z19a` reuses the key within one run, and `Z19c` logs the retry rule that this todo reads.

## Goal

A retry that a tool calls safe with `same_key` stays safe in a later turn, after a crash and on another branch of the session. The harness gives it the first call's effect key, so the service recognises it and nobody has to be asked.

## Context

- `packages/harness/src/session/effect-scope.ts`: `effectScope()` builds the key from the tenant, session, branch and call id. A fork, a revert or a checkout changes the branch, so the first call's id alone doesn't give its key.
- `packages/agent-safety/src/render.ts`: the sentence that the model reads for `same_key`.
- `packages/agent-safety/src/guarded-write.ts`: reports `unknown` with `same_key` when it finds the same call still running (`IN_PROGRESS`).
- `packages/harness/test/session/repeated-ids.test.ts`: its fourth test shows the retry as it is today.

**What the owner decided on 2026-12-29:**

- When a tool says that a retry with the same key is safe and the content is exactly the same, the second try gets the first one's key, without a question. If the content differs, the rules of `Z19a` apply.

## Scope

**In scope:**

- Find the first call's key from the log, with the branch it was made on.
- Log which key a retry used, so that a crash or another process finds the same one.
- Make the `same_key` sentence true: "Retrying with exactly the same input is safe; it takes effect at most once."

**Out of scope** (name the todo that covers it):

- `same_key` after `not_applied`. Nothing took effect, so it is harmless.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/effect-scope.ts` | The first call's branch |
| `packages/harness/src/session/runner.ts`, `src/session/code-call.ts` | Give the retry the first key |
| `packages/agent-safety/src/render.ts` and its copy in the SDK | The sentence |
| `packages/harness/test/session/repeated-ids.test.ts`, `test/session/write-repeat.test.ts` | Tests |

## Steps

- [ ] Write a failing test for each edge case.
- [ ] Find the key, use it and log it.
- [ ] Change the sentence.
- [ ] Update TSDoc and docs, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The same input in the next turn | The first key, no question |
| The same input after a crash | The first key, if the log holds the rule; else look up, ask or refuse |
| Other input | Look up, else ask, else refuse |
| The session was forked or went back in between | The first call's key, with its branch |
| The retry becomes unknown too, and a third call comes | Still the first key |
| The process dies during the retry | The log names the first key, and the next retry uses it |
| `IN_PROGRESS`, because one call runs twice at once | The retry gets the first key |
| The app's code retries with `invokeTool()` | The same |

## Acceptance criteria

- [ ] What the model reads about a retry is true for every outcome in the harness.
- [ ] A service that recognises its keys sees one key for a write and all its safe retries.

## Tests

One test for each edge case, with a real `guardedWrite()` and a service stand-in that recognises keys.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:duplicates
pnpm check:unused
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/harness/README.md`, `packages/agent-safety/README.md` and their `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

None known.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z19d`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z19d`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
