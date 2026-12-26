# @buildanagent/cli

## 0.1.0-alpha.54

### Patch Changes

- Updated dependencies [a532a54]
  - @buildanagent/harness@0.1.0-alpha.54
  - @buildanagent/sdk@0.1.0-alpha.54
  - @buildanagent/protocol@0.1.0-alpha.54
  - @buildanagent/gateway@0.1.0-alpha.54

## 0.1.0-alpha.53

### Patch Changes

- 7d10331: Ship each package's guides inside the package, so a coding agent can read the docs of the installed version from `node_modules`. Each tarball gains a `docs/` folder: `docs/INDEX.md` names the package and version and lists the guides, `docs/guides/` holds the docs site's pages for the package as Markdown, and `docs/agents-snippet.md` holds a short `AGENTS.md` snippet for your repository. `llms.txt` now links the index, the snippet and the guides. No API changes.
- Updated dependencies [7d10331]
  - @buildanagent/gateway@0.1.0-alpha.53
  - @buildanagent/sdk@0.1.0-alpha.53
  - @buildanagent/protocol@0.1.0-alpha.53
  - @buildanagent/harness@0.1.0-alpha.53

## 0.1.0-alpha.52

### Patch Changes

- Updated dependencies [7d39762]
  - @buildanagent/gateway@0.1.0-alpha.52
  - @buildanagent/harness@0.1.0-alpha.52
  - @buildanagent/protocol@0.1.0-alpha.52
  - @buildanagent/sdk@0.1.0-alpha.52

## 0.1.0-alpha.51

### Patch Changes

- Updated dependencies [a87a043]
  - @buildanagent/harness@0.1.0-alpha.51
  - @buildanagent/gateway@0.1.0-alpha.51
  - @buildanagent/protocol@0.1.0-alpha.51
  - @buildanagent/sdk@0.1.0-alpha.51

## 0.1.0-alpha.50

### Patch Changes

- Updated dependencies [6d9d1c2]
  - @buildanagent/sdk@0.1.0-alpha.50
  - @buildanagent/harness@0.1.0-alpha.50
  - @buildanagent/protocol@0.1.0-alpha.50
  - @buildanagent/gateway@0.1.0-alpha.50

## 0.1.0-alpha.49

### Patch Changes

- 5115c8a: Breaking Changes: `HarnessEvent` gains an `answer_refused` member, `{ type: "answer_refused"; requestId: string; error: RpcError }`. A `switch` over a harness event's `type` that must stay exhaustive needs an `answer_refused` case. A server sends the event only to a connection that a host has bound to a user, so a server that binds no identity never sends it.
  
  A host can now bind a connection to a user, so the dispatcher checks `Resolution.by` instead of passing it on as the client sent it. Pass `identity: { userId }` to `stdioTransport()`, `webSocketTransport()`, `inProcessTransport()` or `Dispatcher.connect()`. The new `ConnectionIdentity` and `InProcessOptions` types describe it. On a bound connection, three rules apply:
  
  - An approval or clarification answer whose `by` names another user writes nothing. The connection gets an `answer_refused` event that carries the new `ErrorCodes.IdentityMismatch` (-32004), and it is asked again.
  - An answer without `by` is written with `by` set to the bound user.
  - A connection bound to a user other than the dispatcher's `userId` gets `IdentityMismatch` for every command, `initialize` included, and changes nothing.
  
  Another user's session id is still answered as a missing session, with `InvalidParams`. An identity whose `userId` is not a non-empty string throws `invalid_transport_options`. A connection with no identity behaves as before. `buildanagent rpc` still binds no identity, and its help text now says how a program gets `by` checked.
- Updated dependencies [5115c8a]
  - @buildanagent/protocol@0.1.0-alpha.49
  - @buildanagent/harness@0.1.0-alpha.49
  - @buildanagent/gateway@0.1.0-alpha.49
  - @buildanagent/sdk@0.1.0-alpha.49

## 0.1.0-alpha.48

### Patch Changes

- Updated dependencies [297a8a7]
  - @buildanagent/harness@0.1.0-alpha.48
  - @buildanagent/gateway@0.1.0-alpha.48
  - @buildanagent/protocol@0.1.0-alpha.48
  - @buildanagent/sdk@0.1.0-alpha.48

## 0.1.0-alpha.47

### Patch Changes

- Updated dependencies [59aae26]
  - @buildanagent/harness@0.1.0-alpha.47
  - @buildanagent/gateway@0.1.0-alpha.47
  - @buildanagent/protocol@0.1.0-alpha.47
  - @buildanagent/sdk@0.1.0-alpha.47

## 0.1.0-alpha.46

### Patch Changes

