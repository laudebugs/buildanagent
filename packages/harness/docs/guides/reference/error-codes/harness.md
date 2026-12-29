# Harness error codes

Every code that @buildanagent/harness sets on a HarnessError: what happened, why and how to fix it.

`@buildanagent/harness` throws a `HarnessError` and sets `code` to one of these 65 values. Read `error.code` to tell the causes apart, and test for the class with `isHarnessError()`, which also works across two copies of the package. The [table of all error codes](https://docs.buildanagent.fyi/reference/error-codes.md) lists every package.

## `sandbox_unavailable`

**What happened.** A sandbox backend could not start, so no command or file call ran.

**Why.** The message names the backend and the reason it cannot run, such as a missing runtime or a service that is down. The error is a `SandboxUnavailableError`.

**Fix.** Install or start what the message names, such as the Docker daemon, or pick a backend this host supports. A conformance run reports a backend in this state as skipped.

## `sandbox_denied`

**What happened.** The sandbox policy refused a file read or a file write.

**Why.** The error carries a `denial` with the kind (`filesystem_read` or `filesystem_write`), the target and the reason. The built-in tools return it to the model as an error result. The error is a `SandboxDeniedError`, thrown for these causes:

- The path is outside `readRoots` or `writeRoots`, or a link leads outside them.
- A write targets a `denyWrite` folder, a path the backend keeps read-only, or a protected file.
- The operating system refused the call.

**Fix.** Read `denial` to see what was refused, then:

- For a path outside the roots, widen `readRoots` or `writeRoots` if the model should reach it.
- For a read-only or protected path, choose another path, because widening `writeRoots` does not lift the denial.
- For a command whose `cwd` is outside the roots, run it in a folder inside the roots. The denial comes back as `denied` on the `ExecResult`, as a `filesystem_read` denial, and is not thrown.
- For a network denial, also read `denied` on the `ExecResult`, and widen the network allow list if the command should reach the host.

## `sandbox_disposed`

**What happened.** A call reached a sandbox that was already disposed.

**Why.** The sandbox's `dispose()` ran earlier. A failed `provision()` that ends in a policy mismatch disposes the sandbox before it throws. A command still running when `dispose()` runs is rejected with this code too.

**Fix.** Create a new sandbox for the next call, and do not use a handle after you dispose it. Wait for running commands before you dispose.

## `sandbox_not_found`

**What happened.** A sandbox file read named a file that does not exist.

**Why.** The path has no file in the sandbox. The built-in tools turn it into an error result the model can read.

**Fix.** Check the path and the working folder. Create the file first if the code should find it.

## `sandbox_io_failed`

**What happened.** A call to a sandbox failed for a reason that is neither a missing file nor a policy denial.

**Why.** A hosted backend's own call failed: a command ran and exited with an error, the service could not be reached, or a sandbox could not be deleted. The local backends throw it too: a file is larger than the size cap, a path is not a regular file, or the operating system gave another error. The message names the call, and `cause` holds the backend's error with secrets removed.

**Fix.** Read the message and `cause`. Retry if a hosted service was unreachable, and delete a sandbox that could not be deleted in the provider's dashboard, as the message says. For a local file call, use a file under the size cap and a regular file.

## `sandbox_policy_mismatch`

**What happened.** A backend gave back a sandbox whose policy differs from the one you asked for, and the harness refused it.

**Why.** After it provisioned or resumed a sandbox, the harness read the policy back and found a difference. The error names the field: `readRoots`, `writeRoots`, `network.allow`, `network.deny`, `stops`, `readBack` or `settings`. It never names a path or host. After `provision()` the sandbox is disposed before the error is thrown. After `resumeSandbox()` the sandbox is left running, and you decide whether to dispose it. The error is a `SandboxPolicyMismatchError`.

**Fix.** Check that the backend supports every part of the policy you set. Use a policy the backend can enforce, or a different backend. After a failed resume, dispose the sandbox yourself unless you mean to keep it.

## `sandbox_unsupported`

**What happened.** A sandbox was asked to do something its backend cannot do.

**Why.** The backend lacks the capability, such as resume, snapshot or pause, and the error names the capability and the backend's tier. The error is a `SandboxUnsupportedError`.

**Fix.** Choose a backend that supports the capability. A retry on the same backend gives the same error.

## `sandbox_secret_unresolved`

**What happened.** A hosted backend refused to start or resume a sandbox because a secret its egress rules name does not exist or cannot be reached by its name.

**Why.** An egress rule names a credential whose secret is not set on the backend. On E2B, the secret may instead have been created with `randomizedPlaceholder`, and its name then does not resolve to it. Starting the sandbox would send requests without the credential, so the backend starts none. The error is a `SandboxSecretUnresolvedError`; the message names the secret and the credential. When E2B does not say which kind a secret is, the backend starts the sandbox and warns instead.

**Fix.** Create the secret on the backend under the name the message gives, then start the sandbox again. If the message says that an E2B secret has a randomized placeholder, destroy the secret first and create it again without `randomizedPlaceholder`, because E2B can't change that on an existing secret.

## `egress_denied`

**What happened.** The egress proxy refused a request, or could not complete one.

**Why.** The message gives the host and the reason. These are the causes:

- The proxy refuses a fetch, and records it as a 403, when the URL is not `https`, names an address literal such as `10.0.0.1`, or names a host and port that the allow list lacks.
- The proxy could not reach the host: the connection timed out or failed, or the reason is `address_refused`, because the host resolves to a private or loopback address or the resolver returned no address.
- The upstream answered with a status HTTP does not define.

**Fix.** Match the request to the policy:

- Use an `https` URL with a host name, and add the host and port to the allow list if the agent may reach it.
- For `address_refused`, point the request at a name that resolves to a public address. For a test server on a private address, pass its address in `unsafeAllowAddresses` to `startEgressProxy()`, and never set it for a real run.
- For a timeout or a failed connection, check that the host is up. See [the sandbox page](../../harness/sandbox.md).

## `egress_secret_unresolved`

**What happened.** A Vercel sandbox was not provisioned, because a credential an egress route names could not be read.

**Why.** The host's `secret` function could not supply the credential, or what it supplied cannot be used as a header value. The error is a `VercelSecretError`. The error names the credential and the reason, never its value.

**Fix.** Make the credential available to the `secret` function, and give it a value that is valid in a header. Then provision the sandbox again.

## `invalid_egress_options`

**What happened.** An egress policy, route or allow list was refused before any sandbox started.

**Why.** An entry cannot be used as written:

- An allow-list entry is not a host name such as `example.com` or `*.example.com`, or has a bad port.
- A route name is unusable or used twice.
- A route lacks its methods or its `secret` function, or carries its credential in a header that is not allowed.
- A git route uses a header other than `authorization`, methods other than `GET` and `POST`, or a host that is also on the allow list or in another route.
- A hosted backend that matches hosts as written refuses wildcards, upper case and ports.

**Fix.** Read the message, which names the entry. Write hosts as plain lower-case names, and give each route a unique name, its methods and a `secret` function. See [the sandbox page](../../harness/sandbox.md).

## `unsafe_sandbox_not_acknowledged`

**What happened.** A sandbox that confines nothing was requested without an acknowledgement.

**Why.** `noneSandbox()` runs commands on the host with no isolation, and an ablation config that picks sandbox `none` does the same. Both need `unsafe: true` to show the caller knows.

**Fix.** Use a real sandbox. If you mean to run unconfined, for example in a throwaway test, pass `{ unsafe: true }`. See [the sandbox page](../../harness/sandbox.md).

## `invalid_sandbox_options`

**What happened.** A sandbox option, manifest or command was refused.

**Why.** A setting cannot be used: a command is not a non-empty list of strings, an environment variable name is not a valid name, or a Docker sandbox has no image or an unusable `cpus` or `memoryMb`. A mounted folder has a comma or quote in its path or resolves to `/`. The message names the setting.

**Fix.** Correct the setting the message names. Give Docker an image name, ideally pinned by digest, and mount a specific folder.

## `invalid_spawn_env`

**What happened.** `spawnEnv()` refused a name or a value for a child process's environment.

**Why.** Four things throw this code:

- A name is not a valid variable name, or a value is not a string or holds a NUL character.
- An `allow` name is reserved (`PATH`, `HOME`, `TMPDIR` or `LANG`), because the function always sets those.
- An `allow` name changes what a program loads, such as `NODE_OPTIONS` or `LD_PRELOAD`.
- An `allow` name looks like a credential: a part of it is `KEY`, `TOKEN`, `SECRET` or `PASSWORD`, or it is a connection string such as `DATABASE_URL`.

**Fix.** Read the message, which names the variable. A credential or loader name cannot be copied from the parent through `allow`. If the child needs it, pass it in `extra`, which holds values you write yourself. A project's MCP config that names such a variable fails differently, with `invalid_mcp_config`.

## `duplicate_tool`

**What happened.** A tool registry refused a tool because its name is already taken.

**Why.** A tool or an alias already holds the name, or an extension's tool has the name of a registered tool. The error is a `DuplicateToolError`, and its `toolName` field names the tool. The message adds why.

**Fix.** Rename the new tool, or remove the one that holds the name. Give each extension tool a unique name. See [extensions](../../harness/extensions.md).

## `invalid_tool_registration`

**What happened.** A tool registration or a registry option was refused.

**Why.** A registration is unusable, such as a name that breaks the canonical rule or an unknown source. `toolSearchTool()` has no activated set or a `maxResults` under 1. `toolSearchInterceptors()` was used with a registry that does not hold the `tool_search` tool under that name.

**Fix.** Read the message, which says what the registration lacks. Register `tool_search` under its own name before you add its interceptors.

## `invalid_tool_options`

**What happened.** The built-in tools refused their setup.

**Why.** A workspace root or policy root is not an absolute path, or the sandbox policy has no `readRoots` and `writeRoots` for the tools to use.

**Fix.** Pass absolute paths, and give the sandbox policy the roots the tools should read and write.

## `invalid_permission_config`

**What happened.** The permission setup was refused before any call, or a call to the lease store failed because its folder can't be used.

**Why.** The last three causes give a `HarnessError` with this code; the others give a `PermissionConfigError`. The first three are refused before any call:

- An allow rule covers every call to a tool while a host callback is set, so the callback could never decide a call to that tool.
- A rule's `hosts`, `urlPatterns`, `methods` or `partition` holds a value that is not one, such as a host with a scheme, or an empty list.
- `fileLeaseStore()` got a relative path.
- The lease store's folder belongs to another user, root excepted, or other users can write to it. Every call to the store then rejects. The pipeline doesn't throw: it tells `leases.onError`, ignores every validly signed lease, its `denyTools` included, and lets the remaining rules and the mode decide. A changed lease still refuses.
- A record in that folder is damaged, so a lease's count is unknown. The calls to the store that need the count reject, and the lease then approves nothing; its `denyTools` still refuses.
- A quorum's number of approvers is not a whole number of at least 1.
- `createChecks()` got a list with one id twice, a blank id, or a check that names no tool or one that isn't registered. Register your tools before you call it, and look for a misspelled name.
- `createCheckRunner()` got a `file` that isn't the absolute path of a file, or a `timeoutMs` that isn't a whole number from 1 to 60,000. Or the check's folder can't be read, or holds a symbolic link or another entry that is neither a file nor a folder. Or its path or the harness's own has a `*` in it. Give a check a readable folder of its own, with only files and folders in it.
- `createCheckRunner()` can't find the harness's own files, as in an app that is bundled into one file. Keep the harness out of the bundle.
- `createCheckRunner()` found that this runtime doesn't restrict a check, as with Bun. Or the restricted process couldn't start or finish its self-test, as with Node 20. Checks need Node 22.19 or later, and a check's folder can't lie in an Electron archive.
- `createCheckRunner()` runs in an Electron app whose `RunAsNode` fuse is off, or that doesn't say whether it is on. Leave that fuse on, because without it a second copy of the app would start.
- `createApprovals()` got a `lockoutOwners` that isn't an array, an id in it that isn't a non-empty string, a `maxConsecutiveDenials` set without owners, or a limit that isn't a whole number of at least 1.
- The harness's `signer` uses Ed25519, and approvals need a secret key. `createHarness()` throws it, and so does a turn or an approval on a copied harness.

**Fix.** Narrow the allow rule, or leave the host callback out. Write a host as `www.shop.example` or `*.shop.example`, and a URL pattern as a full URL. Give the lease store an absolute path to your own folder, and run `chmod 700` on it. If a record is damaged, restore the folder from a backup, or revoke the lease and sign a new one. Give a quorum a whole number of approvers. Pass `lockoutOwners` an array of real owner ids, or remove both lockout options for no lockout. Pass `createHarness()` a signer with a secret key, such as `hmacSigner()`. See [permissions](../../harness/permissions.md).

## `invalid_lock_options`

**What happened.** A session lock was refused its settings.

**Why.** A lease, renewal interval or host name cannot be used. `leaseMs` and `renewMs` must be finite and above 0, and `renewMs` must be below the lease and within the timer limit. A host name long enough to push a file lock's record over 1 KiB fails too.

**Fix.** Give `leaseMs` and `renewMs` plain numbers, with `renewMs` well under `leaseMs`, and a shorter host name.

## `session_locked`

**What happened.** The session has another writer, or this writer lost its lock.

**Why.** Opening the session found a lock that another process or turn holds. A session that held the lock can also lose it and must then stop writing. Migrating or purging a session fails the same way. A server answers this to a client as a `locked` disposition.

**Fix.** Wait for the other writer to finish. A writer renews its lock while it runs, with a lease of 30 seconds unless you set another. When the writer crashes, the lock stays until the lease lapses. Then a new writer on the same host takes it over, if the old process no longer exists. A lock from another host is never taken over. When you know the writer is gone, `buildanagent session unlock <session> --force` removes the lock. Use it only then, because two writers in one log break it.

## `session_read_only`

**What happened.** A write was attempted on a session that was opened without a lock.

**Why.** A session opened without a `lock` can read but never append. A write, such as a turn, needs the writer lock.

**Fix.** Open the session with a lock if you mean to write to it. Keep the unlocked session for reading and replay.

## `entry_not_found`

**What happened.** An entry id is in no file of the session.

**Why.** A call named an entry, as the point to branch from or as a compaction's first kept entry, that the session's files do not hold. The entry id is wrong, belongs to another session, or is off the path being rebuilt. A server reports it as invalid params.

**Fix.** Check the id against the session's log, for example with the CLI's `sessions show`. Use an id from this session.

## `unsupported_format`

**What happened.** The harness cannot read or migrate a session log.

**Why.** The log's format is not one this harness reads. These are the causes:

- The log's header names no format, or no migration takes its version towards the current one.
- The log is a newer format than this harness reads.
- The file continues a parent file, which would stay in the old format and make the session unreadable.
- The store cannot read the log as it was written.

**Fix.** Match the harness to the log:

- For a newer log, open it with a harness version that reads that format. Do not migrate it down.
- For an older log, use a harness version that has a migration for it.
- For a file that continues a parent file, migrate the parent's session first, then fork again.

## `invalid_turn_options`

**What happened.** A turn was refused before it started, or a hook broke a rule in the middle of one.

**Why.** The turn's options cannot be used:

- A tool allowlist names a tool that is not registered.
- A hook changed the model inside a turn.
- The session waits on tool calls that have no result, so another turn cannot start.
- A re-run starts from an entry that follows calls with no result.

**Fix.** Read the message. Register the tool or fix the allowlist. Set `TurnOptions.model` for the next turn rather than changing the model in a hook. Resolve the waiting calls first, or pass `history`, and re-run from an entry that follows finished calls.

## `invalid_context_options`

**What happened.** A context policy was refused.

**Why.** A setting cannot be used: `midTurnRatio` is not above 0 and below 1, `writeCapBytes` or `budgetTokens` is not a positive whole number, `mask.stepMessages` is below 1, or a `summarize` setting is out of range, such as a negative `capUsd`. The `write_cap` layer with no spill store fails too.

**Fix.** Correct the setting the message names. Pass `spill`, or turn the layer off with `layers.write_cap: false`. See [context](../../harness/context.md).

## `invalid_dispatcher_options`

**What happened.** A dispatcher was refused its settings.

**Why.** A setting cannot be used, such as a `queueSize` that is not a whole number of at least 1.

**Fix.** Pass a whole number of 1 or more.

## `invalid_transport_options`

**What happened.** A transport was refused its settings.

**Why.** A setting cannot be used. A WebSocket limit is not a whole number of at least 1. `writeTimeoutMs` is not a whole number from 1 to the timer limit, or `Infinity`. `identity.userId` is empty. Or the socket was not open when the transport took it.

**Fix.** Fix the setting the message names, and hand the transport an open socket.

## `spill_unavailable`

**What happened.** A spill store could not write.

**Why.** `fileSpillStore` needs Node's file system, and the runtime lacks it, as on a Worker.

**Fix.** Use a spill store that fits the runtime, or run where Node's file system exists.

## `invalid_extension`

**What happened.** An extension, its folder, the lock file or the file that trusts projects was refused.

**Why.** The message names the extension or file. These are the causes:

- An extension has no name or version, two share a name, or a project extension's module does not export one.
- An extension has interceptors that are not an object or hold a hook that is not a function, observers that are not a list of functions, or tools that are not a list of `{ name, definition }`.
- An extension folder holds a link or a special file, or has no `index.mjs` or `index.js`.
- The lock file is not valid JSON, is a link, is over 1 MiB, or is not an `extensions.lock.json` of version 1.
- The lock file pins an extension to no hash, lacks tool pins for an MCP server, or pins a tool or a config to something that is not a hash.
- The trust file is not a regular file, is writable by others, or is not a `{ "trusted": [paths] }` object.

**Fix.** Correct what the message names:

- Give each extension a unique name and a version, and export both from the project module.
- Give the folder an `index.mjs` or `index.js`, and keep links and special files out of it.
- Make `interceptors` an object of functions (only `onFailure` may be a setting), `observers` a list of functions and `tools` a list of `{ name, definition }`.
- Regenerate or repair the lock file, and make the trust file a regular file that only you can write. See [extensions](../../harness/extensions.md).

## `extension_hash_mismatch`

**What happened.** A project extension does not match its entry in the lock file.

**Why.** The extension's files hash differently from the lock file, the lock file does not list it, or a pinned extension is no longer in the project. The harness also throws it when the files changed after the process loaded them.

**Fix.** If you changed the extension on purpose, review it and update the lock file. If you did not, treat the change as untrusted. Restart the process after an update.

## `approval_not_pending`

**What happened.** A resolution named a request that is not waiting.

**Why.** No request with that id is waiting in this session, or the same request is answered twice in one resume.

**Fix.** Answer each waiting request once, using ids from the pending list. A request that an earlier resume answered is no longer waiting.

## `approval_unavailable`

**What happened.** The harness has no signer, so it cannot check an approval, an escalation or a code call.

**Why.** Approvals are signed and checked, and a harness made with no signer has nothing to check them with.

**Fix.** Pass a `signer` when you create the harness. See [permissions](../../harness/permissions.md).

## `sticky_refused`

**What happened.** A sticky allowance was refused.

**Why.** The allowance would cover an interpreter prefix or a secret, or the harness uses a custom approval policy. Under a quorum, one approver's click would skip the quorum on every later call, so the default policy is required.

**Fix.** Give a one-time approval instead, or narrow the allowance to a specific command that holds no secret. Use the default policy if you want sticky allowances.

## `approval_reuse_refused`

**What happened.** An answer that covers later calls was refused.

**Why.** The tool sets `approvalReuse` to a value that forbids a sticky or grouped answer, so each call needs a person.

**Fix.** Approve each call on its own. Change the tool's `approvalReuse` only if reuse is safe for it.

## `approver_is_requester`

**What happened.** An approval was refused because the approver is the one who asked.

**Why.** The resolution's `by` is the requester's id. The harness refuses self-approval.

**Fix.** Have a different person approve the request.

## `approver_name_reserved`

**What happened.** An answer was refused because it is signed `policy`, the harness's own name, and nothing was written. `resolve()` throws this error. For an answer that `blockingApprovals()` gets, the turn goes on without the call, and a `hook_error` event holds the message.

**Why.** The resolution's `by` is `policy`. The harness signs its own refusals with that name, and they don't count towards the lockout after three denials. A person's denial under the same name would escape the count.

**Fix.** Set `by` to the id of the person who answered. If your app uses the name `policy` for something of its own, pick another name for it.

## `approval_refused`

**What happened.** A signed request failed its check when it was resolved, so nothing ran and nothing was written.

**Why.** A code call's or a sandbox escalation's request did not verify against its signer, a code call's approval card changed after the request was signed, or a classifier tried to approve an escalation. The message gives the check that failed, such as `card_mismatch`.

**Fix.** Ask again so the harness signs a new request, and approve that one. A code call whose card changed still waits: deny it, then make the call again.

## `unlock_refused`

**What happened.** `unlockDenialLockout()` was refused, and nothing was written.

**Why.** `by` is not an id in `lockoutOwners`, `createApprovals()` was given no `lockoutOwners`, or `caseId` is empty.

**Fix.** Pass the owner's ids to `createApprovals()` as `lockoutOwners`, and call the unlock with one of them for a person you have authenticated.

## `invalid_code_call`

**What happened.** A code call or `Harness.invokeTool()` was given something it cannot run.

**Why.** The tool is not in the registry, or a compensation names no call that ran. A code call's request must also be answered by itself, in a `resolve()` that answers nothing else.

**Fix.** Call a registered tool, and answer a code call's request alone.

## `invalid_escalation`

**What happened.** An escalation or one of its calls was refused.

**Why.** An approval policy is not `on-request`, `granular` or `never`. A granular policy has no rules, or a rule is unusable. Escalation rules are given to a policy that is not granular. The harness has no permission pipeline, which must check the tool call a second time before the approved command reruns. Or the escalation asks to move between two states its table does not connect.

**Fix.** Read the message. Use one of the three policies, give a granular policy a non-empty list of rules, and create the escalation from the approvals `createApprovals()` made, on a harness that has a permission pipeline.

## `invalid_key_store`

**What happened.** A key store could not be used.

**Why.** A key file or key secret is unreadable or malformed, or a key file is readable by others. An environment-variable store has a bad name or an unset variable, or a Worker secret that holds the key ring is empty.

**Fix.** Fix the file, variable or secret the message names. Restrict a key file to its owner.

## `key_store_read_only`

**What happened.** The harness was asked to rotate or prune keys in a store that cannot.

**Why.** A store from a secret has no `rotate()` or `prune()`, because the platform owns the secret.

**Fix.** Change the secret with your platform's tool, as the message says, for example `wrangler secret put`, `aws secretsmanager put-secret-value` or `vercel env`.

## `session_conflict`

**What happened.** The store refused a write because the session files are not in the state the write expects.

**Why.** Two things throw this code:

- An append found the log not as the caller expected: `expectedLastId` is stale, an entry id is already stored with different content, or a batch is partly stored out of order. Nothing is written. The error is a `ConflictError`.
- A purge was refused because other files continue a file that the purge would delete. A retention run raises it too, and keeps the session, when a file was written during the run.

**Fix.** For an append, reload the log and decide again, as a caller that lost a race does. If it repeats, look for a second writer that holds no lock. For a purge, purge the files the message lists first.

## `entry_too_large`

**What happened.** The store refused an entry because it is too big.

**Why.** The entry's JSON is over the store's size bound, 64 KiB unless the store sets another. The error is an `EntryTooLargeError`, and the message gives the size and the bound.

**Fix.** Spill large content to a file and keep a reference to it in the entry, as the message says. See [context](../../harness/context.md).

## `invalid_session_entry`

**What happened.** The session refused an entry.

**Why.** An entry is not valid or is out of place, such as a first entry that is not a header, or a child link without exactly one of `spawningCallId` and `stepId`.

**Fix.** Read the message and write the entry the session expects. Let the harness write entries, instead of appending them by hand.

## `invalid_session_key`

**What happened.** A user id or session id was refused.

**Why.** The id is empty, too long, holds control characters or lone surrogates, or cannot fit in a file name once encoded.

**Fix.** Use an id of a few plain characters, such as a UUID.

## `invalid_retention`

**What happened.** A retention setting was refused.

**Why.** `retention.days` is not a positive number, or `retention.action` is not `archive` or `purge`.

**Fix.** Set `days` above 0 and `action` to `archive` or `purge`.

## `session_corrupt`

**What happened.** A session log, pointer or archive is damaged, or a check on a rewritten file failed.

**Why.** A session file is damaged or fails a check, for one of these causes:

- A log file has a bad line that ends in a newline. Only a last line without a newline, torn by a crash, is tolerated.
- A hosted store's row is unusable, or a session pointer or an archive cannot be read.
- The entries or files of a session form a cycle.
- A migrated or purged file does not match what was written, so the pointer stays or the purge stops.
- Retention found an archive that differs from the live file, or a live file that changed while it was archived. It keeps the original in both cases.

**Fix.** Read the message, which names the file and the line, row or file. For a damaged log or pointer, restore it from a backup. After a failed migrate, purge or archive check, read what the message says was kept before you run the operation again. A change during archiving means the file was written during the run and the original was kept, so a restore is not needed.

## `invalid_completion_config`

**What happened.** The completion checks in `.agents/harness.json` were refused.

**Why.** The file is not valid JSON, is not an object, or its `completionChecks` is not a list of commands.

**Fix.** Fix `.agents/harness.json` so it holds an object, and give `completionChecks` a list of commands.

## `invalid_mcp_config`

**What happened.** An MCP server's configuration, a pin or an approval was refused.

**Why.** The message names the server, file or setting. These are the causes:

- The server list is not a list, a name has disallowed characters, or two names match in some letter case.
- A timeout is not a whole number of milliseconds in range, `probeTimeoutMs` is not below `connectTimeoutMs`, or `maxTools` is under 1.
- The transport is not `stdio`, `in_process`, `http` or `sse`, or an `in_process` channel has no `send()`.
- A `stdio` server has no `command`, `args` that are not strings, a `cwd` that is not a string, a NUL character, an `env` that is not a list of variable names, or an environment that cannot be used.
- A `stdio` channel is started twice, or the runtime lacks Node's `child_process`.
- An `http` or `sse` server has a `url` that is not `https` (plain `http` passes only with `unsafeAllowLoopback`), is too long, or holds a control character, a user name, a password or a fragment.
- A `url` query parameter has a name that looks like a credential.
- `headers` is not an object, or holds a name that is not an HTTP token, a header the transport sets itself, a header twice, or a value that is not a short string without control characters.
- `allowAddresses` is not a list of address ranges, or holds a range that allows every address, or an IPv6 range that wraps IPv4 addresses.
- A remote `maxMessageBytes`, `maxStreamBytes`, `headersTimeoutMs`, `streamIdleMs`, `maxStreamMs` or `maxStreams` is not a whole number from 1 to the timer maximum.
- A `proxy` has no `fetch()` or the `url` is not `https`, `resolve` is not a function, `ca` is not PEM text, or `unsafeAllowLoopback` is not a boolean.
- A project's MCP config file is not valid JSON, has no `mcpServers` object, or could not be read.
- A project config entry has an unknown member, a type other than `stdio`, no `command` or `args`, more args or env variables than allowed, or an `env` that is not an object.
- A project config field is over the length cap, has a hidden or look-alike character, or uses `${` outside an env value.
- A project config env name is protected, such as `NODE_OPTIONS`, or looks like a credential.
- A project config path leads through a link out of the project, or its lock folder is a link.
- A project config pins a server it does not declare, or the server changed since its config was shown.
- `createMcpManager()` got a registry without `register()`, `registerAll()` and `list()`, or a pin store without `read()` and `write()`.
- A pins file is not an object, or holds a hash that is not sha256.
- The manager was closed, or an approval names a hash that is no longer the tool's current hash.

**Fix.** Correct the setting the message names:

- For a remote server, use an `https` URL with no credentials in it, send any credential in `headers`, and list only the address ranges the server needs.
- For a `stdio` server, give a `command`, string `args` and a list of variable names in `env`. A protected or credential-like name passes only in `setEnv`, where the host writes the value.
- In a project config file, keep to the members the harness reads, and remove hidden characters and `${` outside env values.
- Name each server uniquely, and give timeouts and byte limits as whole numbers in range.
- For an approval, call `pending()` again and approve the hash it shows now.
- Do not use a manager after you close it.

## `mcp_connect_failed`

**What happened.** An MCP server did not connect.

**Why.** The server did not start, did not finish the handshake in time, or closed before it did. The manager can also be closed while a server connects. The error is an `McpError`, and its `server` field names the server.

**Fix.** Run the server's command yourself to see why it fails, and check its path, arguments and environment. Raise the timeout if it starts slowly.

## `mcp_tool_list_refused`

**What happened.** The harness registered none of an MCP server's tools.

**Why.** The harness refuses the whole list, not only the bad tool. The error is an `McpError`. These are the causes:

- The tool list could not be read, or it runs past the page limit of 8 pages.
- The list holds two tools with one name, or more tools than `maxTools`.
- The registry already holds tools from the same `mcp:<server>` source, for example when two managers on one registry use one server name.
- A tool clashes with a tool from another source, and the registry refuses the registration.

**Fix.** Read the message, which gives the reason, then:

- Fix the server's list, or raise `maxTools` if the server lists more tools than it allows.
- Do not give two managers the same server name on one registry.
- For a clash with another source's tool, rename the tool or the server.

## `mcp_call_failed`

**What happened.** An MCP tool call ended without a result.

**Why.** The server's channel closed, the call timed out, the server asked for input, or it answered with an error. A tool that is new or changed since it was pinned is disabled until a person approves it, and calling it fails this way too. The error is an `McpError`.

**Fix.** Read the message and the server's output. Restart a server that closed. A tool disabled for a changed definition stays disabled until a person approves it.

## `invalid_memory_options`

**What happened.** The memory extension was refused its settings.

**Why.** In `memoryExtension()` or `fileMemoryFiles()`, the project root is not an absolute path.

**Fix.** Pass an absolute path to the project root.

## `memory_path_refused`

**What happened.** The memory extension refused a path.

**Why.** The name is not a valid memory name. The path is a symbolic link, which the memory folder never follows. Or it is not a regular file where a file belongs, or not a folder where a folder belongs. The project root does not exist. A file is longer than the read limit. The memory tool returns this to the model as an error, and the extension reads no memory.

**Fix.** Use plain names for memory files, and keep links out of the memory folder. Create the project root first.

## `memory_corrupt`

**What happened.** The memory extension found a file it did not write.

**Why.** A file in the memory folder does not have the shape the extension writes, for example because someone edited it by hand or another tool wrote it.

**Fix.** Move the file aside or restore it from a copy, and let the extension write a new one.

## `invalid_telemetry_options`

**What happened.** A span projection or a budget meter was refused its settings.

**Why.** A setting cannot be used, such as a negative cap or an empty hashing key.

**Fix.** Correct the setting the message names.

## `budget_unknown`

**What happened.** A budget meter could not say how much budget is left.

**Why.** `remainingUsd()` on a budget meter throws this code when the meter's spend is unknown. The spend becomes unknown when a recorded call's cost is `null`, which means its price was unknown, and it stays unknown for the rest of the meter's life. A meter rebuilt from entries that hold such a call starts unknown. No harness code calls `remainingUsd()`, so only your own code that reads it throws this code.

**Fix.** Add the model's price to the catalog so each new call has a cost. A meter whose spend is already unknown stays unknown, so start a new session, or rebuild the meter from a branch that holds no call without a cost. Until then, do not start a budgeted turn, as the agent-safety cost guard refuses a call it cannot price. See [the cost cap](https://docs.buildanagent.fyi/agent-safety/cost-cap.md).

## `invalid_store_options`

**What happened.** A session store was refused its settings.

**Why.** A setting cannot be used, such as a `pageSize` of 0 or a `maxEntryBytes` that is not a whole number within the limit that a Durable Object row can hold.

**Fix.** Pass whole numbers within the limits the message names.

## `invalid_scheduler_options`

**What happened.** A scheduler was refused its settings.

**Why.** A setting cannot be used. A wake ledger lacks `add`, `claim`, `remove` or `removeAll`, a start function or a `resumeHook` function is missing, or an alarm scheduler's `retryMs` is not a whole number of at least 1.

**Fix.** Supply the full ledger and both functions, and give `retryMs` a whole number of 1 or more.

## `invalid_aws_options`

**What happened.** An AWS adapter was refused its settings.

**Why.** The adapter has no SDK client. A table, schedule group, ARN or secret id cannot be used, a `namespace` is not 1 to 32 characters of `a-z`, `0-9`, `_` or `-`, or `maxEarlyMs` is not a finite number of at least 0.

**Fix.** Pass the AWS SDK client and values that fit the adapter's rules. The message names the adapter and the setting.

## `aws_write_incomplete`

**What happened.** The DynamoDB store did not commit an append.

**Why.** DynamoDB left part of the batch write unprocessed after every retry. The append committed nothing.

**Fix.** Reload the log, then retry the append. If it repeats, check the table's throttling and capacity in AWS.

## `invalid_wake_event`

**What happened.** `deliverWake()` or `parseWakeEvent()` refused an event.

**Why.** The event is not a wake, or it is a wake that arrived too early. `deliverWake()` subtracts this host's clock time from the time the wake asks for, and refuses the wake when the result is more than `maxEarlyMs`, which is 70 seconds unless you set another.

**Fix.** Pass only the wake events your scheduler sent. Check this host's clock against the scheduler's, and raise `maxEarlyMs` if your scheduler delivers earlier than 70 seconds on purpose.

## `receipt_timeout`

**What happened.** A function in your `receipts` setting gave no answer, and the turn went on without it. No turn throws this error; `receipts.onError` gets it. The message names the function: `store`, `secrets` or `signer`.

**Why.** The function took longer than `receipts.timeoutMs`, which is 5,000 unless you set another, or the turn was stopped and no time was left.

**Fix.** The session's next turn tries again. If `secrets` gave no answer, the process can end before then, and the receipt then lacks a changed input or reads `lost` for the checks. If it repeats, find out what the function waits for. Raise `timeoutMs` if it only needs longer, for example because `secrets` asks a person for a fingerprint.

## `receipt_purged`

**What happened.** Your store never gets a receipt that it had refused or not confirmed. No turn throws this error; `receipts.onError` gets it once. The message names the receipt's id and its `turnId`, and nothing of what was deleted.

**Why.** The session log kept the signed receipt for another try. Then a purge deleted the data of a call that the receipt may hold, so it emptied that copy too.

**Fix.** Nothing needs fixing, and the action itself still happened. The series shows a gap where the receipt was. If you kept the receipt from an earlier `onError`, or your store took it after all, delete it there too.

Next, see [the harness API reference](https://docs.buildanagent.fyi/reference/harness.md).
