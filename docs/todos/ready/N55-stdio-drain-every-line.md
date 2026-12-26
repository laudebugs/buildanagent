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

Keep `stdioTransport()` from losing replies when its input ends. Today an app that wraps the `send` passed to a dispatcher's `connect()` in code that waits, for example to log each message, can lose every reply, and nothing is logged.

## Context

- The harness README promises that when `input` ends, the transport waits until every command it read has its response queued and every line is written.
- `packages/harness/src/server/stdio.ts`, `#drain()`: the transport waits for the commands, then for the line being written. When no line is being written, it takes the queue for empty and closes the connection, which drops whatever still waits.
- `packages/harness/src/server/outbox.ts`: the connection's queue hands over its next message only after the promise from `send` settles. A wrapper that waits before or after it writes can leave a gap in which no line is being written although messages wait.
- `Dispatcher` is a public interface, so an app can pass `stdioTransport()` its own dispatcher whose `connect()` wraps `send`.
- **Measured** on 2026-12-26 at `8a7ab14b`: a client sent `initialize` and 50 `session/list` commands and closed its input. Each cell counts the lines written, of 51, and was the same in three runs. The slow output is a Node `Writable` that takes 1 ms per line and has `highWaterMark: 1`, so it is full after each line. A slow Node output with the default buffer loses no lines to settled promises, but a slow Web `WritableStream` does lose them.

| What the wrapper does | Slow output | Output that takes each line at once |
| --- | --- | --- |
| Nothing | 51 | 51 |
| Awaits `send` | 51 | 51 |
| Awaits `send`, then one more settled promise | 51 | 51 |
| Awaits `send`, then two to four more settled promises | 2 | 51 |
| Awaits `send`, then waits 1 ms | 1 | 1 |
| Waits 1 ms, then awaits `send` | 0 | 0 |

- `Z2` found this while fixing the same loss in the CLI's own wrapper, behind `buildanagent rpc --allow-unlock` ([#598](https://github.com/laudebugs/buildanagent/pull/598), open on 2026-12-26). That wrapper leaves no gap, so the CLI doesn't need this todo.

## Scope

**In scope:**

- The wait at the end of the input in `stdioTransport()`, for any wrapper that returns a promise which settles only after it has called `send`, and tests that fail without the fix. Whether a wrapper that returns before it calls `send` is covered too depends on the owner's first answer.

**Out of scope** (name the todo that covers it):

