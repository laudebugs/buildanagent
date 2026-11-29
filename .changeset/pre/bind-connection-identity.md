---
"@buildanagent/protocol": minor
"@buildanagent/harness": minor
"@buildanagent/cli": patch
---

Breaking Changes: `HarnessEvent` gains an `answer_refused` member, `{ type: "answer_refused"; requestId: string; error: RpcError }`. A `switch` over a harness event's `type` that must stay exhaustive needs an `answer_refused` case. A server sends the event only to a connection that a host has bound to a user, so a server that binds no identity never sends it.

A host can now bind a connection to a user, so the dispatcher checks `Resolution.by` instead of passing it on as the client sent it. Pass `identity: { userId }` to `stdioTransport()`, `webSocketTransport()`, `inProcessTransport()` or `Dispatcher.connect()`. The new `ConnectionIdentity` and `InProcessOptions` types describe it. On a bound connection, three rules apply:

- An approval or clarification answer whose `by` names another user writes nothing. The connection gets an `answer_refused` event that carries the new `ErrorCodes.IdentityMismatch` (-32004), and it is asked again.
- An answer without `by` is written with `by` set to the bound user.
- A connection bound to a user other than the dispatcher's `userId` gets `IdentityMismatch` for every command, `initialize` included, and changes nothing.

Another user's session id is still answered as a missing session, with `InvalidParams`. An identity whose `userId` is not a non-empty string throws `invalid_transport_options`. A connection with no identity behaves as before. `buildanagent rpc` still binds no identity, and its help text now says how a program gets `by` checked.
