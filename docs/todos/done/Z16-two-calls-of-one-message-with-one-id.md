# Z16: Give every tool call of a session its own id

| Field | Value |
| --- | --- |
| ID | `Z16` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z7b2 |
| ADRs | None |
| Branch | `todo/Z16-two-calls-of-one-message-with-one-id` |
| PR title | `fix(sdk): give every tool call of a session its own id` |
| Size | L (about 250 changed lines in `src/`, and 1,300 in tests) |
| PR | — |

## Goal

Some providers use a tool call id again. Our code then took a new write for an earlier one: the message was never sent, and the agent read that it had been. Two calls of one message with one id also left a question that nobody could answer. This todo gives every tool call of a session an id of its own, so that each write goes out and each question can be answered.

## Context

- `Z7b2` found the fault within one message and didn't cause it. A probe on 2026-12-28 ran two messages with two calls each, all with the id `c1`:
  - **An `export` that runs and a `refund` that asks.** The turn ended to wait for the person, but `pending()` listed nothing. The next turn went on, and the refund was never run and never refused. The log held one result. It was the export's, and it named the tool `refund`.
  - **Two `refund` calls that both ask.** `pending()` listed one of two requests. An answer to it threw `invalid_run_options`, and so did the next turn, so the session couldn't go on.
- In both cases, no call ran without a yes.
- A second probe on 2026-12-28 found the skipped write. It ran `guardedWrite()` without a business key in a tool, and the model gave the id `call_0` in two messages. With the same input, the second write wasn't sent, and the model read that it took effect. With another input, it was refused with `IDEMPOTENCY_KEY_REUSED`. With ids of their own, both went out.
- The effect key of such a write covers the tenant, the session, the branch and the call id (`packages/agent-safety/src/effect-key.ts`).

**What the owner decided on 2026-12-28:**

- The second call of a message gets a new id. Every provider is tested with the changed id.
- The tests are offline for now. The requests to real providers come later, and the owner makes them.
- The app hears about a changed id through a warning.
- Every repeat gets a new id, also one of an id from an earlier message.
- An app that uses only the SDK and shortens long conversations can pass the earlier ids as a new option.
- For ids from earlier messages, the app hears about it once per run.
- `CAPABILITIES` names the behaviour.
- The case after a crash, described under Limits, stays open here. `Z19` plans real protection.

**What the owner decided on 2026-12-29**, after the first review showed that a crash is not the only way to it:

- `Z16` merges, and the docs name every case.
- `Z19` covers every unknown outcome (a crash, a timeout or another failure after the request was sent, or an abort), and comes after the current work.
- No tool runs when the log can't be saved, also in a harness without permission rules. That is a fix of its own.

## Scope

**In scope:**

- An id that a call of the same message, or of any earlier message of the session, already has.
- An empty id.

**Out of scope:**

- Logs that already hold calls with one id. They read as before.
- The format of the effect key, and the stores.
- Ids that a provider refuses for their form. That is `Z17`.
- Servers that leave out the `index` of a call. That is `Z18`.

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/call-ids.ts` | New: which calls get a new id, and which one |
| `packages/sdk/src/loop.ts` | Ask it as soon as the stream names a call |
| `packages/sdk/src/events.ts` | The warning `call_id_changed` |
| `packages/sdk/src/run.ts` | The option `usedCallIds` |
| `packages/harness/src/session/used-call-ids.ts` | New: every call id in the log |
| `packages/harness/src/session/runner.ts` | Pass them to each run |
| `packages/sdk/test/call-ids.test.ts`, `packages/harness/test/session/repeated-ids.test.ts` | Tests |
| `packages/sdk/test/live/` | The opt-in run against real providers |

## Steps

- [x] Get the owner's answers.
- [x] Write a failing test for each edge case.
- [x] Build the choice.
- [x] Update the docs and TSDoc, and add a changeset (`pnpm changeset`).
- [ ] The live run, which is still open: `pnpm --filter @buildanagent/sdk call-ids:live`, by the owner.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| One call of a message has run, and the other waits | The waiting one can be answered |
| Both wait | Each has its own request and its own answer |
| Both run | Each result names its own tool |
| The process dies after the first result | The second call gets a result of its own |
| Three calls share an id | As for two |
| A later step or turn uses the id again, with the same input or another | The write goes out |
| A compaction took the first call out of the context | The write goes out |
| The app passes a shortened history | The write goes out with the harness, and in the SDK with `usedCallIds` |
| A checkout, a fork, a revert, or another process | Each new call has an id that the session hasn't used |
| A waiting call is answered, here or in another process | It keeps its id and runs once |
| A tool wrote and asked, and runs again under the same call | It keeps its id, so the write goes out once |
| A turn is asked again after an overflow | A finished write doesn't go out again |
| A failed response is asked for again | The call keeps the id that the model gives it |
| The model gives no id | The call gets one |
| An old log already holds two calls with one id | It reads as before, and a new call gets an id that neither has |

## Acceptance criteria

- [x] A yes only ever runs the call that its request was about.
- [x] No message leaves a session that can't go on.
- [x] No write is skipped because an earlier call in the log, or in `usedCallIds`, had its id. A call that never reached the log is a limit (see the Implementation Record).
- [x] A call that waits, resumes or is asked again after an overflow keeps its id.

## Tests

One test for each edge case, with a scripted model. The harness tests count what a real `guardedWrite()` sends. Two tests check the next request in the Anthropic and the OpenAI format over the mock transport.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/sdk/README.md` and its `llms.txt`, `packages/harness/README.md` and `packages/agent-safety/README.md`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

