# Z7c3: Show a correction below a reply that doesn't match the log

| Field | Value |
| --- | --- |
| ID | `Z7c3` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z7c2 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7c3-correct-a-reply-below-it` |
| PR title | `feat(harness): correct a reply that doesn't match the log` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z7c2` finds the mismatches. `Z8` counts the mismatches this todo reports.

## Goal

Tell the person when a reply doesn't match the log. After each reply the harness compares its claims with the log and shows a correction below it, such as "The log shows no order in this session." The app can also show the list of what really happened beside the reply.

## Context

- `packages/sdk/src/loop.ts`: text is passed on as it arrives, so a reply is already visible when it can be checked.
- `packages/harness/src/session/say-do.ts` (from `Z7c2`): the comparison and the list of actions.
- `Z7c2` can't settle a claim by a call whose logged input a hook or a schema changed, when its `read` uses that input. With receipts switched on, `Z7b2` logs the changed input in `receipt_data` entries with `about: "input"` and the call's id as `subjectId`, cut into parts. Once `Z7b2` is merged, read them in `say-do-actions.ts` in place of the logged input. Its known secrets are blanked, and its text is empty when it couldn't be saved or was purged; a call with such an entry stays unable to settle a claim. These entries also show a change that the app's `wrap` made after the decision, which the decision's hash can't show. A purged call also has a `call_purged` entry with the id of the entry that made it. Without receipts the limit stays.
- `docs/todos/ready/Z8-offense-board-and-taste-loop-observer.md`: reads `say_do_discrepancy`.

**What the owner decided on 2026-12-26:**

- By default, a correction appears below a reply that doesn't match.
- The app can show a list of what really happened beside the reply.

## Scope

**In scope:**

- Settings on the harness for the app's claims and its table of proofs.
- Run the comparison when a turn's reply is complete.
- Send the mismatches as a `say_do_discrepancy` event, with the list of what really happened.
- Print the correction in the CLI.

**Out of scope** (name the todo that covers it):

- Holding a reply back (`Z7c4`).
- Counting mismatches against a model (`Z8`).

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/harness.ts`, `packages/harness/src/session/runner.ts` | The settings, and the comparison after a reply |
| `packages/protocol/src/entries.ts`, `src/messages.ts`, `scripts/session-entry-schema.ts`, `scripts/protocol-schema.ts`, `schema/session-entry.schema.json`, `schema/protocol.schema.json` | The event, and the entry if the owner chooses option A below |
| `packages/harness/src/server/dispatcher.ts`, `src/server/protocol.schema.json` | Send the event; copy of the schema |
| `packages/cli/src/render.ts` | Print the correction |
| `packages/harness/test/session/say-do-correction.test.ts`, `packages/cli/test/say-do.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Run the comparison at the end of a turn.
- [ ] Send the event, write the entry and print the correction.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A false claim in a reply | The reply appears, then the correction below it |
| A reply that matches, or "can't tell" | No correction |
| A claim that names no action, such as "All done" (`D12`) | The app hears of it, and no correction appears |
| The app's claims function throws | The reply stands, the app hears of the error, and no correction appears |
| A turn that ends in a pause | Its text is compared when the turn ends, like any other |
| A client joins after the correction | It sees the correction, if the log holds it |
| The app sets neither claims nor a table | Nothing changes |

## Acceptance criteria

- [ ] A correction never removes or changes the reply.
- [ ] With the settings left out, events and the log are unchanged.

## Tests

At least 8 cases with a scripted model, 2 through the server and 1 in the CLI.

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

- `packages/harness/README.md`, `packages/cli/README.md`, `packages/harness/docs/session-format.md` and `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: is a correction kept in the log?** A: yes, as a new entry type `say_do_discrepancy`, so it survives a restart and `Z8` can count it. Older versions then refuse such a log. B: an event only, which a restart forgets and `Z8` must catch live. Recommendation: A.

Names that neither a question nor a source above covers are proposals.

A false claim is visible for a moment before its correction. An app that can't accept that uses `Z7c4`.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7c3`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7c3`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
