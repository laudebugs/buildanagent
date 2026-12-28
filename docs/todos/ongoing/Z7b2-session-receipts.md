# Z7b2: Write receipts for what a session did

| Field | Value |
| --- | --- |
| ID | `Z7b2` |
| Status | `ongoing` |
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
| `packages/harness/src/harness.ts`, `session/runner.ts` | The setting, and the call at the end of a turn |
| `packages/harness/src/permissions/checks.ts` | Report each run's evidence, verdicts and reasons to the harness |
| `packages/harness/test/session/receipts.test.ts` | (new) Tests |

## Steps

- [x] Get the owner's answers to the questions that had to be settled before the start.
- [x] Build a receipt's seven steps from a session's log, with secrets blanked out and call ids made unique.
- [ ] Get the owner's answers to the questions below, and wait for `Z3b` to merge.
- [ ] Add the setting, sign and store each receipt, and write a missing one in the next turn.
- [ ] Blank out secrets, with a test for each step that can hold one.
- [ ] Handle a store that fails, and a turn that ends in a pause.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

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

`packages/harness/src/session/receipts.ts` turns the log of one turn, or of one code call, into the seven steps. Nothing calls it yet. The setting, the signing and the storing wait for these answers from the owner:

1. The setting's name and shape, where the app hears of a failed store, and what the store function gets.
2. Where the harness records that a receipt was written, and its hash. The next turn needs both to find a missing receipt and to continue the series.
3. Whether turns from before receipts were switched on get one.
4. What happens to a missing receipt when the app's key or store has changed.
5. When a turn that waits for days gets its receipt, if an action already ran, and what happens if nobody ever answers.
6. What the evidence and check steps say of a call that ran before a pause, when another process goes on after it.
7. What the goal says when the app wrote the turn's input, such as a scheduled prompt.
8. What a receipt keeps of a result that the log cut short.
9. Whether a command that a person allowed to run again outside the sandbox gets a receipt of its own.
10. Whether a fork of a waiting turn repeats, in its own series, an action that ran before the fork.
11. Which id a helper's receipt names when a later call of the parent turns out to have that id.

**Choices by the builder:**

- A receipt is about the calls that may have changed something and the calls that were refused. A read that ran is left out. Whether a tool may change something is what `mayHaveWritten()` says, as in the log.
- Ids are counted over every call of the turn, so an id doesn't depend on which calls the receipt is about. A blank id becomes `call`.
- When a rule or a person let a call run, a result whose `details` claim that it was refused doesn't count as a refusal, because a tool can write `details`.
- A picture whose data can't be read is replaced by a sentence.

`Z7b1` settles what a receipt covers. The log holds no evidence and no reason of a check, so a receipt written from the log alone calls them lost.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7b2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7b2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
