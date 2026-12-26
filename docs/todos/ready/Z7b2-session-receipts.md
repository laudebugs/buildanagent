# Z7b2: Write a receipt for a session's outside actions

| Field | Value |
| --- | --- |
| ID | `Z7b2` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z3b, Z7b1, Z7c1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7b2-session-receipts` |
| PR title | `feat(harness): write signed receipts for a session's actions` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z7b1` defines the receipt, `Z3b` supplies real evidence and verdicts, and `Z7c1` records whether an action was done.

## Goal

Give the owner a record of what the agent did outside, which stays readable when the log is gone. After a turn that changed something, the harness builds a receipt from the session, blanks out known secrets, signs it and hands it to a store that the app supplies.

## Context

- `packages/harness/src/session/purge.ts`: a purge rewrites log entries on purpose. A receipt keeps the text.
- `packages/harness/README.md`, on `scrubSecrets()`: it removes only the secrets it is told about, and the app applies it before each append.
- `packages/harness/src/permissions/checks.ts` (from `Z3b`): the hook runs again after an approval, so the verdicts of the last decision exist in the process that runs the call.

**What the owner decided on 2026-12-26:**

- Receipts hold the full text. The owner accepts that data deleted from the log lives on in them.
- They are kept apart from the log, in a place the app gives. Known secrets are blanked out as in the log.
- If private data is deleted from the log, the app must delete it from the receipts too.

## Scope

**In scope:**

- A setting on the harness with the signer, the store and the known secrets.
- Build the seven steps from the session's entries and the last decision's checks.
- Blank out known secrets before signing.
- Say in the docs, where purging is described, that a purge leaves receipts alone and that the app must delete there too.

**Out of scope** (name the todo that covers it):

- The receipt's format (`Z7b1`).
- A ready-made store for a file system or a database.
- Deleting from the app's store.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/receipts.ts` | (new) From a turn to a receipt |
| `packages/harness/src/harness.ts`, `session/runner.ts` | The setting, and the call at the end of a turn |
| `packages/harness/test/session/receipts.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Build a receipt from a scripted session.
- [ ] Blank out secrets, with a test for each step that can hold one.
- [ ] Handle a store that fails, and a turn that ends in a pause.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A turn that only read | No receipt |
| A purchase that a person approved | Seven steps, with the card and who approved it |
| A purchase under a lease | The approval step names the lease |
| A purchase whose outcome is unknown | A receipt whose effect step says unknown |
| A turn pauses for approval and resumes in another process | One receipt, with the checks of the last decision |
| A known secret in a tool's result | Blanked out, and the receipt verifies |
| The session is purged | The receipt still verifies and still holds the text |

## Acceptance criteria

- [ ] Every action with a recorded effect appears in exactly one receipt.
- [ ] No known secret appears in any step.
- [ ] The docs on purging name the app's duty.

## Tests

At least 10 cases with a scripted model and an in-memory store.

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

- `packages/harness/README.md`: receipts, and the paragraphs on purging and retention. `packages/harness/docs/session-format.md`. `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below. Names in this todo that no question covers are proposals.

- **Before the start: when is a receipt written?** Recommendation: one for each turn that changed something outside or may have, with every such action in it. The alternative, one for each action, repeats the goal and the reply.
- **Before the start: what if the store fails?** The action has already happened. Recommendation: the turn still succeeds, the app hears of the error, and the receipt can be built again from the log. The alternative fails the turn, which would hide a purchase that was made.
- **What does the evidence step hold when no check ran?** Recommendation: it says that none was used, and quotes no page text.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7b2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7b2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
