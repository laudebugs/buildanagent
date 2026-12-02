# Protocol error codes

Every code that @buildanagent/protocol sets on a ProtocolError: what happened, why and how to fix it.

`@buildanagent/protocol` throws a `ProtocolError` and sets `code` to one of these 6 values. Read `error.code` to tell the causes apart, and test for the class with `isProtocolError()`, which also works across two copies of the package. The [table of all error codes](https://docs.buildanagent.fyi/reference/error-codes.md) lists every package.

## `invalid_entry`

**What happened.** `parseEntry()` refused a session entry.

**Why.** The input is text that is not JSON, a value that is not an object, or an object with a bad base field. `id` must be a non-empty string and `parentId` a string or `null`. `seq` must be a whole number of 0 or more, `timestamp` an ISO 8601 date and time with a zone, and `origin` one of the listed origins. An unknown `type` fails too.

**Fix.** Read the message, which names the field. Check the file for a truncated or hand-edited line. The check covers base fields only, so validate each type's own fields against the session entry schema.

## `unsupported_format_version`

**What happened.** `parseEntry()` refused a session header because its format is not the one this reader supports.

**Why.** A `session_header` entry has a `formatVersion` that differs from the reader's. The reader stops there, so it never misreads a file written in another format.

**Fix.** Use a version of `@buildanagent/protocol` that supports the file's version. The message gives both versions. A newer format ships with a migration that writes a new file, so migrate the file instead of editing its header.

## `invalid_json`

**What happened.** The framer or a decoder met a line that is not JSON.

**Why.** The line is not valid UTF-8, or it does not parse as JSON. The JSON-RPC error code to reply with is `-32700`, a parse error, and `requestId` is `null`, because no id could be read.

**Fix.** Find what wrote the line. Common causes are a log message printed to the same stream as the protocol, or two writers interleaving bytes. The framer returns the error for that line and goes on with the lines after it.

## `invalid_request`

**What happened.** A JSON value is not a JSON-RPC 2.0 message, or a message could not be written as JSON.

**Why.** The message names the rule. These are the causes:

- A message lacks `"jsonrpc": "2.0"`, has an `id` that is not a finite number or a string, or has `params` that is not an object.
- The value is not an object, or is a batch.
- A message with a method also carries a result or an error, or its method is empty or not a string.
- A response carries neither or both of `result` and `error`, has no `id`, or has an `error` without an integer `code` and a string `message`.
- `encode()` runs the same envelope check, so a bad envelope on write gives the invalid-request code `-32600`.
- `encode()` was given a value with no JSON form, such as a bigint or a circular object. Its RPC code is `-32603`, an internal error.

**Fix.** Fix the sender so each line holds one object that follows JSON-RPC 2.0. Send a batch as separate lines. Read `rpcCode` and `requestId` on the error to answer the peer.

## `line_too_long`

**What happened.** The framer dropped a line because it went over the size bound.

**Why.** A line grew past `maxLineBytes`, which is 8 MiB unless you set another value. The framer throws away the rest of that line, up to its newline, and carries on with the next one.

**Fix.** Send smaller messages, for example by putting a large result in a file and sending its path. If large lines are expected, raise `maxLineBytes` when you create the framer, bearing in mind that it caps the memory one line can use.

## `unterminated_line`

**What happened.** The stream ended in the middle of a line.

**Why.** `end()` found bytes that no newline finished. The writer most likely died or closed the stream mid-message, so the framer reports the last line as an error and never parses it. Blank space after the last newline does not count.

**Fix.** End every message with `\n`. If a peer exits during a write, treat the last message as lost and ask for it again.

Next, see [the protocol API reference](https://docs.buildanagent.fyi/reference/protocol.md).
