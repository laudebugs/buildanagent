# Z7b2: Write receipts for what a session did

| Field | Value |
| --- | --- |
| ID | `Z7b2` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z3b, Z7b1, Z7c1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7b2-session-receipts` |
| PR title | `feat(harness): write signed receipts for a session's actions` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z7b1` defines the receipt, `Z3b` supplies real evidence and verdicts, and `Z7c1` records whether an action was done.

## Goal

Give the owner a record of what the agent did outside, which stays readable when the log is gone. The harness builds a receipt from the session, for the turns that `Z7b1` settles, blanks out known secrets, signs it and hands it to a store that the app supplies.

## Context

- `packages/harness/src/session/purge.ts`: a purge rewrites log entries on purpose. A receipt keeps the text.
- `packages/harness/README.md`, on `scrubSecrets()`: it removes only the secrets it is told about, and the app applies it before each append.
- `packages/harness/src/permissions/checks.ts` (from `Z3b`): the hook runs again after an approval, so the verdicts of the last decision exist in the process that runs the call.

**What the owner decided on 2026-12-26:**

- Receipts hold the full text. The owner accepts that data deleted from the log lives on in them.
- They are kept apart from the log, in a place the app gives. Known secrets are blanked out as in the log.
- If private data is deleted from the log, the app must delete it from the receipts too.

**What the owner decided on 2026-12-27, in `Z7b1`:**

- A turn with an outside action or a refusal gets one receipt, and so does each action of the app's own code.
- Each session has its own series. A helper agent's receipts name what started its session.
- A receipt always says whose session it was, or "none".
- A step whose record a crash took says `lost`, and a tool that ran and didn't say what it did leaves `not_reported`.
- A picture is kept as its type and SHA-256. This todo computes the hash.

**What the owner decided on 2026-12-28, in `Z7b1`:**

- Call ids are unique within a receipt, and this todo makes them so. A repeat becomes, for example, `call_0#2`, and a blank id gets one. A new id must not be another call's.
- The approval step can say that an earlier answer covered the call: who gave it, when, the card shown, and whether it held for the run or the session.
- An earlier answer that allowed a command prefix names it in `commandPrefix`, as the allowance in the log holds it.
- The approval that a person gave for the run or the session also says so in `heldFor`, and names an allowed command prefix in `commandPrefix`.
- The approval step can hold a lease and the person's later answers for the same call.
- When a call has several permission decisions, the receipt holds the last one.
- An empty list of messages, checks or answers is refused. Write `none`.
- An effect says `isError: true` when the log's `isError` is true.
- `turnId` is the id of the run that began the turn.
- A forked session starts a new series. The receipt doesn't say that the session was forked; the session log does.

**What the owner decided on 2026-12-28, for this todo:**

- If the app's store fails, the turn still succeeds, because the action has already happened. The app gets the error and the finished receipt, so it can store the receipt later.
- When the program dies after an action and before its receipt, the next turn writes the missing one from the log. That receipt says that what was checked was lost.
- When a call has several permission decisions, the receipt holds the last one.
- The setting is `receipts: { signer, store, secrets, onError }`. If a secret can't be removed, nothing is stored, and the app gets the error.
- The session log notes each written receipt.
- Turns from before the setting get no receipts.
- A missing receipt is written with today's key and today's store.
- The receipt is written when the turn ends, also when the turn waits for an answer in between.
- When the server restarts while a turn waits, the receipt says that what was checked is lost.
- A text that the app wrote is kept as the goal and marked as the app's.
- A receipt holds a result as the log shortened it.
- A command that runs again outside the sandbox gets a receipt of its own.
- When a waiting session is copied, only the original's receipts show what ran before the copy.
- A helper's receipt is written when the main turn ends.

**Where the log and the format differ:**

