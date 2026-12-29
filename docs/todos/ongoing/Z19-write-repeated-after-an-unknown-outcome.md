# Z19: Protect a write with an unknown outcome from going out twice

| Field | Value |
| --- | --- |
| ID | `Z19` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z16 |
| ADRs | None |
| Branch | `todo/Z19-write-repeated-after-an-unknown-outcome` |
| PR title | `feat(harness): protect a write with an unknown outcome from going out twice` |
| Size | M (200–500 changed lines) |
| PR | — |

## Goal

A write can go out without anyone learning what became of it: the program crashes, the request times out or fails in another way after it was sent, or the user stops the turn. If the model then asks for the same write again, it can go out twice, for example as a second email or a second refund. This todo protects every write without a business key whose outcome is unknown, within its session and whichever provider the model comes from. On 2026-12-29, the owner chose to merge `Z16` with these cases open, and to build this todo after the current work.

## Context

**The case, step by step:**

1. The model calls a tool that writes and has no business key. The write goes out.
2. Its result stays unknown, in one of three ways:
   - **A crash:** the process dies before the result is logged. The next turn gives the call the outcome `unknown`.
   - **A timeout or another failure after the request was sent**, such as a lost connection or a 5xx answer: the tool throws, or its own code reports `unknown`. The turn goes on.
   - **An abort:** the user stops the turn in the middle of the write. The next turn goes on.
3. After a crash, or with the outcome that `guardedWrite()` builds itself when the write throws, the model reads that the write may have taken effect and that it must check first. With other tools, it may read less. For example, a tool without `guardedWrite()` that throws only says that it failed.
4. The model calls the tool again anyway, with the same input. The call has a new id, so its effect key is new too, and the write goes out a second time.

**A retry with the same key goes out twice as well.** A tool's `onError` or `toOutcome` can report an `unknown` or `partial` write with `retry: "same_key"`. `guardedWrite()` itself reports `unknown` with that rule when it finds the same call still running (`IN_PROGRESS`). Without a business key, only one call that runs twice at once gets there, so that is rare. The model then reads "Retrying this same call is safe; it takes effect at most once." The sentence is wrong without a business key, because the model's new call never has the old key. A `same_key` retry is harmless after `not_applied`, since nothing took effect.

**Why it is open:** with a provider that sends unique ids, it was always so. With one that counts from zero, the second call could have the first one's id by chance, and `guardedWrite()` then stopped it. `Z16` gives every call its own id, so that chance is gone. Four tests in `packages/harness/test/session/repeated-ids.test.ts` show the crash, the timeout, the abort and the retry with the same key.

**What already protects a write:** a business key gives both calls the same effect key, so `guardedWrite()` finds the first attempt. The tool's author has to set it.

**What the log knows when the second call arrives:**

- The first call's tool and input, the decision that let it run, and the person's answer if there was one.
- Its result, with the outcome `unknown`. After a crash, its reason is `WRITE_INTERRUPTED`, and `isInterruptedResult()` in `packages/harness/src/session/resume.ts` recognises it.
- The new call's tool and input. `permission_decision` holds a hash of the input that each decision covers, so two calls can be compared.

**What the log doesn't know:**

- Whether the first write went out, or the tool had even started.
- Whether the second call means the same write. The same input can be a new wish, and other words can be the same message.
- Whether a check that the model made in between settled the question.

**What the effect store knows:** a tool that uses `guardedWrite()` left a record under the first call's key, with the operation and the hash of the input. The record is `started` after a crash in the middle of the write, and `settled` as `unknown` when the write threw. `EffectStore` finds a record only by its key, and the new call has another key.

## Scope

**In scope:**

- A write without a business key whose outcome is unknown after a crash, a timeout or another failure after the request was sent, or an abort, and a later call that may repeat it.
- An `unknown` or `partial` outcome that allows a `same_key` retry, `IN_PROGRESS` included, and the sentence that the model reads for it.
- A repeat in the same turn, as after a timeout, and in a later one.
- Turns, resumed turns and other processes that go on with the session.

**Out of scope:**

- Writes with a business key. They are protected.
- A repeat in another session. Only a business key can tell.