- 5c332ee: Stamp the harness's real version into each session header and `initialize` answer. `createHarness()` now defaults `harnessVersion` to the new `HARNESS_VERSION` export, not `0.0.0`. `buildanagent rpc` therefore reports the installed version in `serverInfo.version`.
- Updated dependencies [5c332ee]
  - @buildanagent/harness@0.1.0-alpha.46
  - @buildanagent/gateway@0.1.0-alpha.46
  - @buildanagent/protocol@0.1.0-alpha.46
  - @buildanagent/sdk@0.1.0-alpha.46

## 0.1.0-alpha.45

### Patch Changes

- Updated dependencies [a23a098]
  - @buildanagent/harness@0.1.0-alpha.45
  - @buildanagent/gateway@0.1.0-alpha.45
  - @buildanagent/protocol@0.1.0-alpha.45
  - @buildanagent/sdk@0.1.0-alpha.45

## 0.1.0-alpha.44

### Patch Changes

- Updated dependencies [0e70e6a]
  - @buildanagent/harness@0.1.0-alpha.44
  - @buildanagent/gateway@0.1.0-alpha.44
  - @buildanagent/protocol@0.1.0-alpha.44
  - @buildanagent/sdk@0.1.0-alpha.44

## 0.1.0-alpha.43

### Patch Changes

- @buildanagent/harness@0.1.0-alpha.43
  - @buildanagent/sdk@0.1.0-alpha.43
  - @buildanagent/gateway@0.1.0-alpha.43
  - @buildanagent/protocol@0.1.0-alpha.43

## 0.1.0-alpha.42

### Patch Changes

- Updated dependencies [fb7b198]
  - @buildanagent/harness@0.1.0-alpha.42
  - @buildanagent/gateway@0.1.0-alpha.42
  - @buildanagent/protocol@0.1.0-alpha.42
  - @buildanagent/sdk@0.1.0-alpha.42

## 0.1.0-alpha.41

### Patch Changes

- 87faee6: Link the protocol's and the CLI's reference index pages to their quick starts
- Updated dependencies [87faee6]
  - @buildanagent/protocol@0.1.0-alpha.41
  - @buildanagent/harness@0.1.0-alpha.41
  - @buildanagent/gateway@0.1.0-alpha.41
  - @buildanagent/sdk@0.1.0-alpha.41

## 0.1.0-alpha.40

### Patch Changes

- Updated dependencies [ff2ff26]
- Updated dependencies [3d843de]
  - @buildanagent/harness@0.1.0-alpha.40
  - @buildanagent/gateway@0.1.0-alpha.40
  - @buildanagent/protocol@0.1.0-alpha.40
  - @buildanagent/sdk@0.1.0-alpha.40

## 0.1.0-alpha.39

### Patch Changes

- Updated dependencies [c2a139a]
  - @buildanagent/harness@0.1.0-alpha.39
  - @buildanagent/gateway@0.1.0-alpha.39
  - @buildanagent/protocol@0.1.0-alpha.39
  - @buildanagent/sdk@0.1.0-alpha.39

## 0.1.0-alpha.38

### Patch Changes

- Updated dependencies [f28951d]
  - @buildanagent/harness@0.1.0-alpha.38
  - @buildanagent/gateway@0.1.0-alpha.38
  - @buildanagent/protocol@0.1.0-alpha.38
  - @buildanagent/sdk@0.1.0-alpha.38

## 0.1.0-alpha.37

### Patch Changes

- Updated dependencies [6fcd051]
  - @buildanagent/harness@0.1.0-alpha.37
  - @buildanagent/gateway@0.1.0-alpha.37
  - @buildanagent/protocol@0.1.0-alpha.37
  - @buildanagent/sdk@0.1.0-alpha.37

## 0.1.0-alpha.36

### Patch Changes

- Updated dependencies [0aa9bda]
  - @buildanagent/harness@0.1.0-alpha.36
  - @buildanagent/gateway@0.1.0-alpha.36
  - @buildanagent/protocol@0.1.0-alpha.36
  - @buildanagent/sdk@0.1.0-alpha.36

## 0.1.0-alpha.35

### Patch Changes

- Updated dependencies [c25b00d]
  - @buildanagent/harness@0.1.0-alpha.35
  - @buildanagent/gateway@0.1.0-alpha.35
  - @buildanagent/protocol@0.1.0-alpha.35
  - @buildanagent/sdk@0.1.0-alpha.35

## 0.1.0-alpha.34

### Patch Changes

- @buildanagent/harness@0.1.0-alpha.34
  - @buildanagent/sdk@0.1.0-alpha.34
  - @buildanagent/gateway@0.1.0-alpha.34
  - @buildanagent/protocol@0.1.0-alpha.34

## 0.1.0-alpha.33

### Patch Changes

- Updated dependencies [eea1862]
  - @buildanagent/harness@0.1.0-alpha.33
  - @buildanagent/gateway@0.1.0-alpha.33
  - @buildanagent/protocol@0.1.0-alpha.33
  - @buildanagent/sdk@0.1.0-alpha.33

## 0.1.0-alpha.32

### Patch Changes