- The WebSocket transport. It has no such wait, because it ends when its socket closes. No todo covers it.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/server/stdio.ts` | Wait until nothing is left to send |
| `packages/harness/src/server/rpc-session.ts` | Pass on what the wait needs |
| `packages/harness/src/server/dispatcher.ts`, `connection.ts`, `outbox.ts` | Unless the owner picks "Count the replies": report when the queue is empty |
| `packages/harness/src/cloudflare/hibernation.ts`, `packages/harness/test/server/stdio-web-streams.test.ts`, `websocket-transport.test.ts`, `packages/harness/test/cloudflare/hibernation.test.ts`, and, once #598 merges, `packages/cli/src/owner-unlock.ts` and `packages/cli/test/owner-unlock.test.ts` | Only if `Connection` gains a required member: each builds its own `Connection`, as `stdio-transport.test.ts` does |
| `packages/harness/test/server/stdio-transport.test.ts` | The cases below |

## Steps

- [ ] Get the owner's answers to the open questions below.
- [ ] Write a test for each edge case. See the ones marked "lost today" fail, unless the owner's answers leave them lost.
- [ ] Make the change, and see every test pass.
- [ ] Update the docs listed below, and add a changeset.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A wrapper that waits 1 ms before `send`; 50 commands, then the input ends (lost today) | Every line, in order |
| A wrapper that waits 1 ms after `send` (lost today) | Every line, in order |
| A wrapper that awaits two more settled promises after `send`, over an output that is full after each line (lost today) | Every line, in order |
| No wrapper | Every line, as today |
| `signal` aborts, or the output fails, during the wait | The transport stops at once, as today |
| The client closes its input and never reads, with and without a wrapper | The wait ends after `writeTimeoutMs`, as today without a wrapper |
| `session/open` with `fromSeq` as the last command, and a wrapper that waits 1 ms (lost today) | The reply and every replayed entry. If the owner picks "Count the replies", only the reply is promised |
| A wrapper that drops one message, or throws for it | Every other line, and the transport still ends. If the owner picks "Count the replies" and the message is a reply, it ends only when the second answer says to stop waiting |
| A turn still runs when the input ends, and a wrapper waits 1 ms | Every reply. Events go on while the queue holds messages, as they do today over a slow output, so a busy turn can prolong the wait. If the owner picks "Count the replies", events queued after the last reply are lost |
| A wrapper that returns before it calls `send` (lost today) | Every reply if the owner picks "Count the replies". Otherwise it stays lost, and the docs say so |
| A wrapper whose promise never settles | As the owner decides |

## Acceptance criteria

- [ ] When the input ends, no line is lost behind a wrapper whose promise settles only after it has called `send`, as long as each message is written within `writeTimeoutMs`. If the owner picks "Count the replies", this covers only the replies, but holds for a wrapper that returns early too.
- [ ] Each case marked "lost today" that the owner's answers cover has a test that fails without the fix.

## Tests

`packages/harness/test/server/stdio-transport.test.ts`: one case for each row above. Compare the lines with those of a connection without a wrapper, over three outputs: a Node `Writable` that takes 1 ms per line with `highWaterMark: 1`, one that takes each line at once, and a Web `WritableStream` that takes 1 ms per line. With Node's default `highWaterMark`, the settled-promise case passes without the fix. Send at most 128 commands, `initialize` included, and no unreadable line. A `QueueFull` refusal can go out before the replies of commands still running, and the answer to an unreadable line skips the queue, so both change the order.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/harness/README.md`, the **Shutdown** point and the one on a client that stops reading, and the TSDoc of `stdioTransport()` and `StdioOptions.writeTimeoutMs`: what the wait now covers.
- If the owner picks a change to `Connection` or `ConnectOptions`: its TSDoc, and the server guide in `apps/docs/src/content/docs/harness/server.md`. Then run `pnpm --filter @buildanagent/docs guides`, which writes the package's copy.

## Risks and open questions

The owner answers both questions before the work starts.

**How should the transport learn that nothing is left to send?** All three options were tried on a scratch copy.

- **Have the connection tell the transport (recommended):** `ConnectOptions` gains an optional callback, beside `onClose`, that says when the queue starts and stops holding messages. The wait then covers every message in the queue, events included, and no app's types break. An app that wraps `connect()` gets the fix if it passes the options on, as it already must for `onClose` and `identity`.
- **Ask the connection:** the public `Connection` type gains a way to wait until its queue is empty. It covers the same messages. A required member breaks the types of every app that builds its own `Connection`, and here of `src/cloudflare/hibernation.ts`, four test files and, once #598 merges, the CLI's `owner-unlock.ts` and its test. With an optional one, such an app keeps losing lines until it passes the member on.
- **Count the replies:** the transport remembers the id of each command it read and waits for each reply. No public type changes. But whatever is queued after the last reply can still be lost, above all the replay of a `session/open`: in one run, 9 of 11 lines. A wrapper that drops a reply on purpose keeps the transport waiting until the second question's answer ends the wait.

The three options also differ for a wrapper that takes a message, returns at once and calls `send` later. The connection then believes the message is out. With either of the first two options, such a wrapper still lost all 51 lines, and counting the replies saved them all. If the owner picks one of the first two, the docs must say that a wrapper's promise has to settle after its `send`.

**What should happen when a wrapper takes too long, or never finishes?** Today the transport doesn't wait for it.

- **Stop after `writeTimeoutMs`, and log why (recommended):** the same limit, 30 seconds by default for each line the output takes, already ends the wait on a client that never reads. A working wrapper that takes longer than that over one message is cut off too. Today's log line, "the output took no line", would blame the client, so this case needs its own.
- **Wait until the app aborts `signal`:** no slow wrapper is ever cut off, but a broken one keeps the process running.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim N55`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish N55`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
