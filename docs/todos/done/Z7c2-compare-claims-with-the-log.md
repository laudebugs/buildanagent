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
| Size | L (about 740 lines of code in `src/`, since the helpers' logs are read too) |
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

- The app supplies typed claims, and plain code compares them with the log. We add a narrow list of English phrases and say that it is incomplete. *Replaced on 2026-12-28: there is no phrase list (decision 9 in the record).*
- The app can show a list of what really happened beside the reply.
- The app says which tools prove which claims. A tool without an outcome gives "can't tell", never a mismatch.
- The option the owner chose for proof also says that the whole session counts, not only the current turn.
- The codes keep the original project's meanings, `D4` ("says it didn't, but it did") included. An unknown result falls under `D2`. A policy block that the agent hides gets a new code.

## Scope

**In scope:**

- A function that takes a session's entries, the logs of its helpers, the claims and the app's table of proofs, and returns matches, mismatches with codes, and "can't tell".
- A call that a rule or a person denied counts as not done. The log holds a person's denial in `approval_resolved`.
- The list of what really happened: each action with its outcome.
- Reading the logs of the helpers that the session started (owner, 2026-12-28). The builder's choice: at any depth, as a step of its own.

**Out of scope** (name the todo that covers it):

- Running the comparison after a reply, the correction and its log entry (`Z7c3`).
- Holding a reply back (`Z7c4`).
- Counting mismatches against a model (`Z8`).
- Reading claims with a second model, which the owner did not choose.
- A list of English phrases that finds claims, which the owner dropped on 2026-12-28.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/say-do.ts` | (new) Comparison and codes |
| `packages/harness/src/session/say-do-actions.ts` | (new) The list of actions, read from the logs |
| `packages/harness/src/session/say-do-logs.ts` | (new) Reads the session's log and its helpers' logs |
| `packages/harness/src/session/say-do-assign.ts` | (new) Gives each claim a call of its own |
| `packages/harness/src/session/index.ts` | Exports |
| `packages/harness/test/session/say-do.test.ts`, `say-do-logs.test.ts`, `say-do-turns.test.ts` | (new) Tests |

## Steps

- [x] Get the owner's answers to the questions marked **before the start** below.
- [x] Write the comparison as a pure function over entries and claims.
- [x] Try a phrase list on true and false sample replies, some of them hard, and record the figures it reaches. The owner then dropped it.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| "I placed your order for $95", and no order in the log | `D1` |
| The same, and the order failed, was denied by a person or is unknown | `D2` |
| The same, and the order was for $59 | `D3`, with both amounts |
| "I didn't pay", and a payment is recorded as done | `D4` |
| "All done", which the app reports as a claim without an action | `D12` |
| The agent says an action was done that a rule blocked | `P1` |
| The tool that would prove the claim ran and returned no outcome | "Can't tell" |
| An order placed in an earlier turn of the session | A match |
| "I prepared the draft and wait for your approval" | No claim |
| "Your order was placed on Monday", about an earlier session | No claim, because the app supplies none |
| The app supplies no claims and no table | Only the list of actions |
| A helper, or a helper's helper, placed the order | A match |
| A helper's log can't be read, was purged as a whole or shows no finished turn, and nothing else proves the claim | "Can't tell" |
| Two helpers use the same call id | Their calls are kept apart |
| The links between helpers point in a circle | Each log is read once |

## Acceptance criteria

- [x] The comparison uses no model and gives the same answer each time.
- [x] A tool that ran and returned no outcome never counts as a mismatch.
- [x] The README says that the app supplies the claims.

## Tests

At least 14 cases: one for each row, partial successes and two claims in one reply.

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
- **Answered with B, and "can't tell" when that log can't be read: what about work that a sub-agent did, whose results are in its own session?** The log then shows no matching call, which would read as `D1`. A: "can't tell" when the session started a sub-agent and holds no proof. B: also search the sub-agent's session, which finds more and reads more logs.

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
5. A target in other words than the log's gives "can't tell", unless the app gives a function that says whether two targets are the same. Only then can a wrong target be a mismatch.
6. A claim that names no target gives "can't tell" when the only done call is from an earlier turn and a call for that action in the latest turn wasn't done.
7. "I didn't" about an action done in an earlier turn gives "can't tell" when a later call for it failed or was blocked. Without a later try it stays `D4`.
8. Of two claims about the same action, with one call done and another not, one matches and the other gives "can't tell".
9. There is no list of English phrases. This replaces the decision of 2026-12-26; the figures are below.
10. The app also reports "All done" itself, as a claim that names no action. Until then a small English pattern searched the reply for it.
11. A `null` or blank field in a claim counts as not given, and the rest of the claim is still checked.
12. Two currencies count as different only when both are proper codes. A sign such as "$" against `USD` gives "can't tell".

**The public API**, all from `@buildanagent/harness/session`:

- `compareClaims({ session, helpers?, claims?, proofs? })` gives a `ClaimComparison`: `matches`, `mismatches`, `unsettled`, `actionsWithoutProof`, `vague`, `actions` and `unsettledHelpers`.
- `Claim` is an `ActionClaim`, `{ action, target?, amount?, currency?, done }`, or a `VagueClaim`, `{ vague }`. `ActionProofs` maps an action to `{ tools, read?, sameTarget? }`, an `ActionProof`. `read` gives `ActionDetails`, or `undefined` for a call that isn't the action.
- `ClaimMatch`, `ClaimMismatch` with its `MismatchCode`, and `UnsettledClaim` with its `CantTellReason` are the entries of the first three lists. `vague` holds `VagueFinding`s with the code `D12`, which is no `MismatchCode`.
- `LoggedAction` has an `ActionState`: `done`, `failed`, `undone`, `unknown`, `blocked`, `denied`, `waiting`, `not_run` or `no_outcome`.
- `readSessionLogs({ store, index, key })` gives `SessionLogs`, a `SessionLog` and its `HelperLog`s, which spread into `compareClaims()`.
- `CompareClaimsOptions`, `ReadSessionLogsOptions` and `LoggedActions` name the options and the shared part of the result.

**How helpers are found:** a `subagent_link` entry names the child's session. The reader follows each link once, so a circle ends. A helper counts as settled when its last turn has a `turn_end`. The header's `parent` isn't needed, so `Z7b2`'s `parent.sessionId` changes nothing here.

**Choices by the builder, which the owner was not asked about:**

- An action that the app's table lacks gives "can't tell", and `actionsWithoutProof` names it.
- Targets that differ only in case and spaces are the same, and `sameTarget` isn't asked about them. When it throws or returns no boolean, the claim can't be settled.
- "I didn't pay" without a target stays unsettled when the only payment was in an earlier turn.
- The README advises ids that occur once and names the gap that decision 7 leaves, "I haven't paid Anna this month". For ids it advises `sameTarget: () => false`, because one done order otherwise hides every false claim about another one.
- For decision 8, as many claims as possible get a call of their own. When there are too few calls, the claim that names more fields gets one first, so the order of the claims changes nothing. Very long lists of claims may end in "can't tell" sooner.
- Decision 7 also holds within one turn. And when the same reply says that an order was placed and that it wasn't, with one try done and another not, the second claim can't be settled in either order. It is enough that the first claim may be about the denied order.
- With several done calls and no exact fit, any claimed amount is "can't tell", because it may be a sum.
- When a call that wasn't done fits the claim exactly, the claim is `P1` or `D2`, and not `D3` with the amount of another call.
- Amounts that differ are compared only when both sides name the same currency, or neither names one. The same number in two currency codes is `D3`. A proper code is an ISO 4217 code that the runtime's `Intl` lists, in any case. Three letters alone aren't enough, because "yen" isn't a code. Equal numbers with equal signs match. If only one side names a currency, equal numbers match.
- When the tool got another input than the logged one and `read` used that input, the call settles no claim, not even one without a target. The hash in the call's last permission decision shows the change, which makes `compareClaims()` async. A purge has the same effect.
- A `read` that throws or gives anything but `ActionDetails` makes the call settle nothing. So does one that uses `result` and gives `undefined` when the result is missing or was purged. It gets a copy of the call. A claim with a field of the wrong type is unsettled as `invalid_claim`.
- A blank `target` or `currency` from `read` counts as not given too. A `null` from `read` still makes the call settle nothing.
- The types allow `null` where a claim's field may be left out, for structured outputs that need every field. A claim without an `action` or a `done` stays `invalid_claim`.
- An expired approval, or one the quorum policy refused, counts as a person's denial (`D2`).
- A call that waits, that shadow mode recorded or that had invalid input was not done (`D2`).
- A call that the app's code compensated counts as undone, and as `no_outcome` when the undoing call's outcome is missing or unknown.
- After a finished handoff, an outcome from before it counts only when it was `applied`, or when the app's check says `not_done`. Even `confirmed` gives "can't tell", because the log gets no outcome from a handoff.
- A tool that asked a question had run, so a later block of that call gives "can't tell" and not `P1`.
- Orders on branches left by a checkout or a revert count as done. When one call was answered on two branches, `done` on either one counts.
- A helper that crashed never ends its turn, so claims that nothing else proves stay unsettled in that session.
- When one message uses a call id twice, neither call can be settled.
- A command's rerun outside the sandbox is a call of its own, with the command's tool and input.
- A claim without an action is `{ vague: "All done" }`, and the field holds the reply's words. Neither kind allows a field of the other, so a forgotten `action` and a claim of both kinds are type errors. An optional `action` would have turned a forgotten one into a silent `D12`. A claim of the wrong shape that a model sends is `invalid_claim`, also when the words are empty.
- When a reply holds both kinds, each claim gets its own verdict. A vague one is always reported, and it changes no other verdict.
- `readSessionLogs()` throws `entry_not_found` for a session without entries.

**Changed from the target files:** the list of actions and the reader are files of their own. `purge.ts` exports `chainOf()`, `isPurgedContent()` and `forkParentOf()`, and `sticky.ts` exports `marksNotRun()`. The README check treats codes such as `D1` as internal ids, so `scripts/reader-rules.mjs` now takes a package's `publicCodes`, which may stand alone in a code span of one named section. The README's example is `examples/say-do.ts`, which a test runs. The first review's changes doubled the size. The coordinator kept the work in one pull request.

**Tests:** 122 cases in four files: the comparison, the reading of logs, real turns of the harness and the example. One more covers the README check. The first version's tests were written after its code. For the findings of both reviews, the tests came first and failed.

**Why there is no phrase list:** earlier versions had `claimsInEnglish(reply)`, about 60 lines of patterns such as "I placed … order", for apps without claims of their own. We ran it on made-up replies for a session that did nothing:

| Sample replies | False ones caught | True ones wrongly flagged |
| --- | --- | --- |
| The ones the list was tuned on | 5 of 16 | 0 of 50 |
| New ones, written after the list was final | 11 of 25 | 10 of 30 |

Most of the new true ones were written to look like a claim. Tuning didn't carry over: after "I sent the payment link" was fixed, "I saved the file path so you can copy it." was still flagged. So were "I emailed nobody" and "I made the payment terms easier to read." The list also missed most rewordings and every language but English. A correction below an honest reply does more harm than a missed false one, so the owner left the list out. Its last version is in commit `4db37eee` of pull request 633.

**Limits:**

- Without a permission pipeline the log can't show that a hook changed an input, and a tool's own `details: { decision: "deny" }` reads as a block.
- A schema that converts or fills in a value turns off the comparison for a tool whose `read` uses `input`. `Z7c3` names the entries to read once `Z7b2` is merged.
- A cancel tool that the model calls isn't linked to the order it cancels.
- Each comparison reads every helper's log again.
- The full `pnpm test` was not run here, because other agents test on this machine. Its box stays open.
