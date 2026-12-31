# Z19a: Hold a possible repeat of an unknown write in the SDK

| Field | Value |
| --- | --- |
| ID | `Z19a` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z16 |
| ADRs | None |
| Branch | `todo/Z19-write-repeated-after-an-unknown-outcome` |
| PR title | `feat(sdk): hold a possible repeat of a write with an unknown outcome` |
| Size | L (about 700-900 with tests; one behaviour, so it is not split again) |
| PR | — |

**Dependency note:** It changes `pipeline.ts`, `loop.ts` and `gate-links.ts` after [#654](https://github.com/laudebugs/buildanagent/pull/654), so it hooks in once that pull request is on `main`. `Z19` was split into `Z19a` to `Z19d` on 2026-12-29.

## Goal

After a write whose outcome nobody knows, the SDK no longer lets the next call of the same tool run unchecked. Within one run, it looks the first write up, asks a person or refuses the call. An identical retry that the tool calls safe gets the first call's key. The harness builds on the same guard in `Z19c`.

## Context

An **open write** is a call of a tool with `effect: { kind: "write" }` whose outcome is `unknown` or `partial`, and which nothing has settled yet. A call that throws, or that returns `isError: true` without an outcome, counts as `unknown`. A tool with an `effect.businessKey` or the mark `safeToRepeat: true` leaves none.

**The case:** a tool that writes has no business key. Its request goes out, and the tool throws, reports `unknown`, or is aborted. The model calls the tool again. The new call has its own id and so its own effect key, and the write goes out a second time.

**A `same_key` retry goes out twice as well.** The model reads "Retrying this same call is safe; it takes effect at most once." The sentence is wrong today, because the new call never has the first one's key.

- `packages/sdk/src/tools/pipeline.ts`: all calls of one message pass their gate before any of them runs. Only a check right before the run sees what an earlier call of the message did.
- `packages/sdk/src/hook-runner.ts`: signs a question, and waits for its answer under `blockingApprovals()`.
- `packages/agent-safety/src/pending.ts`: what a request signs. The SDK holds a copy under `src/vendor/`.
- `packages/agent-safety/src/guarded-write.ts`: its `reconcile` option sits inside the tool's `execute`, so the SDK can't call it. A tool declares `effect.lookUp` instead and can share the function.

**What the owner decided on 2026-12-29:**

- **Order:** look the first write up if the tool can. If it can't, or the answer stays unclear, ask a person.
- **What counts:** the next call of the same tool, whatever its content. A tool's author can mark the tool as safe to repeat, or give a function that compares two inputs.
- **What settles it:** a person's yes, or a look-up. After a no, the next call asks again.
- **A yes counts for that one call.** If the allowed call never starts, the first write stays open, and the next try asks again.
- **One question for all:** it shows every open write of the tool beside the new call, and one yes settles them all.
- **Who may say yes:** only a person. Hooks and automatic checks may refuse the call, never allow it.
- **Found:** the new call doesn't run. The agent hears that the first write took effect, and may call again without a question.
- **Nobody to ask:** the call is refused, and the agent goes on and reports the open write.
- **`same_key` with the same input:** the call gets the first one's key, with no question. Other input follows the rules above.
- **`partial`** gets the same protection, and the question says that part went out.
- **Without the harness,** the protection holds within one run. The docs advise a business key across runs.
- **A look-up may take 30 seconds,** adjustable per tool.
- **When the SDK can ask:** the app says so with the run option `interactive`. Without it, the SDK asks only where the app already asks people: with `blockingApprovals()`, or when its own rules ask about that call.
- **A plain error result** of a tool that declares a write counts as unknown, unless the tool says `not_applied`.
- **Open writes stay in the context of every result,** not only when a run pauses.
- **A new `run()`** takes the open writes in an optional `openWrites` beside `history`.
- **At most 100 open writes for one tool.** At the limit, its next call is held whatever `safeToRepeat` says. One question shows them all, and one yes clears them. Nobody to ask: refused. Nothing is dropped.
- **An open write keeps the input that the tool ran with,** and the README warns apps to pass secrets in `app`.
- **Names:** `lookUp`, `lookUpTimeoutMs`, `safeToRepeat`, `ownCallId`, `repeatOf`, the event `write_repeat`, the capability `repeat_protection_v1`, `Context.openWrites`, `RepeatedCall`, and the reasons `POSSIBLE_REPEAT` and `FIRST_WRITE_FOUND`. A request signs its `repeatOf`, and requests without it stay valid.

**What the owner decided on 2026-12-31:**

- **At the limit, one yes also covers the message's other safe calls:** those that may repeat none of the 100 open writes. A call that may repeat one still needs its own yes.
- **That yes clears the whole list,** and the question says so clearly.
- **A found write:** the agent is told at once when a look-up finds that a write went out.
- **The stored field** stays named `settled`.

## Scope

**In scope:**

- The open writes of a run, and the decision about each later call of the same tool: after its gate, and again right before it runs.
- `lookUp`, `lookUpTimeoutMs` and `safeToRepeat` on `ToolEffect`, checked by `defineTool()`.
- `ownCallId` on `ToolContext`. For a retry that reuses the first key, `callId` is the first call's id.
- `repeatOf` on the signed request, in `agent-safety` and in the SDK's copy.
- `openWrites` on `Context` of every result, so that `continueRun()` keeps them, and as an option of `run()`.
- `interactive` on `RunOptions`.
- The `write_repeat` event, the sentences and the capability.
- An internal link that keeps the guard off inside the harness until `Z19c`.

**Out of scope** (name the todo that covers it):

- The marks on the built-in and MCP tools (`Z19b`).
- Everything the session log holds, and the harness's question (`Z19c`).
- The first key in a later turn, after a crash or on another branch (`Z19d`).
- Writes with a business key, and repeats in another run or session.

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/open-writes.ts` | (new) the open writes of a run |
| `packages/sdk/src/repeat-guard.ts` | (new) the decision, and the look-up with its time limit |
| `packages/sdk/src/defaults.ts` | The sentences, the 30 seconds and the new `DEFAULTS_HASH` |
| `packages/sdk/src/tools/types.ts`, `src/tools/define.ts` | The new fields and their check |
| `packages/sdk/src/tools/pipeline.ts`, `src/loop.ts`, `src/hook-runner.ts`, `src/resume.ts` | The two checks, the question and the resume |
| `packages/sdk/src/result.ts`, `src/events.ts`, `src/capabilities.ts` | `openWrites`, `write_repeat` and `repeat_protection_v1` |
| `packages/sdk/src/gate-links.ts`, `packages/harness/src/permissions/sdk-links.ts` | The link that keeps the guard off in the harness |
| `packages/agent-safety/src/pending.ts` and its copy in the SDK | `repeatOf`, signed when present |
| `packages/sdk/test/open-writes.test.ts`, `test/repeat-guard.test.ts`, `test/write-repeat.test.ts` | (new) tests |

## Steps

- [x] Write the open writes, the decision and the sentences in new files, tests first.
- [x] Sign `repeatOf`, and test that a request without it verifies as before.
- [x] Once #654 is on `main`, hook the two checks into the pipeline.
- [x] Carry `openWrites` over a pause.
- [x] Keep the guard off inside the harness.
- [x] Update TSDoc and docs, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The write times out, and the model repeats it in the same run | Look up, else ask, else refuse |
| The write returns `isError: true` without an outcome | As for `unknown` |
| The call failed before its tool ran: invalid input, a denial, an unknown tool | Nothing is open |
| The run ends after an error, an abort or `max_steps`, and `continueRun()` goes on | The next call is held |
| Two identical `same_key` retries run at the same time | Both get the first key, and the write goes out once |
| The outcome allows a `same_key` retry, and the input is the same | The call runs with the first call's key, without a question |
| The outcome allows a `same_key` retry, and the input differs | Look up, else ask, else refuse |
| A `partial` write is repeated, also with `retry: "never"` | As for `unknown`, and the question says that part went out |
| The input differs in one word | As for the same input, but the first key isn't reused |
| The model checked first, and the write hadn't gone out | Still asked: only the tool's `lookUp` or a person settles it |
| The user wants the same write again on purpose | One question; a yes runs it |
| A gate allows the call, or a hook does | Still asked |
| A gate asks about the call anyway | One question that covers both |
| A gate denies the call | Denied, and nothing is looked up |
| The person says no, and the model calls again | Asked again |
| Two writes of one message are both unknown | One question shows both, and one yes settles both |
| A message holds two calls of one tool that run one after another, and the first becomes unknown | The second is held right before it runs |
| Two calls of one tool run at the same time | Both run, because neither outcome is known yet |
| `lookUp` finds the write | The new call doesn't run; one in a later message runs without a question |
| `lookUp` finds one of two writes, and one message retries both | Neither call runs, in whichever order they come |
| Two identical calls are open, and only one allows `same_key` | Look up, else ask, else refuse |
| The input of the open write has no JSON form | The context stays plain JSON. The same run can look it up, and a later one asks |
| The input of the new call has no JSON form | Look up, else refuse |
| `lookUp` returns `not_found` | The new call runs, and its result says so first |
| `lookUp` throws, returns `unknown` or `partial`, or takes longer than its limit | Ask, else refuse |
| `safeToRepeat` is a function that throws | The call counts as a possible repeat |
| A blocking approval is aborted while it waits | The call doesn't run, and the write stays open |
| A person allows the call, and it never starts: a stop, a denial by `recheck` or `confirm`, a changed card | The first write stays open, and the next call asks |
| At the limit, a look-up finds a write that this call doesn't repeat | The call's result names the write first, also when the call is refused or denied. Another call of the message that repeats it is stopped |
| At the limit, a message holds several calls | One yes covers those that repeat no open write; one that does asks for itself |
| At the limit, the run pauses, and only one of the message's requests gets a yes | The safe calls run too, once the gate and `recheck` allow them; one that would run with another input keeps waiting |
| At the limit, the yes is refused because the card changed, or the person denies a covered call | A refused yes covers nothing; a denied call stays denied |
| At the limit, the allowed call never starts | The list stays open, and the next message asks again |
| Two identical `same_key` retries of one message run one after another, also over a pause | Both get the first key |
| The run pauses, and another call of the message found the write meanwhile | The allowed call doesn't run |
| A `same_key` retry ends unknown while another call's look-up of the same write runs | What the retry learned counts, whatever the look-up answers |
| Another call fails the step while a look-up runs or a person is asked | Both waits end at once |
| `openWrites` holds two entries with one id, an input without a JSON form, a hole or an unknown rule | Refused with `invalid_run_options` |
| A tool has 100 open writes, and its `safeToRepeat` clears the next call | Look them all up at once, else ask, else refuse |
| Two calls of one message may repeat one write | Each needs a yes of its own, also when the write became open in that message and the first call has already run |
| The same over a pause, and the second call's request is older than the write | The context keeps the write while that call waits, and the call asks again |
| The run pauses for the question, and `continueRun()` resumes it | A yes runs the call once, and a no leaves the write open |
| A stored `repeatOf` was changed | The request no longer verifies, and the call asks again |

## Acceptance criteria

- [x] In one run, no write without a business key goes out twice after an unknown or partial outcome unless a person, a look-up or its own mark allows it.
- [x] What the model reads about a retry is true in the run.
- [x] A run with no open write sends the same events and results as before.
- [x] In the harness, nothing changes yet.

## Tests

One test for each edge case, with a scripted model. `test/repeat-random.test.ts` also follows 500 random conversations with a small model of the rule, over pauses, aborts, `same_key` retries and the limit. The main `same_key` and look-up cases use a real `guardedWrite()` that counts what goes out.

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

- `packages/sdk/README.md`, `packages/agent-safety/README.md` and both `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

**Open questions for the owner,** found in the last review and while it was fixed. The code does today what each one says first:

1. After a pause, a covered call runs without an answer of its own. An app that shows several requests has to know that.
2. If the allowed call never starts but a covered one does, the list stays open, and the next message asks again.
3. With `blockingApprovals()`, two calls that reach the limit while both run each ask their own question.
4. After a pause, a covered call whose input would now differ keeps waiting instead of running.
5. A call that the app's gate also asked about, with a reason, is not covered. The question's text doesn't say so.
6. If that gate gave no reason, the person gets a second, new question about the call.
7. `recheck` for a covered call gets the name of the person who allowed the other call.
8. If the run is stopped while the allowed call runs, a covered call gets the result "not run", and its question disappears.
9. A covered call that goes on waiting sends `tool_call_start` without an end and without a new `approval_request`.
10. A gate that asks without a reason or a `policyVersion` leaves no trace in the request. If the app resumes without that gate, a covered call runs without the yes that the gate wanted. A mark in the signed request would close this, and needs a name.
11. After a pause, a person allows one of two calls that may repeat the same write. The write stays in `openWrites` until the second one is answered, and a no then leaves it open. Within one run, the first yes settles it for good.

The sentence that the model reads for `same_key` stays as it is: within a run of the SDK it is now true, and `Z19d` makes it true in the harness.

Two calls that run at the same time are both under way before either outcome is known, so neither is held. The docs say so.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z19a`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z19a`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Implementation Record

Within a run, the SDK keeps the calls whose write may have gone out, and checks each later call of the same tool against them. The owner's decisions are those in Context.

**What was built:**

- **Open writes:** `src/open-writes.ts` holds them, and `src/repeat-guard.ts` decides what happens to a call. A tool that throws, that returns `isError: true` without an outcome, or that reports `unknown` or `partial` leaves an open write. A tool declares a write with `effect: { kind: "write" }`, and one without `effect` counts as read-only.
- **Two checks:** one after the gate's decision, and one right before the call runs. The second one holds a call of the same message that starts after the first one's outcome is known. It doesn't make the step run one call at a time.
- **The question:** `repeatOf` on the signed request lists the open writes. A yes settles only the writes that its request showed, and only once the call starts. Until the message ends, such a write still holds the message's other calls that may repeat it, without counting towards the limit. After a pause, `openWrites` keeps it only while a waiting call may repeat it. A second question about the same call shows those writes again.
- **A found write** is named by the tool's next result, whether that call ran, was refused or was denied. It stays listed until every call of that message has its result. `settled` in the open write keeps this over a pause and in later runs: `found` (no result named it yet, because the call that asked still waits), `told` (one did) or `retried` (a retry under its key went through). A stored list without the field counts as not settled.
- **The limit:** the look-ups run at the same time, so they hold the call for one time limit at most. One that settles a write makes room, and the call then follows the tool's own rule again. A found write stops the call only if the rule says that the call may repeat it.
- **A yes at the limit** covers the message's other safe calls. Inside a run they aren't asked about. After a pause, each has a request of its own, and `continueRun()` runs it without an answer once another request of the message at the limit gets a yes. The gate decides such a call anew, because no person has answered for it.
- **An input without a JSON form** is left out of the open write. The person who is asked reads the arguments that the model sent.
- **First key:** `ctx.callId` is the first call's id for an identical `same_key` retry, and `ctx.ownCallId` is always the call's own. `nestedRunDepth()` names a nested run after the call's own id.
- **Context:** `context.openWrites` keeps the open writes of every result, and `continueRun()` checks their shape. A changed `repeatOf` no longer verifies, and the call asks again.
- **Harness:** `withoutRepeatCheck()` switches the check off for every run of the harness until `Z19c`. A session's log and the server leave `repeat_protection_v1` out until then.

**Choices by the builder that a user could notice:**

1. The tool's own result decides whether a write is open. An `afterToolCall` patch of `isError` changes nothing about it.
2. When the gate asks about the call too, its reason comes first and the repeat's reason on a new line.
3. A question that can't be signed, or whose card can't be built, is reported as `refused`.
4. A call that a person already allowed and that then needs a second question asks again, also without `interactive`.
5. `interactive: true` refuses an `app` without a canonical JSON form at once, as a gate does.
6. The app hears of a failed `lookUp` or `safeToRepeat` through a `hook_error` event.
7. After a no, the model reads one more sentence: "It is still not settled whether an earlier send_email call took effect."
8. The types `OpenWrite` and `WriteRepeatAction` are exported.

**Limits:**

- Two calls that run at the same time both run.
- A run starts without open writes unless it gets them, through `continueRun()` or the `openWrites` option of `run()`. A run whose `result` rejects gives no context.
- A run that a tool starts keeps its open writes in its own result.
- A renamed tool's open writes hold nothing.
- Calls that run at the same time can take a tool a little past 100 open writes, because none of their outcomes is known when they start.
- With `blockingApprovals()`, two calls that reach the limit at the same moment, while they already run, each ask their own question.
- The look-ups of several calls of one message add up, because the gate checks one call after another.
- `context.openWrites` isn't signed, so an app has to protect it like the messages.
- The sentence for `same_key` is true within a run of the SDK. In the harness it becomes true with `Z19d`.
