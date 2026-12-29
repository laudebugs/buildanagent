# Z16: Tell two calls apart when one message gives them one id

| Field | Value |
| --- | --- |
| ID | `Z16` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z7b2 |
| ADRs | None |
| Branch | `todo/Z16-two-calls-of-one-message-with-one-id` |
| PR title | `fix(harness): tell two calls apart when one message gives them one id` |
| Size | M (200–500 changed lines) |
| PR | — |

## Goal

A model's message can hold two tool calls with the same id. A person who is asked about one of them can then not answer, and the log can name the wrong tool. This todo makes each of the two calls answerable, and gives each its own result.

## Context

- `Z7b2` found the fault and didn't cause it. A probe on 2026-12-28 ran two messages with two calls each, all with the id `c1`:
  - **An `export` that runs and a `refund` that asks.** The turn ends to wait for the person, but `pending()` lists nothing. The next turn goes on, and the refund is never run and never refused. The log holds one result. It is the export's, and it names the tool `refund`.
  - **Two `refund` calls that both ask.** `pending()` lists one of two requests. An answer to it throws `invalid_run_options`, because `continueRun()` refuses two waiting calls with one id. The next turn throws too, so the session can't go on.
- In both cases, no call ran without a yes.
- A later message that uses an id again is no problem: `openCallsOf()` in `packages/harness/src/session/open-calls.ts` pairs an entry with the latest call before it.
- `packages/harness/src/session/runner.ts`: the recorder keeps the tool of each call by its id, so the second call's tool replaces the first one's.
- `packages/sdk/src/resume.ts`: `openCallsOf()` and `matchOpenCalls()` pair results and requests with calls by id.
- Receipts already give the two calls different ids (`uniqueCallIds()`), and `compareClaims()` settles nothing by them (`isAmbiguous`).

## Scope

**In scope:**

- Two calls of one message with one id, in a turn, a pause, a resume and after a crash.

**Out of scope:**

- An id that a later message uses again. That works.
- Logs that already hold such a message. They read as before.

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/` | What the owner chooses below |
| `packages/harness/src/session/runner.ts` | Log each result with its own tool |
| `packages/harness/test/session/resume.test.ts` | Tests |

## Steps

- [ ] Get the owner's answer to the question below.
- [ ] Write a failing test for each edge case.
- [ ] Build the choice.
- [ ] Update the docs and TSDoc, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| One call has run, and the other waits | The waiting one can be answered |
| Both wait | Each has its own request and its own answer |
| Both run | Each result names its own tool |
| The process dies after the first result | The second call gets a result of its own |
| Three calls share an id | As for two |

## Acceptance criteria

- [ ] A yes only ever runs the call that its request was about.
- [ ] No message leaves a session that can't go on.

## Tests

One test for each edge case, with a scripted model.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/harness/docs/session-format.md`, if the log changes.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

For the owner: what should happen with a message that gives two calls one id?

- **Give the second call a new id** when the message arrives, before anything runs or is logged (recommended). Both calls then work like any others. The provider reads the new id in the next request, so check that each one takes it.
- **Refuse both calls** with an error that the model reads, so that it calls again. That is simpler, but costs a step, and a model that always repeats ids never gets further.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z16`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z16`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