- Updated dependencies [ec8a6e0]
- Updated dependencies [ec8a6e0]
  - @buildanagent/sdk@0.1.0-alpha.32
  - @buildanagent/harness@0.1.0-alpha.32
  - @buildanagent/protocol@0.1.0-alpha.32
  - @buildanagent/gateway@0.1.0-alpha.32

## 0.1.0-alpha.31

### Patch Changes

- Updated dependencies [06f0cc5]
  - @buildanagent/harness@0.1.0-alpha.31
  - @buildanagent/protocol@0.1.0-alpha.31
  - @buildanagent/gateway@0.1.0-alpha.31
  - @buildanagent/sdk@0.1.0-alpha.31

## 0.1.0-alpha.30

### Patch Changes

- Updated dependencies [29c4cec]
  - @buildanagent/harness@0.1.0-alpha.30
  - @buildanagent/gateway@0.1.0-alpha.30
  - @buildanagent/protocol@0.1.0-alpha.30
  - @buildanagent/sdk@0.1.0-alpha.30

## 0.1.0-alpha.29

### Patch Changes

- Updated dependencies [836f8d0]
  - @buildanagent/harness@0.1.0-alpha.29
  - @buildanagent/gateway@0.1.0-alpha.29
  - @buildanagent/protocol@0.1.0-alpha.29
  - @buildanagent/sdk@0.1.0-alpha.29

## 0.1.0-alpha.28

### Minor Changes

- 7d87f8f: First public alpha of `@buildanagent/protocol`, `@buildanagent/harness`, `@buildanagent/cli` and `@buildanagent/agent-safety`, which now version and publish with the gateway and the SDK as one group of six at one version. The gateway and the SDK have no change of their own in this version: they move with the group.
  
  The protocol is the JSON-RPC wire between a client and the harness. It gained four additions before this release:
  
  - `session/open` takes `fromSeq`, which replays a session's entries from that sequence number before any live event.
  - An `events_dropped` event tells a client that is reading too slowly how many events it missed, so it can reopen with `fromSeq`.
  - `$/cancelRequest` withdraws a request.
  - `stdioTransport()`, from `@buildanagent/harness/server`, serves one client over a pair of byte streams with one JSON-RPC message per line. The CLI's `buildanagent rpc` command serves the protocol that way over standard input and output.
  
  The session format records which MCP server connected. An `extension_loaded` entry of tier `mcp` now carries an optional `mcp` member, a `McpServerRecord`: the `transport` (`stdio` or `in_process`), the negotiated `era` (`2026-07-28` or `legacy`), a `toolsHash` and, for a stdio server only, a `commandHash`. The `toolsHash` is `sha256:` and the hex digest of the canonical JSON of the tool list the server sent, sorted by name, each tool as its name, description and input schema, before the harness strips regular-expression keywords from the schemas. The `commandHash` is `sha256:` and the hex digest of the canonical JSON of `[command, ...args]`. The hash is not salted, so a reader of the log can confirm a guessed argument by hashing it. Keep secrets out of a server's arguments.
  
  A validator built from the earlier session-entry JSON Schema refuses an entry that carries `mcp`, because that schema sets `additionalProperties: false` on `extension_loaded`. `formatVersion` stays 1, so rebuild the validator from the published schema.
  
  The harness gained an MCP client, at `@buildanagent/harness/mcp`:
  
  - `createMcpManager()` connects each configured server on its own and registers its tools as `mcp__<server>__<tool>`, deferred behind tool search.
  - `connectMcpServer()` connects one server without registering anything, and its `signal` option aborts the connect and closes the server.
  - `McpError` reports a server that could not connect, a tool list the harness refuses, and a tool call that ended with no result; for the last, its `failure` member (an `McpCallFailure`) says why: `closed`, `timeout`, `aborted`, `input_required` or `server_error`.
  - `killMcpServersOnSignal()` ends every server on `SIGINT`, `SIGTERM` or `SIGHUP`. Signal handling is opt-in, because a listener changes what a signal does to the host.
  
  `ToolRegistry.registerAll()`, at `@buildanagent/harness/tools`, registers a list all or none: when any tool is refused, it removes what it added.
  
  `HarnessErrorCode`, exported from `@buildanagent/harness`, gained four values for the client: `invalid_mcp_config`, `mcp_connect_failed`, `mcp_tool_list_refused` and `mcp_call_failed`. The harness strips `pattern`, `patternProperties` and `format` from a server's input schemas, so it never runs a server's regular expression on the model's input, and `tool_search` no longer quotes an untrusted tool's description: it gives the tool's name and source. The harness now depends at runtime on `@modelcontextprotocol/client` 2.4.0.

### Patch Changes

- Updated dependencies [7d87f8f]
  - @buildanagent/gateway@0.1.0-alpha.28
  - @buildanagent/sdk@0.1.0-alpha.28
  - @buildanagent/protocol@0.1.0-alpha.28
  - @buildanagent/harness@0.1.0-alpha.28
