# N55: Write every line before the stdio transport closes

| Field | Value |
| --- | --- |
| ID | `N55` |
| Status | `ready` |
| Plan | [Harness plan §4.6](../../plans/build-harness.md#46-stage-6-puts-the-protocol-its-transports-and-the-cli-over-the-harness) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/N55-stdio-drain-every-line` |
| PR title | `fix(harness): write every line before the stdio transport closes` |
| Size | S |
| PR | — |

## Goal

Keep `stdioTransport()` from losing replies when its input ends. Today an app that wraps a dispatcher's `send` in code that waits, for example to log each message, can lose nearly every reply, and nothing is logged.

## Context

- The harness README promises that when `input` ends, the transport waits until every command it read has its response queued and every line is written.
- `packages/harness/src/server/stdio.ts`, `#drain()`: the transport waits for the commands, then for the line being written. When no line is being written, it takes the queue for empty and closes the connection, which drops whatever still waits.
- `packages/harness/src/server/outbox.ts`: the connection's queue hands over its next message only after the promise from `send` settles. A wrapper that waits before or after it writes leaves a gap in which no line is being written although messages wait.
- `Dispatcher` is a public interface, so an app can pass `stdioTransport()` its own dispatcher whose `connect()` wraps `send`.
- **Measured** on 2026-12-26 at `8a7ab14b`: a client sent `initialize` and 50 `session/list` commands and closed its input. Each cell counts the lines written, of 51, and was the same in three runs.

| What the wrapper does | Output that takes 1 ms per line | Output that takes each line at once |
| --- | --- | --- |
| Nothing | 51 | 51 |
| Awaits `send` | 51 | 51 |
| Awaits `send`, then one more settled promise | 51 | 51 |
| Awaits `send`, then two to four more settled promises | 2 | 51 |
| Awaits `send`, then waits 1 ms | 1 | 1 |
| Waits 1 ms, then awaits `send` | 0 | 0 |

- `Z2` found this while fixing the same loss in the CLI's own wrapper, behind `buildanagent rpc --allow-unlock`. That wrapper now leaves no gap, so the CLI doesn't need this todo.

## Scope

**In scope:**

- The wait at the end of the input in `stdioTransport()`, for any wrapper of `send`, and tests that fail without the fix.

**Out of scope** (name the todo that covers it):

- The WebSocket transport. It has no such wait, because it ends when its socket closes. No todo covers it.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/server/stdio.ts` | Wait until nothing is left to send |
| `packages/harness/src/server/rpc-session.ts` | Pass on what the wait needs |
| `packages/harness/src/server/dispatcher.ts`, `connection.ts`, `outbox.ts` | Only if the owner picks a change to `Connection` |
| `packages/harness/test/server/stdio-transport.test.ts` | The cases below |

## Steps

- [ ] Get the owner's answers to the open questions below.
- [ ] Write a test for each edge case, and see the ones marked "lost today" fail.
- [ ] Make the change, and see every test pass.
- [ ] Update the README's **Shutdown** point if the promise changes, and add a changeset.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A wrapper that waits 1 ms before `send`; 50 commands, then the input ends (lost today) | Every line, in order |
| A wrapper that waits 1 ms after `send` (lost today) | Every line, in order |
| A wrapper that awaits two more settled promises after `send`, over a slow output (lost today) | Every line, in order |
| No wrapper | Every line, as today |
| `signal` aborts, or the output fails, during the wait | The transport stops at once, as today |
| The client closes its input and never reads | The wait ends after `writeTimeoutMs`, as today |
| A wrapper whose promise never settles | As the owner decides |

## Acceptance criteria

- [ ] No wrapper that eventually calls `send` for each message loses a line when the input ends.
- [ ] Each case marked "lost today" has a test that fails without the fix.

## Tests

`packages/harness/test/server/stdio-transport.test.ts`: one case for each row above. Compare the lines with those of a connection without a wrapper, over both an output that takes 1 ms per line and one that takes each line at once.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

The harness README, the server guide and the TSDoc of `Connection`, if the owner picks a change to it.

## Risks and open questions

The owner answers both questions before the work starts.

**How should the transport learn that nothing is left to send?**

- **Ask the connection (recommended):** the public `Connection` type gains a way to wait until its queue is empty. The wait then covers every message, events included. An app that builds its own `Connection` object must pass the new member on, so the owner also decides whether it is required, which breaks such an app's types, or optional, which leaves that app with today's behaviour.
- **Count the replies:** the transport remembers the id of each command it read and waits for each reply to reach it. No public type changes, but an event queued after the last reply can still be lost, and a wrapper that drops a reply on purpose keeps the transport waiting.

**What should happen when a wrapper's promise never settles?** Today the transport closes at once. After the fix it would wait for that promise.

- **Stop after `writeTimeoutMs`, and log why (recommended):** the same limit already ends the wait on a client that never reads.
- **Wait until the app aborts `signal`:** no slow wrapper is ever cut off, but a broken one keeps the process running.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim N55`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish N55`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
