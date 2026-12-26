# The server answers every client from one dispatcher

How a dispatcher serves protocol commands over a harness, starts turns, asks every watching client for approvals and replays what a reconnecting client missed.

You will connect a client, such as an editor or a script, to a harness and start its turns with protocol messages. You need this when a program other than your own loop must drive the agent and answer its questions.

A dispatcher is the object that serves the protocol's commands over a harness. A transport carries those messages between a client and the dispatcher. The [protocol](https://docs.buildanagent.fyi/protocol/quick-start.md) is the set of messages a client sends. You need a harness from [the quick start](quick-start.md).

Check who is connecting before you hand a transport its streams or socket. The transports authenticate nobody, so whoever holds them acts as the dispatcher's user and can answer approval requests. For a WebSocket, check the caller's identity and its `Origin` header first, because the transport makes no such check. A web page in the user's browser can open a socket to a local server, and without the check it could approve your agent's tool calls.

Once you know who the user is, pass that user to the transport as `identity: { userId }`. The dispatcher then refuses, with `IdentityMismatch`, an approval whose `by` names anyone else, and it writes the user as `by` when an answer leaves `by` out. A connection bound to a user other than the dispatcher's own gets `IdentityMismatch` for every command. Without an identity, `by` is passed on as the client sent it.

The same user decides who may unlock a tool. To turn the lockout on, pass the dispatcher `approvals: createApprovals(harness, { lockoutOwners })`. The default `approvals` names no owners, so no tool ever locks.

When a person has denied a tool too many times in a row and then answers about it again, every client that watches the session gets a `denial_lockout` event with a `caseId`. The client sends `approval/unlock` with that `caseId`, and the dispatcher unlocks the tool only if the bound user is in `lockoutOwners`. A connection without an identity gets `UnlockRefused`. [`buildanagent rpc --allow-unlock`](https://docs.buildanagent.fyi/cli/commands.md) sends its client's unlocks over a second connection, bound to the owner, so whoever holds its streams can unlock a tool.

## A client in the same process needs no framing

`createDispatcher()` from `@buildanagent/harness/server` takes a harness, a session store, the session index and the user's id. It also takes the writer lock, which lets one process at a time append to a session. [Sessions](sessions.md) explains the store, the index and the lock.

`inProcessTransport()` connects a client that runs in the same process. The client's `request()` resolves with the result of a command, or rejects with an `RpcFailure` that holds the error code and message. `onMessage()` hears the server's notifications and requests, and `respond()` answers a request. Its type allows only the result type of that request's method, so an approval cannot be answered with a tool result.

This client answers every approval request with `allow`, then says who it is, creates a session and starts a turn:

```ts title="in-process-client.ts"
const client = inProcessTransport(createDispatcher({ harness, store, index, lock, userId: "ada" }));
client.onMessage((message) => {
  // "event" and "turn/settled" notifications, and the server's requests, which carry an id.
  if ("id" in message && "method" in message && message.method === "approval/request") {
    const { id: requestId } = message.params.request;
    client.respond(message, { resolutions: [{ requestId, decision: "allow" }] });
  }
});
await client.request("initialize", { clientInfo: { name: "cli", version: "1" }, capabilities: [] });
const { session } = await client.request("session/create", { cwd: "/work" });
const disposition = await client.request("turn/start", { session, input: [{ type: "text", text: "Hi" }] });
```

That handler suits only a scripted example. A real client shows the person the request's `tool`, sends the `allow` or `deny` the person chose, and sets `by` after it has authenticated that person.

`turn/start` answers first with a disposition: `{ accepted: true, turn }`, or `{ accepted: false, reason }`. The reason is `busy` when this dispatcher already runs a turn, a checkout or a fork in the session, `locked` when another process holds the session's lock, and `invalid` for a session the connection never created or opened. The turn's events follow as `event` notifications, and every turn ends with one `turn/settled`.

A client cancels its own `turn/start` by sending `$/cancelRequest` with that request's id. The turn still ends with one `turn/settled`, with the stop reason `aborted`.

## A request for a person goes to every watching client

When a call needs a person, as [Permissions](permissions.md) describes, the turn ends and the dispatcher sends `approval/request` to every connection that watches the session. It sends the request only after the log holds the `approval_requested` entry, so a client that hears of a request can always find it in the log. When the harness builds an approval card for the call, the request carries it as `card`, so show the person that card.

The first answer wins. The dispatcher withdraws the same question from every other connection with `$/cancelRequest` and ignores a later answer. An answer resumes the paused turn as a turn of its own, once the session is free.

Nothing holds a session open while a person decides. A client that never answers costs one entry in the dispatcher's memory until its connection closes, and the request stays in the log. A client that joins later finds waiting requests in the `initialize` response and is asked again when it opens the session.

## Two transports carry the same messages to another process, and the dispatcher bounds each client

`stdioTransport()` serves one client over a pair of byte streams, such as a program's standard input and output. Each message is one line, and the output carries protocol lines only, so send diagnostics to the standard error stream. `webSocketTransport()` serves one client on one WebSocket, with one JSON message in each text frame. Check the caller first, as the warning above says.

Whichever transport a client uses, the dispatcher bounds what a slow client can cost:

- **Commands.** A connection holds at most 128 unanswered commands by default; the `queueSize` option of `createDispatcher()` changes the limit. The next command gets the JSON-RPC error `-32001` with the message "the queue holds 128 commands; send again later", which names the configured limit.
- **Events.** While a slow client keeps messages waiting, at most `queueSize` live events wait with them, 128 by default. The server drops the rest and sends an `events_dropped` marker that says how many.
- **Never dropped.** Responses, requests the server sends, `turn/settled` and the marker always go out.

## A reconnecting client replays what it missed

A client that lost events, or reconnected after its socket dropped, sends `session/open` with `fromSeq`, the sequence number of the first entry it lacks. The dispatcher reads the session's log from that entry and sends each entry as an `entry_appended` event, then the live stream. The log is the replay window, so no `fromSeq` is too old, and a second process replays what the first wrote.

The one limit is the other end: a `fromSeq` more than one past the last entry is refused with `InvalidParams`. Only entries replay. A streamed text delta is transient, and the entry written after it holds the same text.

Next, read how [extensions](extensions.md) add hooks and tools.
