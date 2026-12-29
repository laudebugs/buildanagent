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
- A text that the app wrote is kept as the goal and marked as the app's.
- A receipt holds a result as the log shortened it.
- A command that runs again outside the sandbox gets a receipt of its own.
- When a waiting session is copied, only the original's receipts show what ran before the copy.
- A helper's receipt is written when the main turn ends.

**What the owner decided on 2026-12-28, after the first review:**

- What the checks saw and said is saved in the session log before a turn waits, with the known secrets removed. A receipt then shows it after a normal restart too, and `lost` appears only after a crash. This replaces the earlier answer for a restart during a pause.
- New receipts get format version 2. Updated verifiers check versions 1 and 2. Version 1 receipts stay valid and keep their meaning, and an older verifier answers `unsupported_version`.
- When an app's code changes a tool's input, the changed input is saved in the log before the tool runs, with the known secrets removed. The receipt shows the input that ran, also after a crash.
- An app can mark a text that it sends during a turn as its own. Without the mark, the text counts as the person's.
- A turn that is answered after the session went on gets a second receipt with only what is new. Both name the same turn.
- When the store refuses a receipt, the harness tries again with the next turn. The receipt stays the same, byte for byte.
- Waiting for the store has a time limit that apps can change. After it, the turn goes on, the app gets the error, and the receipt counts as not stored. Stopping the turn ends the wait too.

**What the owner decided on 2026-12-28, after the second review:**

- Stopping a turn still leaves up to 1 second for its receipt to be stored.
- When a call's data is purged while its receipt still waits for the store, the receipt is deleted too. The series then shows a gap, and the app is told why.
- When the secrets can't be read as a changed input is to be saved, the tool still runs, and the log says only that the input was changed.

**What the owner decided on 2026-12-28, after the third review:**

- A purge leaves a small mark in the log, only in sessions with receipts. It says that something was deleted, not what. Deleted data never comes back in a later receipt.
- When a turn waits for the answer (`blockingApprovals()`), the answer goes into the log, as for a turn that continues later. The receipt then shows who allowed or refused the call.

**What the owner decided on 2026-12-28, after the fourth review:**

- An answer given on the spot with `by: "policy"`, the name that stands for the harness's own rules, is refused.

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
| `packages/protocol/src/entries.ts` and its schemas | Four entry types, and `parent.sessionId` |
| `packages/agent-safety/src/receipt-format.ts` | Version 2, with the mark `writtenBy: "app"` |
| `packages/sdk/src/run.ts` and its neighbours | `inputOrigin` of a steer and a follow-up |
| `packages/harness/src/session/purge.ts` | Empties what the log keeps for a marked call's receipt |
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

The rows follow the owner's answers above and the builder's choices in the Implementation Record.

| Input | Expected |
| --- | --- |
| A turn that only read, with nothing refused | No receipt |
| A purchase that a person approved | Seven steps, with the card and who approved it |
| A purchase under a lease | The approval step names the lease |
| A purchase whose outcome is unknown | A receipt whose effect step says unknown |
| A turn pauses for approval and resumes in another process | One receipt, with the checks of the last decision |
| The secrets can't be read when a turn is about to wait | Nothing is saved, the app gets the error, and the process that asked still knows the checks |
| The app's code changes an input, and the process dies in the tool | The receipt shows the changed input |
| The secrets can't be read when the app's code changed an input | The tool runs, and the log says only that the input changed |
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
| The app's store fails | The turn succeeds, the app gets the error and the finished receipt, and the next turn passes the same receipt again |
| The store fails for several receipts, and the process restarts | Each goes to the store again as it was signed, the oldest first and before new ones, and the series holds |
| The store never answers | Each turn waits for one limit, and `onError` hears once of each receipt |
| The store answers after the limit | Its answer counts, and it isn't asked again |
| The turn is stopped while it waits for the store | The store has one more second, and then the next turn tries again |
| The secrets can't be read, a call is purged, and the secrets can be read again | The receipt shows nothing that was deleted, and the other calls keep their checks |
| A purge marks a waiting call that had no input | The log notes the purge, and the receipt shows nothing of the call's checks |
| A tool returns the text that a purge writes | The call doesn't count as purged |
| A turn waits on the spot, and a person allows or refuses the call | The log and the receipt hold the answer and who gave it |
| A classifier answers on the spot | The receipt names the classifier, and the denial lockout doesn't count the answer |
| The turn is stopped while it waits for the answer | The log holds no answer |
| An answer on the spot is signed `policy` | The log doesn't get it, the call doesn't run, and the app reads why |
| The process dies right after an allow given on the spot | The call doesn't wait any more, and its outcome is unknown |
| The process dies with one call allowed and another still waiting | The other one can be answered, and the allowed one doesn't run again |
| `resolve()` logs that other call's yes, and the process dies again | The call still waits, so a person can allow it again |
| A later turn uses the id of a call that was allowed, and the process dies or the call still runs | The old request isn't listed, and a yes sent for it is refused |
| One message uses a call id twice, and one of the two calls is purged | The receipt says `lost` for the checks of both |
| A session goes back to an earlier entry and is then purged | The next turn records no crash |
| A person allows a call, and the app's own `recheck` then refuses it | The receipt shows the call with no effect |
| A turn stops because it would lose a gate's `recheck` | The calls that never ran aren't in a receipt |
| A turn writes a receipt that a crash left, and its own, and the store never answers | The turn waits for one limit, and the app gets both receipts |
| A purge marks a call whose receipt the store has yet to take | The log's copy of the receipt is emptied, nothing is stored, and the app hears why once |
| The signer fails at the end of a turn, and the process then restarts | The receipt of the next turn's process shows what the checks saw and said |
| A helper is done, its parent waits, and the process restarts | The helper's receipt shows what its checks saw and said |
| An input holds half a character | The tool runs as it does without receipts |
| The store never answers, and three helpers have receipts too | The turn waits for one limit |
| `secrets` never answers, and three helpers with checks run one after another | The turn waits for one limit, or for one second once it is stopped |
| A person goes back to an answered pause and answers differently | A second receipt with only what is new |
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
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Implementation Record