- A helper's `parent.callId` must be the id that the parent's receipt gives that call, so make it by the same rule, also when the helper's receipt is written first.
- A permission decision with `by: "sticky"` names an `approval_resolved` entry in its rule, `sticky:<entry id>`. That entry holds the scope in `sticky`, the time and `by`. The card is on the `approval_requested` entry with the same request id (`packages/harness/src/session/sticky.ts`).
- The format takes a time only as `toISOString()` writes it. Convert the log's times to that form.
- One call can have several permission decisions, for example `ask` and then `allow` after the approval, and the format holds one. It holds the last (owner, 2026-12-28).
- Signing replaces broken characters, and two broken call ids can then become the same. Make the ids unique after that replacement.

A permission decision in the log holds no reason. Take the policy item's `reason` from the harness when it has one, and otherwise leave the field out.

## Scope

**In scope:**

- A setting on the harness with the signer, the store and the known secrets.
- Build the seven steps from the session's entries and the last decision's checks.
- Have the checks of `Z3b` report each run's evidence, verdicts and reasons to the harness.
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
| `packages/harness/src/session/receipt-*.ts`, `own-log.ts` | (new) When a receipt is written, and what the process remembers until then |
| `packages/harness/src/permissions/decision-notes.ts` | (new) Evidence, findings and reasons of a decision, inside the package only |
| `packages/harness/src/harness.ts`, `session/runner.ts`, `code-call.ts`, `approvals.ts`, `sandbox/escalation.ts` | The setting, and the calls at the end of a turn, a code call or a rerun |
| `packages/protocol/src/entries.ts` and its schemas | Two entry types, and `parent.sessionId` |
| `packages/agent-safety/src/receipt-format.ts` | The mark `writtenBy: "app"` |
| `packages/harness/src/permissions/checks.ts` | Report each run's evidence, verdicts and reasons to the harness |
| `packages/harness/test/session/receipts.test.ts` | (new) Tests |

## Steps

- [x] Get the owner's answers to the questions that had to be settled before the start.
- [x] Build a receipt's seven steps from a session's log, with secrets blanked out and call ids made unique.
- [x] Get the owner's answers to the questions below, and wait for `Z3b` to merge.
- [x] Add the setting, sign and store each receipt, and write a missing one in the next turn.
- [x] Blank out secrets, with a test for each step that can hold one.
- [x] Handle a store that fails, and a turn that ends in a pause.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

The rows follow the owner's answers above.

| Input | Expected |
| --- | --- |
| A turn that only read, with nothing refused | No receipt |
| A purchase that a person approved | Seven steps, with the card and who approved it |
| A purchase under a lease | The approval step names the lease |
| A purchase whose outcome is unknown | A receipt whose effect step says unknown |
| A turn pauses for approval and resumes in another process | One receipt, with the checks of the last decision |
| Two calls with the id `call_0`, and a third whose real id is `call_0#2` | Three different ids, and the third keeps its own |
| A call with a blank id | It gets an id that no other call has |
| A call that an earlier answer covered, for the run or the session | The approval step says who answered, when, and with which card |
| A call that a person allows for the run or the session | The approval step holds `heldFor`, and `commandPrefix` when they allowed a prefix |
| A command that an allowed prefix covered | The approval step also holds `commandPrefix`, with the words from the allowance |
| A helper's receipt, written before the parent's, for a call whose id is relabelled | `parent.callId` is the id that the parent's receipt gives the call |
| A purchase under a lease, and then the shop asks for a login | The approval step holds `leaseId` and the handoff in `answers` |
| A call that a rule asked about and a person then approved | The policy step holds the last decision |
| A log time in another form, such as one with an offset | The receipt holds it as `toISOString()` writes it |
| A tool that returned an error | The effect says `isError: true` |
| A known secret in a tool's result | Blanked out, and the receipt verifies |
| The session is purged | The receipt still verifies and still holds the text |
| The process dies after the action and before the receipt | The next turn writes one whose evidence and check steps say `lost` |
| The app's store fails | The turn succeeds, and the app gets the error and the finished receipt |
| The secrets can't be read | Nothing is stored, the app gets the error, and the next turn tries again |
| Two processes go on with one session and write the same missing receipt | Both use one id, and the store keeps the first |
| The process dies after the store took the receipt and before the log noted it | The next turn passes the same id again, and the series goes on from the receipt that the store holds |
| The app changes its key while a receipt is missing | The new key signs it, and the series goes on |
| A waiting turn is left behind, and someone answers it later | A second receipt of the same turn, with only what is new |
| A helper goes on after the parent's turn has ended | It writes its later receipts itself |
| A helper of a helper | Its receipts are written when that helper's turn ends |

