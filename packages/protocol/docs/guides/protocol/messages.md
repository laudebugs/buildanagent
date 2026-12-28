# Messages between a client and the harness

How a client opens a session, starts a turn and reads what the harness sends back over one JSON line at a time.

You will see how a client talks to the harness: which requests it writes, which messages come back and which rules keep the stream readable. You need this before you write a client that runs turns.

## Any program that writes JSON lines is a client

Every message is a JSON-RPC 2.0 message, the standard way to call methods with JSON ([specification](https://www.jsonrpc.org/specification)), written on one line. `buildanagent rpc` is the server: it serves one client over its standard input and output, so an editor, a script or a program in another language can drive the harness through it. The server reads each command and hands it to the harness, which runs the sessions and the turns. It then writes the answers and events back.

**Figure: Any program that writes JSON lines can drive the harness.** Any program that writes JSON-RPC lines, such as an editor or a script, can drive the harness through buildanagent rpc, which passes each message on.

## Open a session and start a turn

A client sends `initialize`, then `session/create` or `session/open`, then `turn/start`. The client waits for each response before it sends a command that depends on it, because the server may answer commands out of order. These functions write the last two requests:

```ts title="client-requests.ts"
/** The lines to write to the server: `session/create` for `cwd`, then `turn/start` with `text` as its input. */
export function requestLines(cwd: string, session: string, text: string): string[] {
  const create: ClientCommand = { jsonrpc: "2.0", id: CREATE_ID, method: "session/create", params: { session, cwd } };
  const start: ClientCommand = {
    jsonrpc: "2.0",
    id: START_ID,
    method: "turn/start",
    params: { session, input: [{ type: "text", text }] },
  };
  return [encode(create), encode(start)];
}
```

**Output**

```text
{"jsonrpc":"2.0","id":1,"method":"session/create","params":{"session":"s1","cwd":"/work/shop"}}
{"jsonrpc":"2.0","id":2,"method":"turn/start","params":{"session":"s1","input":[{"type":"text","text":"Why does the login test fail?"}]}}
```

The output shows the two lines that `requestLines("/work/shop", "s1", "Why does the login test fail?")` returns.

`turn/start` answers with a disposition, which says whether the server took the turn: `{ accepted: true, turn }`, or `{ accepted: false, reason }` with a reason of `busy`, `locked` or `invalid`. Every accepted turn ends with a `turn/settled` notification that carries the stop reason.

## Read what the server sends

The server sends four kinds of message: an error, an answer to a request, a request of its own and a notification. This function tells them apart:

```ts title="client-requests.ts"
/** What one server message is: an error, an answer, a request to answer, or a notification to read. */
export function describeServerMessage(message: ServerMessage): string {
  if ("error" in message) return `error ${message.error.code}: ${message.error.message}`;
  if ("result" in message) return `answer to request ${message.id}`;
  if ("id" in message) return `the server asks ${message.method}`;
  if (message.method === "turn/settled")
    return `turn ${message.params.turn} ended: ${message.params.result.stopReason}`;
  return message.method === "event" ? `event ${message.params.seq}` : `request ${message.params.id} withdrawn`;
}
```

The server's own requests are `approval/request`, `clarification/request`, `handoff/request` and `tool/call`. The client answers each with a response that has the same id. Events arrive as `event` notifications that carry a sequence number.

A server whose app names lockout owners can lock a tool. When a person has denied one tool too many times in a row and then answers about it again, a `denial_lockout` event names the locked case. An owner unlocks it with `approval/unlock`, on a connection the host has bound to that owner. The server then asks about the waiting requests again.

## Read a stream that arrives in pieces

The server's output arrives in chunks of any size. This function frames the chunks, checks each message and reports each bad line without stopping the lines after it:

```ts title="read-stream.ts"
/** Reads every line of `chunks`, which may cut a line, or a character, at any byte. */
export function readStream(chunks: Iterable<Uint8Array>): StreamReading {
  const framer = new JsonlFramer();
  const reading: StreamReading = { messages: [], refused: [] };

  function take(results: FramedMessage[]): void {
    for (const result of results) {
      if (!result.ok) {
        reading.refused.push(result.error.code);
        continue;
      }
      // `decode()` parses a string as JSON text, so a string value would be parsed twice. Refuse it here.
      if (typeof result.value === "string") {
        reading.refused.push("invalid_request");
        continue;
      }
      try {
        reading.messages.push(decode(result.value));
      } catch (error) {
        if (!isProtocolError(error)) throw error;
        reading.refused.push(error.code);
      }
    }
  }

  for (const chunk of chunks) take(framer.push(chunk));
  take(framer.end());
  return reading;
}
```

## Keep standard output for protocol lines

Four rules govern the stream over standard input and output:

- **Standard output holds protocol lines only.** The server writes its diagnostics to standard error, so a line on standard output that is not a message means the server is broken.
- **A bad line gets an error, and the stream goes on.** A line that is not JSON gets `ParseError` (-32700). A message without a valid envelope, a JSON-RPC batch (several messages in one array) or a line over 8 MiB gets `InvalidRequest` (-32600).
- **A client that stops reading loses events.** The server drops the events past its queue bound and replaces them with an `events_dropped` marker.
- **Closing standard input ends the connection.** The server answers every command it has read, then closes. A turn still running goes on, but its events have nowhere to go, so a client that wants `turn/settled` keeps its input open until that notification arrives.

Next, read a [session file](session-files.md).
