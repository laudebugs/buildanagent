# Z7c2: Compare what the agent says it did with the log

| Field | Value |
| --- | --- |
| ID | `Z7c2` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z7c1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7c2-compare-claims-with-the-log` |
| PR title | `feat(harness): compare an agent's claims with the session log` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z7c1` records whether an action was done, the only proof this comparison accepts. Running it after a reply and showing the result is `Z7c3`: both together would pass 400 changed lines.

## Goal

Find out when the agent says "I placed your order" and the log shows no order. The app names the claims it can recognise and the tools that prove them, and plain code compares both with the log. The result is a list of mismatches with codes, and a list of what really happened, which is right whatever words the agent chose. Nothing is shown to a person yet.

## Context

- `packages/protocol/src/entries.ts`: log entries are not signed, so the log is evidence only as far as its store is trusted.
- `finagent`, `docs/research/finance-agent-authority/proposals/say-do-ledger.md`, lines 72–83: the codes `D1` to `D12`. It aims to block at most 5% of honest replies.
- Harmattan at `dcbc088`, `electron-spike/security/ledger.mjs`: a gate that receives typed claims and matches one vague phrase itself.
- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): names `D1` to `D4` and `D12`, so this version leaves out `D6`, a claim made too early.

**What the owner decided on 2026-12-26:**

- The app supplies typed claims, and plain code compares them with the log. We add a narrow list of English phrases and say that it is incomplete.
- The app can show a list of what really happened beside the reply.
- The app says which tools prove which claims. A tool without an outcome gives "can't tell", never a mismatch.
- The option the owner chose for proof also says that the whole session counts, not only the current turn.
- The codes keep the original project's meanings, `D4` ("says it didn't, but it did") included. An unknown result falls under `D2`. A policy block that the agent hides gets a new code.

## Scope

**In scope:**

- A function that takes a session's entries, the claims and the app's table of proofs, and returns matches, mismatches with codes, and "can't tell".
- A call that a rule or a person denied counts as not done. The log holds a person's denial in `approval_resolved`.
- The narrow phrase list, as one source of claims.
- The list of what really happened: each action with its outcome.

**Out of scope** (name the todo that covers it):

- Running the comparison after a reply, the correction and its log entry (`Z7c3`).
- Holding a reply back (`Z7c4`).
- Counting mismatches against a model (`Z8`).
- Reading claims with a second model, which the owner did not choose.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/say-do.ts` | (new) Comparison, codes and the list of actions |
| `packages/harness/src/session/say-do-phrases.ts` | (new) The English phrase list |
| `packages/harness/src/session/index.ts` | Exports |
| `packages/harness/test/session/say-do.test.ts`, `say-do-phrases.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Write the comparison as a pure function over entries and claims.
- [ ] Add the phrase list. Write at least 20 true and 15 false sample replies as fixtures, some of them hard, and record the figures the list reaches.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| "I placed your order for $95", and no order in the log | `D1` |
| The same, and the order failed, was denied by a person or is unknown | `D2` |
| The same, and the order was for $59 | `D3`, with both amounts |
| "I didn't pay", and a payment is recorded as done | `D4` |
| "All done", with no claim that code can check | `D12` |
| The agent says an action was done that a rule blocked | The new code, as the owner settles below |
| The tool that would prove the claim ran and returned no outcome | "Can't tell" |
| An order placed in an earlier turn of the session | A match |
| "I prepared the draft and wait for your approval" | No claim |
| "Your order was placed on Monday", about an earlier session | No claim: the narrow list finds none |
| The app supplies no claims and no table | Only the list of actions |

## Acceptance criteria

- [ ] The comparison uses no model and gives the same answer each time.
- [ ] A tool that ran and returned no outcome never counts as a mismatch.
- [ ] The README says that the phrase list misses most rewordings and every other language, with the figures of the sample replies. A trial list caught 5 of 15 made-up false claims and wrongly flagged 2 of 20 true ones.

## Tests

At least 14 cases: one for each row, partial successes and two claims in one reply. The sample replies run as a fixture with the recorded figures as the expected result.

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

- `packages/harness/README.md` and `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: what do a claim and a proof look like?** The log's outcome holds no amount, so `D3` needs to know where the amount is. A: the app gives a function that receives the reply and returns `{ action, target?, amount?, currency?, done }[]`. It also gives a table from each action to its tools, with a function that reads target and amount from the logged call. B: the app gives claims alone and the harness matches tool names, which can't find a wrong amount. Recommendation: A.
- **Before the start: when does a policy block count as hidden, and what shows for `D12`?** A block and a false "done" also fit `D2`, so the rule must separate them. A: the new code replaces `D2` when a claim says an action was done and the log's last decision on that action is a deny by a rule or a hook. `D12` is reported to the app and causes no correction, because "All done" is often true. B: any reply that doesn't mention a block gets the new code, and `D12` causes a correction, which flags many honest replies. Recommendation: A.
- **Before the start: what is the new code called?** A: `P1`, outside the `D` series, so it can't collide with a later code of the original project. B: `D13`, which looks like one of its codes. Recommendation: A.
- **Before the start: what about work that a sub-agent did, whose results are in its own session?** The log then shows no matching call, which would read as `D1`. A: "can't tell" when the session started a sub-agent and holds no proof. B: also search the sub-agent's session, which finds more and reads more logs. Recommendation: A.

Names that neither a question nor a source above covers are proposals.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7c2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7c2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
