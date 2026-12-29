# Protocol quick start

Write the first request a client sends to a harness, read its answer and run both against the buildanagent rpc command.

You will write the first line a client sends to a harness and read the answer. You need this when you build a client for the harness, in an editor, a script or a program in another language.

## Install the protocol package

The package needs Node 22.19 or later. Install it with the `alpha` tag, which npm serves for every release until the first stable one:

```bash
pnpm add @buildanagent/protocol@alpha
```

## Write the first request

A client opens every conversation with `initialize`, which says who the client is and which experimental methods it opts into. This function builds that request and turns it into one line of JSON:

```ts title="quick-start.ts"
/** The line to write to the server's input: who the client is, and no experimental methods. */
export function initializeLine(name: string, version: string): string {
  const initialize: ClientCommand = {
    jsonrpc: "2.0",
    id: INITIALIZE_ID,
    method: "initialize",
    params: { clientInfo: { name, version }, capabilities: [] },
  };
  return encode(initialize);
}
```

**Output**

```text
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"my-editor","version":"1.0.0"},"capabilities":[]}}
```

The output is the line that `initializeLine("my-editor", "1.0.0")` returns.

`encode()` checks the message's envelope, the fields every JSON-RPC message carries, such as `jsonrpc`. A request without `"jsonrpc": "2.0"` therefore never reaches the wire. The line ends in a newline, because the protocol carries one message per line.

## Read the answer

The server answers on its output, in chunks that can cut a line, or a character, anywhere. This function feeds the bytes to a `JsonlFramer`, which finds each whole line, and `decode()` checks every message's envelope:

```ts title="quick-start.ts"
/**
 * Reads `output`, the bytes the server wrote, and returns its answer to `initialize`.
 * Throws a `ProtocolError` for a line that is not a message, and an `Error` when the server replies with an error or
 * sends no answer.
 */
export function readInitializeAnswer(output: Uint8Array): InitializeResult {
  for (const line of new JsonlFramer().push(output)) {
    if (!line.ok) throw line.error;
    // A string would be parsed a second time by `decode()`, so only an object is a message.
    if (typeof line.value !== "object") continue;
    const message = decode(line.value);
    if ("error" in message) throw new Error(`the server refused initialize: ${message.error.message}`);
    if ("result" in message && message.id === INITIALIZE_ID) return message.result as InitializeResult;
  }
  throw new Error("the server wrote no answer to initialize");
}
```

`readInitializeAnswer()` returns the server's `InitializeResult` and throws when the server answers with an error or never answers.

## Run both against a harness

The CLI's `rpc` command serves the protocol over its standard input and output. It refuses to start without `--model` and a key in the provider's variable, but `initialize` makes no model call, so the session below sets a key that is not real. Use your own key when you run turns. Send the line that `initializeLine("my-editor", "1.0.0")` writes, and the server answers:

```console
$ echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"my-editor","version":"1.0.0"},"capabilities":[]}}' | ANTHROPIC_API_KEY=not-a-real-key buildanagent rpc --model anthropic:claude-sonnet-5-5
{"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"name":"buildanagent","version":"<version>","sdkVersion":"<version>","specVersion":"v1"},"capabilities":["abort_v1","steering_v1","approval_pause_v1","clarification_pause_v1","continue_run_v1","blocking_approvals_v1","usd_budget_v1","progress_policy_v1","depth_cap_v1","parent_run_v1","output_tool_v1","write_outcomes_v1","turn_retries_v1","raw_events_v1","before_model_call_stop_v1","interactive_handoff_v1","unique_call_ids_v1"],"experimental":["session/checkout","session/fork"],"pending":[]}}
```

The answer names the server, its harness version and the SDK version it runs. The session shows both versions as `<version>` where your install prints its own. It lists the capabilities the server supports and the two experimental methods a client must opt into. `pending` is empty because no request waits for an answer.

Next, see how a client [opens a session and starts a turn](messages.md).