With `createHarness({ receipts })`, a session now signs a receipt for each turn, each call by the app's own code and each rerun outside the sandbox, when it acted or was refused. The owner's answers are in Context.

**What was built:**

- `receipts.ts` builds the seven steps from the log. `receipt-writer.ts` decides when receipts are written.
- `receipt-series.ts` finds what is missing, signs it, passes it to the app's store, notes it in the log, and passes what the store refused to it again.
- `receipt-host.ts` calls the app's functions with the time limit and the turn's signal.
- `receipt-memory.ts` keeps what the log doesn't hold until the receipt is written or the log holds it: the evidence, the checks' findings and the reasons. `createChecks()` and the pipeline pass it on inside the package, with no new public API.
- `receipt-saving.ts` writes that memory to the log before the session waits for a person, and a changed input before its tool runs.
- The log has four new entry types, `receipts_switched`, `receipt_written`, `receipt_data` and `call_purged`. Versions from before them refuse a log that holds them.
- Receipts have version 2, and the goal can mark a text or picture with `writtenBy: "app"`. In a version 1 receipt, the mark is `malformed`.
- `run.steer()` and `run.followUp()` take `inputOrigin`.

**Choices by the builder, which the owner was not asked about:**

- A receipt's id is a hash of the user, the session and the last log entry it covers. The same missing receipt therefore gets the same id in every process, and `store` must return the receipt it holds.
- `receipt_written` holds the turn's id, the last entry covered, the receipt's id and hash, and whether the store took it. A receipt that the store refused is in the series too.
- `receipts_switched` marks where receipts start and stop.
- The turn waits for `store`.
- `session_header.parent.sessionId` names a helper's parent. A helper from before it names the parent's file instead.
- A helper writes receipts only when its own harness has the setting. A helper of a turn that nobody ends has no receipt, like the turn itself.
- The names: `inputOrigin: "user" | "operator"` for a steer and a follow-up, as for a turn, and `receipts.timeoutMs` for the limit. It is a whole number from 1 to 60,000, and 5,000 when left out. The error has the code `receipt_timeout`.
- One entry type, `receipt_data`, holds all three kinds of saved text, cut into parts where a store limits an entry's size.
- When the secrets can't be read as a turn is about to wait, no text goes to the log.
- The time limit holds for `secrets` and the signer too, and not only for the store.
- A store that answers late doesn't lead to two receipts: its answer counts at the next turn.
- The second that a stopped turn leaves is one for all its receipts, its helpers' included. It runs from the stop when that comes while receipts are being written, and otherwise from when the writing begins. When several helpers write at the same time, it passes once. A turn that first writes what a crash left has the same second for both.
- When a session is opened again, the process drops what it still holds of each purged call: the evidence, the verdicts, the reason and the changed input. The receipt then says `lost` for that call, and the session's other calls keep theirs. It reads which calls those are from the purge's marks, and never from emptied entries.
- The mark is an entry of its own, `call_purged`, with the id of the entry that made the call. A call id wouldn't do, because a provider can use one twice.
- A session counts as one with receipts when its log has a `receipts_switched` entry, on or off. `purgeSession()` knows no harness, and only such a session's process keeps anything for a receipt.
- The marks are written in the same new file as the emptied entries, before the pointer moves to it. A purge that fails halfway therefore leaves the old log, with neither. When there is nothing to empty, the purge only appends the mark, and still returns `purged: false`.
- No released version writes receipts, so every session with receipts that was purged has the marks. A log that was purged before them reads as it did.
- An answer given while the turn waits is an `approval_resolved` entry like any other, so no reader needs a new rule. The SDK tells the harness of it through an internal link once the answer has passed its check. If the log can't take it, the call doesn't run.
- After a crash, a call that was allowed on the spot counts as one that may have run, as after a resume. A resume first gives such a call a result that says so, because the SDK refuses a context with a call that nothing waits for.
- A resume of a crashed turn first gives that turn its `turn_end`, `aborted`, and only then writes the answers. If the process dies right after them, the calls still wait. A session whose HEAD was moved into the middle of a turn gets no such end, so there a yes that a crash leaves still counts as may have run.
- An answer signed `policy` is refused for a yes and a no, before the log gets it, and the turn goes on without the call. The app reads why in a `hook_error` event.
- A request belongs to the latest call before it in the log that has its call id. `openCallsOf()` in `open-calls.ts` pairs them, and every reader of open calls uses it. `resolve()` reads the log anew each time, so an answer to a request that an app was shown earlier is refused with `approval_not_pending` once that call has its result or a later message was made.
- Two calls of one message with one id are no better off than before. No call runs without a yes, but the waiting one can't be answered. `Z16` asks the owner what should happen.
- When calls of one turn share an id and one is purged, the process drops what it holds of each, because nothing says for certain which of them it is about.
- Refusals given to `blockingApprovals()` count towards the denial lockout. An answer with no `by` counts as a person's.
- The denial lockout skips a classifier's answers, as the README already said that only a person's denials count.
- Once `store`, `secrets` or the signer gave no answer, it isn't asked again for the other receipts that the same turn writes, also those that a crash left. That holds for the turn's helpers too, even when their harness has functions of its own. Only a changed input asks `secrets` again, each time with a limit of its own.
- When a receipt can't be written at the end of a turn, the log saves what only this process knows: the decisions' checks and reasons, whether a tool ran whose result reads as if it hadn't, and that a stopped turn didn't crash. The last two need no secrets.
- `onError` tells of a purged receipt with the code `receipt_purged`, at the end of the session's next turn, because `purgeSession()` knows no harness. A second `receipt_written` entry with `stored: false` notes it, so the app hears of it once, whatever process goes on.
- `onError` hears of a refused receipt once in each process, however often it fails.
- A receipt that keeps failing doesn't hold up the ones after it.
- A purge can't see which calls a refused receipt holds, so it empties each copy from after the marked call.
- An input that couldn't be saved is replaced by a sentence in the receipt of another process.
- A tool without any permission decision that claims a refusal counts as run after a crash. A refusal by an app's own hook then reads `not_reported` too.
- Several `createChecks()` for one call put their evidence in one list. Evidence with no JSON form is replaced by a sentence.
- Reads aren't listed. What the app gave the checks stands in the evidence step, so the facts of a read that a check relied on show there.
- A tool that claims a refusal after a rule or a person let the call run shows as `not_reported`, with the tool's text.

**Tests:** four tests kill a second process with `SIGKILL`: inside the tool, before the store, after it, and after the store refused the receipt. Before the first review, twenty-two mutations of the main rules were tried, and two survived because another rule gives the same result. After it, more than forty others were tried on the new rules. Seven survived at first. Six of them led to new tests, which now catch them. The last one lists a copied session's waiting code call as missing, and the rule that leaves out inherited entries then gives the same result. The code of the first half was written before its tests. After the review, most tests came first, and those for the lease, for a tool's claim and for a workflow step's id came after the code. After the second review, the tests came first, and they caught all eight mutations tried on the new rules. After the third, they came first again. Of eighteen mutations on the purge and the shared wait, five survived at first, and each led to a new or sharper test. Then `Z14` was merged, and the answers given on the spot went into the log. Of fourteen mutations on that code, five weren't caught by a fitting test at first. Four led to new tests, and the fifth showed a line that did nothing, which is gone. After the fourth review, the tests came first again. Of fourteen mutations, five survived at first, and each led to a new or sharper test. After the last look, the tests came first too. Of nine mutations on how requests and calls are paired, three survived at first, and each led to a new test.
