# 0062. A host binds each protocol connection to a user id string, and the dispatcher checks every message against it

- **Status:** Accepted (owner, 2026-11-28)
- **Date:** 2026-11-28
- **Plan:** [build-harness.md §6.4, question 3](../plans/build-harness.md#64-the-owner-answered-n29s-five-questions-on-2026-11-22), and the session-keying rule of [§3.2](../plans/build-harness.md#32-session-log-api); built by todo [N53](../todos/done/N53-stdio-identity-binding.md)

## Context

The protocol's transports authenticate nobody. Whoever holds a stdio pair or a WebSocket acts as the dispatcher's user, and the dispatcher passes an approval's `Resolution.by` on as the client sent it. The owner shipped `buildanagent rpc` that way on 2026-11-22 as a documented limit, and opened N53 to bind a connection to an identity. `by` matters beyond the record. `quorumOf(n)` counts distinct approvers by `by`, so an unchecked `by` lets one client pose as several approvers. [ADR 0037](0037-multi-user-agent-platform.md) needs tenant isolation in every platform component, and §3.2 keys every session lookup by user and session id.

N53 offered three shapes for the identity: a user id string the host passes in, a host callback that the dispatcher asks about each answer, and a signed token on `initialize` that the dispatcher verifies.

## Decision

**What the owner decided.** On 2026-11-28, in the coordinating session, the owner chose "A user id string" over a host callback and a signed token. The host passes `{ identity: { userId } }` when it connects a client. Every approval's `Resolution.by` must equal the bound user id, and a request that names another user is refused with a typed error, with no resolution written and no state changed. A connection with no identity behaves exactly as before.

**What we derived.** N53 built the rules below from that decision. They are not the owner's wording.

- **Where the identity goes.** `ConnectOptions.identity` on `Dispatcher.connect()`, and an `identity` option on `stdioTransport()`, `webSocketTransport()` and `inProcessTransport()`, all of type `ConnectionIdentity`. The WebSocket transport shares the dispatcher, so it binds the same way. The Cloudflare hibernation bridge passes its `transport` options to every socket, so an identity there binds every socket of that object to one user.
- **The refusal.** The protocol gains `ErrorCodes.IdentityMismatch` (-32004). None of the existing codes fits: `InvalidParams` means a malformed command, and the others mean a full queue, a held lock or a missing opt-in.
- **An answer whose `by` names someone else.** An answer is a JSON-RPC response, and JSON-RPC never answers a response. The dispatcher therefore tells the connection with an `answer_refused` event that carries `IdentityMismatch`, and sends that event to the answering connection alone. It writes no resolution, and it asks the same connection again, as it does after a malformed answer.
- **An answer without `by`.** The dispatcher writes it with `by` set to the bound user, so every resolution from a bound connection names that user.
- **A connection bound to another user than the dispatcher's.** A dispatcher serves one user's sessions, so every command on such a connection names another user's sessions. Each command, `initialize` included, gets `IdentityMismatch`.
- **Another user's session id.** Every lookup is already keyed by the dispatcher's user, so another user's session looks exactly like a missing one and keeps answering `InvalidParams`. `IdentityMismatch` there would reveal that the session exists.

## Consequences

- A host that serves several people authenticates each one itself, then binds the connection, and the dispatcher enforces the binding. The harness still authenticates nobody.
- A checked `by` can name only one user per dispatcher. A bound connection must be bound to the dispatcher's own `userId`, so every resolution it writes names that user. A `quorumOf(n)` policy with `n` of two or more therefore can't be met by checked answers, which never name a second approver. Supporting several checked approvers on one dispatcher would need a follow-up todo and a record that amends this one.
- The check protects only bound connections. An unbound connection on the same dispatcher can still write any `by`, so a quorum, or any record of who approved, is protected only when the host binds every connection.
- `buildanagent rpc` binds no identity and takes no flag for one. The CLI stores every session under one local user, so a flag would name a user that nothing authenticates. A program that needs `by` checked serves the harness with `stdioTransport()` and an identity.
- `HarnessEvent` gains a member, so the protocol change is a 0.x "Breaking Changes" minor bump for code that switches over the union exhaustively.
- A signed token or a host callback would need a new record that supersedes this one. Either would sit on top of the same check: the host would still turn its proof into a user id for the dispatcher.
