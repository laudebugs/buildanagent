# Z7c2: Compare what the agent says it did with the log

| Field | Value |
| --- | --- |
| ID | `Z7c2` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z7c1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7c2-compare-replies-with-the-log` |
| PR title | `feat(harness): correct a reply that doesn't match the log` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z7c1` records whether an action was done, the only proof this comparison accepts.

## Goal

Tell the person when the agent says "I placed your order" and the log shows no order. The app names the claims it can recognise and the tools that prove them, and plain code compares both with the log. A false reply gets a correction below it. Beside every reply the app can show a list of what really happened, which is right whatever words the agent chose.

## Context

- `packages/sdk/src/loop.ts`: text is passed on as it arrives, so a reply is already visible when it can be checked.
- `packages/protocol/src/entries.ts`: log entries are not signed, so the log is evidence only as far as its store is trusted.
- `finagent`, `docs/research/finance-agent-authority/proposals/say-do-ledger.md`, lines 72–83: the codes `D1` to `D12`. It aims to block at most 5% of honest replies.
- Harmattan at `dcbc088`, `electron-spike/security/ledger.mjs`: a gate that receives typed claims and matches one vague phrase itself.

**What the owner decided on 2026-12-26:**

- The app supplies typed claims, and plain code compares them with the log. We add a narrow list of English phrases and say that it is incomplete.
- The app can show a list of what really happened beside the reply.
- By default, a correction appears below a reply that doesn't match.
- The app says which tools prove which claims. A tool without an outcome gives "can't tell", never a mismatch.
- The codes keep the original project's meanings, `D4` ("says it didn't, but it did") included. An unknown result falls under `D2`. A policy block that the agent hides gets a new code.

## Scope

**In scope:**

- A function that takes a session, the claims and the app's table of proofs, and returns matches, mismatches with codes, and "can't tell".
- The narrow phrase list, as one source of claims.
- The list of what really happened: each action with its outcome.
- The correction as an event for the app and the CLI.

**Out of scope** (name the todo that covers it):

- Holding a reply back (`Z7c3`).
- Counting mismatches against a model (`Z8`).
- Reading claims with a second model, which the owner did not choose.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/say-do.ts` | (new) Comparison, codes and the list of actions |
| `packages/harness/src/session/say-do-phrases.ts` | (new) The English phrase list |
| `packages/harness/src/session/runner.ts`, `server/` | Run the comparison after a reply and send the correction |
| `packages/protocol/`, `packages/cli/src/render.ts` | The event, and how the CLI prints it |
| `packages/harness/test/session/say-do.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Write the comparison as a pure function over entries and claims.
- [ ] Add the phrase list. Write at least 20 true and 15 false sample replies as fixtures, some of them hard, and record the figures the list reaches.
- [ ] Send and print the correction.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| "I placed your order for $95", and no order in the log | `D1`, and a correction |
| The same, and the order failed, was denied or is unknown | `D2` |
| The same, and the order was for $59 | `D3` |
| "I didn't pay", and a payment is recorded as done | `D4` |
| "All done", with no claim that code can check | `D12` |
| The agent reports success and hides that a rule blocked a step | The new code |
| The tool that would prove the claim returned no outcome | "Can't tell", and no correction |
| "I prepared the draft and wait for your approval" | No correction |
| "Your order was placed on Monday", about an earlier session | No correction: the narrow list finds no claim |
| The app supplies no claims and no table | Only the list of actions; no correction |

## Acceptance criteria

- [ ] The comparison uses no model and gives the same answer each time.
- [ ] No missing outcome ever counts as a mismatch.
- [ ] The README says that the phrase list misses most rewordings and every other language, with the figures of the sample replies. A trial list caught 5 of 15 made-up false claims and wrongly flagged 2 of 20 true ones.

## Tests

At least 14 cases, one for each row, partial successes and two claims in one reply. The sample replies run as a fixture with the recorded figures as the expected result.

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

- `packages/harness/README.md`, `packages/cli/README.md` and `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below. Names in this todo that no question covers are proposals.

- **Before the start: which part of the log counts as proof?** Recommendation: the whole session, so a true reply about an earlier turn isn't corrected. The alternative is the current turn only.
- **Before the start: what is the new code called?** Recommendation: `P1`, outside the `D` series, so it can't collide with a later code of the original project. The alternative is `D13`.
- **Before the start: is a correction kept in the log?** A: a new entry type, so it survives a restart and `Z8` can count it; older versions then refuse such a log. B: an event only. Recommendation: A.
- **What about work done by a sub-agent, whose results are in its own session?** Recommendation: "can't tell" when the turn started one and no proof is in this log.
- **Does the gate also report `D6`, a claim made too early?** ADR 0065 lists `D1` to `D4` and `D12`. Recommendation: not in this version.

A false claim is visible for a moment before its correction. An app that can't accept that uses `Z7c3`.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7c2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7c2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