- **The live run is still open.** Offline tests show what we send, but not whether each provider accepts it. The script checks Anthropic without and with thinking, OpenAI, Mistral and Google's compatible endpoint. It needs a key for each, two short paid requests per check, and two more when the provider refuses the second one.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z16`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z16`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Implementation Record

The SDK's loop settles a call's id when the stream ends the call's block, before any event, hook, log or tool sees it. An id that is empty or already used is replaced. The harness reads the used ids from the log before each run. The owner's decisions are those in Context.

**What was built:**

- **SDK:** `CallIds` holds the used ids of a run, and `ResponseCallIds` settles the ids of one response by block. The final message takes the ids that its blocks got. A message that an `afterModelCall` hook puts in place goes through the same step.
- **Option:** `usedCallIds` on `run()` and `continueRun()`. A run adds the ids of its own transcript, from calls and from results.
- **Capability:** `unique_call_ids_v1`.
- **Warning:** a `warning` event with `code: "call_id_changed"`, `tool`, `callId`, `givenCallId` and `reason`.
- **Harness:** a turn, a resume and an overflow retry each pass every call id of the session's path, back through the files it was forked from, and of the other branches of its file.
- **Changed tests:** eleven tests of the harness made a shared id through a live run, which no longer happens. Those about reading such a log now write one as an earlier version did, with `withSharedIds()`. Those about a live turn now check that each call has its own id.
- **Live check:** `packages/sdk/test/live/call-ids-live.ts` exits at once unless `SDK_CALL_IDS_LIVE=1`. Its core has an offline test. When a provider refuses the request with the new id, a control run with the provider's own ids shows whether the id was the cause. A 429 or 5xx counts as unclear.

**Choices by the builder that a user could notice:**

1. A new id has nine letters and digits. That form fits the known rules of Anthropic, OpenAI and Mistral. It is worked out from the old id, so a replay gives the same one.
2. The first call with an id keeps it, whatever its form.
3. A repeat within a message warns each time, also when an earlier message used the id as well. An empty id warns once per run.
4. `raw` events and the provider's dashboard keep the id that the model gave. The README says so.
5. A recording made with `recordPairs()` before this change no longer replays if the model used an id twice or sent an empty one in it. The changeset says so.
6. The warning's `detail` shows at most 80 characters of the tool name and of the id. The fields `tool` and `givenCallId` hold them whole.
7. The names `usedCallIds`, `givenCallId`, `call_id_changed` and the three reasons.

**Limits:**

- **If a write's outcome is unknown and the model asks for it again, it can go out twice without a business key.** The outcome is unknown after a crash, a timeout or another failure after the request was sent, or an abort. After a crash, or with `guardedWrite()`'s own outcome for a write that threw, the model reads that it must check first. If it calls again instead, that is a new write. This already held for providers with unique ids. With a provider that counts from zero, the second call could before match the first by chance, and was then skipped. A business key prevents it, and the README says so. `Z19` plans protection without one.
- **An outcome that allows a `same_key` retry has the same gap.** The model reads that it can safely retry the call, but its new call has a new id and so a new effect key. A tool gets there only when its own `onError` or `toOutcome` allows that retry for an `unknown` or `partial` write, or when `guardedWrite()` finds the same call still running (`IN_PROGRESS`). The agent-safety README says to do so only with a business key, and `Z19` covers it.
- **A write can still be skipped when its id belongs to a call that never reached the log.** A harness without permission rules runs a tool even when the log can't be saved, for example because the disk is full. After the session is opened again, a new write with the same id is skipped, or refused with `IDEMPOTENCY_KEY_REUSED`. A separate fix (#654) will make sure that no tool runs without a log. The harness README and the changeset name the limit until then.
- An app that uses the SDK without the harness, shortens its history and doesn't pass `usedCallIds` can still have a write skipped.
- Helpers whose tools build the effect key with the parent's session can still share ids. The README says to pass the helper's own session.
- A `guardedWrite()` under another agent SDK gets that SDK's ids. The agent-safety README says so.
