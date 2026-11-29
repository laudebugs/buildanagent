# N53: Bind a stdio client to a user, so `Resolution.by` is checked and not trusted

| Field | Value |
| --- | --- |
| ID | `N53` |
| Status | `done` |
| Plan | [Build harness §4, Stage 6](../../plans/build-harness.md#46-stage-6-puts-the-protocol-its-transports-and-the-cli-over-the-harness) |
| Round / milestone | Round N (build harness), M6 |
| Depends on | [N29](../done/N29-stdio-transport.md), [N30](../done/N30-cli.md) |
| Size | M |

## Goal

Let a host tell the dispatcher who is on the other end of a stdio connection, so that an approval's `Resolution.by` is checked against that identity instead of passed on as the client sent it. Before this todo, `buildanagent rpc` and `stdioTransport()` authenticated nobody: whoever holds the streams acts as the dispatcher's user. The owner decided on 2026-11-22 to ship the CLI that way, because the repository is already public, and to track this as its own todo.

## Context

- [N29](../done/N29-stdio-transport.md) and [N30](../done/N30-cli.md): the transport and the command that expose the limit, and the three places that state it (the `rpc` help text, the CLI README and the harness README).
- [ADR 0037](../../decisions/0037-multi-user-agent-platform.md): the platform's tenant rules, which a bound identity must serve.

## Scope

**In scope**

- A way for the host to hand `stdioTransport()` or the dispatcher's `connect()` an identity, and a rule for what a request that names another user does.
- `Resolution.by` checked against that identity on every approval, with a typed refusal when it differs.
- The three statements of the limit updated to say what is now checked.

**Out of scope**

- Authenticating the person: the host decides who the identity is; this todo only binds it and checks it.

## Tasks

- [x] Decide the identity's shape with the owner (a user id, a signed token or a host callback), and record it in an ADR if it is a lasting choice.
- [x] Bind it at connect time and check `Resolution.by` on every approval.
- [x] Update the `rpc` help, the CLI README and the harness README.

## Acceptance criteria

- [x] An approval whose `by` differs from the connection's identity is refused with a typed error and no resolution is written
- [x] A connection with no identity behaves as today, and the docs still say so
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass offline from the repo root

## Tests

`packages/harness/test/server/` for the dispatcher and the stdio transport, and `packages/cli/test/rpc.test.ts` for the command.

## Docs to update

The CLI and harness READMEs, the `rpc` help text and the plan's todo table.

## Risks and open questions

- The identity's shape is the owner's call.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing` and reviewed with `/anthropic-skills:writing-review`, with the fixes applied and changed claims re-checked
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`), and the plan's todo table updated

## Outcome

A host can now bind a protocol connection to a user, and the dispatcher checks every approval's `Resolution.by` and every command against that user. The owner chose the identity's shape on 2026-11-28 in the coordinating session: "A user id string", over a host callback and a signed token. [ADR 0062](../../decisions/0062-bind-a-connection-to-a-user-id.md) records the choice. Nobody is authenticated: the host decides who the user is.

**The API.**

- `interface ConnectionIdentity { readonly userId: string }`, exported from `@buildanagent/harness/server`.
- `ConnectOptions.identity?: ConnectionIdentity`, so `Dispatcher.connect(send, { identity })`.
- `StdioOptions.identity?` for `stdioTransport(dispatcher, io, { identity })`, and `WebSocketOptions.identity?` for `webSocketTransport(dispatcher, socket, { identity })`. The WebSocket transport shares the dispatcher through the same `RpcSession`, so it binds the same way. `webSocketHibernation({ transport: { identity } })` binds every socket of the object to one user, including a socket served again after an eviction.
- `inProcessTransport(dispatcher, options?: InProcessOptions)`, with `interface InProcessOptions { readonly identity?: ConnectionIdentity }`.
- `ErrorCodes.IdentityMismatch` (-32004) in `@buildanagent/protocol`, and a `HarnessEvent` member `{ type: "answer_refused"; requestId: string; error: RpcError }`, mirrored in `protocol.schema.json`.
- A `userId` that is not a non-empty string throws `HarnessError` `invalid_transport_options` from `connect()`, so a transport given one rejects before it takes its streams or socket.

**Every request that carries a user, and what a mismatch does.** The protocol's commands carry no user field, and a session id never names its user. The user reaches a message in two ways, through `Resolution.by` and through the dispatcher's own user. The session id names none, but its answer is worth stating.