## Acceptance criteria

- [x] Every action with a recorded effect appears in exactly one receipt.
- [x] No known secret appears in any step.
- [x] The docs on purging name the app's duty.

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

No question for the owner is open. The first half ended with eleven, and Context holds the answers.

**Choices by the builder:**

- A receipt is about the calls that may have changed something and the calls that were refused. A read that ran is left out. Whether a tool may change something is what `mayHaveWritten()` says, as in the log.
- Ids are counted over every call of the turn, so an id doesn't depend on which calls the receipt is about. A blank id becomes `call`.
- When a rule or a person let a call run, a result whose `details` claim that it was refused doesn't count as a refusal, because a tool can write `details`.
- A picture whose data can't be read is replaced by a sentence.

`Z7b1` settles what a receipt covers. The log holds no evidence and no reason of a check, so a receipt written from the log alone calls them lost.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7b2`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7b2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Implementation Record

With `createHarness({ receipts })`, a session now signs a receipt for each turn, each call by the app's own code and each rerun outside the sandbox, when it acted or was refused. The owner's answers are in Context.

**What was built:**

- `receipts.ts` builds the seven steps from the log. `receipt-writer.ts` finds what is missing, signs it, passes it to the app's store and then notes it in the log.
- `receipt-memory.ts` keeps what the log doesn't hold until the receipt is written: the evidence, the checks' findings, the reasons, and the input that a tool ran with. `createChecks()` and the pipeline pass it on inside the package, with no new public API.
- The log has two new entry types, `receipts_switched` and `receipt_written`. Versions from before them refuse a log that holds them.
- The goal can mark a text or picture with `writtenBy: "app"`. The receipt's `version` stays 1, because a receipt without the mark keeps its meaning and still verifies. `verifyReceipt()` from before the mark calls a receipt with the mark `malformed`.

**Choices by the builder, which the owner was not asked about:**

- A receipt's id is a hash of the user, the session and the last log entry it covers. The same missing receipt therefore gets the same id in every process, and `store` must return the receipt it holds.
- `receipt_written` holds the turn's id, the last entry covered, the receipt's id and hash, and whether the store took it. A receipt that the store refused is in the series too, and the harness doesn't store it again.
- `receipts_switched` marks where receipts start and stop.
- The turn waits for `store`.
- `session_header.parent.sessionId` names a helper's parent. A helper from before it names the parent's file instead.
- A helper writes receipts only when its own harness has the setting. A helper of a turn that nobody ends has no receipt, like the turn itself.
- When a waiting turn was left behind and someone answers it later, a second receipt of that turn holds what is new.
- Several `createChecks()` for one call put their evidence in one list. Evidence with no JSON form is replaced by a sentence.
- Reads aren't listed. What the app gave the checks stands in the evidence step, so the facts of a read that a check relied on show there.
- A tool that claims a refusal after a rule or a person let the call run shows as `not_reported`, with the tool's text.

**Tests:** three tests kill a second process with `SIGKILL`: inside the tool, before the store and after it. Twenty-two mutations of the main rules were tried. Two survive. One skips the check for a receipt that is already noted, and a second rule, which leaves out calls that a receipt covers, gives the same result. The other writes a cut-off code call early, and the harness already settles such a call before the next one. The code of the first half was written before its tests. So was the code that a few extra tests and the crash tests cover.