## Ways to protect it

They can be combined. The owner chooses.

| Way | What it gives | What it costs |
| --- | --- | --- |
| **Ask a person first.** A call that may repeat a write with an unknown outcome waits for a yes, and the question says why. | It works with every tool and provider, and the decision is a person's. | One more question after each unknown outcome. An app with nobody to ask needs another answer. An earlier "allow for the session" must not cover the call. |
| **Refuse the call** until something shows what became of the first write. | It works without a person. | A write that never went out stays blocked, unless there is a way to clear it. |
| **Look the first write up.** The harness hands the first call's effect key to the tool, and `guardedWrite()` then uses the tool's `reconcile`. | It can settle the question without a person. | It works only for tools with `guardedWrite()` and a way to check. The new call has to be tied to the first one, which may be a wrong guess. |
| **Require a business key** for every tool that writes. | It also covers other sessions, and a changed wording if the key is chosen well. | It breaks tools that have none today, and some writes have no natural key. |
| **Leave it at the advice** that the model reads now. | Nothing to build. | The write can still go out twice. |

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/resume.ts` | Find the writes whose outcome is unknown |
| `packages/agent-safety/src/render.ts` | What the model reads about a `same_key` retry, if the owner chooses to change it |
| `packages/harness/src/permissions/` | Decide a call that may repeat one, if the owner chooses to ask or refuse |
| `packages/harness/test/session/repeated-ids.test.ts` | Change the four tests that show the cases today |

## Steps

- [ ] Get the owner's answers to the questions below.
- [ ] Write a failing test for each edge case.
- [ ] Build the choice.
- [ ] Update the docs and TSDoc, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

What each one should do follows from the owner's answers.

| Input | What makes it hard |
| --- | --- |
| The model repeats the write with the same input after a crash | The plain case |
| The write timed out, and the model repeats it in the same turn | No new turn starts, so nothing settles open calls first |
| The user stopped the turn during the write, and the next turn repeats it | The user may have stopped it to prevent the write |
| The outcome allows a `same_key` retry | The model was told that a retry is safe |
| A `partial` write is repeated | Some of its effects hold |
| The input differs in one word | It may be the same message |
| The model checked first, and the write hadn't gone out | A second question may only annoy |
| The user asks for the same write again on purpose | It must be possible |
| An answer "allow for the session" covers the tool | It was given before the outcome became unknown |
| Nobody can be asked, as in a scheduled run | A question ends or blocks the run |
| The process dies again while the question waits | The question must still be there |
| Two writes of one message have an unknown outcome | Each needs its own answer |
| The app's own code makes the call with `invokeTool()` | The model isn't involved |
| A compaction took the first call out of the context | The model no longer sees that the outcome is unknown |

## Acceptance criteria

- [ ] After a crash, a timeout or another failure after the request was sent, or an abort, no write without a business key goes out twice in its session unless the way that the owner chose allows it.
- [ ] What the model reads about a retry is true for every outcome.
- [ ] The protection is the same for every provider.
- [ ] A write that repeats none with an unknown outcome runs as before.

## Tests

One test for each edge case, with a scripted model and a real `guardedWrite()` that counts what goes out.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/harness/README.md`, in the part on open calls and repeated writes, and `packages/agent-safety/README.md`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

For the owner:

- Which way, or which ways together?
- When does a call count as a possible repeat: with the same tool and input, or with the same tool whatever the input is? The first misses a changed wording. The second asks more often.
- For how long: until a person answered once, until the end of the next turn, or for the whole session?
- What should happen when nobody can be asked?
- May a check by the model lift the protection? The harness can't tell whether a call was such a check.
- What should a `same_key` retry of an `unknown` or `partial` write do without a business key? The new call could get the first one's key, the model could read another sentence, or `writeOutcome()` could refuse the rule.
- Does a `partial` outcome with `reconcile_first` need the same protection as an `unknown` one?
- Should an app be able to turn it off, for example for a tool whose repeats do no harm?
- The SDK without the harness has no log. Should it get something too, or only the advice to set a business key?

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z19`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z19`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
