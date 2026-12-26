# @buildanagent/agent-safety

## 0.1.0-alpha.54

### Minor Changes

- a532a54: Add web rules and signed capability leases. Leases are off by default, so a pipeline you already have decides as before.
  
  In `@buildanagent/harness/permissions`, a `Rule` can now match `hosts`, `urlPatterns`, `methods` and a browser `partition`.
  
  - The pipeline reads them only from the new `webAccess` functions, one for each tool. When the function doesn't give a value that a rule names, an allow rule never matches, and a deny or ask rule counts that condition as met.
  - A deny or ask pattern covers `http` and `https` alike, and odd spellings of an address don't escape it: it ignores letter case, a slash at the end, and a `;x`, dots, spaces or control characters after a segment name. When it has a query, it applies when the address has every part it names, in any order. `name` and `name=` are the same part, and a `;` may stand for `&`.
  - With nothing after the host, a deny or ask pattern covers the whole site, and an allow pattern only the home page. An allow pattern never covers a path that servers read in different ways.
  - When the addresses of one call hold more than 65,536 characters together, or take too much work to compare, every deny and ask rule for any of their hosts applies. No lease and no allow rule with a web condition then approves the call.
  - An empty list of hosts, patterns or methods throws `PermissionConfigError`.
  
  `signLease()` and `verifyLease()` in `@buildanagent/agent-safety` sign and check a lease: an owner's permission for an agent to make some calls without asking, on named hosts, within limits and until a set time.
  
  - Each limit must be set or be `"unlimited"`, and a host or method that no call can have is refused. The price cap is for one unit and the daily limit counts calls, so a lease caps neither quantity nor total spend.
  - The pipeline uses the leases in its new `leases` setting only when `leasesEnabled` is `true`. A lease allows a covered call before ask rules, the mode, allow rules and `hostCallback` are looked at. Hooks, deny rules and `read_only` mode still win.
  - When several active leases cover a call, all of them must approve it, and each counts the call once.
  - A lease that can't be used, such as an expired one or one whose store fails, approves nothing, so the remaining rules and the mode decide.
  - The optional `onError` in `leases` hears when the lease store, `unitPrice` or `checkVerdicts` fails, once for each decision.
  - A lease changed after it was signed, even by taking out a limit or the signature, refuses every tool it names on the hosts it names. The signer's `hasKey()` must confirm the key, and at least one tool and one host must still be readable.
  
  `fileLeaseStore()` in the new `@buildanagent/harness/permissions/node` keeps daily counts and revocations in a folder that several processes can share, and deletes a lease's counts once it has expired. A `PolicyInput` can now carry a `sessionScope`, which the harness's own turns set, so a lease recognises a call it has counted. `memoryLeaseStore()` is for tests, and `runLeaseStoreConformance()` in `@buildanagent/harness/testing` checks a store of your own.
  
  `@buildanagent/agent-safety` also exports `parseHostPattern()`, `canonicalHost()` and `parseHttpMethod()`, which read the hosts and methods in rules and leases. `ApprovalSigner`, which the SDK also exports, gains an optional `hasKey()`, and `SafetyErrorCode` gains `invalid_lease`.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.54

## 0.1.0-alpha.53

### Patch Changes

- 7d10331: Ship each package's guides inside the package, so a coding agent can read the docs of the installed version from `node_modules`. Each tarball gains a `docs/` folder: `docs/INDEX.md` names the package and version and lists the guides, `docs/guides/` holds the docs site's pages for the package as Markdown, and `docs/agents-snippet.md` holds a short `AGENTS.md` snippet for your repository. `llms.txt` now links the index, the snippet and the guides. No API changes.
- Updated dependencies [7d10331]
  - @buildanagent/gateway@0.1.0-alpha.53

## 0.1.0-alpha.52

### Patch Changes

- Updated dependencies [7d39762]
  - @buildanagent/gateway@0.1.0-alpha.52

## 0.1.0-alpha.51

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.51

## 0.1.0-alpha.50

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.50

## 0.1.0-alpha.49

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.49

## 0.1.0-alpha.48

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.48

## 0.1.0-alpha.47

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.47

## 0.1.0-alpha.46

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.46

## 0.1.0-alpha.45

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.45

## 0.1.0-alpha.44

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.44

## 0.1.0-alpha.43

### Patch Changes

- 3b8c334: Link the reference to the quick start
- @buildanagent/gateway@0.1.0-alpha.43

## 0.1.0-alpha.42

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.42

## 0.1.0-alpha.41

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.41

## 0.1.0-alpha.40

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.40

## 0.1.0-alpha.39

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.39

## 0.1.0-alpha.38

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.38

## 0.1.0-alpha.37

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.37

## 0.1.0-alpha.36

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.36

## 0.1.0-alpha.35

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.35

## 0.1.0-alpha.34

### Patch Changes

- be43a99: The AI SDK adapters are now tested against `ai` 7.0.173, `@ai-sdk/anthropic` 4.0.105, `@ai-sdk/openai` 4.0.118 and `@ai-sdk/provider-utils` 5.0.81. The optional peers name exactly those releases, so a project on any other release, such as `ai` 7.0.162, now gets a peer warning.
- @buildanagent/gateway@0.1.0-alpha.34

## 0.1.0-alpha.33

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.33

## 0.1.0-alpha.32

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.32

## 0.1.0-alpha.31

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.31

## 0.1.0-alpha.30

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.30

## 0.1.0-alpha.29

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.29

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
