# Z19c: Ask about a possible repeat from the session log

| Field | Value |
| --- | --- |
| ID | `Z19c` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z19a, Z19b |
| ADRs | None |
| Branch | `todo/Z19c-ask-about-a-possible-repeat-in-the-harness` |
| PR title | `feat(harness): protect a write with an unknown outcome from going out twice` |
| Size | L (about 700-900 with tests) |
| PR | — |

**Dependency note:** It needs [#654](https://github.com/laudebugs/buildanagent/pull/654), and the small fix after it that stops a turn once an earlier result can't be saved. Both change the same place in `runner.ts`.

## Goal

The harness keeps the protection of `Z19a` for a whole session. It reads the open writes from the log, so they outlast a crash, a new turn, a compaction and a step back in the session. It asks a person when one can answer, and refuses the call when none can.

## Context

An **open write** is a call of a tool with `effect: { kind: "write" }` whose outcome is `unknown` or `partial`, and which nothing has settled yet. A tool with an `effect.businessKey` or the mark `safeToRepeat: true` leaves none.

- `packages/harness/src/session/resume.ts`: `interruptedResult()` gives a call that a crash cut off the outcome `unknown`. `mayHaveWritten()` says which tools can have written.
- `packages/harness/src/session/runner.ts`: `notingOutcomes()` notes what each call did, and `interceptorsOf()` puts the gates together. A turn without a permission pipeline has no gate.
- `packages/harness/src/session/sticky.ts`: turns an ask into an allow after "allow for the session", so the repeat check sits outside it.
- `packages/harness/src/session/code-call.ts`: `invokeTool()` runs a call that the app's code makes.
- `packages/protocol/src/entries.ts`: a `tool_result` holds the kind of the outcome, but not its retry rule.
- `packages/harness/test/session/repeated-ids.test.ts`: three of its tests show the crash, the timeout and the abort as they are today.

**What the owner decided on 2026-12-29:**

- **An open write counts in the whole session,** also after going back to an earlier point, and also when it is older than this update.
- **Only a person may allow a possible repeat.** "Allow for the session", leases, allow rules, `bypass`, hooks and automatic checks can't.
- **A yes or a look-up settles it.** After a no, the next call asks again.
- **Nobody can be asked,** as in a scheduled run: the call is refused, and the turn goes on.
- **Data formats:** the log entry `write_repeat`, the retry rule on `tool_result`, and `repeatOf` signed in the request. Old logs and requests stay valid.

## Scope

**In scope:**

- Fill the SDK's guard from the log, and switch it on.
- The `write_repeat` entry and `retry` on `tool_result`, with their schemas.
- The question, with and without a permission pipeline, and the refusal when `interactive` is false or there is no signer.
- `invokeTool()`, in both directions between the model's calls and the app's.
- The `write_repeat` event for clients, and both writes side by side in the CLI.

**Out of scope** (name the todo that covers it):

- The first key in a later turn (`Z19d`). Until then, such a retry is looked up or asked about.
- A repeat in another session, a helper's included. Only a business key can tell.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/open-writes.ts` | (new) finds the open writes in the log |
| `packages/harness/src/session/runner.ts`, `src/session/code-call.ts` | Fill the guard, ask or refuse |
| `packages/harness/src/permissions/sdk-links.ts` | Switch the guard on |
| `packages/protocol/src/entries.ts`, `src/messages.ts`, their schema scripts and schemas | The entry, the field and the event |
| `packages/harness/src/server/dispatcher.ts`, `src/server/protocol.schema.json` | Send the event; copy of the schema |
| `packages/cli/src/` | Show both writes in the question |
| `packages/harness/test/session/write-repeat.test.ts` | (new) tests |
| `packages/harness/test/session/repeated-ids.test.ts` | Three tests change from today's behaviour to the protection |

## Steps

- [ ] Write a failing test for each edge case.
- [ ] Add the entry and the field, and find the open writes.
- [ ] Switch the guard on, with the question and the refusal, and name `repeat_protection_v1` among a session's capabilities (`src/capabilities.ts` leaves it out until then).
- [ ] Cover `invokeTool()`, the server and the CLI.
- [ ] Update TSDoc and docs, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The model repeats the write after a crash | Look up, else ask, else refuse |
| The user stopped the turn during the write, and the next turn repeats it | The same |
| "Allow for the session" covers the tool | Asked anyway; the allowance holds again once the write is settled |
| A lease, an allow rule or `bypass` covers the call | Asked anyway |
| A classifier answers the question | The call doesn't run |
| Nobody can be asked | Refused, the turn goes on, and the write stays open |
| The next turn after such a run has a person | The person is asked |
| The process dies again while the question waits | The question is in the log and is asked again |
| The app's code repeats a model's write with `invokeTool()`, or the reverse | The same protection |
| A compaction took the first call out of the context | No effect, because the log decides |
| The session goes back to a point before the write, or to a fork | The write still counts |
| The write is older than this update | It counts, so an old session may ask once |
| `write_repeat` can't be saved | No tool runs, and the turn ends with the store's error |
| The tool is no longer registered | The call gets the unknown-tool error, as today |
| No permission pipeline | The same protection |

## Acceptance criteria

- [ ] After a crash, a timeout or another failure after sending, or an abort, no write without a business key goes out twice in its session unless a person, a look-up or its own mark allows it.
- [ ] The protection is the same for every provider.
- [ ] A session with no open write writes the same log as before, apart from `retry`.
- [ ] A log and a request from before this change still open.

## Tests

One test for each edge case, with a scripted model and a real `guardedWrite()` that counts what goes out.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:duplicates
pnpm check:unused
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/harness/README.md`, `packages/harness/docs/session-format.md`, `packages/protocol/README.md`, `packages/cli/README.md` and their `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

None for the owner yet. Check whether a new entry type needs a new format version: an older release may refuse a log that holds one.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z19c`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z19c`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
