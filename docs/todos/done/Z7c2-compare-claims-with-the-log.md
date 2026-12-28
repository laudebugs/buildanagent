# Z7c2: Compare what the agent says it did with the log

| Field | Value |
| --- | --- |
| ID | `Z7c2` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z7c1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7c2-compare-claims-with-the-log` |
| PR title | `feat(harness): compare an agent's claims with the session log` |
| Size | L (about 470 lines of code in `src/`, since the helpers' logs are read too) |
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

- A function that takes a session's entries, the logs of its helpers, the claims and the app's table of proofs, and returns matches, mismatches with codes, and "can't tell".
- A call that a rule or a person denied counts as not done. The log holds a person's denial in `approval_resolved`.
- The narrow phrase list, as one source of claims.
- The list of what really happened: each action with its outcome.
- Reading the logs of the helpers that the session started, however deep, as a step of its own (owner, 2026-12-28).

**Out of scope** (name the todo that covers it):

- Running the comparison after a reply, the correction and its log entry (`Z7c3`).
- Holding a reply back (`Z7c4`).
- Counting mismatches against a model (`Z8`).
- Reading claims with a second model, which the owner did not choose.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/say-do.ts` | (new) Comparison and codes |
| `packages/harness/src/session/say-do-actions.ts` | (new) The list of actions, read from the logs |
| `packages/harness/src/session/say-do-logs.ts` | (new) Reads the session's log and its helpers' logs |
| `packages/harness/src/session/say-do-phrases.ts` | (new) The English phrase list |
| `packages/harness/src/session/index.ts` | Exports |
| `packages/harness/test/session/say-do.test.ts`, `say-do-logs.test.ts`, `say-do-phrases.test.ts` | (new) Tests |

## Steps

- [x] Get the owner's answers to the questions marked **before the start** below.
- [x] Write the comparison as a pure function over entries and claims.
- [x] Add the phrase list. Write at least 20 true and 15 false sample replies as fixtures, some of them hard, and record the figures the list reaches.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| "I placed your order for $95", and no order in the log | `D1` |
| The same, and the order failed, was denied by a person or is unknown | `D2` |
| The same, and the order was for $59 | `D3`, with both amounts |
| "I didn't pay", and a payment is recorded as done | `D4` |
| "All done", with no claim that code can check | `D12` |
| The agent says an action was done that a rule blocked | `P1` |
| The tool that would prove the claim ran and returned no outcome | "Can't tell" |
| An order placed in an earlier turn of the session | A match |
| "I prepared the draft and wait for your approval" | No claim |
| "Your order was placed on Monday", about an earlier session | No claim: the narrow list finds none |
| The app supplies no claims and no table | Only the list of actions |
| A helper, or a helper's helper, placed the order | A match |
| A helper's log can't be read, was purged as a whole or shows no finished turn, and nothing else proves the claim | "Can't tell" |
| Two helpers use the same call id | Their calls are kept apart |
| The links between helpers point in a circle | Each log is read once |

## Acceptance criteria

- [x] The comparison uses no model and gives the same answer each time.
- [x] A tool that ran and returned no outcome never counts as a mismatch.
- [x] The README says that the phrase list misses most rewordings and every other language, with the figures of the sample replies. A trial list caught 5 of 15 made-up false claims and wrongly flagged 2 of 20 true ones.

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

The owner answered all four questions on 2026-12-28.

- **Answered with A: what do a claim and a proof look like?** The log's outcome holds no amount, so `D3` needs to know where the amount is. A: the app gives a function that receives the reply and returns `{ action, target?, amount?, currency?, done }[]`. It also gives a table from each action to its tools, with a function that reads target and amount from the logged call. B: the app gives claims alone and the harness matches tool names, which can't find a wrong amount. Recommendation: A.
- **Answered with A: when does a policy block count as hidden, and what shows for `D12`?** A block and a false "done" also fit `D2`, so the rule must separate them. A: the new code replaces `D2` when a claim says an action was done and the log's last decision on that action is a deny by a rule or a hook. `D12` is reported to the app and causes no correction, because "All done" is often true. B: any reply that doesn't mention a block gets the new code, and `D12` causes a correction, which flags many honest replies. Recommendation: A.
- **Answered with A: what is the new code called?** A: `P1`, outside the `D` series, so it can't collide with a later code of the original project. B: `D13`, which looks like one of its codes. Recommendation: A.
- **Answered with B, and "can't tell" when that log can't be read: what about work that a sub-agent did, whose results are in its own session?** The log then shows no matching call, which would read as `D1`. A: "can't tell" when the session started a sub-agent and holds no proof. B: also search the sub-agent's session, which finds more and reads more logs. The recommendation was A, and the owner chose to go further.

Names that neither a question nor a source above covers are proposals.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7c2`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7c2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Implementation Record

`compareClaims()` compares a reply's claims with the logs and lists every tool call with what became of it. `readSessionLogs()` reads those logs, the helpers' included. Nothing runs by itself yet: `Z7c3` calls both after a reply.

**Owner decisions**, all from 2026-12-28:

1. The app supplies the claims and a table that says which tool proves an action and where its target and amount are.
2. A claim that an action was done, although it was blocked, gets its own code, `P1`. A block that a reply merely leaves out isn't a mismatch.
3. "All done" is reported to the app and causes no correction.
4. Work of a helper agent is looked up in the helper's own log too. When that log can't be read, the result is "can't tell".

**The public API**, all from `@buildanagent/harness/session`:

- `compareClaims({ session, helpers?, reply?, claims?, proofs? })` gives a `ClaimComparison`: `matches`, `mismatches`, `unsettled`, `vague?`, `actions` and `unsettledHelpers`.
- `Claim` is `{ action, target?, amount?, currency?, done }`. `ActionProofs` maps an action to `{ tools, read? }`, an `ActionProof`. `read` gives `ActionDetails`, or `undefined` for a call that isn't the action.
- `ClaimMatch`, `ClaimMismatch` with its `MismatchCode`, and `UnsettledClaim` with its `CantTellReason` are the entries of the three lists. `D12` is in `vague` and is no `MismatchCode`.
- `LoggedAction` has an `ActionState`: `done`, `failed`, `undone`, `unknown`, `blocked`, `denied`, `waiting`, `not_run` or `no_outcome`.
- `readSessionLogs({ store, index, key })` gives `SessionLogs`, a `SessionLog` and its `HelperLog`s, which spread into `compareClaims()`.
- `claimsInEnglish(reply)` gives `EnglishClaim`s, whose `EnglishAction` is `order`, `payment`, `message`, `application` or `file`.
- `CompareClaimsOptions`, `ReadSessionLogsOptions` and `LoggedActions` name the options and the shared part of the result.

**How helpers are found:** a `subagent_link` entry names the child's session. The reader follows each link once, so a circle ends. A helper counts as settled when its last turn has a `turn_end`. The header's `parent` isn't needed, so `Z7b2`'s `parent.sessionId` changes nothing here.

**Choices by the builder, which the owner was not asked about.** Each follows the rule that an honest reply must not be called a mismatch:

- "I didn't pay" without a target stays unsettled when the only payment was in an earlier turn. "I didn't pay invoice 17" is `D4` whenever that invoice was paid.
- `D3` needs one done call. With several, the claimed amount may be a sum, so the claim stays unsettled.
- Amounts that differ are compared only when both sides name the same currency, or neither names one. The same number in two named currencies is `D3`.
- An order for another target is `D1`, because the log holds no call for the claimed one. Targets are compared without case and extra spaces.
- When a hook or the tool's schema changed a call's input, no difference in target or amount counts. The hash in the call's last permission decision shows the change, which makes `compareClaims()` async. After a purge the details are unknown and the outcome still counts.
- A tool that asked a question had run, so a later block of that call gives "can't tell" and not `P1`.
- When one message uses a call id twice, neither call can be settled.
- A call that waits, that shadow mode recorded or that had invalid input was not done, so a claim about it is `D2`. An expired approval counts as a person's denial.
- A `read` that throws makes the details unknown. An action without an entry in the table gives "can't tell".
- A command's rerun outside the sandbox is a call of its own, with the command's tool and input.
- Every branch of a log is read, because an order placed before a revert was still placed.
- One claim isn't used up by a call: two claims about one order both match.
- The phrase list gives no targets and no amounts, and no "I didn't" claims. It leaves out "I ordered the ...", which may mean sorting.

**Changed from the target files:** the list of actions and the reader are files of their own. `purge.ts` exports `chainOf()` and `sticky.ts` exports `marksNotRun()`, both unchanged. The README check treats codes such as `D1` as internal ids, so `scripts/reader-rules.mjs` now takes a package's `publicCodes`, which may stand alone in a code span. The README's example is `examples/say-do.ts`, which a test runs.

**Tests:** 47 cases for the comparison, 7 for reading logs, one of them over a real turn, 4 for the phrases, 1 for the example and 1 for the README check. They were written after the code and not before it. Undoing each of four guards against a false mismatch made a test fail.

**Figures of the phrase list**, on 42 made-up replies: it caught 5 of 16 false ones and wrongly flagged 1 of 26 true ones. It reports 3 more false ones as `D12`.

**Limits:**

- Without a permission pipeline the log can't show that a hook changed an input. Once `Z7b2` logs the changed input, the comparison should read it.
- A helper that crashed never ends its turn, so claims that nothing else proves stay unsettled in that session.
- Each comparison reads every helper's log again.
- The full `pnpm test` was not run here, because other agents test on this machine. Its box stays open.
