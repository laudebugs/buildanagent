# Z7c3: Let an app hold a reply until it matches the log

| Field | Value |
| --- | --- |
| ID | `Z7c3` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z7c2 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7c3-hold-replies-until-checked` |
| PR title | `feat(harness): add a setting that holds replies until they are checked` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z7c2` compares a reply with the log and sends corrections. Holding a reply changes streaming and calls the model again, so it is a pull request of its own.

## Goal

Give an app the stricter choice: no reply appears before it was compared with the log. When it doesn't match, the agent may rewrite it once. When the rewrite doesn't match either, the person sees a fixed notice with the recorded results.

## Context

- `packages/sdk/src/loop.ts` and the harness's server: where text is passed on as it arrives.
- `packages/harness/src/session/say-do.ts` (from `Z7c2`): the comparison.
- `packages/harness/src/session/runner.ts`: the turn that would ask for the rewrite.

**What the owner decided on 2026-12-26:**

- The correction below the reply stays the default.
- An app can choose to hold the reply, allow one rewrite and then show a fixed notice.

## Scope

**In scope:**

- A setting with two values: correct (the default) and hold.
- While holding, pass on no text until the reply was checked. Tool calls and other events still appear.
- Ask the model once for a rewrite, and tell it which claim the log doesn't support.
- Show the fixed notice with the list of what really happened when the rewrite fails.

**Out of scope** (name the todo that covers it):

- Making this the default. That needs a test on real replies first.
- More than one rewrite.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/runner.ts`, `harness.ts` | The setting, the hold and the rewrite |
| `packages/harness/src/server/` | Hold text for remote clients too |
| `packages/harness/test/session/say-do-hold.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Hold text in the local run and for remote clients.
- [ ] Add the one rewrite and the notice.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A reply that matches | It appears whole, once |
| A mismatch, then a rewrite that matches | Only the rewrite appears |
| Two mismatches | The notice with the recorded results |
| "Can't tell" | The reply appears |
| The rewrite wants to call a tool | No tool runs, and the notice appears |
| The turn is aborted, or its budget ends, during the rewrite | The notice appears |
| The setting is left out | Text streams as it does today |

## Acceptance criteria

- [ ] While holding, no client receives a word of a reply that failed the comparison.
- [ ] With the setting left out, the order and the content of events are unchanged.

## Tests

At least 8 cases with a scripted model, 2 of them through the server.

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

- `packages/harness/README.md` and `llms.txt` (`--write`): the setting, its delay and its cost.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below. Names in this todo that no question covers are proposals.

- **Before the start: what does the log keep of a held reply?** Recommendation: the false reply, marked as not shown, because it is what the agent said and `Z8` counts it.
- **Who writes the notice?** Recommendation: a fixed English text that the app can replace, followed by the list of what really happened.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7c3`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7c3`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