| Message | Where the user is | On a bound connection, a mismatch |
| --- | --- | --- |
| Answer to `approval/request` or `clarification/request` | `Resolution.by` | `by` naming another user: no resolution written, no resume, nothing taken. The answering connection alone gets an `answer_refused` event with `IdentityMismatch`, and is asked again under a new id. Another client's answer still counts. `by` left out: written as the bound user. |
| Every command: `initialize`, `session/create`, `session/open`, `session/list`, `turn/start`, `turn/steer`, `turn/followUp`, `turn/interrupt`, `approval/list`, `session/checkout`, `session/fork` | Implicit: the dispatcher serves one user's sessions (`DispatcherOptions.userId`) | A connection bound to another user than the dispatcher's gets `IdentityMismatch` for each one before any handler runs, so nothing is created or read. That includes `initialize`, whose `pending` list would otherwise show the dispatcher user's waiting requests. |
| A session id in any command | None: every store lookup is keyed by the dispatcher's user and the id | Another user's session looks like a missing one and keeps answering `InvalidParams` with `no session "<id>"`. `IdentityMismatch` there would reveal that the session exists. |

`$/cancelRequest` is a notification, gets no answer and cancels only the connection's own turns, so it needs no check. A connection with no identity behaves exactly as before.

**Decisions.**

- **The refusal of an answer is an event.** An answer is a JSON-RPC response, and JSON-RPC never answers a response, so the dispatcher cannot reply with an error. The `answer_refused` event carries the typed code instead. The dispatcher then asks again, as it already does after a malformed answer, so a client that corrects its `by` can still answer.
- **A new error code.** `InvalidParams` means a command that breaks the schema, and the other server codes mean a full queue, a held lock or a missing opt-in, so none fitted.
- **No CLI flag.** Neither this todo nor the plan asks for one. The CLI stores every session under its one local user, `local`, and authenticates nobody, so a flag would name a user that nothing checks. `buildanagent rpc` binds no identity. A program that needs `by` checked builds its own dispatcher and calls `stdioTransport()` with `identity`. The help text, the CLI README and the docs app's CLI page say so.

**Limits.** A bound connection must be bound to the dispatcher's own `userId`, so a checked `by` can name only that one user. A `quorumOf(n)` policy with `n` of two or more can't be met by checked answers. An unbound connection on the same dispatcher can still write any `by`, so the check protects a quorum only when the host binds every connection. ADR 0062 and the harness README state both limits. If multi-approver quorums with checked approvers matter, a follow-up todo would need to let one dispatcher check answers from several bound users.

**Tests.** `packages/harness/test/server/identity.test.ts` has 11 cases. A mismatched `by` is refused with `IdentityMismatch`, writes no `approval_resolved` and runs no refund. The request stays in `approval/list`, is asked again, and then resolves with the bound user's `by`. A `by` left out is written as the bound user. A refused answer leaves the request to another client. A connection bound to another user gets `IdentityMismatch` for every request method in the protocol's `CLIENT_METHODS` except `$/cancelRequest`, eleven today, and creates nothing; the test fails if the list grows past its params fixture. Another user's session id answers `InvalidParams`, exactly as a missing one does. A malformed identity is refused. With no identity, `by` is written as sent, and an answer without one is written without one. Cases over `stdioTransport()` and `webSocketTransport()` check the same refusals over real framing. `packages/harness/test/cloudflare/hibernation.test.ts` adds one case: a socket bound through `webSocketHibernation({ transport: { identity } })` is evicted and served again, and the replayed request's answer with a mismatched `by` is still refused, while the bound user's answer then resolves it. `packages/cli/test/rpc.test.ts` adds one case: `rpc` writes a `by` that names someone other than the CLI's user as sent, with no `answer_refused`.

**Docs.** The `rpc` help text and `transcripts/help.txt`, the CLI README, the harness README, which gains a section on the binding and updates its stdio, WebSocket, approval and hibernation passages, the protocol README, the docs app's server and CLI pages, and each package's `llms.txt`. The changeset is a minor bump for the protocol and the harness and a patch for the CLI, with a 0.x "Breaking Changes" lead, because `HarnessEvent` gains a member that an exhaustive `switch` must handle.

**Test runs.** `pnpm check`, `pnpm typecheck` and the package tests pass on this Mac apart from failures that are local to it and also fail on `main`: the symlink-trust, MCP stdio environment, server stdio environment, `none` sandbox exec and spawn-env tests, and the WebSocket "Infinity waits" fake-clock test, which timed out here in some runs, one of them with this todo's changes reverted. CI runs the full suite on Linux.
