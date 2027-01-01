# @buildanagent/harness

The harness wraps the SDK's loop with what a coding agent needs around it: a session log that survives a crash, a context policy, tools, permissions, a sandbox and credentials kept out of it. Use it to run an agent whose every turn is recorded and can be resumed, checked and replayed.

Each removable component has its own subpath, so you import only what you use and an ablation can drop the rest. `session`, `context`, `tools`, `permissions`, `sandbox`, `credentials`, `cloudflare`, `extensions`, `memory`, `mcp`, `server`, `telemetry`, `ablation` and `testing` are built, and so are the three AWS adapters under `aws/`.

## Install the alpha with `pnpm add @buildanagent/harness@alpha`

The package needs Node 22.19 or later. npm serves every release under the `alpha` dist-tag until the first stable one:

```sh
pnpm add @buildanagent/harness@alpha
```

All six buildanagent packages share one version, and the harness depends on that exact version of the gateway, the SDK, the protocol and `@buildanagent/agent-safety`. Name the tag: a plain `pnpm add @buildanagent/harness` installs `0.0.0-bootstrap.0`, a deprecated placeholder, because `latest` stays on it until the first stable release.

The AWS SDK clients are optional peers, so a host off AWS never installs them. Each AWS subpath needs only its own client, at the release its tests run against: `./aws/dynamodb` needs `@aws-sdk/client-dynamodb`, `./aws/scheduler` needs `@aws-sdk/client-scheduler` and `./aws/secrets-manager` needs `@aws-sdk/client-secrets-manager`, each 3.1169.0.

## The session log holds twenty-six entry types

`@buildanagent/harness/session` re-exports the entry union from `@buildanagent/protocol`, where the [stable fields and the JSON Schema](https://github.com/laudebugs/buildanagent/blob/main/packages/protocol/README.md#a-session-file-is-a-list-of-entries-one-per-line) are documented. Every entry carries `id`, `parentId`, `seq`, `timestamp`, `type` and `origin`. The [session format page](https://github.com/laudebugs/buildanagent/blob/main/packages/harness/docs/session-format.md) lists every field of every type and says which are stable, and a test checks it against the JSON Schema. The types, in the order of the union:

- `session_header`: the first entry of a file, with the format, harness and SDK versions, the defaults hash, the capabilities, the ablation hash and, optionally, the parent session and the product.
- `turn_start`: a run began, with the frozen system prompt.
- `message_block` and `message_end`: one content block of a message, and the close of the message with its model and stop reason.
- `tool_result`: what a tool returned, with whether its output is trusted and, when known, what the call did.
- `code_call`: a tool call that the host's own code made with `invokeTool()`, with no model step, and the earlier code call it undoes, if any.
- `permission_decision`: the permission pipeline's verdict on one call.
- `usage`: the tokens and cost of a model call, a summary or a judge call.
- `turn_end`: a run ended, with its stop reason and step count.
- `checkout`: HEAD moved to another entry.
- `compaction`: a summary replaced older entries in the context.
- `env_stamp` and `loadout`: the environment a session ran in, and a change of tools or model.
- `completion_check`: the commands that checked a finished task, and whether they passed.
- `skill_loaded` and `extension_loaded`: a skill or an extension entered the session.
- `subagent_link`: a child session exists, and which call or step started it.
- `approval_requested` and `approval_resolved`: a call waits for a person (with its signed request, the input it would run with and its approval card, if any), and the person's answer. A request that holds a tool's question also says what the call had done by then, when the tool reported it.
- `denial_lockout_unlocked`: an owner unlocked a case that a person had denied too many times in a row.
- `shadow_call`: a call that shadow mode recorded and did not run.
- `receipts_switched` and `receipt_written`: receipts were turned on or off, and a receipt was signed, with its id and hash.
- `receipt_data`: what a receipt needs and no other entry holds, such as what the checks saw before a turn waited, or a receipt that your store has yet to take.
- `call_purged`: a purge deleted what the log held of one call. It names the call and holds nothing of it.
- `product_record`: a record the product owns, under a namespaced name.

## A sandbox says what it stops, and the host decides what it may touch

`./sandbox` defines `SandboxClient`, a backend that provisions a `Sandbox` for a workspace and a `SandboxPolicy`: the folders it may read and write, and the hosts it may reach. The policy is separate from the `ApprovalPolicy` that says when a denied action may be asked for again, and the model never changes either. A backend reports a `tier` and the `stops` it claims, and it claims a stop only when its tier and setup deliver it:

| Tier | Backend | Stops | What it is |
| --- | --- | --- | --- |
| `none` | `noneSandbox({ unsafe: true })` | nothing | A command runs as the user, with the machine's files and network. For a machine that is already disposable, and for tests of the rest of the harness |
| `os` | `srtSandbox()` | mistakes and exfiltration | An operating-system sandbox that shares the host's kernel, on Linux only |
| `container` | `dockerSandbox()` | mistakes and exfiltration, as far as its setup allows | A container with its capabilities dropped and no network, on Linux only |

`mistakes` are the agent's own errors, such as a write outside the workspace. `exfiltration` is sending data to a host that is not allowed. No backend claims to stop a `hostile_process`, because a sandbox that shares the host's kernel can't promise it. A backend that can't start throws `SandboxUnavailableError`, and the host must not run unconfined, so no backend falls back to `none`.

`noneSandbox()` needs `unsafe: true`: leaving it out is a type error, and a JavaScript caller gets a `HarnessError` with the code `unsafe_sandbox_not_acknowledged`. Each sandbox it provisions writes a warning to standard error, or to the `warn` option. It enforces no policy, which is what `stops: []` says.

The example below runs a project's tests in a workspace and prints the exit code, or why the command was refused:

```ts
import { noneSandbox, spawnEnv } from "@buildanagent/harness/sandbox";

const sandbox = await noneSandbox({ unsafe: true }).provision({ root: "/work/repo" }, policy);
const result = await sandbox.exec(["pnpm", "test"], { env: spawnEnv([]), signal: controller.signal, timeoutMs: 120_000 });
console.log("denied" in result ? result.denied.reason : result.exitCode);
```

`exec` takes an executable and its arguments, with no shell, and resolves with the exit code and output. A failing command is a result, not an error, and a command the policy refuses resolves with `{ denied }`. A command that runs past `timeoutMs` stops with exit code 124 and `timedOut: true`, so a command that exits with 124 itself is told apart, and one the system can't find gives 127. A command that a signal killed gives 128 plus the signal's number, with `signal` naming it. Output past `maxOutputBytes` (8 MiB for each stream by default) is dropped, and the result says `truncated: true`.

The `none` backend starts each command in its own process group. A timeout, an abort or `dispose()` therefore kills the command and everything it started, and `exec` settles even when a background process still holds the output pipes.

Bad input is an error, not a result. A working directory that isn't an existing folder, a bad `timeoutMs` or a bad `maxOutputBytes` throws a `HarnessError`. An already aborted signal rejects before the command runs, and reading a missing file rejects with the code `sandbox_not_found`.

## A denied command becomes a signed request, and an approved one reruns once

`escalation({ approvalPolicy, approvals })` from `./sandbox` decides what happens when the sandbox denies a command. The host owns that decision, and no tool or model can widen the sandbox. A wider policy is built on the host from two things only, the denial the backend reported and a verified answer, and it lasts for one rerun.

```ts
import { escalation, spawnEnv } from "@buildanagent/harness/sandbox";

const machine = escalation({ approvalPolicy: "on-request", approvals: createApprovals(harness) });
const where = { client, manifest: { root: "/work/repo" }, env: spawnEnv([]), signal: controller.signal };
const outcome = await machine.run(session, { ...where, tool: "fetch", input: { url: "https://example.com" }, command: ["curl", "https://example.com"], policy });
```

`machine.run(session, run)` runs the command once under `run.policy` and ends one of three ways. Each result carries `result`, a tool result a tool can return to the model. The model reads it only when nothing was written, as under `never`; once a request exists, the rebuilt context leaves it out and the host reads it.

- **`ran`.** The backend did not deny the command, and nothing is written.
- **`denied`.** The backend denied it, and nobody is asked, so nothing is written. That is every denial under `never`, every denial that no `granular` rule lets the host ask about, and every denial that can't be widened. The last kind covers a path that is `/`, relative or holds `..`, a host with a wildcard, a scheme or a path, and a host that an entry of the policy's own `network.deny` closes. An entry closes a host as `srt` matches a denied domain: `*` closes every host, `*.name` every name under `name` but not `name` itself, and any other entry that host alone, with case ignored. An entry's port is ignored, so a host closed on one port is never widened on any, and an IPv6 address is never widened while `deny` names any IPv6 address. An address must be in its canonical form: an IPv4 address as four decimal octets with no leading zero, and an IPv6 address that does not wrap an IPv4 one. A host whose last label is a number counts as an IPv4 address, so `127.1`, `2130706433` and `0x7f.1` can't be widened, and a deny entry closes an IPv4 address it names in any spelling, such as `10.1` for `10.0.0.1`. A host that reaches the machine itself or its link is never widened, whatever `deny` says: `localhost` and the names under it, and the unspecified, loopback and link-local addresses, which hold the cloud metadata address 169.254.169.254. A name that DNS resolves to a closed address can't be seen here, so the backend's own deny list still covers it.
- **`awaiting_approval`.** Under `on-request`, or `granular` where a rule allows it, `run()` writes an `approval_requested` entry before it returns. The harness's signer signs the request as `createPendingRequest()` does, and the request's tool is `ESCALATION_TOOL` (`sandbox.escalation`), a name no registered tool can have. Its input is the record the approver sees: the tool and its input, the command, the workspace root, the policy and the denial. `widened` is the policy the rerun would get.

`run()` writes only when it asks. A tool's `execute` may call it under `never`, and under the other two policies host code calls it between turns, as it calls `invokeTool()`, because a write inside a turn's tool step can race the turn's own writes.

`machine.resolve(session, resolution, options)` answers one request. The log holds no backend, workspace, environment or signal, so `options` passes them again:

```ts
import { spawnEnv } from "@buildanagent/harness/sandbox";

const rerun = await machine.resolve(session, { requestId, decision: "allow", by: "grace" }, { client, manifest: { root: "/work/repo" }, env: spawnEnv([]), signal: controller.signal });
```

- **The check comes first.** Before anything is written, the answer is checked against the request: the signature under a key in the ring, the bound host context, the call, and the record, which must hash to the signed hash. A forged, re-signed or edited request throws `approval_refused`, writes nothing and runs nothing.
- **Only a named person or hook approves a rerun.** An allow with no `by`, or whose `by` starts with `classifier:` in any case, throws `approval_refused`, writes nothing and leaves the request waiting. A person's or a hook's allow approves it. `by` is not covered by the request's signature, so set it only after you have authenticated the approver.
- **The quorum policy decides.** The answer is written, and the approvals' quorum policy decides the answer. A quorum that still waits returns `awaiting_approval`, and a deny, a rejection or an expiry ends `denied` with no rerun. After a final allow, the pipeline decides the call once more. A deny then stops the rerun, but a lease takes no count for it, and `interactive: false` doesn't refuse it.
- **An abort before the answer is written writes no answer.** `options.signal` is checked when `resolve()` is called and again right before the answer is written, so an abort by then runs nothing and the request still waits. Once the answer is written the approval is spent, and an abort only reaches the rerun, as `Sandbox.exec()` takes a signal.
- **A deny rule added since the pause wins.** An allow goes through the permission pipeline again, as the tool call the command ran for.
- **The rerun runs once, no wider than the denial.** It runs in a fresh sandbox under the recorded policy plus exactly the path or host that was denied, and that sandbox is disposed after it. A second denial is the rerun's result: it ends `denied`, and nobody is asked again.

Every move follows `ESCALATION_TRANSITIONS`, a table of the states `sandboxed`, `denied`, `requested`, `approved`, `rerun` and `done` and the events between them. A result's `status` and the state `denied` are different things: `status` is how the call ended, and `states` is the path it took. `nextEscalationState()` throws `invalid_escalation` for an edge the table does not list. Only a verified allow leads from `requested` to `approved`, and `rerun` leads only to `done`. Each result's `states` lists the states its call passed through.

A rerun runs at most once, even across a crash. It *starts* once the log holds the pipeline's fresh decision after a final allow, the last entry before the rerun runs. To *settle* an escalation is to write the result it lacks. The next `resolve()`, or `run()` that asks, settles each escalation a crash left open. A rerun that started may have run, so it is settled as such and never run again. An answer whose rerun never started is settled as never run. The result is a `tool_result` with the tool `sandbox.escalation`. Its `outcome` is `unknown` when the rerun threw or a crash cut it off, if the command ran for a tool that declares a write or that the registry doesn't have. The rerun's output, and any sentence that quotes a backend's denial, an error's message or an approver's reason, is marked `untrusted`; only the harness's own fixed sentences, such as a crash's settlement, are marked `trusted`. The model never reads the result, because the rebuilt context leaves out each result whose call id is an escalation's; a result the model's own call got stays, even for a call to a tool it named `sandbox.escalation`. The host gets the command's output from `resolve()`. The log keeps at most 4,096 characters of each of the rerun's output streams, and `resolve()` returns all of it.

`approvals.pending()` and `approvals.resolve()` don't see an escalation: `machine.pending(session)` lists the ones that wait. It asks the quorum policy about each with the answers written so far and leaves out one the policy says has expired. Listing writes nothing, so an expired escalation stays in the log until it is answered, and `resolve()` then writes the policy's denial and runs nothing. A `granular` policy takes `granular`, a list of rules of the form `{ kind?, tool?, escalate }`. The first rule that matches the denial's kind and the tool decides, and a denial no rule matches goes back with no request. `escalation()` throws `invalid_escalation` for rules given with another policy, for a `granular` policy with none, and for approvals that `createApprovals()` did not make. A policy that can ask also needs a harness with a signer and a permission pipeline: without the signer it throws `approval_unavailable`, and without the pipeline `invalid_escalation`.

## The srt backend confines each command with Anthropic's OS sandbox

`srtSandbox()` from `./sandbox/srt` runs each command under `srt`, Anthropic's sandbox runtime. It pins `@anthropic-ai/sandbox-runtime` 0.0.83 under the Apache-2.0 license. The package calls itself a "Beta Research Preview", and says its APIs and configuration formats may evolve (as of November 2026). `provision()` writes the settings file, so `./sandbox/srt` is the one place that knows that format.

The backend claims `mistakes` and `exfiltration` on Linux and nowhere else, because Linux is the only platform it is tested on. It needs `bwrap` (bubblewrap) and `socat` on the `PATH`. `provision()` starts `srt` once with a command that does nothing. A missing program, an unsupported platform or a host where `srt` can't start a command therefore throws `SandboxUnavailableError`, and nothing runs.

The policy maps to `srt`'s settings like this:

- **Reads.** `srt` denies every read, then allows the read roots, the write roots, the system folders a program needs to start (`/usr`, `/bin`, `/lib`, `/etc` and a few more) and `srt`'s own helper folders. Anything else, such as `/home`, is out of reach. `extraReadRoots` adds folders, such as a toolchain's.
- **Writes.** Only the write roots are writable. `denyWrite` keeps a folder read-only inside a write root, which is how the session's own log folder stays out of the agent's reach. `writeFile` refuses the same folders, and the files `srt` protects, such as `.bashrc`, `.claude` and `.git/hooks`.
- **Network.** The command has no network of its own. Its traffic goes through a proxy that allows only the policy's hosts. `parentProxy` sends allowed traffic through an upstream proxy for a host that sits behind one.

Every path is passed as a literal, so a folder named like a pattern is never read as one. The settings file and a run folder for `srt`'s proxy sockets live in a private folder that `dispose()` removes. A command can read the run folder and nothing else in it, so it can't read the settings file, which may hold a proxy address.

A command's environment holds the variables it was given, plus the proxy variables `srt` adds, which `SRT_ADDED_ENVIRONMENT` lists. `srt` itself starts with only a `PATH` and its own `TMPDIR`. The given variables pass through `env` inside the sandbox, so a variable such as `NODE_OPTIONS` can't make `srt`'s own Node load code outside it. The backend never copies the host's `process.env`. A command whose first word contains `=` resolves with exit code 127, as under `none`.

Four limits are worth knowing:

- **Shared kernel.** The sandbox is a set of Linux namespaces, so a process that is trying to escape is out of scope, and no `hostile_process` stop is claimed.
- **No TLS inspection.** The proxy allows or refuses a host by name and does not read what a command sends it.
- **File calls run in the host.** `readFile` and `writeFile` check each path by its real path, so a symlink that leads out is refused. They check the opened file again through `/proc`, though a hostile process could still win that race. They don't run under `srt`, because two `srt` processes in one workspace can disturb each other: each makes and removes empty protected files there. Commands that run at the same time in one workspace share that risk.
- **Cleanup depends on `srt`.** A stopped command gets a `SIGTERM` and two seconds before the `SIGKILL`, so `srt` removes its protected files. A `SIGKILL` from outside leaves them.

The package's opt-in sandbox tests run the conformance suite and the escape cases against the real `srt`, and they fail on a skipped case instead of skipping. They are opt-in because they start bubblewrap. Without `srt`, the other tests check the settings and the unavailable paths.

## The Docker backend runs each command in a locked-down container

`dockerSandbox({ image })` from `./sandbox/docker` runs each command in its own container, made from an image that is already on the Docker host: `provision()` never pulls, and you should pin the image by digest. The container has all capabilities dropped, a read-only root file system, no network, no new privileges and no shared IPC.

The container also has a limit on processes (`pidsLimit`, 256 by default), CPUs (`cpus`, 1) and memory with no swap (`memoryMb`, 1024). It runs as your user and group, so the files it writes stay yours, and its only other writable place is a 64 MiB `/tmp` in memory.

The policy decides what is mounted, at the same path inside as outside. A write root is mounted writable, and it must exist. A read root and an `extraReadRoots` folder are mounted read-only. A `denyWrite` folder inside a write root is made if it is missing and mounted read-only on top, so the session log stays out of the agent's reach. A `denyWrite` path outside every write root is not mounted at all. The protected files that `srt` also guards, such as `.bashrc`, `.claude`, `.git/hooks` and `.git/config` at the top of a write root, are mounted read-only when they exist, and `writeFile` refuses them. Nothing else is mounted, so a path outside the roots does not exist in the container.

The workspace must lie inside a root. The backend never mounts the Docker socket: a root that resolves to `/`, or that holds the daemon's socket (`/var/run/docker.sock`, `/run/docker.sock` or the one `dockerHost` names), is refused.

The container has no network, so a command reaches a host only through `proxySocket`: a Unix socket on the host, mounted at `DOCKER_PROXY_SOCKET_PATH` (`/run/harness/proxy.sock`), that the credential proxy listens on. The program in the image has to speak to that socket itself. Without `proxySocket`, no host is reachable, including the ones the policy allows, so `provision()` refuses a policy whose `network.allow` names one.

`provision()` starts the `docker` client with a clean environment: a `PATH`, a private empty `HOME`, and `DOCKER_HOST` when the option or the host sets one. It never copies the host's environment. A missing client, a daemon that doesn't answer or an image that isn't on the host throws `SandboxUnavailableError` and runs nothing.

A command's environment is exactly the one it was given. `env -i` clears the image's own variables, so the image needs an `env` that takes `-i` and `--`, as BusyBox and GNU coreutils do. It also clears `PATH`, and a program name is then looked up on the C library's default path, which differs between images. Pass a `PATH`, as `spawnEnv()` does, for a program that lives elsewhere, such as `/usr/local/bin/node` in a Debian image. A command whose first word contains `=` resolves with exit code 127, as under `none`.

Each command is created and then started. A timeout, an abort or `dispose()` kills the container by name, so nothing outlives the call, and `dispose()` also removes any container of this sandbox that a stopped client left behind.

Five limits are worth knowing:

- **Shared kernel.** A container shares the host's kernel, so a process that is trying to escape is out of scope, and no `hostile_process` stop is claimed.
- **Protected files made later.** A protected file that is missing when `provision()` runs, or one in a subfolder, is not protected inside the container, because a mount needs a file to cover. An agent could write `.git/hooks/pre-commit` there, and the host's next `git commit` would run it. Keep `.git/hooks` and `.git/config` in place, or list them in `denyWrite`.
- **Linux and a rootful daemon.** Only Linux was tested, against a rootful daemon. Rootless Docker mounts differently and was not tested.
- **File calls run in the host.** `readFile` and `writeFile` check each path by its real path and through `/proc`, as under `srt`, and `writeFile` refuses a `denyWrite` folder. A hostile process could still win that race.
- **The network lock rests on the daemon.** `--network none` is checked by inspecting the running container, because a test host with no bridge can't tell a closed network from a missing one.

The same opt-in tests run the conformance suite and the lock-down cases against a real daemon, with a pinned Node image, and fail on a skipped case. Without Docker, the other tests check the flags and the unavailable paths with a fake client.

## The E2B backend runs each sandbox in a microVM that reaches only the policy's hosts

`e2bSandbox()` from `./sandbox/e2b` provisions each sandbox as an E2B Firecracker microVM, reached through the `e2b` SDK. E2B leaves a sandbox's egress open unless the sandbox denies it, so this backend closes it: the sandbox reaches exactly the hosts in the policy's `network.allow`, by name, and nothing else.

By default the sandbox holds no credentials and needs none. Do authenticated work, such as a push, an API call that spends money or a read of production data, in host-side tools behind the permission pipeline, with the loop outside the sandbox. Without an `egress` option, or with an `EgressPolicy` that has no routes, the backend creates no E2B rule, calls no secrets API and injects nothing.

The SDK is an optional peer dependency, pinned at `e2b` 2.68.0. Pass `{ Sandbox, Secret }` from `e2b` as `sdk`, or install `e2b` and let the backend import it on first use. The backend imports no Node module, so it runs wherever the SDK runs; on a bundled target such as Workers, pass `sdk`, because the backend's own import of `e2b` is left for the runtime to resolve. The code below provisions a sandbox that reaches `registry.npmjs.org` and holds no credential:

```ts
import { e2bSandbox } from "@buildanagent/harness/sandbox/e2b";
import { Sandbox, Secret } from "e2b";
const client = e2bSandbox({ sdk: { Sandbox, Secret } });
const sandbox = await client.provision({ root: "/home/user/workspace" }, { readRoots: [], writeRoots: ["/home/user/workspace"], network: { allow: ["registry.npmjs.org"], deny: [] } });
```

The backend creates every sandbox with four network settings:

- `denyOut: ["0.0.0.0/0"]`, so every address that `allowOut` doesn't name is denied;
- `dnsServers: []`, because E2B otherwise opens every port of `8.8.8.8` once `allowOut` holds a name. E2B routes an allowed name by its Host header or TLS SNI, so a program needs only an `/etc/hosts` entry with any public address, which the template should carry;
- `allowOut` set to exactly the policy's hosts, with no package registry or other host added for you;
- `allowPublicTraffic: false`, because otherwise a sandbox takes the project's default, which in a project made before October 30, 2026 is public. On a public sandbox, anyone who knows its URL can reach any server a process inside it starts, which is a way in and a way out that bypasses the egress allowlist.

`provision()` refuses what E2B would widen, with `invalid_sandbox_options` and a message that never quotes the entry: a wildcard, an address or a range, a port, a name in upper case and a non-empty `network.deny`. E2B lets an allowed entry win over a denied one and matches a name only on ports 80 and 443, so none of them could be enforced as written.

### Credential injection is a narrow opt-in, for scoped, short-lived, low-value tokens only

A credential route in `egress` opts a sandbox into provider-side injection: E2B's egress proxy adds a credential, stored as an E2B Secret, to requests to one host, outside the sandbox. It is off unless the policy has a route. Use it only for a token that is scoped, revocable or short-lived, and low in value, such as a repo-scoped token for one run, a read-only registry token or a model-API key with a spend limit. Anything that can spend money without a cap, push to a protected branch or reach production data stays in a host-side tool. Documentation and review enforce that limit; the code does not.

The opt-in has four costs, and the backend makes you accept or avoid each:

- **Every method, path and process.** E2B adds the header to every HTTPS request to the host, from every process in the sandbox. The backend refuses a policy with a route unless `unscopedInjection` is `true`. To scope a credential by method, reach the host through our own egress proxy instead, through E2B's SOCKS5 proxy option. A git route is refused, because E2B can't filter a push by ref.
- **E2B holds the secret.** The value lives in your E2B project, and E2B's proxy resolves it for each request.
- **E2B intercepts TLS.** E2B decrypts requests to a host with a rule, so its proxy sees their plaintext, and the sandbox's trust store carries E2B's certificate authority. The project accepted this for the hosted backends on 2026-11-25. The harness's own proxy and the local backends still never intercept TLS.
- **A missing secret is dropped silently.** E2B forwards the request with the header left out, so the backend checks every secret before it creates or resumes a sandbox (below). The check also refuses a secret with a randomized placeholder, whose header E2B would drop too. A secret deleted after that check is still dropped silently.

The backend compiles `egress` with `compileE2BEgress()`, which runs every check of `compileEgressPolicy()` first. Each header route becomes a rule on its host that sets the route's header to the placeholder `Secret.fill()` returns for the credential's secret. A `schemes` entry puts a word such as `Bearer` before it. The secret's name defaults to the credential's name in lower case, so `GITHUB_TOKEN` reads the secret `github_token`, and `secretName` can map it otherwise. Two credentials may not share one secret, so a policy can't give routes to two credentials whose names differ only in case, unless `secretName` maps them apart. The egress policy's `allow` and its routes' hosts together must equal the policy's `network.allow`. The code below opts a sandbox into one read-only token for `api.github.com`:

```ts
import { e2bSandbox } from "@buildanagent/harness/sandbox/e2b";
import { Sandbox, Secret } from "e2b";
const route = { kind: "header", route: "github", host: "api.github.com", methods: ["GET"], header: "authorization", credential: "GITHUB_TOKEN" } as const;
const client = e2bSandbox({ sdk: { Sandbox, Secret }, egress: { allow: [], routes: [route] }, unscopedInjection: true, schemes: { GITHUB_TOKEN: "Bearer" } });
const sandbox = await client.provision({ root: "/home/user/workspace" }, { readRoots: [], writeRoots: ["/home/user/workspace"], network: { allow: ["api.github.com"], deny: [] } });
```

The backend never reads, holds or logs a secret's value. You store the value in your E2B project with `Secret.create()`, from a trusted process outside the sandbox, and the sandbox's configuration holds only the placeholder. E2B's proxy resolves it for each HTTPS request to the rule's host. Plain HTTP gets no header.

Before `provision()` creates a sandbox and before `resumeSandbox()` wakes one, the backend calls `Secret.getInfo()` once for each secret the rules name. A missing secret throws `SandboxSecretUnresolvedError`, code `sandbox_secret_unresolved`, whose `secret` and `credential` fields hold the two names. Without the check, a misspelled name would surface only as a 401 from the host. A secrets API that can't answer throws `SandboxUnavailableError`, and nothing is created or woken.

The check also refuses, with the same error as for a missing secret, one that was created with `randomizedPlaceholder: true`. Such a secret resolves only through its random placeholder, which the backend doesn't use. E2B can't change that later, so destroy the secret and create it again without the option.

When E2B doesn't report which kind a secret is, the sandbox starts and the backend warns, through `console.warn` or the `warn` option. If the placeholder is randomized after all, requests go out without the credential.

### A sandbox that fails or is disposed is killed, and E2B's timeout is the backstop

The backend reads the network back from E2B's `getInfo()` after it creates a sandbox and before it returns one. The read-back reports `0.0.0.0/0` as allowed when nothing denies every address, and adds the DNS servers E2B opens. A difference throws `SandboxPolicyMismatchError`. A deny list other than `0.0.0.0/0` gives the field `network.deny`, rules other than the compiled ones give `egress.rules`, a SOCKS5 proxy gives `egress.proxy`, and public URLs that E2B doesn't report as private give `network.public`. The roots read back from the backend's own record, which its file calls enforce.

The backend kills a sandbox on every path that doesn't hand it to you: a failed manifest write, a failed read-back and a mismatch. A create whose reply is lost may still have made a sandbox. Each create therefore carries a random label in its metadata, and the backend kills any sandbox listed with that label. `dispose()` tries a failed kill three times, then rejects with `sandbox_io_failed`. Each sandbox also has a lifetime, `timeoutMs` (15 minutes by default), after which E2B kills it even if this process died first.

The client claims `mistakes`, `exfiltration` and `hostile_process`, because a microVM with a closed allowlist delivers all three by `stopsFor()`. A hostile process must escape a Firecracker VM on E2B's hosts, which hold none of yours; the earlier rule that no backend claims to stop a hostile process was written of the local backends, which share the host's kernel. It lists the `resume` and `pause` capabilities, but not `snapshot`. A pause first kills every running command, because E2B keeps a paused VM's processes and they would carry on after a resume. Before it reconnects, a resume checks the secrets, reads the workspace root from the sandbox's metadata and compares the sandbox's network with the policy. A resume refused for any of these reasons leaves the sandbox as it was, so it neither wakes a paused sandbox nor pauses a running one.

A command runs as `bash -l -c` with every template variable unset except the ones you pass, whose values travel in the request and never on the command line. A timeout, an abort, a lost command stream or `dispose()` kills the command, and the backend also kills its process group. An exec waits at most 5 seconds for that kill, so a VM that stops answering can't hold a timeout or an abort. A first word that starts with `-` is a program's name, never an option of the shell's `exec`. E2B's own command timeout is off, so a command left running by a host process that crashed ends with the sandbox's `timeoutMs`. The backend refuses a command, an environment value or a file that holds the E2B API key, whether you passed it as `apiKey` or the SDK reads it from the host's `E2B_API_KEY`.

Four limits are worth knowing:

- **The roots are checked by path, not by real path.** A file call outside the roots is denied, but a symlink inside the workspace can lead a call elsewhere in the VM. Commands may write anywhere in the VM. The VM is the boundary, and the host's files are never in it.
- **A process tree may outlive its command.** The backend kills the process group only when E2B made the command a group leader, which has not been checked on a real sandbox.
- **The template is trusted.** Its own environment variables and files reach every command, so a template must hold no credential. Pin it to a build as `<template>:<build_id>`, because a tag can move.
- **The read-back trusts E2B's report.** It compares the configuration E2B reports, not the traffic a sandbox sends.

The conformance suite, the egress cases and the portability suite's sandbox and egress seams run offline against an in-process fake of the SDK in `test/sandbox/e2b.test.ts`. `pnpm --filter @buildanagent/harness e2b:live` runs them on a real account. It needs `HARNESS_E2B_LIVE=1` and `E2B_API_KEY`, never runs in CI, and creates and deletes its own throwaway secret.

## The Vercel backend runs each sandbox in a microVM that holds no credentials

`vercelSandbox(options)` from `./sandbox/vercel` provisions a Vercel Sandbox, a Firecracker microVM, for each sandbox. Its only way out is Vercel's firewall, and the backend sets that firewall to exactly the policy's hosts. By default the sandbox holds no credential and needs none: do authenticated work, such as a push or a call to a paid API, as a host-side tool behind the permission pipeline. The backend needs `@vercel/sandbox` 3.9.1, an optional peer dependency, so install it beside the harness. Only this subpath imports it.

The code below provisions a sandbox that can reach the npm registry and nothing else:

```ts
import { vercelSandbox } from "@buildanagent/harness/sandbox/vercel";

const client = vercelSandbox();
const sandbox = await client.provision({ root: "/vercel/sandbox/repo" }, { readRoots: ["/vercel/sandbox/repo"], writeRoots: ["/vercel/sandbox/repo"], network: { allow: ["registry.npmjs.org"], deny: [] } });
```

With no credential route, the backend never calls the `secret` option, sends Vercel no secret and adds no header to any request.

**Credential injection is a narrow opt-in.** An `egress` policy with a header route makes the firewall add a credential to that route's requests, outside the VM, through a `transform` rule. Use it only for a scoped token that is revocable or short-lived and worth little, such as a repository-scoped token for one run, a read-only registry token, or a model-API key with a spend limit. A credential that can spend money without a cap, push to a protected branch or reach production data stays host-side. Review enforces that rule, not code. The opt-in has four costs:

- **Vercel intercepts TLS on the route's host.** Its firewall terminates TLS there with a CA made for each sandbox, which Vercel adds to the VM's system certificates, so every program in the sandbox trusts that CA. Our local proxy never intercepts TLS.
- **Vercel's proxy holds the secret** and sees each request to that host in plain text.
- **The host reads the secret** through `secret(name)` at every provision and every resume.
- **An echoing host hands the credential back.** A service that returns the request's headers gives the credential to the process that called it. The backend scrubs it from what comes back to the host, but the process has seen it.

The code below gives a sandbox one route to the GitHub API. The firewall sets `authorization` on each `GET` to `api.github.com`, and pins its `host` header to that name. The policy's `network.allow` lists the same host:

```ts
import { vercelSandbox } from "@buildanagent/harness/sandbox/vercel";

const route = { kind: "header", route: "github", host: "api.github.com", methods: ["GET"], header: "authorization", credential: "GITHUB_TOKEN" } as const;
const client = vercelSandbox({ egress: { allow: [], routes: [route] }, secret: async (name) => `Bearer ${process.env[name]}` });
const sandbox = await client.provision({ root: "/vercel/sandbox/repo" }, { readRoots: ["/vercel/sandbox/repo"], writeRoots: ["/vercel/sandbox/repo"], network: { allow: ["api.github.com"], deny: [] } });
```

`secret(name)` runs on the host when a sandbox is provisioned or resumed, and it resolves with the header's whole value, scheme included. A credential that can't be read, is empty or holds a control character throws `VercelSecretError` (code `egress_secret_unresolved`) before any sandbox is made. The error's `credential` field and its message name the credential, never its value.

The backend compiles the `EgressPolicy` into Vercel's `networkPolicy` and refuses what the firewall can't enforce as written, with the code `invalid_egress_options`:

- a wildcard, an address, a port or an upper-case host, because the firewall matches each name exactly and ignores ports;
- two routes on one host, because the firewall applies the first rule a request matches;
- a route whose header is `host`, because the rule pins `host` to the route's host, which would replace the credential;
- a git route, because the firewall can't read git's ref list;
- `subnets.allow`, which lets traffic go around the domain allowlist, and `"allow-all"`. `checkVercelNetworkPolicy(policy)` runs the same check on a policy you build yourself.

A policy that names no host compiles to `"deny-all"`, so a sandbox reaches nothing by default. Any other policy also denies the loopback, private, shared and link-local ranges in `VERCEL_DENIED_SUBNETS`, which holds the cloud metadata address 169.254.169.254, and the IPv4-mapped IPv6 range, so an address that wraps one of those IPv4 ranges is refused too. A host reached only through a route takes only the route's methods, and the firewall answers 403 to any other. A host that is also in `allow` passes the other methods without a credential. With `egress` set, the policy's `network.allow` must list exactly its hosts, the routes' hosts included, so a route can't widen the allowlist.

`provision()` creates the sandbox with no environment variable, makes the write roots and fetches the firewall policy back from Vercel by the sandbox's name. Vercel reports each injected header's name and hides its value, so the read-back compares the hosts, the header names, the methods and the denied ranges. Any difference throws `SandboxPolicyMismatchError`: an extra or wildcard host, `subnets.allow`, a missing or extra credential rule, a rule that forwards requests to a proxy, or no policy at all. Vercel's read-back leaves out `response` rules, so it can't confirm the 403 that keeps a route-only host to the route's methods. The live run checks that one by sending a refused method. The backend claims `mistakes`, `exfiltration` and `hostile_process`, at tier `microvm`.

When a route injects a credential, the backend still sends no credential value into the VM. Each command runs as `env -i -- NAME=value… command`, so it sees only the variables it was given. The backend never asks Vercel for `sudo`, though the default image has `sudo` installed, so a process can still become root inside its own VM. `exec`, `readFile` and `writeFile` refuse any argument, variable, path or file content that holds a credential's value, or the token after its scheme, such as the `ghp_…` of `Bearer ghp_…`, as written, percent-encoded, JSON-escaped or in base64.

Because an echoing service hands a credential back, the backend scrubs every credential, in the same four forms, from a command's output and from the bytes `readFile` returns, replacing it with `[REDACTED]`.

A command's output streams to the host, which keeps at most `maxOutputBytes` of each stream (8 MiB by default) and drops the rest, so a command that writes without end can't fill the host's memory. The handle serializes to `{ id }` alone, so a saved session never carries the SDK object or its Vercel token.

The roots apply to the file calls and to a command's working directory. Each path is resolved inside the VM with `realpath`, so a symlink that leads out of a root is refused, and `writeFile` refuses the protected files that `srt` and Docker guard, such as `.bashrc` and `.git/hooks`. A command itself can read and write the whole VM, which holds nothing of the host's.

A sandbox that fails is deleted, and so is one you dispose. `provision()` deletes the sandbox before it throws on any of four failures: a create that fails, even after Vercel made the sandbox; a write root it can't make; a read-back mismatch; and a manifest file it can't write. A create that Vercel refuses with a client error, such as a name already taken, made nothing, so the backend deletes nothing: the sandbox with that name belongs to someone else. `dispose()` kills each running command and deletes the sandbox, which removes its sessions. It doesn't stop the sandbox first, because a persistent sandbox would then save a snapshot of its files that outlives the delete. A delete that fails stops the sandbox instead and rejects with `sandbox_io_failed` and the sandbox's name, so you can delete it in the Vercel dashboard. Vercel also stops every sandbox at its `timeoutMs`, 30 minutes by default, which ends one the host lost. A command's timeout kills it with `SIGKILL` and resolves with exit code 124, the output it printed so far and a timeout note in `stderr`, and Vercel holds a backstop 5 seconds later.

The backend lists `resume` and `snapshot`, and `pause` when `persistent` is set. A resume by a sandbox's `id` reattaches to it, and `snapshotSandbox()` returns an id, starting `snapshot:`, from which a resume starts a new sandbox. The backend trusts a resume `id` as given: a name that isn't one of its own sandboxes is resumed too and gets the policy's firewall, so keep the ids to session data the host wrote. Both apply the policy's firewall again with each credential read anew, so a rotated credential takes effect, and both resolve relative paths against the policy's first write root. A resume by `id` whose firewall update or write roots fail stops the sandbox before it throws, so the sandbox doesn't run on under its old policy with no handle to dispose it; a persistent one keeps its files. Vercel can't resume a sandbox that isn't persistent once it stops. Without `persistent`, a resume by `id` therefore reattaches only while the sandbox runs, and `snapshotSandbox()` stops it, which leaves its handle good only for `dispose()`.

The backend has four limits:

- **The firewall is Vercel's.** The backend reads its policy back, but Vercel enforces it. The firewall matches names by TLS SNI. On a host with no route, it reads only the SNI, so a client can name an allowed host there and send another host header, which Vercel calls domain fronting. A route's rule pins `host`, so it closes that gap on the route's methods.
- **A route serves every process.** With the opt-in, any process in the VM that sends the route's method to the route's host gets the credential added. Where the local proxy asks for a placeholder first, the firewall adds the credential to any request that matches.
- **A file call costs two or three commands.** `realpath`, and for a write `mkdir -p`, run before the read or write, so a hostile process could still swap a link in between.
- **The process tree is unchecked.** A stop sends `SIGKILL` to the command through Vercel's API, and whether that reaches the command's children is unverified. The fake can't fork, so the conformance case that checks it skips, and the live run has no way to see the VM's processes from the host.

The package's tests run the portability suite's sandbox and egress seams against an in-process fake of `@vercel/sandbox`, with a firewall that applies the compiled policy, and a test for each rule above that tries to break it. The opt-in live run, `HARNESS_VERCEL_LIVE=1 pnpm --filter @buildanagent/harness live:vercel-sandbox`, runs the same checks on real VMs in your Vercel account. It uses the credentials `@vercel/sandbox` finds itself, such as the `VERCEL_OIDC_TOKEN` that `vercel env pull` writes, and never reads or prints them. It injects a random canary in place of a real credential, deletes every sandbox and snapshot it makes, and never runs in CI.

## The Cloudflare backend runs each sandbox in a Durable Object's container, whose Worker checks every request

`cloudflareSandbox(options)` from `./sandbox/cloudflare` runs a sandbox in a Durable Object's own container, so the harness that uses it runs inside that Durable Object. The container starts with internet off. Only traffic that an outbound intercept hands to your Worker's egress handler leaves it, and the backend registers intercepts for exactly the policy's hosts. By default the sandbox holds no credential and needs none, and the handler forwards each allowed request unchanged. The module imports neither Node nor Cloudflare's packages: it takes the container, its storage, its files and the handler bindings by their shape.

Your Worker supplies the egress handler. Export a `WorkerEntrypoint` class whose `fetch()` passes each request and the class's props to `cloudflareEgressFetch()`, and never route other traffic to it:

```ts
// The body of `class HarnessEgress extends WorkerEntrypoint<Env, CloudflareEgressProps>`:
export function egressFetch(request: Request, props: CloudflareEgressProps, env: Record<string, unknown>) {
  return cloudflareEgressFetch(request, props, { secret: (name) => env[name] });
}
```

The Durable Object then builds the client on its container, with `Files` from `@cloudflare/sandbox` 1.0.3 for the file calls. The image needs that package's `sandbox-shim`, `ca-certificates` and a POSIX shell:

```ts
export async function provisionWorkspace({ container, storage, files, image, egress }: DurableObjectParts) {
  const client = cloudflareSandbox({ container, storage, files, image, egressHandler: egress });
  const workspace = ["/workspace"];
  return client.provision({ root: "/workspace" }, { readRoots: workspace, writeRoots: workspace, network: { allow: ["registry.npmjs.org"], deny: [] } });
}
```

In the Durable Object, pass `{ container: ctx.container, storage: ctx.storage, files: new Files(ctx.container), image: ctx.container.images.sandbox, egress: (props) => ctx.exports.HarnessEgress({ props }) }`. The full file is [`examples/cloudflare-sandbox.ts`](https://github.com/laudebugs/buildanagent/blob/main/packages/harness/examples/cloudflare-sandbox.ts).

**HTTPS is intercepted, so every sandbox trusts a CA of its own.** With internet off, no HTTPS leaves the container unless your Worker terminates its TLS, so each allowed HTTPS host gets an `interceptOutboundHttps()` target. Cloudflare signs those connections with a CA made for each container. After the container starts, `provision()` runs `CLOUDFLARE_TRUST_COMMAND`, which rebuilds the system bundle with that CA. If the step fails, the backend destroys the container and throws `SandboxUnavailableError`. Each client then costs this much:

| Client | Once per container | Per process |
| --- | --- | --- |
| curl, Git and other clients of the system bundle | the trust step, 17 to 396 ms when measured | nothing |
| Node, npm included | the trust step | `NODE_EXTRA_CA_CERTS`, which the backend adds to every command |
| Python `requests` (untested) | the trust step | `REQUESTS_CA_BUNDLE`, which the backend adds too |
| a runtime with its own store, such as Java's | the trust step and its own import, unmeasured | depends on the runtime |

`CLOUDFLARE_CA_ENV` holds both variables, and they replace any value a caller passes. A policy with no HTTPS host registers no HTTPS intercept, so it has no CA, runs no trust step and gets neither variable. Your Worker, and the Cloudflare runtime that runs it, sees every allowed request in plain text, credential or not.

**The handler's check is the boundary.** An HTTPS intercept is chosen by the TLS server name, but the request's URL comes from its `Host` header, which the sandbox controls. `cloudflareEgressFetch()` therefore forwards only when the protocol and the host of `new URL(request.url)` are in its props. It refuses with 403 an IP address, an internal name such as `localhost` or `metadata.google.internal`, a port other than the protocol's own, user info and any other host.

The handler sends what it forwards with `redirect: "manual"`, so a redirect goes back to the sandbox and the next request is checked again. A refusal carries the header `x-buildanagent-egress: refused`, so you can tell it from the upstream's own 403.

The backend compiles the `EgressPolicy` with `compileCloudflareEgress()`. A bare host in `allow` is HTTPS, and `name:80` allows plain HTTP to it as well, or alone. A container holds 64 hostname targets, and each host takes one for each protocol it allows, so a live run fit 32 hosts with both. When the policy needs more than 64 targets, it compiles to one HTTPS `*` target and one HTTP `*` target, and the handler carries the host list instead. A policy of 50 HTTPS-only and 20 both-protocol hosts needs 90 targets, so it compiles to `*`.

`compileCloudflareEgress()` refuses some policies with the code `invalid_egress_options`. They are a port other than `:80`, an upper-case host, an internal name, a git route, a route whose header is `host`, two routes on one host, and routes that alone need more than 64 targets.

**Credential injection is a narrow opt-in.** An `egress` policy with a header route gives the route's host a handler of its own, registered before every other intercept. That handler adds the credential only to HTTPS requests for the route's host, path and methods. The path works as it does on the local egress proxy: the sandbox asks for `https://api.github.com/github/user` on a route named `github`, and the handler sends `https://api.github.com/user` with the credential. Any other path or method on the host gets no credential. A host that is also in `allow` passes it unchanged, and a route-only host refuses it.

The handler reads the credential from the Worker secret the route names, at each request, and a missing secret refuses the request instead of sending it bare. It replaces any value the sandbox sent for the route's header. It also redacts the credential from the response's headers and body, as written, percent-encoded, JSON-escaped and in base64. The harness never reads the value, and no value enters the container.

Use a route only for a scoped token that is revocable or short-lived and worth little. Sandboxes hold no credential by default on every backend, and code can't check a token's scope, so review enforces that rule. The opt-in has five costs:

- **Every container trusts a CA**, as above, with or without a route.
- **Your Worker holds the secret** and sees each request to the route's host in plain text.
- **A route serves every process.** Any process that sends the route's method to a path under the route gets the credential added, with no placeholder to check.
- **An echoing host can still hand the credential back** in a form the redaction misses, such as a hash or a compressed copy.
- **The secret lives in your Worker's environment**, so anyone who can deploy the Worker can read it.

`provision()` checks the policy and compiles it before anything is made, registers each intercept before the container starts, and starts it with `enableInternet: false`. It then runs the trust step, makes the write roots and reads the policy back from its own record of the intercepts that registered, because Cloudflare reports none. Any difference throws `SandboxPolicyMismatchError`. With `egress` set, the policy's `network.allow` must list exactly its hosts, the routes' hosts included. The backend claims `mistakes`, `exfiltration` and `hostile_process`, at tier `microvm`.

A command runs with no shell, with only the variables it was given, the container's `PATH` and `HOME`, and the CA variables. Its output streams to the host, which keeps at most `maxOutputBytes` of each stream (8 MiB by default). A timeout kills the command with signal 9 and resolves with exit code 124, the output so far and a note in `stderr`.

The roots apply to the file calls and to a command's working directory, each path resolved inside the container with `realpath`, and `writeFile` refuses the protected files that `srt` and Docker guard. A command itself can touch the whole container, which holds nothing of the host's.

`dispose()` ends each running command and destroys the container. A failed registration or any failure after the container started destroys it too, and a container that stops on its own fails every later call. One Durable Object runs one container, so `provision()` refuses while it runs or while another provision is under way. The backend lists no `resume`, `snapshot` or `pause`.

**One Durable Object serves one egress policy, for good.** Cloudflare has no call that removes an intercept, and intercepts outlive a restart of the Durable Object. Before it registers any, the backend therefore writes a claim to `storage`, under the key `buildanagent:cloudflare-sandbox:egress`. The claim is a SHA-256 digest of what the policy reaches: its HTTPS and HTTP hosts, and each route's host, name, header, methods and credential name. A later `provision()` with another policy is refused, even after a restart, so use a new Durable Object for each policy.

The order of `allow` doesn't matter, nor does `deny`, which makes no intercept. A policy with no host stores no claim, but a stored claim still refuses it.

The backend has three limits:

- **A Durable Object never changes policy.** Destroying a started container cleared its intercepts in a live run, so the stored claim is stricter than it must be after `dispose()`. The backend keeps it anyway, because no run has measured a container that never started.
- **A file call costs two or three commands.** `realpath`, and for a write `mkdir -p`, run before the read or write, so a hostile process could still swap a link in between.
- **The process tree is unchecked.** A stop sends signal 9 to the command, and whether that reaches its children is unverified, so the conformance case that checks it skips offline.

The package's tests run the portability suite's sandbox and egress seams against an in-process fake of the container. The fake plays the egress behaviour measured on a real container, and the tests try to break each rule above, including with a wrong `Host` header on an allowed name and a restart of the Durable Object.

The opt-in live run, `HARNESS_CLOUDFLARE_SANDBOX_LIVE=1 pnpm --filter @buildanagent/harness live:cloudflare-sandbox`, deploys a test Worker with its own image to your Cloudflare account and deletes it afterwards. It never runs in CI. It needs a `CLOUDFLARE_ACCOUNT_ID`, and preferably a `CLOUDFLARE_API_TOKEN` scoped to Workers and Containers, with which it runs Wrangler under a temp `HOME`. Without the token it uses your own Wrangler login, which lives under your real `HOME`, so Wrangler gets that `HOME`.

## A backend that claims a stop reads its policy back, and one that can't resume says so

A backend that claims a stop reads back the policy it applied, and `provision()` compares it with the request before it returns. `srtSandbox()` rereads its settings file from disk, and `dockerSandbox()` reports the mounts and flags it creates each container with. If any field differs, `provision()` disposes the sandbox and throws `SandboxPolicyMismatchError`, so nothing runs under a policy you didn't ask for. The check treats `readRoots`, `writeRoots`, `network.allow` and `network.deny` as sets, and a narrower policy throws too.

One gap remains: a `denyWrite` that names a write root exactly. Docker mounts such a root read-only, but the read-back counts the caller's `denyWrite` as part of the request, so it still reads back as a write root and `provision()` accepts it. Nothing in that root is writable inside the container.

The error's code is `sandbox_policy_mismatch`, and its `field` names the first field that differs, such as `network.allow`. The message never holds a path or a host. The code below catches the error and prints that field:

```ts
import { SandboxPolicyMismatchError } from "@buildanagent/harness/sandbox";
import { srtSandbox } from "@buildanagent/harness/sandbox/srt";

const attempt = srtSandbox().provision({ root: "/work/repo" }, policy);
await attempt.catch((error) => console.log(error instanceof SandboxPolicyMismatchError ? error.field : error));
```

A client that claims a stop but gives its sandbox no read-back, or one whose read-back fails, makes `provision()` throw the same error, with the field `readBack`. `noneSandbox()` claims no stop, so it needs none.

`stopsFor(tier, policy)` computes the stops that an applied policy delivers. Only a `microvm` stops a `hostile_process`. A policy that allows `*`, `0.0.0.0/0` or `::/0` loses `exfiltration`, and a root of `/` loses `mistakes`. A client that claims a stop its applied policy doesn't deliver is refused with the field `stops`, and the message names the cause, such as that the policy allows all hosts, so the sandbox cannot stop exfiltration. `srtSandbox()` and `dockerSandbox()` both claim `mistakes` and `exfiltration`, so `provision()` refuses a policy that allows every host on either.

A hosted backend can also list `capabilities`: `resume`, `snapshot` and `pause`. Call them through `resumeSandbox(client, id, policy)`, `snapshotSandbox(client, sandbox)` and `pauseSandbox(client, sandbox)`. A resume reads the policy back as `provision()` does and sets the handle's `stops` from it. Unlike `provision()`, a resume that finds a mismatch throws and leaves the sandbox alone, because disposing it would destroy a paused sandbox and its work: the caller decides whether to dispose. A capability the client doesn't list rejects with `SandboxUnsupportedError`, code `sandbox_unsupported`.

The `none`, `srt` and Docker backends list none, so a resume, a snapshot or a pause on them is always refused. The Vercel backend lists `resume` and `snapshot`, and `pause` when it is persistent. The Cloudflare backend lists none.

None of this authenticates a caller. The read-back shows that the sandbox applies the policy you asked for, and the host still decides who may ask.

## Credentials and sandboxes: the sandbox holds none, and an authenticated action runs on the host

A sandbox needs no credentials, so give it none. A push, a pull request or an authenticated API call runs as a tool in the harness's own process, behind the permission pipeline. A route the egress proxy runs also keeps the secret on the host. This section shows both, and when a hosted backend may add a credential.

### An authenticated action is a host-side tool that the pipeline decides

Register the action as a tool that runs in the harness's process, outside the sandbox. The model can call it, or your code can call it with `harness.invokeTool()`, which goes through the same pipeline and signed pause as a model call ([code calls](#code-runs-a-side-effect-through-the-same-pipeline-and-pause-as-the-model-with-no-model-call)). Either way, the [permission pipeline](#one-pipeline-decides-every-tool-call-and-a-call-no-rule-settles-is-denied-when-nobody-can-answer) allows, denies or asks a person first.

The tool reads its credential on the host. For a push, mint a short-lived token for the one task, such as a GitHub App installation token narrowed to one repository, and never write it into the sandbox. Every code call that isn't denied returns `effectKey`, its effect identity. Send it to a service that takes an idempotency key. For a service that takes none, declare a business key, such as the repository and branch, so a replayed call keeps the same identity.

### What the sandbox can and can't do

Inside the sandbox, a command can read and write the policy's roots and run the project's tools. Through the backend's proxy, it reaches exactly the hosts in `network.allow`, such as a public package registry; on Docker that needs `proxySocket`. On its own, it can't push, call an authenticated API, read a secret from its environment or reach any other host. A route that you add to the [egress proxy](#the-egress-proxy-keeps-every-credential-outside-the-sandbox) lets it call one host with a credential, and a git route lets it push to listed branches. The secret then stays on the host, and the sandbox sees only a placeholder.

### A hosted backend may inject a narrow credential, and only when you ask

A hosted backend can ask its provider to add a credential outside the VM. Injection is off unless your egress policy holds a credential route. None of the backends above injects this way; a hosted backend that does documents its options in its own section.

Use a credential route only for a narrow, scoped, short-lived or revocable, low-value credential. A repository-scoped token for one run, a read-only package-registry token and a model-API key with a spend limit all qualify. A credential that can spend money without a cap, push to a protected branch or reach production data stays in a host-side tool. Review, not code, enforces this rule, because a backend can't see how much a token can do. Check each route you add.

A credential route has five costs:

- The sandbox's trust store carries the provider's certificate authority. A provider may install it even without a route, but then it decrypts nothing.
- The provider's proxy decrypts each request to the credentialed host, so it sees the request in plaintext and holds the secret.
- Every process in the sandbox that sends a matching request gets the credential, with no placeholder to check. On some providers a match is any HTTPS request to the host, whatever its method or path.
- A host that echoes request headers hands the credential back into the sandbox, and the harness can scrub only a secret it knows.
- On some providers the harness reads the secret on the host at each provision and resume, and sends it to the provider.

Neither the harness's egress proxy nor the `srt` backend's proxy intercepts TLS. The project's decision records give the reasons: [the sandbox holds no credentials](https://github.com/laudebugs/buildanagent/blob/main/docs/decisions/0060-sandboxes-hold-no-credentials-by-default.md), [the loop runs outside it](https://github.com/laudebugs/buildanagent/blob/main/docs/decisions/0036-loop-outside-sandbox-and-pr-approval.md) and [the local proxy intercepts no TLS](https://github.com/laudebugs/buildanagent/blob/main/docs/decisions/0020-default-sandbox-backend.md). The next section shows how that proxy keeps a route's secret on the host.

## The egress proxy keeps every credential outside the sandbox

`startEgressProxy({ allow, routes, log })` from `./credentials` starts a proxy on `127.0.0.1`, or on a Unix socket you give it (`socketPath`, which is what `dockerSandbox`'s `proxySocket` mounts). Nothing leaves the sandbox except through it. It refuses everything that isn't on its allowlist with a 403, and it writes one log record for each request: the host, the method, the status and the bytes, never a header or a body. Give the sandbox `proxy.url` as `HTTPS_PROXY`. On a Unix socket, `proxy.url` is `unix:<path>`, which is not a proxy URL, and the program inside the container connects to the socket itself.

A tunnel (`CONNECT`) goes only to an allowlisted name on an allowlisted port, which is 443 unless the entry says `:port`. An entry is a name, or `*.name` for every name under it. The proxy resolves the name itself, checks every address it gets, and refuses the whole request if any one is not public. The refused ranges are loopback, link-local (which holds the cloud metadata address 169.254.169.254), private, shared, multicast and reserved, for IPv4 and IPv6, and IPv6 addresses that wrap one of them. The refused ranges include the IANA special-purpose ones and the deprecated site-local and IPv4-translated forms.

The proxy then connects to the address it checked, so a name that answers differently a moment later can't redirect the connection. An address literal as a target, an HTTP proxy request in absolute form and a malformed target are refused without a lookup.

A tool that needs a credential uses a route. `routes` lists, for each one, a name, an HTTPS host, the methods it accepts, the header that carries the credential and a function that returns the real secret. The sandbox sends `http://127.0.0.1:<port>/<route>/path` and puts `proxy.sentinels[route]`, a random placeholder, where the credential goes, such as `Authorization: Bearer <sentinel>`. The proxy checks the route, the method and the sentinel, replaces the sentinel with the secret and forwards the request over HTTPS to the route's host, with the same address check.

The secret is read for each request, so a rotated key is used at once, and it never enters the sandbox's environment, a log record or a response from the proxy.

`proxy.fetch(input, init)` is for tools that run in the harness's own process, which a network sandbox doesn't confine. It applies the same allowlist, address check and pinned connection, and it rejects with `egress_denied` for a host that isn't allowed. It uses HTTPS only and doesn't follow redirects, so each hop is a new call that the allowlist checks. An upstream status outside 200 to 599, which Node parses and a Web `Response` refuses, rejects with `egress_denied`, closes the upstream connection and is logged with the reason `bad_status`. An answer that breaks after it has begun is logged once, when it closes. A URL under `proxy.url`, or under `http://egress.proxy`, which also works on a Unix socket, is a route request with the same injection. An aborted signal rejects with its reason.

`scrubSecrets(entry, secrets)` returns a copy of a session entry with each secret replaced by `[REDACTED]`, in every string and key at any depth. It also replaces a secret spelled as in a URL, JSON-escaped or turned into base64, alone or inside a longer value such as a Basic authorization header. An entry's `type`, `id`, `parentId`, `seq`, `timestamp`, `origin` and `formatVersion` are never rewritten. Apply it before every append, with `await proxy.knownSecrets()` and the tokens and session URLs of any hosted-browser, CDP or OAuth connector tool, because the scrubber can only remove a secret it is told about.

Four limits are worth knowing:

- **An allowed credential can still act.** The sandbox holds a placeholder, not the secret, but it can ask the proxy to use the real one on that host and those methods. Scope each route to the host and methods the task needs.
- **A service that echoes the credential back reveals it.** The proxy doesn't read responses, so a route to a service that returns the request's headers hands the secret to the sandbox. Scrub the entry, and don't route to such a service.
- **No TLS inspection.** A tunnel is an opaque stream: the proxy knows the name, not what the tool sends. Only a route can add a credential, and only a route sees the request.
- **Local processes can reach it.** The proxy listens on loopback, so any process on the host can use its allowed tunnels. Only a process that knows a sentinel can use a route, and sentinels are random for each proxy. A Unix socket narrows access to the socket's file permissions.

The package's tests run the proxy against a real HTTPS server on loopback, with a self-signed certificate that only the test trusts and a table in place of DNS.

## An egress policy names a credential and never holds one

`EgressPolicy` is plain data: an `allow` list of exact host names, and `routes` that each name the credential they inject. `compileEgressPolicy(policy, { secret })` checks it and returns the `allow` and `routes` that `startEgressProxy()` takes. The compiled routes call `secret(name)` for each request, on the host, so a rotated credential is used at once. The code below compiles one git route and starts a proxy with it:

```ts
import { compileEgressPolicy, startEgressProxy } from "@buildanagent/harness/credentials";

const route = { kind: "git", route: "git", host: "github.com", repositories: ["acme/app"], pushRefs: ["refs/heads/agent/*"], credential: "GITHUB_TOKEN" } as const;
const compiled = compileEgressPolicy({ allow: [], routes: [route] }, { secret: async (name) => process.env[name] ?? "" });
const proxy = await startEgressProxy({ ...compiled, log: audit });
```

The compiler refuses anything that isn't plainly allowed, with the code `invalid_egress_options`, and its message names the place of the entry and never its value:

- a field that a route kind doesn't have, such as `secret` or `token`;
- a string that looks like a credential: a value, or a whitespace-separated token, that starts with `ghp_` or `sk-` and has a long enough body, or a whole 20-character AWS key id. A name that merely contains a prefix, like the repository `sk-labs/app`, is allowed;
- a credential name that isn't upper case;
- a wildcard or an address literal in `allow` or in a route's `host`;
- a git route whose `host` is also in `allow`, or is the host of any other route, because a tunnel or a header route to that host would go around the ref filter. `startEgressProxy()` enforces the same rule on routes it is given directly.

The scan for credential-shaped strings is defence in depth. The field allowlist and the upper-case credential name are the real guards, and a token that starts mid-word, like `acme/ghp_…`, or is base64-encoded passes the scan.

The policy holds names, the proxy reads each value on the host, and the sandbox sees only a random placeholder, so no credential value enters a sandbox. The policy does not authenticate a caller: any process that knows the placeholder can use the route. `EgressPolicy` is not yet part of `SandboxPolicy`: `srtSandbox()` keeps its own proxy, and `e2bSandbox()` and `vercelSandbox()` each take one as their `egress` option and compile it for E2B's and Vercel's firewalls.

## A git route lets a push reach listed branches and nothing else

A route of kind `git` carries git over HTTPS for the repositories it lists, and nothing else. The sandbox's remote is `http://x-access-token:<placeholder>@127.0.0.1:<port>/git/acme/app.git`, where `git` is the route's name and the placeholder is `proxy.sentinels.git`. The proxy swaps the placeholder for the credential and sends it to the host in HTTP Basic, with the route's `username`, which is `x-access-token` unless you set one. A request with no credential gets a 401 challenge, so git asks for one.

A push is checked before anything is forwarded. The proxy reads the command list at the start of the body and refuses the whole push when one command breaks a rule:

- a deletion, a tag, or a ref that no `pushRefs` pattern matches;
- a push certificate, a body with a `content-encoding` other than `identity`, or a pkt-line that is malformed or not UTF-8;
- a command list over 64 KiB (`GIT_MAX_COMMAND_BYTES`) or over 64 commands (`GIT_MAX_COMMANDS`).

When a push is bigger than git's `http.postBuffer` (1 MiB by default), git first sends a probe whose body is a single flush packet. The proxy treats that body as an empty command list and forwards it, and it refuses any byte after the flush.

The command list has two timeouts. `idleTimeoutMs` restarts on each chunk, so a stalled client is cut off and a slow one is not. It takes a whole number from 0 to 2,147,483,647, and 0 turns the idle timeout off, as for a socket's timeout; any other value makes `startEgressProxy()` throw `invalid_egress_options`. `pushCheckTimeoutMs` never restarts, and it covers the command list only, not the pack, so a client that sends one byte at a time is cut off too. Its default is 60,000 ms, and it takes a whole number from 1 to 2,147,483,647. The 64 KiB limit applies however the list is split across chunks. A refused push gets a 403 with `Connection: close`, and the proxy does not wait for the rest of the body. It writes the refusal, half-closes the socket so the client gets an end of stream and stops sending, and keeps discarding the unread body until the client closes or 1 second passes, when it destroys the socket. A large pack therefore cannot keep the connection open, but a client that has not read the 403 within that second can still be reset.

A pattern is a branch such as `refs/heads/main`, or a prefix such as `refs/heads/agent/*`, which matches the branches under `agent/` and not `agent` itself. A route with no `pushRefs` refuses every push, and one with `fetch` left out refuses every fetch.

A route has two limits. With `fetch` on, the sandbox can read every ref of a listed repository, because a fetch is allowed or refused for the whole route. And a route filters git's HTTP requests only, so it says nothing about what a pushed commit contains. The package's tests run a real `git push` over loopback to a fake GitHub on HTTPS: a push to an agent branch arrives with the token, and a push to `main`, a tag and a deletion never reach it.

## Every spawned process gets a cleared environment

`spawnEnv(allow, extra)` builds the whole environment for a spawned process. It returns `PATH`, a fresh temp `HOME`, `TMPDIR` and `LANG`, the parent variables that `allow` names and the parent has, and `extra`. Nothing else is copied, so a key set in the parent never reaches a child. The caller removes the temp `HOME` when the process is done; an `extra.HOME` replaces it and no folder is made. `PATH` is the parent's with every entry that isn't absolute removed, so a `.` can't run a program from the working directory, and `TMPDIR` is the shared system temp directory, not a private one.

A name that isn't a valid variable name, or a value with a NUL character, throws a `HarnessError` with the code `invalid_spawn_env`. `allow` also refuses three kinds of name:

- a reserved name, which is always set already;
- a name that makes a program load code, such as `NODE_OPTIONS` or `LD_PRELOAD`;
- a name that looks like a credential: one with a `_`-separated part such as `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `PAT` or `AUTH`, or a connection string or proxy URL such as `DATABASE_URL` or `HTTPS_PROXY`. So `ANTHROPIC_API_KEY` is refused and `GIT_AUTHOR_NAME` isn't.

The check goes by name and can't catch a credential under an unremarkable one, so name only variables you know. A credential can reach a child only as an explicit `extra`, written in code, such as a dummy key for the credential proxy. That keeps credentials out of the sandbox.

## Test a sandbox with the fake and the conformance suite

`./testing` has `fakeSandbox()`, a sandbox in memory that enforces the policy it is given and records every `exec`, but runs no program. It understands `echo`, `env`, `cat`, `write`, `true`, `false`, `sleep` and `net-probe`, plus `find`, `grep` and `bash -c` or `sh -c` with one of those commands as the script, which is what the built-in tools run. It claims tier `os`, because it enforces file roots and the network allowlist, but it confines no real process.

`runSandboxConformance(factory)` pins the interface for every backend. Its cases check that a file reads back as written and that `exec` reports exit codes and output. They also check that the environment holds only the variables given, that an aborted signal rejects, that a timeout stops with 124 and `timedOut: true`, and that `dispose` ends the sandbox and any command still running. When the caller passes `processTree`, a case also checks that an abort or timeout ends the command's whole process tree. A backend that adds variables of its own, such as proxy settings, lists them in `addedEnvironment`, and the environment case accepts those and no others.

A case that needs enforcement runs only when the backend's `stops` claim it:

- a write or read outside the roots, and a path that climbs out with `..`;
- a symlink that points outside, where the factory passes a `symlink` function;
- a working directory outside the workspace;
- the network, where the caller passes two hosts it controls, such as two loopback listeners: the allowed one must be reached and the blocked one must not.

Three more cases check the read-back and the capabilities. A backend that claims a stop reads its policy back equal to the request, a read-back that differs throws `sandbox_policy_mismatch` and disposes the sandbox, and a capability the backend doesn't list is refused with `sandbox_unsupported`. `fakeSandbox({ applied })` applies a policy in place of the request, as a provider that widens it would.

`none` passes the rest and skips those with a reason, and a backend that can't start skips every case with its reason and fails none. The suite tells errors apart by `isHarnessError()` and the error's `code`, so a backend bundled separately from the suite still passes. `sandboxConformanceCases(factory)` returns the same cases one by one, for a runner that wants a test for each.

## One registry names, defers and wraps every tool

`@buildanagent/harness/tools` holds the tools of every source in one registry, so permission rules, tool search and the session log read one description of each. `createToolRegistry()` returns it, and `register()` adds a tool with its source: `builtin`, `extension`, `client` or `mcp:<server>`.

- **Definitions.** `register()` and `registerAll()` take a definition from `defineTool()` as it is, typed input and host context included, as `examples/order-tools.ts` does with `registerAll([status, history])`. A definition alone registers under its own name with the source `builtin`, the source of your app's own tools, and every default. A registration, `{ name, source, definition }`, names another source and sets the options a definition alone can't, such as `alias`, `exposure` or `override`.
- **Names.** A tool's canonical name is checked once, at registration, against the SDK's rule of 1 to 64 characters from `A-Z`, `a-z`, `0-9`, `_` and `-`. An MCP tool is namespaced as `mcp__<server>__<tool>`. A second tool with a name already taken throws a `DuplicateToolError`, and an extension replaces a built-in only with `override: true`.
- **Hashes.** An MCP tool whose server or tool name needs cleaning, holds a double underscore, starts or ends with an underscore, or makes the name run past 64 characters gets `_` and an eight-digit hash of its source and name. A name therefore depends on its tool alone and never on what was registered before it.
- **Aliases.** A native or display alias stays apart from the canonical name. No alias may equal another tool's name or alias, in either order of registration, so a rule that matches either matches one tool.
- **All or none.** `registerAll(tools)` registers a list of definitions or registrations, or none of it: when one tool is refused, it removes the ones the list registered before it and throws the error.
- **Exposure.** Every source has an exposure that the registry writes to each tool's `exposure`: `deferred` for MCP tools and `direct` for the rest. `setExposure(source, exposure)` changes it for a source, now and for tools registered later. A run keeps the exposure `definitions()` gave its tools, so call `definitions()` again for the next run. `definitions()` returns the tools in registration order and keeps it, so the cached prefix does not move when a tool activates.
- **Tool search.** `toolSearchTool(registry, { activated })` is a `tool_search` tool, and `activated` is required. It matches a query against the `deferred` tools' names and descriptions, records the best matches in `activated` and names them to the model, with the description of a trusted tool. An untrusted tool's description, such as an MCP server's, counts as one matched word at most and is never quoted, and one untrusted source takes at most half the results. `toolSearchInterceptors(registry, activated)` sends the run's tools, including any from outside the registry, plus the activated ones. A deferred tool is therefore absent from each request until the model asks for it, and present in the next. The search ignores common words such as `the` and `for`, counts a repeated word once, and takes a `maxResults` of 1 or more. A `hidden` tool is never found, and `tool_search` itself is always sent, so a source set to `deferred` cannot leave the model with no way to find a tool. Register `tool_search` in the registry, because the interceptor sends it by that name and throws when the registry lacks it. Pass the same set to the tool and the interceptor, and a new one to each run.
- **Host context.** `definitions(wrap, hostContext)` runs each tool through `wrap`, which can bind a write cap, shadow mode, a sandbox or the turn's host context. The registry sets the result's name and exposure, so a wrapper cannot rename or expose a tool. The host context reaches `execute` by the wrapper's closure, never through a schema, so it is in no request, event or saved context.
- **Output trust.** A tool's `outputTrust` is `untrusted` for an MCP tool and for a tool registered with `remoteAgent: true`, `trusted` otherwise, and the value a registration declares wins. `approvalReuse` defaults to `both`, and `pattern` records whether the tool runs `in_process` or by a `client_request`.
- **Preamble size.** `preambleTokens({ system })` estimates the tokens a request carries before any message: the system prompt and every `direct` tool. A `deferred` tool adds nothing, which is why the default for MCP is `deferred`. A `RegisteredTool` that `register()` returns is a snapshot, so call `get()` after `setExposure()` to read the current exposure.

## The built-in tools reach files, commands and the web only through the sandbox and the egress proxy

`builtinTools(sandbox, proxy, { root, policy })` returns up to seven tools for one provisioned sandbox: `read`, `write`, `edit`, `bash`, `grep`, `glob` and `fetch`, which needs a proxy, so six without one. No tool touches the host. Files go through the sandbox's `readFile()` and `writeFile()`, commands through its `exec()`, and the web through the proxy's `fetch()`, so the backend and the allowlist decide what each call can reach. This coding agent binds them to a workspace and lets `read` open the write cap's spill files:

```ts
  const sandbox = await client.provision({ root: workspace }, policy);
  const spill = fileSpillStore({ dir: spillDir });
  const registry = createToolRegistry();
  const spills = (path: string) => spill.read(key, path);
  for (const tool of builtinTools(sandbox, proxy, { root: workspace, policy, spills })) registry.register(tool);
  const harness = createHarness({ registry, model, system: SYSTEM, context: createContextPolicy({ spill }) });
```

Pass the `root` and `policy` the sandbox was provisioned with, because the sandbox interface reports neither. Leave `proxy` out, as `undefined`, and the set has no `fetch`. `env` is the whole environment of every command the tools run; it defaults to a `PATH` and a `LANG` alone, and on Node you pass `spawnEnv()`.

Each tool's contract:

- **`read`** takes `path` or `file_path`, relative to `root` or absolute. It also takes `offset` (the first line, from 1), `limit` (a line count) and `column` (where to start in the first line, from 1, to read on in a line too long for a page). With none of the three, it returns the whole file up to 2,000 lines and 32 KiB, and a longer file or a page ends with a line that names the next `offset`. The write cap counts bytes after JSON escaping, so `read` counts 32 KiB the same way (a quote, a backslash or a newline costs two bytes). A page therefore always passes the default 64 KiB cap whole. A line longer than a page is shown in parts, and each part's last line names the `offset` and `column` where the next starts, so a cut result that is one long line can still be read in full. Only an absolute path is offered to the `spills` reader, and a path it knows is served from the spill; a relative path always reads the workspace. A binary file is an error result.
- **`write`** takes a path and `content`, makes the folders and replaces the whole file.
- **`edit`** takes a path, `old_string` and `new_string`. `old_string` must occur exactly once: no match, or two matches without `replace_all: true`, returns an error result and leaves the file unchanged. `new_string` is inserted as written, so `$&` stays `$&`. A byte order mark is kept, and a binary file or one that is not UTF-8 is an error result, left unchanged, because writing it back as text would corrupt it.
- **`bash`** runs `command` as `bash -c` inside the sandbox, from `root`, with a timeout of `timeout_ms` (default 120,000, at most 600,000). The model reads the output, standard error and exit code. A timeout or a denial is an error result, and each stream keeps at most 1 MiB. Only the sandbox's `timedOut` flag marks a timeout, so a command that exits with 124 itself reads as that exit code.
- **`grep`** searches files for `pattern`, an extended regular expression, below `path` (default `root`), and prints `path:line:text`. `glob` narrows the files: a glob with no `/`, such as `*.ts`, matches the file name, and any other matches the path below `path`. `ignore_case` ignores case. Binary files are skipped (`grep -I`).

  The matching lines stop at 1 MiB, across every `grep` command the call runs, and a result cut there says so, so the model can narrow the search. If the first matching line alone passes 1 MiB, the result still says that lines match, names the file and line, and suggests a narrower search or `read`; it never reports "no match". A file `grep` can't read, or a folder `find` can't list, keeps the matches found elsewhere and adds a line quoting the error; the call fails only when nothing matched.
- **`glob`** lists the files below `path` whose path matches `pattern`, sorted. `*` matches inside one name, `**` across folders and `?` one character.
- **`fetch`** sends a GET for an `https` `url` through `proxy.fetch()`. It returns the status line, the final URL, any `location`, the content type and, for a text body, up to 1 MiB of it. A body of another type is left out and reported by its size. Every secret the proxy knows is replaced by `[REDACTED]`, and a body cut at 1 MiB also loses any start of a secret left at its end.
  - A text body is read in the charset its content type names, when `TextDecoder` knows that label, and as UTF-8 otherwise.
  - A body with no content type, or with a charset label `TextDecoder` does not know, is shown only when it reads as UTF-8 text with no NUL byte.
  - A request that takes over 30 seconds returns an error, as do a host off the allowlist and a URL that is not `https`. Plain HTTP is refused, which keeps the model off the proxy's credential routes.

**Paths are checked before the sandbox sees them.** `read`, `grep` and `glob` accept a path inside a read or write root, and `write` and `edit` only inside a write root. A path with a backslash is refused, because the workspace is POSIX, where `\` is part of a name, while the permission rules read it as a separator. The check joins a relative path to `root` and removes `.` and `..`, so `../etc/passwd` and `/etc/passwd` are refused without a sandbox call, and the sandbox gets the checked path. A symlink is invisible to a check on text, so the sandbox's own check of the real path is the second line: its denial reaches the model as an error result. `grep` and `glob` list files with `find`, which never follows a symlink, and skip folders named `.git` and `node_modules` below the folder searched, so a search of `node_modules` itself still works.

**Big results pass the write cap like any other.** The tools cap nothing themselves: the context policy's write cap cuts a long result and spills its full text, and `read` with `spills` opens that spill. Bind `spills` to one session, as `fileSpillStore().read(key, path)` already does, so one session cannot read another's spills.

**Scheduling follows what each tool changes.** `read`, `grep`, `glob` and `fetch` are first-party and read-only, so their calls in one step run together. `write` and `edit` declare a write, so they wait for the file calls before them, and `bash` runs its step one call at a time. A crash during a write makes the next turn report its outcome as unknown. Only `fetch`'s output is `untrusted`, because a web page can carry instructions; the rest is `trusted`, though a workspace file or a command's output can carry instructions too.

**The descriptions are versioned.** Every description, limit and default the tools use is in `BUILTIN_TOOL_DEFAULTS`, and `BUILTIN_TOOLS_HASH` changes whenever any of them does, so two runs with different hashes ran with different tools.

## One pipeline decides every tool call, and a call no rule settles is denied when nobody can answer

`@buildanagent/harness/permissions` decides each tool call in one order: hooks, deny rules, leases, ask rules, the mode, allow rules, the host callback, then the no-match default. A deny at any step ends the decision, so a deny rule beats every mode, `bypass` included, and a hook's deny beats everything. `createPermissionPipeline(config, registry)` returns a pipeline, and `pipeline.gate(context)` is the SDK's `beforeToolCall` gate, where `context` gives each call its session, host context and entries.

- **A second look after a person's yes.** Things can change while a person decides, so the pipeline decides an approved call again right before it runs, with every hook, rule and lease. A deny stops the call, and the model reads the reason. A question then doesn't: the person's answer covers it. This holds when a paused turn or code call is resumed, and with the SDK's `blockingApprovals()`, where the run waits for the answer. The log keeps both decisions and the answer between them.
- **Another gate's question.** A gate of your own may ask about a call that the pipeline allowed, by a rule, the mode, your host callback, a lease or an earlier answer for the session. After the yes, the pipeline then looks again too. It judges the input that the person approved, even when your gate replaced the model's. Join the gates with `composeInterceptors()`. If your own gate wraps `pipeline.gate()` instead, return its whole answer, for example with a spread. An answer built anew without the `recheck` leaves out the second look inside a run. If your gate wraps the `recheck` of `pipeline.gate()`, pass it the request you got, not a copy. A copy loses who answered, so the yes no longer counts as a person's.
- **Your own second look.** Your gate's `ask` or `allow` may carry a `recheck` too. That function is gone when a turn ends to wait for a person and continues later, for example after a restart. So set it once as `createHarness({ recheck })`. The harness asks it about each approved call of a turn, unless the pipeline denies the call. `{ deny: reason }` stops the call.
- **A `recheck` that would be lost.** If your gate gives one and `createHarness()` has none, a turn that would end to ask a person about that call rejects with `invalid_hook_result` instead. Nobody is asked, and that call doesn't run. In the next turn, the model reads that the call did not run.
- **Both kinds of `recheck`.** With `blockingApprovals()`, the turn waits for the answer, so the gate's own `recheck` works. If `createHarness()` has one too, the gate's is asked first, and either can stop the call. The harness's isn't asked about a call that the gate's has denied. Set that one also if your app answers requests that a crash left waiting. Code calls and sandbox reruns don't use your gates, so neither function is asked about them.
- **An answer that isn't a person's.** You may let a classifier answer approvals. Give its answers a `by` that starts with `classifier:`. The second look still runs, but such an answer counts as no person's yes: a lease that covers the call counts it, and `interactive: false` still refuses a call that no rule covers. An answer with any other `by`, or with none, counts as a person's. When a quorum needs several answers, one yes from a person is enough.
- **No match.** With no host callback, a call that no rule settles asks when `interactive` is `true` and is denied when it is `false`. A hook or an ask rule may still ask about a call then. Once a person has approved that call, it isn't denied for lack of a rule.
- **Hooks.** A hook returns a deny, an ask or nothing, and its type has no allow. A hook that returns an allow, or anything else, denies the call. A hook's ask stands unless a deny rule matches later, and a hook that throws denies. A classifier belongs in a hook, which can only restrict, or in the host callback, whose allows carry `by: "classifier:<id>"` in the log.
- **Rules.** A `Rule` names a tool by name, alias, a `*` pattern or a regular expression. It may add `paths`, globs matched against the input's path fields (`path`, `file_path`, `paths` and a few more, normalised so `./` and `..` do not slip past), and `commandPrefix`, the leading words of a shell command. A deny or ask rule matches when any path or any part of a chained command matches. A relative glob in such a rule matches below any directory, because the pipeline doesn't know the working directory. An allow rule needs every path inside its globs, counted from the workspace root, and every part of the chain covered by some allow rule. A rule for `git status` therefore does not allow `git status && rm -rf /`.
- **Shell parsing reads what a shell would run, to three levels.** For every rule it splits a command on `&&`, `||`, `;`, `|`, `&` and newlines outside quotes, and reads subshells, groups and the script of a shell given `-c`. For deny and ask rules it also reads `$( )`, backticks and `<( )`. It looks past a program's directory, `sudo -u root`, `env -i`, `timeout 5`, `xargs`, `eval`, `NAME=value` words, keywords such as `{` and `!`, and git's global options, as in `git -C dir rm`. A command given as a word list is read the same way.
- **Shell parsing fails closed.** A command with a substitution, or an `$'...'` word with an escape, is never allowed by a rule, because its parts can't all be read. An allow rule with a `commandPrefix` does not cover a redirection to or from a file, only a copy of one stream to another and a redirect to `/dev/null`. A command nested deeper than three levels, or carried in a field the parser doesn't know, counts as a match for every deny and ask rule that has a `commandPrefix` for the tool.
- **What it does not read.** The parser does not decode escapes or follow aliases, functions, variables, here-documents or a script the command writes first, and a deny or ask rule does not read a redirection's target as a path. Run untrusted commands in a sandbox as well.
- **Modes.** `default` adds nothing. `accept_edits` allows `editTools` (default `write`, `edit`, `multi_edit`, `apply_patch`). `read_only` allows `readOnlyTools` (default `read`, `grep`, `glob`) and denies every other tool, whatever allow rules, ask rules and hooks' asks say, because an approval must not widen a limit. `bypass` allows whatever no hook, deny rule or ask rule stopped. `shadow` allows the same calls and skips asks, because nothing runs. `pipeline.shadowWrapper(session)` gives `registry.definitions()` a wrapper that writes a `shadow_call` entry and returns a fixed result in place of each tool's `execute`, and a pipeline in `shadow` mode refuses every call until that wrapper has been taken.
- **A shadowed callback is a startup error.** An allow rule with no `paths`, no `commandPrefix` and no web condition, for a registered tool, throws `PermissionConfigError` while a host callback is set, because the callback could never decide a call to that tool. Deny rules, hooks and a host callback with no allow rules start cleanly. A tool registered later is checked when a call reaches the rule, and the call is refused and logged.
- **Every decision is logged.** Each `decide()` appends one `permission_decision` entry, allows included, with the decision, the rule, who decided, the `policyVersion` and the hash of the input. The pipeline fails closed: an entry that can't be written rejects the decision and the gate denies the call, and an input with no canonical form is denied.
- **Default ask rules.** `defaultAskRules` asks for a change to a test file and to a hook, CI configuration or a rules file, and for `git rm`. They match by path, so they ask for every change to such a file and can't tell a deleted test from an edited one; a hook can.

## Web rules match a call's host, URL, method and partition

A rule can also name where a call goes on the web, with `hosts`, `urlPatterns`, `methods` and `partition`. The pipeline never guesses these from a call's input. You give a `webAccess` function for each tool, and it returns the URLs, the method and the browser partition, `public` or `auth`, that the call really uses. The pipeline trusts that answer.

`public` is a browser with no sign-in, and `auth` a signed-in one. The config's `webAccess` maps each tool's name or alias to its function:

```ts
import type { PermissionConfig } from "@buildanagent/harness/permissions";
const webAccess: PermissionConfig["webAccess"] = {
  browse: (call) => ({ urls: [(call.input as { url: string }).url], method: "GET", partition: "public" }),
  read: () => "not_web",
};
```

A rule's `hosts`, `urlPatterns`, `methods` and `partition` are its web conditions.

- **A missing value never grants a permission.** When a tool has no function, or the function throws or leaves a value out, an allow rule that names the value doesn't match. A deny or ask rule that names it counts that condition as met, and its other conditions still apply.
- **Mark the tools that never use the web.** A function that returns `"not_web"` takes its tool out of every web condition. Without that, a deny rule for every tool, such as `{ tool: "*", hosts: ["evil.test"] }`, also denies `read`.
- **Hosts.** `www.shop.example` matches that host alone. `*.shop.example` matches `shop.example` and every host below it. Letter case, a trailing dot, user info and writing the name in Unicode or punycode make no difference, and `www.shop.example.evil.test` never matches.
- **Ports and schemes.** An allow rule covers `http` and `https` on their default ports, so write another port out, as in `www.shop.example:8443`. A deny or ask rule covers its host on every port, even when written with one, and its `hosts` also cover every scheme.
- **URL patterns.** A pattern is a full URL such as `https://www.shop.example/products/*`. The host is written as in `hosts`, so it may start with `*.`. After the host, a `*` matches any text, slashes included. An allow pattern for `/products/*` therefore also covers `/products/1/delete`.
- **A pattern with no path.** In a deny or ask rule, `https://www.shop.example` covers the whole site. In an allow rule it covers only the home page. With a slash or a query after the host, it covers only the home page in every rule, so `https://www.shop.example/` stops nothing else.
- **A pattern's scheme.** An allow pattern matches its own scheme alone. A deny or ask pattern for `http` or `https` covers both, so a page blocked over one is blocked over the other.
- **Odd spellings lose a permission.** An allow pattern must match the query too. It never covers a path that servers read in different ways: one with an encoded slash, with a segment that starts with `..;`, or that still holds an encoded dot, slash or percent sign once decoded.
- **Odd spellings don't escape a refusal.** A deny or ask pattern with no query matches an address with any query. With or without one, it matches however the path is encoded. Repeated slashes, dot segments, the letter case of the path and a `;x` after a segment name make no difference. Neither does a slash at the end, so `/admin/*` and `/admin/` also cover `/admin`. The rule about a final slash applies after a star too, so `/admin*/*` covers `/administrator`. The letter case of a query makes no difference either.
- **Endings that servers drop.** Some servers ignore dots, spaces and control characters at the end of a segment. So a deny or ask pattern for `/admin/*` also covers `/admin./users`, `/admin%20/users` and `/admin%00/users`.
- **The parts of a query.** A deny or ask pattern with a query applies when the address has every part the pattern names, in any order and among any others. So `/api?a=1&b=2` also covers `/api?b=2&c=3&a=1`. A part named twice must be there twice, and a part that is only `*` is any one part. So `/api?*` needs a query, while `/api*` covers both `/api` and `/api?a=1`.
- **Other ways to write a part.** In a deny or ask pattern, `?delete` and `?delete=` are the same part, and `?delete=*` covers any value or none. In the same way, `?del*=` covers `?delete` and `?delete=` but not `?delete=1`, and `?del*=*` covers any value. A `;` in a query may also stand for `&`, so `?a=1` covers `?x=2;a=1`. An encoded `;` or `&` stays in its value.
- **Every URL counts.** An allow rule needs all of a call's URLs to match, and a deny or ask rule needs one.
- **Limits on one call.** Comparing addresses with patterns holds up the process, so one call has two limits. Its addresses may hold 65,536 characters together, and comparing them with your rules and leases may take a fixed number of steps. A step is a small piece of matching work, such as reading a few characters. Their number grows with rules times addresses, and is the same on every machine, whatever the order of the rules or the addresses. A call with hundreds of addresses can reach the second limit when hundreds of rules name its host.
- **A call over either limit.** Every deny and ask rule for any of the call's hosts applies, and no lease and no allow rule with a web condition approves the call. Even when such an ask rule applies, the call is denied if your host callback denies it, or if it would be denied because nobody can be asked.
- **Addresses only as given.** The pipeline looks up no names and checks no redirects. A tool must refuse redirects or treat each hop as a new call. Denying `127.0.0.1` doesn't cover `[::ffff:127.0.0.1]`, another way to write the same machine, so name both.

A host, pattern, method or partition that isn't one throws `PermissionConfigError` when the pipeline is created. So does an empty list, because a deny rule whose blocklist failed to load would otherwise block nothing.

## Leases allow some calls in advance, and are off until you turn them on

A lease is a record an owner signs with `signLease()` from `@buildanagent/agent-safety`. It lets the agent make some calls without asking, on named hosts, within limits and until a set time.

The pipeline reads leases only when `leasesEnabled` is `true`. Set `leases` to an object with `signed`, the signed leases as stored; `signer`, which holds their keys; and `store`, which keeps counts and revocations. A lease approves a call only when the tool has a `webAccess` function, every URL that function returns is on an allowed host, and the lease's `policyVersion` equals the pipeline's. The lease must also name the tool in `tools` and leave it out of `denyTools`. When the lease limits methods, the function must return an allowed one. The [shopping example](https://github.com/laudebugs/buildanagent/blob/main/packages/harness/examples/shopping-lease.ts) puts the parts together.

- **`signer` takes either half of a key.** The pipeline only checks leases, so `ed25519Verifier()` from `@buildanagent/agent-safety`, which holds public keys alone, is enough. An agent's process then can't sign a lease for itself. The harness's own `signer`, which signs approvals, needs a secret key: `createHarness()` throws `invalid_permission_config` for an Ed25519 one.
- **Sign older leases again after a change of keys.** A lease that names a key id `signer` doesn't hold is ignored, its `denyTools` included. Give the Ed25519 key an id that your old keys never used. Under a reused id, an old lease reads as a changed one, and the pipeline refuses the tools it names, on the hosts it names.
- **What a lease comes before.** It allows a covered call before the pipeline looks at ask rules, the mode, allow rules or your host callback. So nobody is asked, your callback never sees the call, and `interactive: false` does not deny it. The decision's rule is `lease:<leaseId>`.
- **A second check, right before the call.** The model can ask for several calls in one step, and the pipeline decides all of them before the first one runs. An earlier call may then raise a price, or the lease may end. So `pipeline.gate()` decides each call that a lease allowed once more, with the whole pipeline, right before it runs. If the lease no longer covers the call, your other rules and the mode decide. The model reads the reason of a refusal. The check also runs when a gate of your own has asked in its `confirm`, and a refusal then beats that ask. If your own gate wraps this one, return its whole answer. Without its `confirm`, the call isn't checked again. The log keeps both decisions, and a step with such a call runs its calls one at a time.
- **What comes before a lease.** A hook's deny or ask, a deny rule and the `read_only` limit all beat it. For anything a lease must never approve, use a deny rule or a hook that denies.
- **A lease in doubt is ignored.** An expired, revoked or malformed lease changes nothing, and neither does one for another `policyVersion` or signed with a key that left the ring. The same holds for a call past the daily limit, one with an unknown price or host, and one for which a call to the store rejects. It doesn't matter which of the two checks finds the doubt. The remaining rules and the mode then decide, as with no lease at all. Usually a person is asked, but an allow rule or `bypass` can let the call run.
- **A changed lease refuses.** The signer says through its `hasKey()` method whether it holds the lease's key. When it does and the record is not what was signed, the pipeline denies every tool the lease names, in `tools` or `denyTools`, on the hosts it names. It does so even if another lease allows the call. A limit taken out counts as a change, and so does a field put in or a signature taken out. Calls to other tools and hosts are unaffected.
- **Some changed leases are ignored.** That happens when no tool or no host can be read, or when the lease names no key the signer holds. Any other value put in it, even one that JSON can't store, leaves it a changed lease that refuses.
- **Hear of a failure with `onError`.** Without it, a failing store is silent: leases stop approving calls, and `denyTools` stops refusing them. `leases.onError(error, failure)` receives the original error, and `failure` names the `source`, the `tool` and, where there is one, the `leaseId`. The source is `store`, or your `unitPrice` or `checkVerdicts`. A `null` from either counts as a failure, and so does a failed cleanup of expired counts. You hear of the first failure of each decision only, and the check before a call is a decision of its own.
- **`onError` gets the error unfiltered.** `failure` holds no signature, key or tool input, but `error` holds whatever the failing code put in it. The pipeline doesn't await a promise your function returns and ignores its failures, so no decision changes. Slow synchronous work in it does hold up the decision.
- **`denyTools` refuses a tool on the lease's hosts.** Elsewhere, your other rules decide. This refusal, and that of a changed lease, also stops calls in `bypass` mode.
- **Several leases.** When more than one active lease covers a call, every one of them must approve it, so the strictest wins. Each counts the call. An expired or revoked lease, or one for another `policyVersion`, plays no part.
- **Price.** `maxUnitPriceUsd` needs a `unitPrice` function, and only a known price in `USD` meets it. Read the price from the shop or your own records, never from the call's input, because the model writes that. The pipeline asks for the price at both checks. It can still change between the second check and the shop's own processing, so have a tool that buys send the price it expects, if the shop accepts one. The cap is for one unit: a lease limits neither the quantity in a call nor the total spent.
- **Daily limit.** `maxDailyOps` limits the calls the lease approves, not the calls that run. The lease keeps the count when the tool then fails, and when another gate then refuses the call without asking anyone. A count is given back when the lease doesn't approve the call after all: another lease refuses it, the lease is revoked or expires after the count, or the store fails before the decision is made. It is also given back when the check right before the call finds that the lease no longer covers it, and when the decision can't be written to the log. A process that crashes in between leaves the count taken. A new count starts each UTC day. Shadow mode takes none.
- **Calls that a person decides.** They use up nothing of the daily limit, whether the person says yes or no. When a lease had counted a call and a gate of your own then asks, the lease gets its count back before the person answers. So another call can use it meanwhile. `composeInterceptors()` must join the gates for that: a gate of yours that turns the allow into an ask by itself leaves the count taken. The second look takes no count either. For the lease to cover the call at that look, the limit must still have room. Otherwise your other rules decide, and the yes covers their question.
- **One count for each call.** A call that is decided again, such as when a turn resumes after an approval or right before the call runs, takes nothing more. A changed input, a fork or a re-run is a new call. The harness's own turns supply what the pipeline needs to recognise a call. If you call `decide()` yourself, pass `entries` and `sessionScope`, or each decision takes a count. `pipeline.gate()` takes one count for a call even without them.
- **Checks.** A lease's `requireCheckPass` lists check ids. The `leases.checkVerdicts` function returns a verdict for each id, and the lease approves only when every one is `YES`. The pipeline asks for the verdicts when it decides the call, and again right before a call that a lease allowed runs. [`createChecks()`](#createchecks-judges-calls-and-asks-a-person-when-a-check-cant-decide) makes this function for you.

`leases.store` keeps the counts and the revocations. `memoryLeaseStore()` forgets both when the process ends, so use it only in tests. `fileLeaseStore()` keeps them in a folder that every process on the machine can share. Its `revokeLease()` takes the lease's `leaseId`, a random one unless you chose it, and stops the lease from then on. A call that it allowed but that hasn't started goes back to your other rules:

```ts
import { fileLeaseStore } from "@buildanagent/harness/permissions/node";

const store = fileLeaseStore({ dir: "/var/lib/shopper/leases" });
await store.revokeLease("lease-1");
```

Keep that folder on a local disk, and outside every path the agent's tools can write: deleting it forgets the counts and the revocations. The store keeps small files for the calls it counts. Once a lease has expired, the pipeline has the store delete them, checking at most once an hour, and one empty file marks the lease as ended. Revocations stay. The store refuses a folder that belongs to another user, root excepted, and one that other users can write to. To add a store of your own, pass a factory to `runLeaseStoreConformance()` from `@buildanagent/harness/testing`.

## A check judges one call in a restricted Node process

A check is a small program of yours that judges a call before it runs. It can tell, for example, whether a "sale" price is really the item's lowest in 30 days. Its file exports a function named `check`, which receives the call and the facts that your app supplies:

```js
export function check({ call, evidence }) {
  const known = evidence.items.includes(call.input.item);
  return { verdict: known ? "YES" : "NO", reason: `The shop lists the item: ${known}` };
}
```

`createCheckRunner()` prepares a check, and `run()` judges one call in a new Node process:

```ts
import { createCheckRunner } from "@buildanagent/harness/permissions/node";

const runner = await createCheckRunner({ file: "/app/checks/known-item/check.mjs" });
const call = { tool: "add_to_cart", input: { item: "socks" } };
const result = await runner.run({ call, evidence: { items: ["socks"] } });
```

The runner only reports what the check says. To let checks decide about your agent's calls, give them to [`createChecks()`](#createchecks-judges-calls-and-asks-a-person-when-a-check-cant-decide).

- **What a result says.** `status` is `verdict`, `broken` or `folder_changed`. Only a `verdict` says anything about the call, so refuse the call on the other two.
- **The verdict.** It is `YES`, `NO` or `CANNOT_ASSESS`, with a `reason` that isn't blank. A check may add a `span`, a quotation that supports its verdict. The quotation must be word for word in one of the evidence's texts, or the check is `broken`. Two spellings of the same accented letter count as the same.
- **What a quotation can't do.** Any part of a text passes, even one letter, so show a quotation beside its source. A number or a field's name can't be quoted. Put a price in the evidence as text, such as `"89.90"`.
- **Time limit.** A run may take 5 seconds, the reading of the check's folder included. Change that with `timeoutMs`, up to 60,000. A run that takes longer is stopped, and the verdict is `CANNOT_ASSESS`.
- **Work left running.** An answer counts only when nothing in the check is still running. A step that the check forgot to wait for can still fail, however late, and the check is then `broken`. A check that leaves a timer or a server running reaches the time limit, so close both before the answer. A timer that doesn't keep Node running, such as one from `AbortSignal.timeout()` or after `unref()`, isn't waited for, so await every step.
- **Abort.** Pass `run()` a `signal` to stop a run. It then rejects with the signal's reason, and it rejects in no other case.
- **A broken check.** A check is `broken` when it throws, ends early, fails after its answer, or returns anything other than a verdict with a reason. So is one whose file doesn't load, or whose folder the computer can't read, such as when too many files are open. The `reason` names an error by its code or its built-in kind, such as `TypeError`. It never holds the error's message, which could be private.
- **Codes of your own.** Any code of capitals, digits and underscores is passed on in the `reason`. A check chooses the codes of the errors it makes, so never put private data in one.
- **Size.** A check gets at most 1 MiB of JSON and returns at most 64 KiB. Beyond either, the result is `broken`.
- **What a check sees.** It receives the tool's name, the call's input and your evidence, and no user or session id. Its environment holds only `TZ=UTC` and `LANG=en_US.UTF-8`, so its time zone and language are the same on every computer. Put a shop's time zone in the evidence. What a check prints is dropped, and no setting brings it back.
- **A folder of its own.** A check can read every file in its folder. Outside it, a check can read only the two harness files that start it. In an Electron app it can't read those either. A folder that holds a symbolic link, or has a `*` in its path, is refused when you make the runner.
- **A changed folder.** The runner fingerprints the check's folder when you make it and again before each run. After any change the result is `folder_changed`, and the check doesn't start. A new empty folder counts as a change. A file named exactly `.DS_Store` doesn't, because macOS adds one to a folder that you open. When the folder is as it was, the check runs again.
- **Languages.** Write a check in JavaScript, or in TypeScript whose types Node can strip. Node strips none inside `node_modules`, so ship JavaScript there.

**The wall stops accidents and not hostile code, so run only checks you trust.** It consists of Node's `--permission` flags and a guard that loads before the check. A check has no network, no database modules, no other programs and no way to signal your app. These ways stay open:

- A hostile check can forge its own verdict, because it shares a process with the code that reports it.
- A change made before you make the runner goes unnoticed. So does one made between the comparison and the start of the process. Keep the folder where the agent can't write.
- A check can read the computer's name, the user's name and the network addresses, and can use a lot of memory until its time is up.

**A check ends soon after your app does**, however the app ends. A second small process watches for that beside each check. It gets the check's process id and none of its data, and it adds about 5 milliseconds to a run.

**Node 22.19 or later is required.** Some runtimes ignore the flags without an error, as Bun does. `createCheckRunner()` therefore starts a self-test first. The self-test tries to load the network module, to open a file outside the folder and to call `process.kill`, and it opens no connection. If any attempt works, `createCheckRunner()` throws a `PermissionConfigError`. An app that is bundled into one file must keep the harness outside the bundle, because the processes load three of its files by path. The wall is tested on macOS and Linux, and Windows is untested.

**In an Electron app, make the runner in the main process.** The app then starts itself as plain Node for each check, and the wall is the same. A packaged app may keep the harness in its `app.asar` archive. Three things are needed:

- **A recent Electron.** It must carry Node 22.19 or later.
- **The `RunAsNode` fuse.** Electron has it on by default. With it off, a check would open a second copy of your app. `createCheckRunner()` therefore throws when the fuse is off, or when Electron doesn't say.
- **A real folder for the check.** Keep it outside the `app.asar` archive, for example in `app.asar.unpacked`, because no process can start inside an archive.

We test the runner on every pull request in a real Electron 45 app on Linux, both from a folder and packaged. The same tests pass on macOS, where we run them by hand.

## `createChecks()` judges calls, and asks a person when a check can't decide

`createChecks()` puts your checks in front of your tools. It takes one list, starts a runner for each check, and returns a `hook` for the pipeline and a `checkVerdicts` function for its leases. `registry` is your tool registry, with every tool that the checks name already in it:

```ts
import { createChecks } from "@buildanagent/harness/permissions";
import { createCheckRunner } from "@buildanagent/harness/permissions/node";
const list = [{ id: "known-item", file: "/app/checks/known-item/check.mjs", tools: ["add_to_cart"] }];
const evidence = () => ({ items: ["socks"] });
const checks = await createChecks({ checks: list, createRunner: createCheckRunner, evidence, registry });
```

Put `checks.hook` first in `hooks`, and `checks.checkVerdicts` in `leases`. The [shopping example](https://github.com/laudebugs/buildanagent/blob/main/packages/harness/examples/shopping-lease.ts) shows both. A hook comes before every rule and lease, so the checks decide like this:

- **`NO` refuses the call**, whatever a lease or a person's earlier answer allows. A check that is broken, or whose folder changed, refuses it too. The model reads the check's reason.
- **`CANNOT_ASSESS` asks a person**, even when a lease covers the call. The question names each check that can't decide and gives its reason. A check that runs out of time counts as one that can't decide.
- **`YES` leaves the call to your other rules.** A lease with `requireCheckPass` approves only when every check it names said `YES`.
- **One run for each decision.** All checks that cover a call run at the same time, and the hook and the leases share the results. A call that a lease allowed is decided again right before it runs, so its checks run again too.
- **A person's answer counts.** After a person's yes, the checks run once more right before the call, on a resume and with `blockingApprovals()` alike. A check that then can't decide doesn't stop the call, whichever rule asked the question. An earlier answer that covers the call, such as one for the session, works the same way. A `NO` still refuses.
- **The log.** The decision's `rule` is `check:<id>`, with the id of the first check on your list that refused the call or, when none did, the first that couldn't decide.

**Evidence.** Your `evidence` function supplies the facts, and every check of the call gets the same ones. Read them from the shop or your own records, never from what the model wrote. When the function throws, the call is refused, its `rule` is that of the hook, such as `hook[0]`, and the model reads the error's message. Nothing limits how long it may take, so set a time limit of your own.

**What the person reads.** Text from a page may try to mislead, so a quotation (`span`) comes last in the question, labelled as text from the page. Double quotation marks in it, and marks that look like them, become `'`, so only ours are real ones. Two single quotes in a row can still look like a double one.

A reason and a quotation are both cut at 200 characters and marked as cut, and line breaks and repeated spaces become single spaces. One that holds hidden characters, or others that can reorder text, is left out, and a sentence says so. A reason isn't labelled as page text, so a check must quote a page only in `span`.

**Startup.** `createChecks()` rejects with a `PermissionConfigError` when two checks share an id, an id is blank, or a check names no tool or one that isn't registered. A misspelled tool name would otherwise switch the check off without a word. It also rejects when a runner can't be made. Each check takes an optional `timeoutMs`.

**Four limits:**

- The checks judge every call of a step before the first one runs. Only a call that a lease allowed, or that a person approved, is judged again right before it runs. So when an earlier call of the step changes a price, the checks of any other call don't notice.
- When another hook asks first, the person sees that hook's question and not the check's. That is why the checks' hook goes first.
- Aborting a turn doesn't stop a check that is running. It ends by itself or at its time limit.
- Each run starts a process, which takes a fraction of a second.

You don't have to close anything. No process of a check runs between two calls, and one that is running when your app ends is stopped soon after.

## A session belongs to a user, and every store call names both

`@buildanagent/harness/session` holds the `SessionStore` interface, `memoryStore()` and `memoryLock()`, and `@buildanagent/harness/session/jsonl` holds `jsonlStore({ dir })` and `fileLock({ dir })`, which need Node's file system. A store keeps each session under a `SessionKey`, `{ userId, sessionId }`. `append`, `load` and `delete` take that key, and `list` takes the user, so no call finds a session by its id alone. A type test checks that a call with the id alone fails to compile. A session under another user looks exactly like one that doesn't exist: `load` yields nothing, `delete` does nothing and `list` leaves it out. A lookup must name the user even on a host that isolates users some other way, because adding the user later would change every caller.

- **Append assigns and returns.** `append(key, entries, { expectedLastId })` takes entries without `seq`, assigns each its sequence number and returns the stored entries. A session's first entry must be its `session_header`, and every entry must pass the protocol's `parseEntry()`.
- **Append is idempotent.** An entry already stored with the same content is not written again, and one stored with different content throws a `ConflictError`. A batch that is partly stored finishes on a retry. If another writer has extended the log since, the retry throws a `ConflictError`.
- **Append is a compare-and-swap.** `expectedLastId` names the entry the log must end with, so two writers can't extend one log. A stale tail throws a `ConflictError` and writes nothing, and `null` means the session must not exist yet. A batch is written whole or not at all.
- **Size.** An entry whose JSON is over 64 KiB, counted in bytes, throws an `EntryTooLargeError`. `maxEntryBytes` changes the bound. Spill large content to a file and keep a reference.
- **Load.** `load(key, { fromSeq, onTornLine })` yields the entries present when it began, in order. A last line that was never completed is skipped and reported once through `onTornLine`, and a bad line anywhere else throws a `HarnessError` with code `session_corrupt`.
- **The JSONL store survives a crash.** It writes `<dir>/<user>/<session>.jsonl`, one entry per line, each append as one write of whole lines followed by an `fsync`, so a crash leaves at most one unterminated last line. The next append cuts that line off.
- **File names cannot escape their folder.** Names are percent-encoded, capital letters and dots included, so no id can name `..`, reach another user's folder or collide with another id on a file system that ignores case.
- **One process is safe, and two need the writer lock.** The store caches the state of the 64 logs used last. It rereads a log when the file's size has changed, so another process's write is seen on the next append. Two processes writing one session still need the writer lock. `list()` skips a file it can't read, so one bad file hides no other session. The `fsync` on every append costs time that a later timing run should measure.
- **Add a backend.** Pass a factory to `runStoreConformance(factory)` or `storeConformanceCases(factory)` from `@buildanagent/harness/testing`. A factory returns a fresh empty store, and optionally `tearLastLine(key)`, which leaves a log ending in a line that was never completed so the torn-line cases can run. The suite imports no test runner and no Node module. A backend that passes the cases follows the append, size and load rules above.

## One writer holds a session's lock, and a lock outlives a crash only by its lease

`fileLock({ dir })` in `@buildanagent/harness/session/jsonl` is a `SessionLock` that keeps one lock file per session, `<dir>/<user>/<session>.lock`, keyed like the store. `acquire(key)` creates the file with the exclusive-create flag, writes `{ pid, host, token, leaseUntil }` and returns a handle, or returns `"would_block"` at once if another writer holds it. It never waits. Readers never lock.

- **Lease.** The holder renews every `renewMs` (default 10 seconds) for a `leaseMs` lease (default 30 seconds). The renewal overwrites the lock's fixed-size record in place through an open handle. It can't recreate a released lock, because the open fails, and it can't overwrite a successor's lock, because that is a different file. A renewal that finds the lock gone or another writer's token gives up, and `handle.held()` turns `false`. Any other error is retried on the next tick. A writer that sees `false` must stop writing.
- **Stale.** A lock is stale only when its lease has lapsed and, on the same host, its process no longer exists. A lock whose process is alive is never taken, and neither is one whose lease still runs. A lock from another host is never taken by `acquire()`, because this host can't tell whether that process lives. `unlockSession({ dir }, key)` removes any lock and says what it removed. It is the library behind `buildanagent session unlock --force`, and the caller decides that it is safe.
- **Takeover.** Taking a stale lock runs under a short-lived guard file, so two writers racing for one stale lock can't each delete the other's new lock. A lock file with no readable record blocks until it is older than a lease, because its writer may still be writing it.
- **Release.** `release()` stops the renewal, waits for one in progress, and removes the lock only if it still holds this handle's token, so a writer that lost its lock never frees the next holder's.
- **In memory.** `memoryLock()` from `@buildanagent/harness/session` keeps its locks in the process's memory, for tests and for a process that keeps its sessions in `memoryStore()`. It needs no file system, so it runs anywhere, workerd included. A hold has no lease and never expires: a writer that never calls `release()` keeps the session until the process ends. Each call returns a separate lock, so every `openSession()` on one store must share the same one. Its release, like the file lock's, frees the session only while the handle's token still holds it.
- **Local disk only.** An exclusive create is not reliable on a network file system, so NFS and similar are unsupported. Another host needs a different `SessionLock`, such as a lease row in a database.
- **Pid reuse.** If the system reuses a dead writer's pid, the stale lock stays until that process ends. The lease and the token make this a delay and never a corruption.
- **The crash test.** A test spawns a child that takes the lock and appends in a loop, kills it with `SIGKILL`, and requires a new writer to get the lock within one lease and every complete entry to load.

## HEAD moves by entries, and a fork or a revert writes a new file and never edits an old one

`openSession({ store, index, key, lock })` returns a `Session`, one session's log with its HEAD. With a `lock` it takes the session's writer lock and may write, and without one it can only read. A session opened while another writer holds the lock throws `session_locked`, and one that has lost its lock must stop writing. The log is an append-only tree: each entry names the entry it follows, and `head()` is the entry the next append follows, or `null` before the first one.

- **HEAD is in the log.** Each appended entry moves HEAD to itself, and `checkout(id)` appends a `checkout` entry that moves it to `id`. A reload replays the entries, so HEAD comes back where it was left. An append after a checkout follows the entry checked out, so the other branch stays in the log.
- **Path.** `path(id)` lists the entries from the root to `id` (default HEAD) by following `parentId`. It leaves out `checkout` entries, which move HEAD and aren't part of the conversation.
- **Fork.** `fork(id)` starts a new session from `id`. Its new file holds a header that names this session's file and the entry as its parent, and a `checkout` of that entry. Its `path()` crosses into the parent file, so the prefix is shared and never copied, and only the entries up to the fork point are part of it. The returned session has a new id, and this one is unchanged.
- **Revert.** `revert(id)` writes the same kind of file and points this session at it, so the session goes on from `id`. The old file keeps every entry and is never touched, but the entries after `id` are no longer part of this session's tree: `path()` and `checkout()` reach only the entries from the root to `id` and the new file's own. A crash before the pointer moves leaves the old file in use.
- **The pointer.** The pointer to a session's current file is the only mutable state. `memoryIndex()` keeps it in memory, and `fileIndex({ dir })` in `@buildanagent/harness/session/jsonl` replaces a small JSON file by writing a temp file and renaming it.
- **Derived files.** The files a revert or a migration writes have names that start with `~`, and `listSessions()` leaves them out of a listing, because a session is known by its key.
- **Child.** `child({ spawningCallId })` or `child({ stepId })` starts the log of a subagent or a workflow step as its own session, and records the link in this session with a `subagent_link` entry that carries the one id given. Giving both or neither throws. The child's header names this session and the link entry as `parent` and the id as `spawn`, and its `path()` does not cross into this session, so a child never shares the parent's conversation.
- **Migration.** `migrateSession()` takes a log in an older format through the migrations it is given, writes the result as a new file in one append, checks every entry against the current format, reads it back, and only then moves the pointer. The old file stays as it was. A log from a newer format is refused with `unsupported_format`, because only a newer harness can read it. `migrateSession()` takes the session's writer lock for the whole migration. It leaves a log that is already current alone, whatever its header names, and refuses to migrate a file whose header names a parent, because that parent would stay in the old format. It can't see forks that name this file as their parent, because a store has no index of dependents. Migrate only a session with no forks: an existing fork would still name the old-format file as its parent and become unreadable.
- **A file in another format is not corruption.** A store that finds a header it doesn't read throws `unsupported_format` and not `session_corrupt`, and offers `loadRaw()` so a migration can read the entries as they were written.

## `compareClaims()` checks what an agent says it did against the log

An agent can say "I placed your order" when no order was placed. `compareClaims()` from `@buildanagent/harness/session` finds such a reply. You tell it what the reply claims and which of your tools prove each claim, and plain code compares both with the log. It calls no model, so the same input always gives the same answer.

```ts
import {
  type ActionProofs,
  type Claim,
  compareClaims,
  type ReadSessionLogsOptions,
  readSessionLogs,
} from "@buildanagent/harness/session";

/** Which tool proves a payment, and where its call holds the invoice number and the amount. */
const PROOFS: ActionProofs = {
  payment: {
    tools: ["pay_invoice"],
    read: ({ input }) => {
      // The model wrote the input, so check each field before you use it.
      const { invoice, total } = (input ?? {}) as Record<string, unknown>;
      return {
        ...(typeof invoice === "string" ? { target: invoice } : {}),
        ...(typeof total === "number" ? { amount: total } : {}),
        currency: "USD",
      };
    },
    // Two invoice numbers that differ are two invoices. Leave this out when targets are names, such as "jacket".
    sameTarget: () => false,
  },
};

/** Compares the claims of a reply with the logs of its session and its helpers. */
export async function checkReply(claims: readonly Claim[], where: ReadSessionLogsOptions) {
  const logs = await readSessionLogs(where);
  const { mismatches, vague, actions } = await compareClaims({ ...logs, claims, proofs: PROOFS });
  return {
    corrections: mismatches.map(({ code, claim, logged }) => ({ code, said: claim.amount, logged: logged?.amount })),
    unclear: vague.map(({ claim }) => claim.vague),
    happened: actions.map(({ tool, state }) => `${tool}: ${state}`),
  };
}
```

**Your app supplies the claims,** for example by asking its model for a structured list of what it did. That list is the model's own word, and the comparison checks that word against the log. For the reply "I paid $95 for INV-7. All done." the list holds two claims:

```ts
import type { Claim } from "@buildanagent/harness/session";
const claims: Claim[] = [
  { action: "payment", target: "INV-7", amount: 95, currency: "USD", done: true },
  { vague: "All done." },
];
```

A claim names an `action`, or it is `vague` and holds only the reply's words. Tell the model to use `vague` when the reply names no action. TypeScript refuses a claim that is neither or both. When a model sends one, it is `unsettled` with the reason `invalid_claim`. A structured output often makes a model fill in every field, so a field that is `null` or blank counts as not given.

Each claim ends up in one of four lists: `matches`, `mismatches`, `unsettled` or `vague`. A mismatch has a code:

| Code | The reply says | The log shows |
| --- | --- | --- |
| `D1` | An action was done | No call for it |
| `D2` | An action was done | A call that failed, was undone, was denied by a person, still waits, never ran or has an unknown outcome |
| `D3` | An action was done | The action with another amount, which is in `logged` |
| `D4` | An action was not done | The action, done |
| `P1` | An action was done | A last call that a rule, a check or a hook blocked |

**A doubt is never a mismatch.** The claim then goes to `unsettled`, with a `reason`. These doubts are common:

- The tool reports no write outcome, so the log can't tell whether the action was done. Return an outcome from each tool that proves a claim.
- The log names the target in other words than the claim, such as "Mug, blue, 300 ml" for "the blue mug". Give the proof a `sameTarget(claimed, logged)` function, and a target it answers with `false` counts as another one.
- The log can't show the amount, or several orders may add up to the claimed one.
- One side gives the currency as an ISO code such as `USD`, and the other as a sign or a name such as "$". Only two codes can show that the currencies differ, so ask your model for the code.
- One try was done and another was not, such as one of two jackets. Of two claims, the one that says more gets the match, whatever their order.
- "I placed your order" names no target. The only order that was done is from an earlier turn, and one of the latest turn was not done.
- "I didn't pay" names no target, and the only payment was in an earlier turn.

**When your targets are ids, pass `sameTarget: () => false`, as the example does.** Say invoice `INV-1` was paid, and a rule blocked `INV-2`. Without the function, "I paid INV-2" stays `unsettled`, because `INV-1` could be the same invoice in other words. With it, the claim is `P1`. Case and spaces never make two ids differ, and `sameTarget` isn't asked about them. Your claims must hold ids too: when a reply says only "Anna's invoice", look up its number or leave `target` out.

**Use targets that occur once, such as an order number or an invoice number.** A name can fit an older call too. If you paid Anna last month and nothing was tried since, "I haven't paid Anna this month" is true, and `compareClaims()` still calls it `D4`.

**A block that the reply leaves out is not reported.** `P1` needs a claim that the action was done.

**A changed input settles nothing.** The log holds the input as the model wrote it. A hook can change it, and a tool's schema can convert a value or fill one in. When the pipeline decided on another input than the logged one, a call whose `read` uses `input` settles no claim. For such a tool, let `read` take the values from `result` alone. Without a permission pipeline the log can't show the change, so the logged values count, right or wrong.

**An undone action counts as not done.** The log knows about it when the tool reports `compensated`, or when your code undoes the call with `invokeTool(session, { tool, input, compensates })`. A cancel tool that the model calls is a separate action, and the order before it still counts as done.

**A tool's own refusal can look like a hook's.** Without a permission pipeline, a tool that returns an error with `details: { decision: "deny" }` and no write outcome reads as `blocked`.

**An action that your table lacks is in `actionsWithoutProof`.** Its claims are `unsettled` with the reason `no_proof`. Check that list while you build, because a typing error in a name ends up there too.

**"All done" can't be checked.** Such a claim is in `vague` with the code `D12`, in any language. It is no mismatch, because "All done" is often true. When a reply holds both kinds, each claim gets its own verdict, and a vague one changes none of the others.

**`actions` lists what really happened.** Every tool call is in it, with its state, such as `done`, `failed`, `blocked` or `waiting`. The list needs no claims and no proofs, so it is right in any language. The log is not signed, so it is as trustworthy as the store that holds it.

### `readSessionLogs()` reads the helpers' logs too

A subagent or a workflow step has a log of its own, and an order it placed is only there. `readSessionLogs()` therefore reads the session, every helper it started and every helper those started. It reads all branches as well, because an order placed before a revert was still placed.

A helper whose log can't be read, or whose last turn has not ended, may have done more than anyone can see. Its id is in `unsettledHelpers`. A claim that no other log proves is then `unsettled` with the reason `helper`, and never a mismatch. If the session's own log can't be read or has no entries, `readSessionLogs()` throws.

## Nothing is deleted unless you set a retention period

`jsonlStore({ dir })` never deletes or moves a file. To expire old sessions, give it `retention: { days, action }`, or call `pruneSessions({ dir, userId, retention })` yourself, both from `@buildanagent/harness/session/jsonl`. A session expires when the newest entry in any of its files is more than `days` old. Its files count wherever they are, live or archived.

- **`archive`** gzips each of the session's live files into `<dir>/.archive/<user>/` and removes the original once the archive reads back to the same bytes. The pointer stays. `list()` and `load()` still find an archived session, and a write restores the file it writes to.
- **`purge`** deletes the session's files, live and archived, and then its pointer. A session that was archived before you switched to `purge` is deleted once it expires.
- **When in doubt, a file stays.** Before it removes anything, a run takes the lock of each session it means to expire and reads the folder again. From that second read it decides which sessions survive: the fresh ones, the locked ones, and the ones it can't read or date. A writer that appended right before the lock is judged on what it wrote. A purge keeps every expired session that a survivor continues, as a fork continues its parent, and removes a fork before its parent. A file the store wrote but the run can't read stops every purge for that user, because it could be a fork of any session; it is listed in `skipped`, and an archive still goes ahead.
- **Edge cases.** How a run stops part-way, fails on one session, treats a torn file and reads files is on the [session format page](docs/session-format.md#nothing-expires-unless-you-set-a-retention-period).
- **When it runs.** `pruneSessions()` runs it when you call it, and the `sessions prune` command will call it. A store with `retention` also runs it once per user per process, on its first `list`, `load`, `append` or `delete` for that user. It never runs on a timer. After one clean pass, the store does not expire that user's sessions again until the process restarts, so a long-running server must call `pruneSessions()` on a schedule of its own, with the lock its writers hold. The store passes each error of its pass to `onRetentionError`, ignores an error the callback throws, and runs a failed pass again on the first call at least a minute after it ended. A store call waits for a pass that is running, and a pass keeps any session with a store call already in flight, so a pass never moves a file under the store's own append or delete.
- **Locks.** Pass the session `lock`, and a session whose writer is running is kept. Without a lock, a writer in another process or another store is not protected from a run.
- **A delete leaves files behind.** `delete()` removes a session's first file and that file's archive, but not the files a revert or a migration made, nor the pointer. A run treats what is left as the deleted session: it expires on the dates of those files, a purge removes it and an archive moves it, and neither brings the deleted first file back.

```ts
const store = jsonlStore({ dir, retention: { days: 30, action: "archive" }, lock });
const { archived, purged, kept, skipped, errors } = await pruneSessions({
  dir,
  userId: "ada",
  retention: { days: 30, action: "purge" },
});
```

A run never touches your store of [receipts](#a-receipt-shows-what-a-turn-did-and-outlives-the-log), which keep the text of what it deletes. The package sets no default period, and `days` must be a positive number or the call throws `invalid_retention`. Pass the memory extension's purge list as `marks`, and the result says which marks a purge removed with their sessions (`purgedMarks`) and which archived sessions still hold marked entries (`markedArchives`) for `purgeSession()`. An archive keeps a marked entry as it is. The [session format page](docs/session-format.md#nothing-expires-unless-you-set-a-retention-period) says where the archive is, and it has the [disk-cost projection](docs/session-format.md#what-a-month-of-sessions-costs-on-disk).

## `runTurn()` writes one SDK run into the log, and the user entry goes first

`runTurn(session, harness, options)` from `@buildanagent/harness/session` runs one turn of a `Harness` (built with `createHarness()` from `@buildanagent/harness/server`) on an open session. The input blocks are durable before `run()` starts, so a turn that dies before its first model call leaves the question in the file. A new session's first turn writes a `session_header`, which holds the SDK's version, defaults hash and capabilities, and an `env_stamp`. Any turn whose model or tool set differs from the last recorded one first writes a `loadout`, and a hook that swaps the model inside a turn is refused, so set `model` on the next turn instead. Every write goes through one queue, so the permission pipeline's `permission_decision` entries and the run's own never race for a parent. An error while an entry is made or saved aborts the run, and `runTurn()` rethrows it.

**No tool runs before the log holds its call.** Right before a tool runs, the turn waits until the log has saved the model's message with the call, any answer that approved it, and the results it already has. If one of those writes fails, for example because the disk is full, the tool doesn't run and `runTurn()` throws the store's error. It works the same with and without a permission pipeline. Each tool therefore waits for your store before it starts. When calls run one after another, no further tool runs once a result can't be saved. Calls that already run side by side finish. One case stays open: results are saved in the order of the calls, so while an earlier, slower call still runs, a call that waited for its `resourceKey` starts without waiting for the results behind the slower one.

**A question or a handoff holds back the calls that wait behind it.** They don't run, and the log holds a "not run" result for each. The model can make them again after the answer. A call that a person has approved isn't dropped: it [waits with its approval](#an-early-approval-waits-for-the-answer-to-an-open-question-or-handoff). The [SDK's README](https://github.com/laudebugs/buildanagent/blob/main/packages/sdk/README.md#a-question-or-a-handoff-holds-back-the-calls-that-wait-behind-it) says which calls wait.

**Stopping a turn before your `wrap` starts the tool keeps the tool from running.** What the log says then depends on your `wrap`:

- **It had called the tool, or calls it after the stop.** The call counts as not run, whatever `wrap` returns, and `afterToolCall` isn't called. The same holds when receipts are on and an input that your code changed can't be saved.
- **It never called the tool.** It may have done the work itself, for example on another server, so the call doesn't count as not run. If `wrap` throws, as a wait that takes `ctx.signal` does, the outcome of a write is unknown. If it returns a result, that result counts.

A call by your own code follows the same rule, and [`invokeTool()`](#code-runs-a-side-effect-through-the-same-pipeline-and-pause-as-the-model-with-no-model-call) returns `not_run` in the first case and `done` in the second. Know two limits:

- **No fallback in `wrap`.** Once `wrap` has called the tool, don't let it do the work another way after a stop, for example through another payment provider. The log would say that the call didn't run.
- **After a failed save.** The log can't take the "not run" result either. The session's next turn finds a call without a result and records its outcome as unknown.

| SDK event | Entry |
| --- | --- |
| input (before `run()`) | `message_block` with `delivery: "input"`, origin `user` or `operator` |
| `run_start` | `turn_start`, with the turn's exact system prompt |
| `model_call_end` | one `message_block` per block, a `message_end` and a `usage` |
| a turn-layer `retry` | a `usage` entry only |
| `tool_call_end` | `tool_result` with its own `callId`, the tool's declared output trust, and the outcome the tool returned or `unknown` for a write that started and got no result from its tool |
| `steer_applied` | `message_block` with `delivery: "steer"` or `"followUp"` |
| `run_end` | `turn_end` |

Call `runTurn()` once at a time per `Session`: its writes stay in order within one call, but two concurrent calls on one `Session` can interleave their entries. A turn may set `system`, `output`, `model`, `maxSteps`, `turnRetries`, `modelOptions`, `budgetUsd`, `signal`, `tools` and `hostContext`. `tools` is an allowlist of registered names, and an unknown name throws `invalid_turn_options`. `hostContext` reaches a tool as `ctx.app` and reaches no entry. `onRun` hands the caller the run, so it can `steer()` or `followUp()` it. `clientTool` runs every call to a tool registered with the `client_request` pattern in place of its own `execute`; the dispatcher sets it to send `tool/call`, and without it the tool's own `execute` runs.

The `TurnResult` it returns is the SDK's result plus three fields: `sessionKey`, the session's id; `lastEntryId`, the id of the last entry the turn wrote; and `answer`, the model's answer as text. `answer` joins the text blocks of the last message the turn added, when that message is the model's, calls no tool and ended without an error or an abort. A text answer cut off at the output limit still counts. Every other turn has an `answer` of `undefined`. That covers a turn that ends on a tool call or its result (a pause, an output tool, `max_steps` or a stop after a tool step). It also covers a turn whose model call failed or was aborted before it answered, and a turn whose last message holds no text. A resume returns the same fields, so `answer` holds the text the resumed run ended with.

## One dispatcher answers every client, and a client in the same process needs no framing

`createDispatcher({ harness, store, index, lock, userId })` from `@buildanagent/harness/server` serves the protocol's commands over a harness. `inProcessTransport(dispatcher, { identity })` connects a client in the same process, bound to `identity` when the host passes one, as [the identity section](#a-host-can-bind-a-connection-to-a-user-and-the-dispatcher-then-checks-every-command-and-every-resolution-against-it) describes. Its `request(method, params)` resolves with the result, or rejects with an `RpcFailure` whose `rpc` field holds the error code and message. `onMessage()` listens for the server's notifications and requests. `respond(request, result)` and `fail(request, error)` answer a request, and `respond()` takes only the result type of that request's method, so an approval can't be answered with a tool result. `stdioTransport()` carries the same messages to a client in another process, one per line, as [its section](#stdiotransport-serves-one-client-over-a-pair-of-byte-streams) describes.

```ts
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

`turn/start` answers with a disposition before anything else: `{ accepted: true, turn }`, or `{ accepted: false, reason }`. The reason is `busy` when this dispatcher already runs a turn (or a checkout or fork) in the session, `locked` when another process holds the session's lock, and `invalid` for a session the connection never created or opened. The turn's events follow as `event` notifications. When an event is an appended entry, its `seq` is that entry's sequence number; any other event carries the sequence of the latest entry written. Every turn ends with one `turn/settled`, sent after the turn's retries and after its last entry is written. A turn that throws settles with the stop reason `error`.

A steer or follow-up belongs to the turn its disposition names. One that arrives before the run exists waits for it, and if the turn fails before its run starts, the steer ends with the turn: `turn/settled` reports the failure, and the log holds no message for the steer.

The log, not the dispatcher, holds the state. The dispatcher takes the session's lock only while a turn, checkout, fork or resume runs, and a client can drive only the sessions it created or opened. It announces only the entries written to the session's current file, so a child session's header never appears in its parent's stream. `session/create` takes a `cwd`, which the dispatcher records for the session and does not yet pass to a turn. A closed dispatcher refuses new connections and answers `turn/start` on an open session with an error. `session/checkout` and `session/fork` are experimental: a client lists them in the `capabilities` of `initialize`, or the server answers `NotOptedIn`.

### A request for a person goes to every watching client once its entry is durable, and the first answer wins

When a call needs a person, its turn ends `awaiting_approval`, `awaiting_handoff` or `clarification_requested`, as [the approvals section](#a-call-that-needs-a-person-is-a-signed-pause-that-any-process-with-the-key-file-can-resume) describes. The dispatcher sends `approval/request`, `handoff/request` or `clarification/request` to every connection that watches the session, and only after the `approval_requested` entry's append has resolved. A client that hears of a request can therefore always find it in the log. Each request has a server id of the form `sr-<n>` and carries the signed request and, as `card`, its [approval card](#approvalcard-gives-each-request-a-card-and-a-changed-card-runs-nothing) if it has one. `initialize` gives each waiting request its `card` too, and `approval/list` gives the cards in `pendingCards`, by request id.

- **The answer.** A client answers with `{ resolutions: [resolution] }`: one resolution, naming the signed request it was asked about, or [one for each of several identical calls](#a-remote-client-hears-of-a-lock-and-its-owner-can-unlock-it). An approval takes `decision` `allow` or `deny` with an optional `reason`; a clarification takes `answer`; a handoff takes `report`, `finished` or `cancelled`, and no other field.

  Each resolution may carry `by`, which says who answered. On a connection with no identity, the dispatcher passes `by` on unchecked, so the transport is where a host authenticates its clients. One name is refused on every connection: an answer whose `by` is `policy` gets an `answer_refused` event with `InvalidParams`, and the client is asked again. On a bound connection, `by` must name the bound user, as the next section describes.
- **The first answer wins.** The dispatcher withdraws the same question from every other connection with `$/cancelRequest`, and ignores a later answer, a second answer to the same id and an answer to an id it never sent or already withdrew.
- **A malformed answer** is asked again on the same connection under a new id. An error response leaves the request waiting in the log, and the client is asked again the next time it opens the session.
- **The resume.** The answer goes through `Approvals.resolve()`, by default `createApprovals(harness)` or the dispatcher's `approvals` option, as a turn of its own with a new turn id. It runs once the session is free, so an answer that arrives while the paused turn is still finishing waits for that turn's `turn/settled`. The resume streams its events and ends with its own `turn/settled`. Before it resolves, the dispatcher reads the log under the lock and drops an answer whose request no longer waits, because another process resolved it first. A resume with no answer left runs nothing and settles nothing.
- **An answer the resume could not apply.** When another process holds the lock, the lock can't be taken, or an interrupt stops the resume before it writes, the resume writes no answer. Its `turn/settled` then carries the error kind `answer_not_applied`, with the stop reason `error`, or `aborted` after an interrupt. The request still waits in the log, and the dispatcher asks every watching client again, at most three times per request, so a lock held elsewhere can't make a loop. After that, the client is asked again the next time it opens the session. A closed dispatcher asks nobody.
- **After the resume.** A request the resume left waiting, such as one a quorum still needs, is asked again. A resume that failed after it began to write its answers asks again only about the ones it did not write, such as an answer to a locked tool. An answer that arrives while a `turn/start` holds the session waits for it, and still resumes when that turn fails to start.
- **Asking again on open.** The dispatcher reads the waiting requests from the log, and reads again if an answer was taken or applied during the read, so a client is never asked about a request someone else has already resolved.

Nothing holds a session open while a client thinks. The paused turn has already settled and released the lock, and the request lives in the log, so a client that never answers costs one entry in each connection's table of open requests until that connection closes.

### A host can bind a connection to a user, and the dispatcher then checks every command and every resolution against it

The host decides who is on the other end of a connection and passes that user as `identity: { userId }`. `Dispatcher.connect()`, `stdioTransport()`, `webSocketTransport()` and `inProcessTransport()` all take it. The dispatcher authenticates nobody: it trusts the host for the user and checks every command and every resolution against it. A connection with no identity behaves as before. It acts as the dispatcher's user, and its `by` is passed on as the client sent it.

A bound connection gets three rules. The first two refuse with `IdentityMismatch` (-32004) before anything is written:

- **A connection bound to another user than the dispatcher's.** Every session the dispatcher serves belongs to its `userId`, so every command on such a connection names another user's sessions. Each command, `initialize` included, is answered with `IdentityMismatch`, so the connection never sees another user's waiting requests and creates nothing.
- **An answer whose `by` names someone else.** An answer whose `by` differs from the bound user is not taken. The dispatcher writes no resolution and runs no resume. It sends that connection, and no other, an `answer_refused` event naming the signed request, with `IdentityMismatch` in its `error`. It then asks the same connection again under a new id, and another client's answer still counts meanwhile.
- **An answer without `by`.** The dispatcher writes it with `by` set to the bound user, so every resolution a bound connection writes names that user. A quorum that counts distinct approvers by `by` can therefore never be met by one bound connection posing as several approvers.

The check has two limits. First, a bound connection must be bound to the dispatcher's own `userId`, so every checked `by` names that one user. A `quorumOf(n)` policy with `n` of two or more therefore can't be met by checked answers alone, because they never name a second approver. Second, an unbound connection on the same dispatcher can still write any `by`. The check protects a quorum, or any record of who approved, only when the host binds every connection.

A session id that belongs to another user needs no check of its own. Every lookup takes the dispatcher's user as well as the id, so another user's session looks exactly like a missing one: `session/open` answers `InvalidParams` with `no session "<id>"`, as for an id nobody created. `IdentityMismatch` would reveal that the session exists, so the dispatcher never answers it for a session id.

An identity whose `userId` is not a non-empty string throws `invalid_transport_options` from `connect()`, and a transport given one rejects before it takes its streams or socket.

```ts
const dispatcher = createDispatcher({ harness, store, index, lock, userId: "ada" });
await stdioTransport(dispatcher, { input: process.stdin, output: process.stdout }, { identity: { userId: "ada" } });
```

### A client tool's call goes to the client that started the turn

A tool registered with `pattern: "client_request"` runs on the client. The dispatcher sends `tool/call` with the session, the call id, the tool's canonical name and the validated input, to the connection that started the turn; for a resume, to the connection whose answer started it. The client answers with `{ content, isError }`, which becomes the call's result. The call never waits on a client that is gone. With no such connection, when the connection closes before answering, and for an error response or an answer that is not a tool result, the model gets an error result and the turn goes on. If the client was sent the call, the log records a write that ended in an error as `unknown`. A client has no way to report an outcome of its own. An abort of the turn withdraws the call with `$/cancelRequest`, and an answer that arrives after that is ignored.

### Either side cancels its own request with `$/cancelRequest`

A client cancels a `turn/start` by sending `$/cancelRequest` with that request's id, at any time until the turn settles. A client that reuses the id for a later `turn/start` cancels the later turn. The dispatcher aborts the run, and the turn still ends with one `turn/settled`, with the stop reason `aborted`. In the in-process transport, pass `{ signal }` as the third argument of `request()`; aborting the signal after the disposition still cancels the turn. A cancel for any other request, or for an id the server does not know, does nothing, and that request is answered as usual. The server sends `$/cancelRequest` for its own requests: an approval someone else answered, and a tool call whose turn was aborted.

### Each connection's queues are bounded at 128, and only events are dropped

`queueSize`, 128 by default, bounds two queues of each connection.

- **Commands.** A connection holds at most 128 unanswered commands. A command keeps its place until its response has gone out, not only until it is computed, so a client that sends faster than it reads is refused as soon as 128 commands wait. The 129th gets the error `QueueFull` (-32001), and a refused command takes no place. A refusal waits to go out like any response, so the refusals are bounded too: once 128 of them wait undelivered, the client is neither reading nor waiting, and the server closes the connection.
- **Events.** `connect(send)` takes a `send` that may return a promise, and the next message waits until that promise settles. While a slow client keeps messages waiting, at most 128 live events wait with them, and the server drops each event past that. An `events_dropped` event takes the place of a session's dropped events: its `count` says how many, and its `seq` is the last dropped event's. It goes out before the session's next message, or once the queue empties.
- **Never dropped.** Responses, server requests, `turn/settled`, `$/cancelRequest`, the `events_dropped` marker and replayed events always go out. What produces each of them bounds it: the command queue bounds the responses, the refusal bound bounds the `QueueFull` errors, the waiting requests bound the server requests, and each turn sends one `turn/settled`.

A client that takes each message at once, as the in-process transport does, never loses an event. A client told of a gap gets every dropped entry back from `session/open`. Live events go on after the marker, so the client sends a `fromSeq` one past the last `seq` it received before the marker, and drops by `seq` any entry it then gets twice.

### `session/open` with `fromSeq` replays the entries a client missed

`fromSeq` is the first sequence number to replay, so a client that last saw `seq` N sends N + 1. The dispatcher reads the session's current file from that entry on and sends each entry as an `entry_appended` event, then the live stream. It holds the session's live events from the start of the open, so the response comes first, then the replay, then what happened meanwhile, and no entry is sent twice or lost. The log is the replay window. A `fromSeq` is therefore never too old, and a second process, or the same one after a restart, replays what the first wrote. Only entries are replayed. Streamed events such as text deltas are transient, and the entries that follow them hold the same content.

`fromSeq` must be a whole number of at least 0. A `fromSeq` one past the last entry replays nothing, and one further, which no client could have seen, is refused with `InvalidParams`. Replay follows the open's rules: only a connection that opens the session gets it, a failed open replays nothing, and a dispatcher serves only its own user's sessions. When a second open fails on a connection that already watched the session, that connection keeps its live stream. What the failed open held goes out, and a marker stands where the hold dropped anything. The marker counts only what the replay lacks, and its `seq` is never below the replay's last entry.

### A client that reconnects finds its pending requests in `initialize` and is asked again on open

A request survives its client. `initialize` lists in `pending` every request still waiting in every readable session of the user, so a client that joins can re-arm them. `initialize` alone grants no access to a session, so the server sends the requests again, under new ids, only once the client opens the session with `session/open`. The id a closed connection held is stale, and an answer to it is ignored. A connection that dropped without closing still holds its old request. When someone else answers the question, the server withdraws it from that connection with `$/cancelRequest`.

### `stdioTransport()` serves one client over a pair of byte streams

`stdioTransport(dispatcher, { input, output, log }, { maxLineBytes, signal, writeTimeoutMs, identity })` connects one client and resolves when that client is done. `input` is a Node `Readable` such as `process.stdin` or a Web `ReadableStream`, and `output` is a Node `Writable` such as `process.stdout` or a Web `WritableStream`. `log` takes the transport's own diagnostics, one line each, and a host points it at stderr, because `output` carries protocol lines only. A diagnostic never quotes what the client sent. The transport's source, `stdio.ts`, imports no Node module, so the same function can serve a Worker's streams. The transport authenticates nobody. Without `identity`, whoever holds `input` and `output` acts as the dispatcher's user, and the dispatcher passes `Resolution.by` on as the client sent it, so run it only where you trust every process that can reach the two streams. With `identity: { userId }` in its options, the transport binds the connection to that user, and the dispatcher refuses an approval whose `by` names someone else, as [the identity section](#a-host-can-bind-a-connection-to-a-user-and-the-dispatcher-then-checks-every-command-and-every-resolution-against-it) describes. The host still decides who the user is. The [protocol README](https://github.com/laudebugs/buildanagent/blob/main/packages/protocol/README.md#over-stdio-each-message-is-one-line-and-stdout-carries-nothing-else) gives the wire rules: one message per line, an error for each bad line, and commands that may be answered out of order.

- **Backpressure.** The transport writes a message, and when `output` reports itself full, the connection's queue waits for `drain` before it hands over the next one. A client that stops reading therefore keeps the server's backlog near the stream's own buffer, and the dispatcher drops live events past `queueSize` instead of holding them. While `output` is full, every write shares one wait for room, so a long session adds no listener to the stream. `input` goes on being read meanwhile, and the connection's limit of 128 unanswered commands bounds what a client that sends without reading costs.
- **Bad lines.** The transport answers a line it can't read itself, outside the connection's queue. An answer the output takes at once costs nothing, so a client that reads can send any number of bad lines. Once 128 answers wait on a full output, the client is sending without reading, and the transport stops. A malformed response, one that carries `result` or `error`, is only logged, because JSON-RPC never answers a response; the server's request it meant to answer still waits for a good one.
- **A message JSON can't carry.** When `encode()` refuses a message the server built, such as a tool call whose input holds a `bigint`, the transport logs it. A response goes out as `InternalError`. A server request is answered back into the connection with `InternalError`, as if the client had failed it, so a tool call ends with an error result instead of waiting. A notification is dropped.
- **Shutdown.** When `input` ends, the transport waits until every command it read has its response queued and every line is written, then closes the connection and resolves. An `input` that fails is logged and handled as an end. Four events stop the transport at once: `output` fails, `output` closes, the dispatcher closes the connection, or `signal` aborts. It then closes the connection, logs why and resolves. The dispatcher closes a connection whose client leaves 128 refusals unread, and `connect()`'s `onClose` option reports that. A client that closes its input and never reads ends the wait after `writeTimeoutMs`, and a host that wants an earlier stop aborts `signal`. A transport that can't start, because the dispatcher is closed or a Web stream is already locked, rejects and leaves both streams as it found them.
- **The streams stay the host's.** The transport never ends, closes, destroys or cancels either stream. When it resolves, it has removed every listener it added, paused a Node `input` and released a Web stream's lock, so the host can go on using both and decides when its process exits.
- **What the transport does not check.** The transport checks each message's envelope with `decode()`. Before a handler runs, the dispatcher checks a command's params against the protocol schema. A command with malformed params gets `InvalidParams`, which names the method, the path of the failed field and the failed keyword, and never a value or a field name the client chose. A command with no `params` is checked as if it carried `{}`. The check covers `params` only, and `decode()` still checks the rest of the envelope.
- **A client that stops reading.** Once the input has ended, the transport waits for the output to take what is queued. The output must take each queued line within `writeTimeoutMs` (30,000 ms by default, `Infinity` to turn the check off), or the transport logs why and closes the connection. Each line the output takes restarts the wait, so a client that keeps reading is not cut off. A client that takes one very large line more slowly than the limit is cut off, so a host that serves such lines raises the limit. A value that is not a whole number from 1 to 2,147,483,647, or `Infinity`, rejects with `invalid_transport_options` before the transport connects.

One test runs the server in a child process spawned with `spawnEnv([])`. Another drives the transport in process over streams it holds, for the stops, the bounds and the streams left behind. The child-process test checks that a client completes a turn, that stdout holds only protocol lines and that the end of stdin still gets every answer. It checks that a client that stops reading leaves at most 256 KiB waiting while 25,000 events stream. It also sets a variable in the parent and checks that the child's environment holds only `PATH`, `HOME`, `TMPDIR` and `LANG`.

### `webSocketTransport()` serves one client on one WebSocket

`webSocketTransport(dispatcher, socket, { maxMessageBytes, maxBufferedBytes, writeTimeoutMs, signal, log, identity })` connects one client to the dispatcher and resolves when that client is done. `socket` is any already-open object with the standard `WebSocket` methods. The global `WebSocket` of Node and browsers fits, and the transport needs no library and imports no Node module. One text frame holds one JSON-RPC message, with no trailing newline. The transport authenticates nobody. A host that exposes the socket must check the caller's identity and origin before it hands the socket over. It then passes the user it checked as `identity`, and the dispatcher checks the connection against that user, as for stdio. Without `identity`, whoever holds the socket acts as the dispatcher's user, and the dispatcher passes `Resolution.by` on as the client sent it.

- **Bad frames.** A frame that is binary, empty, over `maxMessageBytes` (8 MiB, not counting one trailing newline), holds more than one line, even with blank lines around one message, or is a batch gets `ErrorCodes.InvalidRequest`. A frame that isn't JSON, or holds an unpaired surrogate, gets `ErrorCodes.ParseError`. Both error codes answer with a `null` id, as does a bad envelope whose id can't be read. A bad envelope with a readable id gets that id. A malformed response is only logged. A binary frame's size is read from its byte length without reading its data. After a frame over the bound, binary or text, the transport closes the socket with 1009.
- **Backpressure.** A socket reports no event when its send buffer empties, so while `bufferedAmount` is over `maxBufferedBytes` (1 MiB) the transport checks it every 25 ms and waits to send. The buffer can pass the bound by one frame. The transport closes the socket with 1008 and logs why when the buffer does not shrink for `writeTimeoutMs` (30,000 ms by default, `Infinity` to turn the check off) or when the client leaves 128 error answers or refusals unread. A socket whose `send` throws is closed with 1011, and the log gives the error's name and never its message. The global `WebSocket` refuses to close with 1008, 1009 or 1011, so when closing with one of them throws, the transport closes again with 4008, 4009 or 4011 and the same reason.
- **Shutdown.** A close from the peer ends the transport without a close of its own, and an error ends it too, closing the socket with 1011 if the socket is still open. Besides the 1008, 1009 and 1011 closes above, the transport closes the socket only when `signal` aborts, with 1000. The peer's close reason is never logged.
- **Reconnect.** The transport serves one socket. When a client's socket drops, the host serves the new socket with a new call on the same dispatcher. The client sends `session/open` with the `fromSeq` after the last entry it saw, as in the `session/open` with `fromSeq` section above.

`test/server/websocket-transport.test.ts`, `websocket-reconnect.test.ts` and `websocket-framing.test.ts` run the transport over an in-memory socket pair.

## The log is the only state, so a turn rebuilds its context from it

`session.toContext(headId?)` rebuilds the SDK's `Context` from the entries between the root and `headId` (default HEAD): the messages in order and the system prompt of the latest `turn_start`, byte for byte. It groups `message_block` entries by `messageId`, closes a message at its `message_end`, and takes its usage from the `usage` entry that follows. A `usage` entry anywhere else belongs to a call whose message a turn-layer retry superseded, and builds no message. The result deep-equals the `context` of the run that wrote the log, a paused run included, and `continueRun()` finishes a run from it after a JSON round trip. A turn that leaves out `history` takes it from `toContext()`, so a new process goes on from the log alone.

A request that still waits for a person is in `context.pending`, and the input its call would run with is in `context.pendingInputs`, both read from the `approval_requested` entries.

There are two ways to look at a stored session again, and neither calls a model:

- **Playback** is `session.playback(headId?)`, which yields the entries on the path in order and reads the log and nothing else.
- **Re-run** is `rerunFrom(session, harness, entryId, options)`: it appends a `checkout` to `entryId` and starts a new turn there, on a new branch of the same log. The entries of the branch it left don't change. It refuses an entry that follows an open call, because that call never ran on the new branch.

To get byte-identical logs, set `TurnOptions.clock` and `newId` to a fixed clock and sequential ids. Two identical scripted sessions then write identical JSONL files.

### A crash leaves open calls, and the next turn settles them by what they could have done

An open call is a tool call whose result is not in the log. Before a turn writes anything, it settles the open calls a crash left:

- A message with blocks and no end is ended first, as `tool_calls` if it made calls and as `aborted` if not, so its calls count and the model is sent their results.
- A call to a tool that declares `effect: { kind: "write" }`, or to a tool the registry no longer has, gets an `unknown` write outcome with `retry: "reconcile_first"`, because the write may have taken effect. The model reads that it must check before it retries.
- A call to any other tool gets an error that says it was interrupted, which the model may retry.
- A turn with no `turn_end` gets one with stop reason `aborted`, unless a checkout moved HEAD there, since a turn left behind by a re-run was not interrupted.

A turn that ended `awaiting_approval`, `awaiting_handoff` or `clarification_requested` leaves its calls open on purpose, for the answer that resolves them (below). A later turn that passes no `history` refuses to start with `invalid_turn_options` while any call is open, because the gateway would answer it with a made-up "missing result" error and the waiting request would then have nothing to resume.

When a tool has a business key, a model that proposes the same write again reaches the same effect key, so the write goes out once. `effectScope(session, harness, toolCallId)` builds the scope that key takes: the harness's `tenant` (default `local`), the session id, the branch and the call id. The branch is the log's file plus its latest checkout.

Without a business key, the call id tells one write from the next. Some providers use an id again in a later message, so the harness passes every call id in the log to the SDK as `usedCallIds`, and [the SDK gives a repeat a new id](../sdk/README.md#a-tool-call-gets-a-new-id-when-its-own-is-already-used). Two limits remain:

- **If a write's outcome is unknown and the model asks for it again, it can go out twice.** The outcome is unknown after a crash, a timeout or another failure after the request was sent, or an abort in the middle of the write. The new call has a new id, so it counts as a new write. After a crash, or with the outcome that `guardedWrite()` builds itself when the write throws, the model reads that it must check first. Only a business key makes sure of it.
- **A helper's tools need the helper's own session.** Two helper agents with their own logs can use the same ids. If their tools build the scope with the parent's session, one helper's write can be taken for the other's. Pass the session that the call is logged in, or set a business key.

## Two cheap layers keep a long run small: a write cap that spills, and masking in steps

`createContextPolicy()` from `@buildanagent/harness/context` builds the first two of the five context layers, and `createHarness({ ..., context })` applies it to every turn. Neither layer edits a stored entry. The write cap stores the cut text, so the model reads what the log holds, and masking changes only the request view.

```ts
const context = createContextPolicy({ spill: fileSpillStore({ dir: ".sessions/spill" }) });
```

**Layer 1, the write cap.** A tool result whose text is over the cap is cut before the model reads it, and the full text goes to the `spill` store. The model reads the first part and a line that names the file, and the `tool_result` entry stores the same cut text with `spill: { path, bytes }`. If the store cannot write, the text is still cut, and the notice says the rest was not kept.

The cap counts the bytes the entry takes in the log: JSON escaping, the result's details and other blocks, and 1 KiB for the entry's own fields. A capped entry therefore always fits the stores' 64 KiB entry bound. The default `writeCapBytes` of 65,536 leaves the model a little under 64 KiB of plain text, and less of a text full of newlines or quotes. `fileSpillStore({ dir })` from `@buildanagent/harness/context/file` writes one file per capped result, and `memorySpillStore()` serves tests, with absolute paths under `/spill/`. `fileSpillStore().read()` reads only an absolute path inside the session's folder. A file is named by the run id, a count within the run and the call id, because a provider may reuse a call id. A policy with the layer on and no `spill` throws `invalid_context_options`.

**Layer 2, stepped masking.** Before each model call, every tool result before a cutoff shrinks to its first 500 characters and a pointer line. The line names the spill file, or the log entry when the result was never spilled. A cut never leaves half of a surrogate pair. The cutoff is `floor((messages − 8) / 8) × 8`, so it moves once every eight messages. Between moves the view's prefix stays byte-identical, which keeps a provider's prompt cache hitting.

Signed thinking limits where the cutoff may stand. A model that checks each signed block against the earlier request rejects a block that follows an edited message, and a model that thinks in a tool loop needs that loop's own blocks back. So while the tool loop in progress holds signed thinking, the cutoff is computed as though the transcript ended where the loop began, and nothing in the loop is masked. The view also drops the signed reasoning of messages before the loop that follow the first masked result, and keeps the signed reasoning before that result and the loop's own.

Turn a layer off with `layers: { write_cap: false }` or `layers: { mask: false }`; `mask` takes `{ keepChars, stepMessages }`. After each view is built, the policy reports how full it estimates the view to be: `TurnOptions.onContextFill` receives `{ tokens, budget, window }`, and the dispatcher sends `tokens` and `budget` as a `context_fill` event. With a previous response, the estimate is that response's input and output tokens plus the view's growth since, counted as characters over four. Before any response, it is characters over four for the whole view. The other three layers follow.

## A summary replaces an outgrown span between turns, and the log keeps every original

Layer 3 of the context policy runs at the start of a turn, before the turn's input is written. When the context is over the budget, the policy summarises everything before a verbatim tail and writes a `compaction` entry. The budget is `budgetTokens`, which defaults to the smaller of the model's window less 16,384 tokens and 200,000. The tail is the newest messages that add up to `summarize.tailTokens` (default 20,000). It moves back until it starts with an assistant message, so a call is never split from its result and the summary is never followed by a second user message.

The policy below sets four options. It keeps the newest 20,000 tokens verbatim, asks the summary to keep the open bugs, caps the summary call at $5 and logs each written entry:

```ts
const context = createContextPolicy({
  spill,
  summarize: { tailTokens: 20_000, focus: "open bugs", capUsd: 5 },
  hooks: { afterCompact: async (entry) => audit(entry) },
});
```

The summary call goes through `Model.complete()` with `cacheRetention: "none"`, on the turn's model or `summarize.model`. It reads the whole discarded span, with each tool result cut to `toolOutputChars` (default 2,000), and asks for the fixed sections of Pi's compaction prompt and its rule to keep exact paths, function names and error messages. The wording is versioned, and each entry records the version in `promptVersion` (`recall-v1`). The span begins with the earlier summary when there is one, so each summary updates the last. A `focus` hint is added to the request and recorded on the entry.

The call's cost goes in a `usage` entry with `source: "summary"`, written before the `compaction` entry that names it. When `summarize.capUsd` is set, the harness projects the call's cost with `projectCallCost()` before it runs. It skips the layer when the session's spend plus that projection would pass the cap, or when either figure is unknown. Spend counts the entries from the root to HEAD, so a branch left behind by a re-run is not counted. The cap guards the summary call only: it keeps no room for the turn's own next call. The request must also fit the summary model's window, less `summarize.maxOutputTokens`.

A failed summary never fails the turn, and `log` reports each failure. A skip before the call, for the cap or the window, writes nothing. A reply rejected after the call, such as one cut off at its output limit or empty, writes only its `usage` entry. A provider error or a throwing `beforeCompact` writes nothing. A throwing `afterCompact` is reported too, but the compaction stands because its entry is already written. An aborted turn still stops.

`hooks.beforeCompact` receives `{ span, tokens, focus? }` and may return `{ summary }`, which replaces the model's. No call is made, the cap is not checked, a zero-cost `usage` entry is written and the entry records `promptVersion: "hook"`. A missing or blank summary leaves the model to write it. `hooks.afterCompact` receives the written entry. `layers: { summarize: false }` turns the layer off.

No entry is edited or removed. `session.toContext()`, and every turn that rebuilds its context from the log, start from the latest compaction: its summary as a user message, then the kept tail, then everything written after it. The tail loses its signed reasoning blocks, because a block that follows the summarised span carries a signature the summary made stale; blocks written after the compaction stay. A re-run from an entry before the compaction rebuilds the original context from the file.

## Two more triggers compact inside a turn: at 90% of a small window, and after a provider overflow

Layer 3 runs between turns. Layers 4 and 5 run inside one: layer 4 when a model call would fill most of a small window, layer 5 when the provider has already refused a request as too large. Both use layer 3's summary call, template, hooks, cap and `log`, and each writes a `compaction` entry whose `layer` is `mid_turn` or `overflow_retry`.

**Layer 4, mid-turn.** The SDK's loop keeps the run's whole transcript, so a compaction in the middle of a run cannot shorten it. It changes the view that every later model call of the run reads. The first call whose context would pass `midTurnRatio` (default 0.9) of the model's window summarises the span before the verbatim tail and writes the entry. From then on the run reads the summary, the tail and what the run adds, and later turns rebuild the same view from the log. A turn compacts mid-turn at most once.

The layer is on by default only for windows under 128,000 tokens, where a single turn can fill the window. Set `layers: { mid_turn: true }` to turn it on for a larger one. The estimate is the last response's input and output tokens plus a character count of what the view added since. The compaction drops the signed reasoning of the kept tail's older messages from the view, because the summary made their signatures stale, and keeps the thinking the run wrote after it.

**Layer 5, overflow retry.** When a run ends because the provider said the request was too large (`error.kind` `overflow`), `runTurn()` asks the policy to compact once, whatever the context's size, and goes on from the rebuilt context with `continueRun()`. That call asks the model again, because the gateway leaves the failed response out of the request. `onRun` is called again with the retry's run. The dispatcher holds a steer or follow-up sent in between until that run exists, and still sends one `turn/settled`. The turn's result adds the two attempts' steps, usage and cost, and the retry gets what the first attempt left of `maxSteps`. `layers: { overflow_retry: false }` turns the layer off.

Three cases end the turn with the overflow error as its result (`stopReason: "error"`) and no further attempt:

- A second overflow, because only one retry is made.
- Nothing before the tail to summarise, such as one message too large for the window.
- A turn given its own `history`, which has neither layer, because the log does not describe its context.

Four limits and interactions follow from this design:

- The retry gets the turn's `budgetUsd` again, not what the first attempt left.
- The retry does not compact mid-turn again.
- The context policy's interceptors run before the harness's own `interceptors` and the permission gate. A mid-turn compaction therefore indexes the run's own transcript, a harness `transformContext` or `beforeModelCall` hook sees the masked and compacted view, and a harness `afterToolCall` hook sees the capped result.
- A steer or follow-up accepted while the retry's summary call runs is delivered only if the retry goes ahead. When the summary is skipped or the turn is aborted, the message is dropped.

## A turn that ends `done` runs the project's checks, and the diff flags are recorded, never fatal

A model's "done" is a claim, so a turn can check it in code. Pass `completion: { sandbox, env }` to `runTurn()`, where `sandbox` is the session's sandbox and `env` is the checks' whole environment, built with `spawnEnv()`. Before the model runs, the turn resolves the project's checks, reads the check config and takes a snapshot of the workspace. It does this for every turn, because whether a turn ends `done` is known only after the model has run, so expect up to 5,000 file reads before each turn. When the run ends `done`, the harness runs the checks it resolved at the start, takes a second snapshot, and writes one `completion_check` entry after `turn_end`. It also calls `onCompletionCheck` with that entry. The turn's stop reason is unchanged: a failed check or a flag is recorded for the CLI and the eval reports to show, and a turn that ends any other way runs no check. `lastEntryId` on the result is the new entry. A `done` turn from the dispatcher runs a check only when `createDispatcher()` is given `completion`, a function that takes a session's id and returns that session's `{ sandbox, env }` (or `undefined` for none).

**A turn resumed after an approval is never checked.** A resume through `createApprovals()` runs no completion check, because the start state is not kept across the pause. So in an agent that uses approvals, a turn that pauses for one and then ends `done` writes no `completion_check` entry, and its "done" goes unchecked.

**The checks are fixed before the model runs.** A turn can't change which commands run by editing `.agents/harness.json`, because they were resolved before it began. A package runner reads a script's body when it runs it, though, and `make` reads the `Makefile`, so a turn that rewrites the `test` script to `true` would still change what `npm run test` does. The harness therefore compares the check config at the end with the start and adds one flag for each part the turn changed:

- `check config changed: .agents/harness.json` for any edit to that file.
- `check config changed: package.json script <name>` for a changed body of `typecheck`, `test` or `check`, or of any script a check runs through `npm`, `pnpm`, `yarn` or `bun` (such as `npm run e2e`). It also fires for the `pre` and `post` hook of any of these, because npm and yarn run the hooks too.
- `check config changed: Makefile test target` when the `test` rule's target line or recipe changed.

A script no check runs is not tracked, and the Makefile comparison covers the `test` rule only, not the rules it depends on.

**A check that can't do its work is recorded, never thrown.** When the checks can't be resolved before the turn (a `.agents/harness.json` that is not valid JSON, say), the turn still runs, and its entry has no checks, `passed: false` and a flag `completion check failed: <message>`. A start snapshot that throws is recorded the same way, and the checks still run. A check that throws, such as one run in a disposed sandbox, gives an entry with no checks, `passed: false` and the same kind of flag. `runTurn()` never throws for a `done` turn because of its completion check, and that includes the append of the entry. When the store refuses it (a lost lock, a conflict), the result comes back without that entry, `lastEntryId` stays the turn's own last entry and `onCompletionCheck` is not called. To hear of it, pass `onLogError(error, { sessionId, entry })` to `createHarness()`, with `entry` as `"completion_check"`. It also works for turns that the dispatcher runs. Without that function, nobody hears of the lost entry. Expect further values of `entry` in later versions.

**Configure the checks in `.agents/harness.json`.** `completionChecks` is a list, and each item is a command string, split on spaces, or a list of an executable and its arguments. Neither goes through a shell, so write `["sh", "-c", "make lint && make test"]` for one that needs it. A configured list replaces discovery, and an empty list runs nothing:

```json
{ "completionChecks": ["pnpm run typecheck", "pnpm run test", ["make", "e2e"]] }
```

Without the key, the harness runs the `package.json` scripts `typecheck`, `test` and `check`, in that order, when they exist, with `pnpm` or `yarn` when the project has that lockfile and `npm` otherwise. When no script matches, it runs `make test` if the `Makefile` has a `test` target, alone or in a list such as `all test:`; a variable named `test` does not count. `resolveChecks()` shows what a sandbox would run. A file that is not JSON, or a `completionChecks` that is not a list of commands, makes `resolveChecks()` throw `HarnessError` with code `invalid_completion_config`; in a turn, that becomes the failed entry described above.

**What the entry holds.** Every check runs, even after one fails, with `timeoutMs` (default 10 minutes) each. `checks` lists each command with its exit code: 124 for a timeout, 126 when the sandbox's policy refused it, and 130 when the turn's signal aborted it. The check running at the abort and each one after it gets 130 and a flag. A check the signal aborted counts as aborted even when the sandbox returned a result for it, such as exit 143. Once the signal has aborted, no further check is started and no diff is taken. `passed` is true when every exit code is 0, so it is also true for a project with no checks, where `checks` is empty. `flagged` holds, in order, any `completion check failed` flags, the refusals and aborts, the `check config changed` flags, and one sentence for each diff pattern:

- an added skip marker: `.skip(`, `xit(` or `@pytest.mark.skip`
- an added placeholder: `TODO` or `FIXME` in capitals (`todo` is not flagged), or "not implemented" in any case
- a new file whose name has `mock`, `stub` or `fake` in it
- a deleted test file
- a test file with fewer assertion lines (`expect(`, `assert(`, `assert.x(`, `assertEqual(` and Python `assert` statements) than before

A test file is a code file (such as `.ts`, `.js`, `.py`, `.go`, `.rs`, `.java` or `.rb`) in a `test`, `tests` or `__tests__` folder, or a file named `*.test.*`, `*.spec.*`, `*_test.*` or `test_*.py` anywhere. A fixture or snapshot in a test folder, such as `test/fixtures/sample.json`, is not one, so deleting it raises no flag. A line counts as added when the file has more copies of it than before, so moving a line flags nothing. These patterns have honest causes, which is why they never stop a run: expect false positives, and read a flag as a prompt to look.

**The diff needs a way to snapshot the workspace.** The default, `gitSnapshotter`, lists `git ls-files --cached --others --exclude-standard` in the sandbox and reads each file up to 256 KiB as UTF-8 text, at most 5,000 files. The second snapshot reads the first one's paths again and adds the new ones. The diff ignores a file left out for its size, its encoding or the cap, and one it could not read for any reason but its absence (a policy refusal, a sandbox error). None is reported as deleted. The listing and each read stop after 60 seconds (`SNAPSHOT_TIMEOUT_MS`), and a read that times out is skipped. In a workspace that is no repository, or when the listing times out, it returns nothing, and the entry then has checks and no diff flags. Pass `snapshotter` in `completion` to diff another way.

## The log projects to OpenTelemetry spans with content off, and a meter warns at 80% of the session cap

Telemetry is a projection of the log, so it never becomes a second record: `projectSpans()` from `@buildanagent/harness/telemetry` turns a session's entries into spans, and the same entries give the same spans in any process, on any day. A change to what you export needs no change to what you store, and a session recorded before you added a backend can still be traced.

```ts
import { context, type Span, trace } from "@opentelemetry/api";
await projectSpans(loggedEntries, {
  tracer: trace.getTracer("my-agent"),
  childContext: (parent) => trace.setSpan(context.active(), parent as Span),
});
```

The harness imports nothing from OpenTelemetry, so you pass `childContext` to build each child's context.

**The tree has four levels.** `invoke_agent` covers the session. Under it, a `turn` span covers each run or resume, with the run id, the mode (`run` or `continue`), the stop reason and the step count. Under a turn, a `chat` span covers each model call, from the entry before the answer's first block to its `message_end`, and an `execute_tool` span covers each tool call, from the `message_end` that asked for it to its `tool_result`.

A call that waited for a person has an `approval_wait` span beneath it, from the `approval_requested` entry to the `approval_resolved` entry. It holds the request id and how the wait ended: `allow`, `deny`, `answer` for a question, or a handoff's `finished` or `cancelled`. A tool span is a sibling of the model call that asked for it, as in the SDK's live observer. A call that waited ends in the turn that resumed it, so its span can outlive the turn that started it.

**Special calls and damaged logs get their own spans.** A summary or judge call writes a `chat` span with `buildanagent.usage.source` set to `summary` or `judge`. A host's code call (a `code_call` entry) writes an `execute_tool` span with `buildanagent.tool.code_call` set to `true`. The spans carry the entries' own timestamps, so a duration is what the log recorded. Only an entry right after a message's end prices that message's call; any other model-call `usage` entry belongs to a superseded call and gets its own `chat` span. A span whose closing entry is missing closes at the log's last timestamp and carries `buildanagent.span.unfinished`. Three cases leave a span unfinished: a call still waiting when the log ends, a turn that no `turn_end` closed, and a model call that streamed blocks and never reached its `message_end`, as after a crash.

**The attribute names come from the SDK, and ours sit in their own namespace.** The conventions' names and the pinned commit (`d28355d`, as of November 2026) come from `@buildanagent/sdk/otel`, which the live observer shares, so a rename upstream is one change. `gen_ai.usage.input_tokens` counts every input token, cached ones included, and the cache split uses the conventions' own `gen_ai.usage.cache_read.input_tokens` and `gen_ai.usage.cache_write.input_tokens`, which the SDK's live observer writes too. No convention names cost, so `buildanagent.cost.usd` holds the price of a call, and the sum on a turn and on the session's root span, with `buildanagent.cost.basis` of `provider`, `catalog` or `unknown`. A price that is unknown has the basis `unknown` and no `buildanagent.cost.usd`, and so does every sum that includes it. A usage the provider did not report writes no token counts. The root span also carries `buildanagent.semconv.genai.commit`; a tracer provider's resource is yours, so stamp the same value there if you want it on every span. `BUILDANAGENT_ATTRIBUTES` lists our names.

**Content is off until you ask for it.** With the defaults, no span holds a prompt, a message, a tool argument or a tool result. `content: "attributes"` writes the system prompt, the messages of each call and each tool's result as the conventions' content attributes. A call's messages are what the model was sent, rebuilt from the log the way a resume rebuilds them. After a compaction they are the summary and the messages it kept, and a host code call's result is never among them. `content: "refs"` writes `buildanagent.content.ref` instead, the ids of the entries that hold the content: the turn's system prompt, the compaction that applies, the entry each input message starts at and the answer's own entries. A backend that can fetch entries from the session store holds no text this way. Tool arguments have their own switch, `toolArguments`, which is off by default and independent of `content`, because arguments carry what a user asked for: a path, a query, a customer id. With `content: "attributes"` and `toolArguments: false`, the messages show each tool call's name and leave its arguments out.

**`hashAttributes` keeps a value out of the export and keeps spans groupable.** Name the attributes in `hashAttributes: { key, names }`, and each named attribute carries the HMAC-SHA-256 of its value under `key`, as lower-case hex, instead of the value. Two spans with the same value get the same hash, so a backend can still group by user or tool. A string is hashed as it is, a number or boolean as its text and a list as its JSON. A span's name leaves out a hashed tool name or request model, which it would otherwise repeat. At content level `attributes` the messages repeat a tool's name, call id, arguments and result in plain text. `projectSpans()` therefore throws a `HarnessError` with code `invalid_telemetry_options` when `hashAttributes` names any content attribute, or the tool's name or call id, at that level. Use `refs` or `none`. The key never leaves your process; if you lose it, hashes made with it can no longer be matched against new ones.

**A meter folds the `usage` entries and warns once.** `createBudgetMeter({ capUsd, warnAt, onWarning })` adds each call's cost with `record` or `observe`, and calls `onWarning` once, with the `budget_warning` event the harness sends clients, when the spend first reaches `warnAt` of the cap (80% by default).

```ts
const meter = createBudgetMeter({ capUsd: 5, onWarning: ({ spentUsd, capUsd }) => console.log(spentUsd, capUsd) });
```

The `remainingUsd` method returns the cap less the spend, never below zero, to pass as a turn's `budgetUsd`. A call whose price is unknown makes the spend unknown for good: the meter never warns again, and `remainingUsd` throws a `HarnessError` with code `budget_unknown`, because a turn with a limit it cannot measure against has no limit. `budgetMeterFromEntries(entries, options)` rebuilds the meter from a branch after a restart. It stays quiet about spend the log already holds, since a client that heard the warning once need not hear it again, and warns once if later calls reach the threshold. The meter reports and the caller enforces: nothing here stops a turn, and the SDK's per-call check against `budgetUsd` does that.

## An extension adds hooks and tools in the harness's own process, and project trust only gates loading

An `Extension` from `@buildanagent/harness/extensions` is a name, a version, and any of `interceptors`, `observers` and `tools`. It runs in the harness's process with the harness's permissions, so loading one is a trust decision and nothing more: **trust is not a sandbox.** The permission pipeline still decides every call an extension's tool makes, and an extension's own hooks can do anything the process can.

This audit extension asks a person before every shell command and hands every event to a log. The harness runs it before another extension, `other`, and records both:

```ts
/** A harness that runs the audit extension first, then `other`, with both extensions' tools in `registry`. */
export async function auditedHarness(
  registry: ToolRegistry,
  model: Model,
  log: (e: AgentEvent) => void,
  other: Extension,
) {
  const audit: Extension = {
    name: "audit",
    version: "1.0.0",
    interceptors: { beforeToolCall: (event) => (event.tool === "bash" ? { decision: "ask" } : { decision: "allow" }) },
    observers: [(event) => log(event)],
  };
  const { interceptors, observers } = composeExtensions([audit, other]);
  registerExtensionTools(registry, [audit, other]);
  const extensionRecords = await recordsOf([audit, other]);
  return createHarness({ registry, model, system: SYSTEM, interceptors, observers, extensionRecords });
}
```

`composeExtensions()` joins the hooks in the order given, by the SDK's rules. `transformContext`, `beforeModelCall` and `afterToolCall` chain in registration order. `beforeToolCall` is a gate: the first deny wins and any ask asks. `afterModelCall` passes the message on, so the last override stands. `shouldStop` lets any stop win. Observers run in order and change nothing. A hook that throws fails the moment it belongs to, so a gate that fails closed fails the whole gate closed. `composeExtensions()` and `registerExtensionTools()` refuse two extensions with one name, or one with no name or version, with `invalid_extension`. `registerExtensionTools()` registers each extension's tools with source `extension`; an `override: true` tool replaces a built-in of the same name and nothing else. A turn writes an `extension_loaded` entry for each of `extensionRecords` whose name and hash the session's log does not hold yet.

A project can supply its own extensions, and trust decides whether they load. `@buildanagent/harness/extensions/node` loads them from `.agents/extensions/<folder>/`, each with an `index.mjs` or `index.js` whose default export is an `Extension`, or a function returning one. When a project has extensions, `loadProjectExtensions(root, { trust, headless })` loads none of them and returns a notice saying why if the run is headless or the project is not in the `TrustStore`. A headless run loads a trusted project's extensions only with `loadInHeadless: true`. `fileTrustStore(path)` keeps trusted folders in a 0600 JSON file. The loaders ask a store only about a project's real path, never the spelling the host wrote, because a link can be pointed at another folder after it was trusted. Trusting `/work/current` must not trust the clone it points at tomorrow. Two stores in memory serve tests and hosts that decide trust themselves. `memoryTrustStore()`, from the portable `@buildanagent/harness/extensions`, touches no file system and compares paths as written, so give it real paths. `realPathTrustStore()`, from `@buildanagent/harness/extensions/node`, resolves each folder to its real path when the store is built or when its `trust` method adds it. A host that trusts `/tmp/proj`, where `/tmp` is a link to `/private/tmp` as on macOS, therefore gets that project trusted, and a link pointed elsewhere later takes no trust with it. The result of a load holds the `extensions`, the `records` for `extensionRecords` and the `notices`.

Pins keep a trusted project from changing under you. `pinProjectExtensions(root)` writes `.agents/extensions.lock.json`, one SHA-256 per extension folder. The hash covers every file in the folder, in sorted order, each by its path and its own digest. Once a lock file exists, the loader refuses a folder whose hash differs, or that the file does not list, or that the file lists and the project no longer holds, with `extension_hash_mismatch`, and none of the project's extensions load. With no lock file they load and a notice says they are unpinned.

The loader hashes and checks every folder before it imports any, so a refusal runs none of the project's code. Node caches modules for the life of a process, so a folder that changed after the process imported it is refused until the process restarts. An extension folder may not hold a symlink.

Two limits remain. The pin covers the files inside each folder and nothing an extension imports from outside it, such as a relative path that leaves the folder or a package from the project's `node_modules`. And the lock file sits inside the project it pins, so anyone who can edit the project can pin their own changes: the pin catches a change nobody meant, not an attacker who holds the project. Pin a project only after you have read its extensions.

## MCP servers connect side by side, each in its own era, and their tools wait behind tool search

`@buildanagent/harness/mcp` is the MCP client, built on `@modelcontextprotocol/client` 2.4.0 and kept behind its own `McpConnection` interface, so the registry never sees the library. `createMcpManager({ servers, registry })` checks every server's config, and that the registry has `register()`, `registerAll()` and `list()`, when you create it, and starts nothing until `connect()`. That call connects each server on its own, so one slow or broken server never holds back the rest. It resolves with one status per server: `connected` with the server's era and its tools' canonical names, or `failed` with the error. This example connects one server over stdio:

```ts
export async function connectDocs(registry: ToolRegistry, command: string, args: string[], token: string) {
  const manager = createMcpManager({
    registry,
    servers: [
      {
        name: "docs",
        transport: { kind: "stdio", command, args, env: ["DOCS_REGION"], setEnv: { DOCS_TOKEN: token } },
        requestTimeoutMs: 30_000,
      },
    ],
  });
  const [status] = await manager.connect();
  if (status?.status === "failed") throw status.error;
  return { manager, era: status?.era, tools: status?.tools ?? [] };
}
```

A stdio server gets `spawnEnv()`'s environment and nothing else from the parent: `PATH`, a fresh temp `HOME`, `TMPDIR` and `LANG`, plus the parent variables that `env` names and the values that `setEnv` sets. The harness spawns the child itself, because the library's own stdio transport adds the parent's `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM` and `USER` to the environment it is given. `env` follows `spawnEnv()`'s rules, so a name such as `GITHUB_TOKEN` is refused there, and the token goes in `setEnv` with a value the host read from its own secret store. A clean environment is not a sandbox: a stdio server runs on the host as the harness's own user, outside any sandbox, so it can read whatever that user can, `~/.ssh` included. Connect only servers you would run yourself. A server named in `transport: { kind: "in_process", channel }` runs in the harness's process instead, over a channel such as the `InMemoryTransport` of `@modelcontextprotocol/server`, and needs no Node.

**Each server negotiates its own era.** The client sends `server/discover` first, and a server that answers it connects in the 2026-07-28 era. A server that refuses the probe, or stays silent past `probeTimeoutMs`, gets `initialize` and connects as `legacy`. The probe waits 5,000 ms by default, or half of `connectTimeoutMs` when that is shorter, and a `probeTimeoutMs` as long as `connectTimeoutMs` is refused, so a silent server always has time to fall back. A stdio server that exits cleanly after the probe, as servers on some older SDKs do, is started once more and spoken to as legacy from the start. A server that crashes starts once, and the whole connect, a restart included, takes at most `connectTimeoutMs`. `connection.era` and `connection.protocolVersion` record the outcome, so a 2026-07-28 server and a legacy one sit side by side in one harness.

**The tools are registered all or none.** A server's tools take the source `mcp:<name>`, so the registry names them `mcp__<name>__<tool>` and defers them until tool search names them; `exposure` in the config changes that. A server name is 1 to 32 characters from `A-Z`, `a-z`, `0-9` and `-`, and two servers can't share one in any letter case, so no server can take another's prefix or a built-in's name. The manager registers the list through the registry's `registerAll()`, which removes what it added when any tool is refused. A clash with a tool already registered, even one another manager added a moment before, therefore leaves none of the server's tools behind. It refuses a whole list, registers none of it and closes the server, with an `McpError` of code `mcp_tool_list_refused`, when the list breaks a rule:

- it holds more than `maxTools` tools (default 256), or its pages run past eight;
- a name is over 128 characters or holds a control character;
- an input schema is not an object schema, or is over 64 KiB;
- two names match once normalised to NFKC and lower case, such as `Search` and `search`.

The harness reads the list one page at a time and stops at the page that passes `maxTools`, so a server can make it hold at most one page beyond the limit. A description over 4,096 characters is cut, never inside a character, and the registry hashes a name that needs cleaning.

**A server's schema runs no regular expression.** The SDK checks a call's input against the tool's schema before the permission gate decides the call, and it runs a schema's patterns on a backtracking engine. A pattern such as `^(a+)+$` could therefore freeze the harness with one crafted input. The harness therefore removes `pattern`, `patternProperties` and `format` from every server's input schema, at any depth, before the tool is defined, and refuses a schema nested deeper than 64 levels. The model reads the schema without them, and the server still checks its own input. The registry builds each tool's definition again for every turn, so a schema is compiled once per turn.

**The server's hints change nothing.** Every MCP tool is registered as not first-party and as a write, whatever its `readOnlyHint` says, so the loop never runs its calls together or runs one again after a crash because of a server's claim. `listTools()` keeps the hints for display only. The tools run through the turn's own tool pipeline, so the permission pipeline decides every call before it is sent, and a denied call never reaches the server. The write cap applies to every result, as to any tool.

**A server's output and descriptions are untrusted.** Each result's entry is stored with `trust: "untrusted"`. That mark is a record only: nothing in a request tells the model which results are untrusted yet, and a later change will add that. Tool search never quotes an MCP tool's description in its own result, which the log stores as trusted; it names the tool, and the description reaches the model with the tool's definition. It scores an MCP tool on its name, counts its description as one word at most, and gives one server at most half the slots, so a description stuffed with keywords can't crowd out the other tools.

**The client gives a server nothing to ask for and nothing to run.** The harness reads a result's content and never its structured content, so it gives the client a validator that compiles no output schema. The client declares no capabilities: a legacy server's sampling, roots and elicitation requests get error -32601, and a 2026-07-28 client drops a server's requests unanswered. No resource link or embedded resource URI is ever fetched.

**Every failure is bounded.** A call fails with an `McpError` of code `mcp_call_failed`, whose `failure` says why:

- `closed`: the server exited or crashed, or the connection closed.
- `timeout`: no answer came within `requestTimeoutMs` (default 60,000 ms).
- `aborted`: the turn's signal fired.
- `input_required`: the server asked for input from the user, which this harness does not supply yet.
- `server_error`: the server answered with an error, and its message is cut to 500 characters.
- `disabled`: the tool is new, changed or removed since it was pinned, and the call never reached the server.

A server that fails to start, or to finish its handshake within `connectTimeoutMs` (default 30,000 ms), fails to connect with `mcp_connect_failed`. A stdio server's line over `maxLineBytes` (default 8 MiB) closes the connection, and a line that is not a JSON object is dropped and logged. Only the newest `maxStderrBytes` (default 64 KiB) of its standard error are kept, for `connection.stderr()`, and they never reach the model.

**Closing ends the server's process group.** `manager.close()` first aborts every handshake still running, so a server that hangs can't hold up the others. It then ends each server's input, waits `closeGraceMs` (default 2,000 ms), sends `SIGTERM`, waits again and then kills the group, so a server that ignores the close, and whatever it started inside its group, still ends. A descendant that leaves the group, by `setsid` or a detached spawn, survives, and on Windows, which has no process groups here, only the server itself is killed. The temp `HOME` is removed, and a tool of a closed server fails when called.

**A signal ends the servers only if the host opts in.** If the harness's process exits without closing, an exit handler kills every group still running. A signal whose default action ends the process emits no exit event, though, and a server's group never gets the terminal's `SIGINT`. The harness adds no signal listener by default, because a listener changes what a signal does to the host. A server that exits when its input ends, as most do, still goes with the host; one that ignores its closed input outlives a signalled host. A host whose process those signals end calls `killMcpServersOnSignal()` once. On the first `SIGINT`, `SIGTERM` or `SIGHUP`, the harness kills every group, removes its listeners and raises the signal again. The process ends as it would have, and a library such as `signal-exit`, which re-raises only when it is alone, still sees itself alone. A host that handles `SIGINT` to cancel a turn should not opt in, since the first `SIGINT` would end its servers; such a host calls `manager.close()` when it stops. A `SIGKILL` gives the harness no chance to clean up.

**One switch turns MCP off.** With `createMcpManager({ ..., mcp: false })`, `connect()` resolves with an empty list, starts no server and registers nothing.

**A session records which servers ran.** `manager.records()` gives one `extension_loaded` record of tier `mcp` per connected server, in config order; pass them in `extensionRecords` to `createHarness()`, and a turn writes an entry for each record its session's log does not hold yet. A record holds the server's name, the transport kind, the era, and two hashes. One covers the command and its args, for a stdio server, or the URL, for a remote one. The other covers the tools as registered, each tool's name, description and input schema, sorted by name. It never holds an argument or an environment value, because either can carry a token, and a server that failed to connect has no record. The command hash is not salted, so anyone who reads the log can check a guess at an argument, such as a short PIN or a token of a known format, by hashing it. Put every secret in `setEnv`, never in `args`. Every hash is `sha256:` and the SHA-256 of canonical JSON, so an unchanged server records the same hashes on every connect.

Two limits remain. A server's request for user input fails the call. A server-supplied prompt is untrusted text a person would read as the harness's own, and the owner chose on 2026-11-22 to fail such calls until the connectors work gives a pause a safe form. And the manager takes configs only from host code; a project's own `.mcp.json`, which needs project trust, loads through `loadProjectMcpServers()` (the next section).

## A remote server is reached over HTTPS to a public address, and every byte it sends is bounded

A server with `transport: { kind: "http", url }` speaks MCP's streamable HTTP transport, and the era is negotiated as for any other server. `kind: "sse"` is the HTTP+SSE transport of the 2024-11-05 revision, which MCP has deprecated since 2025-03-26; it is for legacy servers only, so the harness connects in the legacy era with no probe. A remote server is untrusted code on another machine, and the harness reaches it with its own network identity, so the URL, every address the URL's name resolves to and every byte that comes back are checked. The client library supplies both transports, and the harness's own guarded fetch sends every request they make. This example, `examples/mcp-remote.ts`, reaches a server through the egress proxy with a token the host read from its secret store, and puts the manager at the turn boundary:

```ts
export function trackerHarness(registry: ToolRegistry, model: Model, proxy: McpEgressFetch, token: string) {
  const manager = createMcpManager({
    registry,
    servers: [
      {
        name: "tracker",
        transport: {
          kind: "http",
          url: "https://mcp.tracker.example/mcp",
          headers: { Authorization: `Bearer ${token}` },
          proxy,
        },
        exposure: "direct",
      },
    ],
    pins: memoryMcpPinStore(),
  });
  manager.start();
  const pipeline = createPermissionPipeline(
    { mode: "default", hooks: [manager.permissionHook()], interactive: true, policyVersion: "v1" },
    registry,
  );
  const harness = createHarness({ registry, model, system: "You track issues.", pipeline, turnBoundaries: [manager] });
  return { manager, harness };
}
```

**The URL and the headers come from host code alone.** The URL must be `https:`, and the harness refuses one with a user name or password, a fragment, a control character, or a query parameter whose name looks like a credential, such as `token` or `api_key`. A credential goes in `headers`, which nothing reads from the environment. A header the transport sets itself, such as Host, Content-Type, Accept-Encoding or Mcp-Session-Id, is refused, and so is a value with a line break. A refusal names the rule and never quotes the value. No log line, error message or `extension_loaded` record holds a header value or the URL: errors and log lines have both replaced with `[redacted]`, and the record holds a hash of the URL. A `401` fails the connect or the call with an `McpError` that says so; the harness runs no OAuth flow and fetches no metadata the server points at.

**Every address is checked, and the request connects to the one that was checked.** Without a proxy, on Node, each request resolves the URL's name once. It refuses the request when any answer is loopback, private, carrier-grade NAT, link-local (with the cloud metadata address `169.254.169.254`), unspecified, multicast or reserved, or an IPv6 form that wraps one. Otherwise it connects to the first answer. Once the socket connects, the harness checks the address it reached once more, so a name whose answer changes between two lookups can't steer a request to the host's own network. `allowAddresses` names the ranges one server may reach anyway, such as `10.20.0.0/16`; it never allows loopback. A `/0` range is refused, and so is any IPv6 range that holds the base of a form that wraps IPv4: mapped, compatible, translated, NAT64 or 6to4. `::ffff:0:0/96` is all of IPv4, and `::ffff:10.0.0.0/8` is really `::/8`, so both are refused; write the IPv4 range itself. A range in brackets, such as `[10.0.0.0]/8`, is refused too, since brackets belong to a URL. `unsafeAllowLoopback` lets a test reach a server on `127.0.0.1`, over plain `http:` when every answer is loopback, and nothing else does. `resolve` replaces the system resolver, and every address it returns is checked the same way. With `proxy`, every request goes through the egress proxy's `fetch()`, so its allowlist, its own address checks and its log apply, and the URL must be `https:`. On any other runtime, Cloudflare's workerd included, the platform's `fetch` carries the request. workerd has `node:https` under `nodejs_compat` but refuses the custom lookup the pinned connection needs, so the harness tells it apart by its user agent. There the harness checks a literal address, counts `localhost` and names under `.localhost`, with or without a trailing dot, as loopback, and can't resolve any other name, so the platform decides where it goes.

**TLS is never weakened.** Certificates are always verified, against the system's authorities or the server's own `ca`, over TLS 1.2 or later, and an `https:` URL never falls back to plain HTTP. The harness asks for no compression and refuses a compressed answer on Node, so a decompression bomb is never decoded; through a platform `fetch`, which decodes on its own, the byte caps count decoded bytes.

**No redirect is followed.** The client library would follow a redirect within the server's origin. The harness answers every `3xx` with an error instead, and answers a `304`, which no MCP request asks for, with an error that says so. It never sends a request that leaves the configured origin, such as one to an SSE `endpoint` event on another host.

**Every response is bounded.** A JSON body, one server-sent event and one line may each hold at most `maxMessageBytes` (default 8 MiB), and one stream at most `maxStreamBytes` (default 64 MiB). A response must start within `headersTimeoutMs` (default 30,000 ms), and a stream is cut when it sends nothing for `streamIdleMs` (default 120,000 ms) or stays open past `maxStreamMs` (default an hour). At most `maxStreams` responses (default 8) may be open on one connection; a request past that fails at once. A body, event or line past its size, or any bound on the answer to one request, closes the connection and fails what was waiting on it, with the bound in the error. A streamable HTTP GET stream or a `subscriptions/listen` stream that goes quiet, stays open an hour or passes `maxStreamBytes` is cut and opened again at once, and such a cut never counts against the reopen limits below. A legacy SSE server's event stream is the one channel its answers come on and can't be opened again, so it has only the event and line bounds: a quiet SSE server needs no keepalives. A body on that GET that is not an event stream, such as an error page, is bounded like any answer. The server's session id must be 1 to 256 visible ASCII characters, and the harness sends it back and trusts nothing else about it.

**The server can't set the reconnect delay.** The harness removes every `retry:` field from an event stream, and every `id:` field the client could not send back as `Last-Event-ID`, before the library reads the stream. A streamable HTTP stream that drops, or whose reopen fails, is opened again after one second, doubling to thirty. After ten such reopens within ten minutes the connection closes, so a legacy server never keeps a connection with no stream for its change notices. A legacy SSE stream is opened once: when it ends, the connection closes, and nothing reconnects it.

## Servers connect in the background, and the first turn waits only for `direct` servers

`manager.start()` connects every server in the background and returns at once. Pass the manager to `createHarness({ turnBoundaries: [manager] })`. Each turn then calls `manager.beginTurn()` before it builds the turn's tools. The first turn waits up to `directWaitMs` (default 10,000 ms) for the servers whose `exposure` is `direct`, and for no other. A deferred server that takes thirty seconds to answer never delays the first model call, and a `direct` server that answers within the wait is in the first request's tools. A server that connects later is registered at the next turn's start, never inside a turn, and a `direct` one is registered as `deferred`, so the tools a request sends never change because a server was slow. A server that fails is tried once and reported once, in its status and through `log`. `manager.statuses()` reports each server, `connecting` until its tools are registered. `manager.close()` aborts the connects still running and every open stream, and clears its timers. `connect()` still connects everything and waits, for a host that wants every server before its first turn.

## A tool runs only while its definition matches its pin, and a change waits for the next turn

The manager pins each tool's definition: `sha256:` and the SHA-256 of the canonical JSON of its `name`, `description` and `inputSchema`. The annotations are left out, because they change nothing the harness does. With `pins`, a store of approved definitions, a tool that has no pin, or whose definition hashes differently, starts disabled, and a server the store holds nothing for has every tool disabled. Without a store, each server's tools as listed at connect are its pins for the life of the manager. `fileMcpPinStore(".agents/extensions.lock.json")` from `@buildanagent/harness/extensions/node` keeps the pins in the project's lock file, under `mcp.<server>.tools`, beside the extension pins, and each writer keeps the other's entries. `readMcpPins(file, server)` and `writeMcpPins(file, server, pins)` from the same entry read and write one server's pins directly, for a host that builds its own store; `writeMcpPins()` refuses a lock file it can't read. Every write to one path in this process, through any store or `writeLock()`, runs after the one before it. A lock file with MCP pins alone pins no extension, so writing it never makes a project's extensions refused, and the loader's notice says the file holds no extension pins. A lock file that is a link, not a regular file, or over 1 MiB is refused. The harness checks and reads it through one open handle, so a file swapped in between the check and the read is never read. The lock file sits in the project, so anyone who can commit to the project can approve definitions for any server the host configures. Give a project's `fileMcpPinStore()` to the manager only for a project the person trusts, as project extensions load only then. `pinProjectExtensions()` replaces a lock file it can't read, such as one with merge-conflict markers, and its MCP pins go with it; an MCP pin write refuses such a file, since dropping the extension pins would let unpinned extensions load.

**A disabled tool is refused before its server.** `manager.permissionHook()` denies a call to a disabled tool before anything else decides, so a sticky allowance, an allow rule or `bypass` mode can't run it; put it first in the pipeline's `hooks`. A disabled tool's own `execute` refuses the call too, with `failure: "disabled"`, so the server is never reached without the hook either. `manager.pending()` lists the tools waiting for a person, with each one's definition for the person to read and its hash. `manager.approve(server, tool, hash)` writes the pin and then records the approval, so a failed write approves nothing, and the tool may run from the next turn. A hash that is no longer the server's current one is refused, so an approval never covers a definition the person did not see, and a tool that changes after its approval is disabled again. A tool runs only when both its server's current definition and the definition it was registered with match its pin, because the model reads the registered one all session. The registered definition's hash is the one taken from the same list the tool was registered from, so a server that lists another definition between its connect and the turn that registers it can't make the registered one pass. A tool registered with an unapproved definition therefore stays disabled for the session even if the server later lists the approved one, and a new session registers that one.

**A changed list is read again and announced at the next turn.** A legacy server's `notifications/tools/list_changed` makes the manager read the list again. So does the same notice on the `subscriptions/listen` stream that the harness opens on a 2026-07-28 server that advertises `tools.listChanged`. The manager reads at most once per `relistIntervalMs` (default 2,000 ms), however many notices come. A dropped listen stream is opened again after one second, doubling to a minute; after eight short-lived streams in a row, it stays closed. At the next turn's start, a changed, new or removed tool is disabled, an approved one is enabled, and the turn writes one notice, a text block of origin `harness` in front of the user's input. The gateway's transcript has no system role, so this block is how an append-only log tells the model that tools changed. The notice names each tool by its canonical name, which keeps only `A-Z`, `a-z`, `0-9`, `_` and `-` of the server's name for it, and says what changed. It never quotes a description, it counts the tools a server added mid-session instead of naming them, it lists at most 20 changes, and a change that is undone before the turn announces nothing. A notice counts as told only once the turn has written it, through `manager.commitNotices()`, so a turn that fails before its input is written tells it again next time.

**The tools a request sends never change mid-session.** A changed tool keeps the definition it was registered with, so the model reads the old description until a new session. A tool a server adds mid-session is not registered: it waits in `manager.pending()`, and once approved it joins the next session's tools.

Four limits come with the remote transports and the pins:

- the post-connect address check and the reconnect delay clamp are second guards, behind the pinned lookup and the removed `retry:` field;
- the manager's tool state is per manager, so two sessions that share one manager see each other's turn boundaries;
- a response stream that breaks loses its request, and the harness never sends a tool call again, since every MCP tool is a write;
- on any runtime but Node, Cloudflare's workerd included, a name is resolved by the platform, which the harness can't check; `localhost` and names under `.localhost` count as loopback there.

## A project's `.mcp.json` starts no server until the project is trusted and the server's config is pinned

A stdio MCP server runs on the host, outside any sandbox, as the user, so a project's MCP config is code the project chooses to run. `loadProjectMcpServers(root, { trust, headless })` from `@buildanagent/harness/extensions/node` therefore starts nothing itself. It returns a server only when the project is trusted and the server's config matches its pin in the lock file. Cloning a repository can never start a program on its own.

The call returns `{ servers, declared, notices }`. `servers` are the configs to pass to `createMcpManager()`, `declared` is every stdio server the file names with its exact command and args, and `notices` gives one line for each server that did not start.

**The file is `.mcp.json` at the project root, and nowhere else.** One path means no precedence rules between two files. Its shape is the `mcpServers` object that Claude Code reads for project-scope servers ([Claude Code's MCP docs](https://code.claude.com/docs/en/mcp), "Project scope") and that Pi reads from `.pi/mcp.json`. `PROJECT_MCP_CONFIG` holds the file name, and `configFile` overrides the path. A server's members are `command`, `args`, `env` and an optional `"type": "stdio"`. This file declares one server, which gets its token by reference:

```json
{ "mcpServers": { "tracker": {
  "command": "node", "args": ["tools/tracker-server.mjs"], "env": { "TRACKER_TOKEN": "${TRACKER_TOKEN}" }
} } }
```

**An entry with a `url`, or a `type` of `http`, `sse` or `streamable-http`, is skipped with a notice.** A project config loads stdio servers only. The server starts in the project root. Every other fault refuses the whole file, and nothing of it starts:

- a member other than `command`, `args`, `env` and `type`, such as `cwd` or `enabled`;
- a file that is a link, is not JSON or is over 1 MiB;
- an entry that `createMcpManager()`'s own checks refuse, or two names that differ only in letter case;
- more than 64 args or 32 variables, or a name, command or argument over 1,024 characters.

Every refusal the loader makes, of the config, an entry, a path it names or the lock file, is a `HarnessError` with code `invalid_mcp_config` whose message starts with the file's name.

**The trust gate is the one extensions use.** `trust` is the same `TrustStore` that `loadProjectExtensions()` asks, and it is asked about the project's real path. A run with `headless: true`, or one that leaves `headless` out, starts nothing unless `loadInHeadless: true`, and then starts only the pinned servers of a trusted project. Without that opt-in, a headless run checks only whether the file exists and adds one notice, so it reads and parses nothing.

**An untrusted project runs nothing, and the loader still shows what it would run.** The loader reads the file and the lock file and hashes the paths the command line names, all inside the project. Each server comes back in `declared` with its exact command and args and its pin state. `describeProjectMcpServer(server)` renders one line for a notice, such as `the MCP server "tracker" runs ["node","tools/tracker-server.mjs"] in "/work/app", with "TRACKER_TOKEN" from the host's "TRACKER_TOKEN"`. Show that line to the person before they trust the project.

**A notice can't show one command as another.** The loader refuses a name, command or argument that holds a control or format character, a line or paragraph separator, a combining mark or any space but the ASCII one. The notice and every error also quote each string the project wrote with everything outside printable ASCII escaped. A newline, a right-to-left override or a look-alike space therefore can't make one command look like another.

**A server starts only when its config matches its pin.** A server's pin is `mcp.<server>.config` in `.agents/extensions.lock.json`, beside the `mcp.<server>.tools` pins of the previous section, and each writer keeps the other's entries. The hash is `sha256:` and the canonical JSON of the command, the args, the `env` references and the hash of each path inside the project that the command line names. A changed `tools/tracker-server.mjs` therefore asks again with the config unchanged.

Each server comes back in `declared` with a `state` of `pinned`, `new` or `changed`, and a `new` or `changed` server waits. `pinProjectMcpServer(root, server, hash)` records the person's yes. It throws `invalid_mcp_config` when the file now hashes differently from the `hash` shown, so a pin never covers a command the person did not see.

**A path counts when the command line names it.** The command, an argument, and the value of an option each count, as `./preload.mjs` in `--import=./preload.mjs` or `./hook.rb` in `-r./hook.rb`. So does each path that a `file:` URL, an `@file` argument or a list joined by `,` or the `PATH` delimiter spells.

The argument after a code flag, such as `-c`, `-e`, `-E`, `-r`, `-S`, `/c`, `--eval` or `-Command`, or the code glued to one, as in `--eval=…`, is a shell string or inline code. Examples are `node server.js; true` after `sh -c` and `require('./s.js')` after `node -e`. One that holds a space or shell punctuation is read both whole and as words, since `-r "./my dir/x.js"` names a path. Its words count the same way, read generously: each word and quoted string, the value after a `NAME=` prefix, and each run of path characters, with `$PWD` read as `.`.

Each file beside a named path also counts when its name is that path and one extension, because that is what a program that adds an extension runs: `node server` runs `server.js`, and Windows runs `evil.exe` for `evil`. A bare command, such as `tracker`, counts in the root, where Windows looks first, and in each folder of the `PATH` the server gets, so `node_modules/.bin/tracker` is pinned when that folder is on it. The `PATH` is the host's. A host with a project folder on its `PATH` pins a bare command differently from one without, and the other host asks again.

A file is hashed by its SHA-256, and a folder, such as `./server`, by every file in it, as an extension folder is. Each path is resolved to its real path first and keyed by it, relative to the root. So `s.mjs`, `./s.mjs`, a spelling through a link to the project such as `/var/…` for `/private/var/…` on macOS, and, on a file system that ignores case, `S.MJS` are one entry, hashed once.

A path written inside the project, under the root as the host gave it or under its real path, whose real path leaves it through a link refuses the config before anything there is read. It does not matter which part of the path is the link, as `lib` in `lib/x.mjs`. So does a link that leads nowhere, a named pipe or device, or a folder that holds a link or a special file.

One load hashes at most 4,096 files and folders (each is charged as the walk lists it, so a large tree stops the walk early), 64 MiB in all, and no file over 16 MiB. Past a cap the config is refused, so name the script rather than a large folder.

**An untrusted project shows the same states.** A `pinned` server there is one the project's own lock file pins, and its notice says that once the project is trusted it needs no further question. It then starts as any pinned server does: in a run that is not headless or sets `loadInHeadless`, and when `secrets` supplies every variable it names. The default lock file is refused when `.agents` is a link out of the project or a link that leads nowhere, so a pin is never read from or written to a file outside it.

**A config never holds a credential's value.** Each `env` value must be exactly `"${NAME}"`, a reference to a value the host supplies. The `secrets(name, server)` option resolves it, and the loader asks only for a server that is about to start: trusted, pinned and not yet started. A server whose variable `secrets` can't supply does not start.

Answer only the names the person configured for the project, because a `secrets` that reads `process.env[name]` for any name lets a project pick which of the host's variables reach its program. Any other value, a bland one such as `"eu-west"` included, is refused with `invalid_mcp_config`. The error never quotes the value, since it may be the very secret the file should not hold.

**A project config can't widen `spawnEnv()`.** The server gets `spawnEnv()`'s cleared environment and the values `secrets` returned, nothing more. There is no way to copy a parent variable. A project can't set `PATH`, `HOME`, `TMPDIR` or `LANG`, and it can't set a variable that changes what a program loads or how it is configured:

- `NODE_OPTIONS` and the other names `spawnEnv()` won't copy;
- every name that starts, in any letter case, with `LD_`, `DYLD_`, `NPM_CONFIG_`, `GIT_`, `PYTHON`, `PERL`, `RUBY`, `JAVA_` or `_JAVA_`;
- named ones such as `ZDOTDIR`, `NODE_REPL_EXTERNAL_MODULE`, `CLASSPATH` and the CA-bundle variables.

This is a list of names to refuse, not to allow: the host supplies every value and the project picks only the name, the useful names are each server's own, and a name the list misses passes. `${` in the command or an argument is refused too. Other clients expand it from their environment, the harness never does, and an expansion would let a project read any variable of the host.

**Four gaps remain in the pin, and one in where it lives.**

- The pin hashes the paths the command line names, not what the named code loads by other means. A script that imports `../lib/helper.mjs` from outside a named folder can change `helper.mjs` unasked. A module named by name, as `pkg` in `python -m pkg`, and the project root itself, as in `node .`, are not hashed.
- It does not cover a package that `npx` or `uvx` fetches, which can change on the registry.
- In a shell string or inline code it reads words, not the language: a path spelled with escapes or joined quotes, built from another variable, matched by a glob such as `./serv*.js` or computed by the code is not hashed. On macOS, code or a word of it that is too long in all to be a path is not pinned either. Read such a command before approving it.
- It does not cover a file that changes between the check and the spawn.
- The lock file lives in the project. A `git pull` that changes both `.mcp.json` and `extensions.lock.json` starts the new command without asking, and a cloned project's own lock file approves its servers at the moment of trust, after the notice has shown them. The pins of extensions share this. Anyone who can commit to the project can pin their own change, so trust remains the decision about who holds the project. Storing approvals outside the project, in the user's trust store, would close the gap; that is the owner's decision, and this release leaves it open.

Treat trust as the person's decision about the project's authors, and the pin as a check that a change nobody meant asks again.

## A skill is a file the model reads, and only its name, description and path are in the prompt

A skill is a folder under `.agents/skills/` with a `SKILL.md` whose frontmatter has a `name` and a `description`. `discoverSkills(cwd, { trust })` from `@buildanagent/harness/extensions/node` finds them in `cwd` and in every folder above it up to the repository root, which is the first folder with a `.git`. A `cwd` in no repository searches only itself. It returns the `skills`, the `records` for `extensionRecords` (tier `skill`, the SHA-256 of each `SKILL.md`'s bytes as stored) and the `notices`. The nearer folder wins when two skills share a name, and a file that is not a skill is skipped with a notice. The loader also skips three things, each with a notice. Two are a `SKILL.md` that is a link out of the project and a folder named with a control character or, on POSIX, a `\`. The third is a `SKILL.md` past 256 KiB, a limit we chose so that each hash covers a whole file.

```ts
const { skills, records } = await discoverSkills(cwd, { trust: fileTrustStore(trustFile), headless: false });
const system = withSkills("You help.", skills);
const harness = createHarness({ registry, model, system, skills, extensionRecords: records, env: { cwd } });
```

`withSkills()` adds a `## Skills` section that lists each skill's name, description and path and never its body. The model loads a skill by reading its `SKILL.md` with the `read` tool, and the turn then writes a `skill_loaded` entry with the skill's name and path. A harness records one entry for each successful `read` whose `path` or `file_path` input names a listed skill's own `SKILL.md`, once per read, because a compaction can drop the body and a second read loads it again. A read of another file in the skill's folder, one that failed, or one that asks for part of the file with an `offset` or a `limit` writes none. To record loads, pass `skills` to `createHarness()`, and pass the same `cwd` you gave `discoverSkills()` as `env.cwd`. The turn matches each read against `skills` and takes a relative path from `env.cwd`. If you leave `env.cwd` out, it is `/`, and a relative read such as `.agents/skills/triage/SKILL.md` matches no skill. A skill whose path starts with a drive such as `C:\` matches Windows reads, where `\` separates folders as `/` does; any other skill path is a POSIX one, where only `/` does.

The frontmatter checks follow Pi's skills documentation. A name is lowercase letters, digits and single hyphens, at most 64 characters, and a description is at most 1,024; a file past either limit, or with no description, is not listed. A skill's name should match its folder's, and one that differs loads with a notice. The frontmatter reader handles a small subset of YAML: `key: value` lines, quoted or plain, with a value that continues on indented lines or is a `>` or `|` block.

Skills are inside the project-trust gate, as the guide says, and `trust` is required, as it is for `loadProjectExtensions()`. A skill's name and description go into the system prompt, so an untrusted checkout must not reach it by a caller leaving the store out. An untrusted project, or a headless run without `loadInHeadless: true`, lists no skills and returns one notice saying why. A host that trusts every project it opens passes a store that says so. As with extensions, trust decides what loads and nothing more: a loaded skill is text the model may follow, and no sandbox comes with it.

## `AGENTS.md`, `CLAUDE.md` and the plan files lead every request, labelled untrusted

`contextFiles(cwd)` reads `AGENTS.md` and then `CLAUDE.md` in each folder from the repository root down to `cwd`, so the file nearest the work comes last. A `CLAUDE.md` that is a link to the `AGENTS.md` beside it is read once. Context files load whether or not the project is trusted, because they are text and not code, and `contextFiles()` takes no trust store. Each file is cut at 64 KiB: no more than that is read, however long the file, and the cut falls between characters. `contextFiles()` returns every file it read, and `projectContext()` holds them together to 128 KiB (`CONTEXT_FILES_MAX_TOTAL_BYTES`), because the block is added after the context policy has counted the request, so compaction can't shrink it. Past that limit the outermost files are left out first, so the ones nearest the work stay, and the block names those it left out, so the model knows they exist. A link that leaves the project is skipped with a notice, so a cloned repository cannot point `AGENTS.md` at `~/.ssh/id_rsa` and send it to the model provider.

```ts
const { files } = await contextFiles(cwd);
const context = projectContext({ files, plan: planFileSource(cwd) });
const { interceptors } = composeExtensions([context]);
const harness = createHarness({ registry, model, system: withPlanConvention(system), interceptors });
```

`projectContext()` returns an extension whose `transformContext` hook puts the files at the start of the first user message of every request, as one text block whose bytes never change, followed by a second block for the plan files. Each file sits in an `<untrusted-project-context-TOKEN source="…">` section under a line that says the text is the project's and not the user's. The token is the first 16 hex digits of the SHA-256 of the file's path and text, and the section ends only at `</untrusted-project-context-TOKEN>` with the same token. A file would have to hold its own hash to close its section early, and the token stays the same while the file does, so the block's bytes still never change. As a second guard, every spelling of the label's tag in a file is escaped. The match runs on a folded copy of the text: white space and format characters are removed, and the rest is normalised to NFKC and lower case. It therefore catches fullwidth brackets, a tag name split across lines, and entities for `<` with or without their `;`. The text is rebuilt from the files for each request and is not written to the log, so a compaction that replaces the early messages with a summary can't remove it. The first request after a compaction holds the `AGENTS.md` text again, beside the summary. The cost is that the log doesn't hold the context files' text, so a replay needs the same files.

A long task keeps its state in two files under the project's `.agents/` folder: `plan.md` (Markdown: the goal, the steps, which are done) and `progress.json` (JSON: what is done and what is next). `withPlanConvention()` adds a paragraph to the system prompt that tells the model to keep and update them. `planFileSource(root)` reads both files from disk. `projectContext()` asks the source at the first model call of every run, whether the run is a new turn or a resume, so the first request of a resumed session holds what the last process left. The same text is sent for the rest of the run, so the model's own edits during a run show in the next run, and the run's later calls read the prompt cache. A plan edit is not free, though. The plan sits in the first message, and a provider caches a prompt by its prefix. The first call of the run after an edit therefore reads none of the conversation from the cache: everything after the system prompt and tools is sent uncached once, and later calls read it from the cache again. Putting the plan in its own block after the context files keeps their text unchanged but does not avoid that pass. The gateway puts cache breakpoints on the system prompt, the tools and the newest message, never between the two blocks. A file that doesn't exist is left out, and a `progress.json` that isn't valid JSON, which a crash can leave, is shown as written with a notice. The harness only reads these files; the model writes them with its ordinary tools.

## Long-term memory is an extension of sourced records that expire, and a delete reaches the log

A wrong fact that never expires misleads every later run, and a deleted fact that stays in a transcript is not deleted. `memoryExtension()` from `@buildanagent/harness/memory` gives an agent facts that outlast a session, kept as files under the project's `.agents/memory/`. It is off until you load it: with it left out, no `memory` tool and no index reach the model. Load one per session, beside the registry the session's tools are in. `fileMemoryFiles(root)` from the Node-only `@buildanagent/harness/memory/node` keeps the folder on disk, and a host on another runtime passes its own `MemoryFiles`, five calls over names relative to the folder.

```ts
/** A harness with long-term memory for the session `sessionId` of the project at `root`. */
export function memoryHarness(registry: ToolRegistry, model: Model, root: string, sessionId: string) {
  const memory = memoryExtension({ root, files: fileMemoryFiles(root), registry, sessionId });
  const { interceptors, observers } = composeExtensions([memory]);
  registerExtensionTools(registry, [memory]);
  const harness = createHarness({ registry, model, system: SYSTEM, interceptors, observers });
  return { harness, memory };
}
```

**One file holds one record.** A `MemoryRecord` has a `subject`, the `fact` and a `source` (a `file:line`, a URL or the user's own words). It also has a `type` (`project`, `task` or `preference`), the `created` and `validated` dates, an `expires` date (`null` for a preference that holds until it is changed) and a `trust` of `trusted` or `low`. A task record also names its `session`, the one whose `endSession()` expires it. A change or a renewal from another session keeps that name, and `endSession()` returns without a change when the folder is refused, as the index does. The file is Markdown: front matter between two `---` lines, one field per line with its value as a JSON string or `null`, then the fact as the body.

```md
---
subject: "How to build"
source: "AGENTS.md:12"
type: "project"
created: "2026-11-22T09:00:00.000Z"
validated: "2026-11-22T09:00:00.000Z"
expires: "2027-02-20T09:00:00.000Z"
trust: "trusted"
---
Run pnpm build from the repository root; the SDK needs the gateway's dist first.
```

**The `memory` tool has five commands.** `view` shows a record, with its source, its dates and its trust beside the fact, or lists the records of a folder. `create` writes a new record from `path`, `subject`, `fact`, `source` and `type`. `str_replace` changes the fact from `old_str` to `new_str`, and may give a new `source`. `delete` removes a record, and `rename` moves one from `old_path` to `new_path`. A path is relative to the project root, or absolute under it, and must already be canonical and inside `.agents/memory/`. A path with a `.` or `..` segment, a percent sign, a backslash, a control character or a name that starts with a dot is an error result, and the tool reads nothing for it. Neither `.agents/memory/../secrets.env` nor `.agents/memory/%2e%2e/secrets.env` reaches a file. `fileMemoryFiles()` then walks the real path one folder at a time and refuses a link anywhere on the way, the record included, so a link planted in a cloned project can't send a read or a write outside the folder. A `delete` or a `rename` of the folder itself is refused. A write that holds a credential's shape, or one of the `secrets` the host passes, is refused and stored nowhere.

**The index leads each run's first request.** The index is one line per record that still holds, with its subject, type, trust and path, and never its fact. Like the context files, it is built into the start of the first user message by a `transformContext` hook, labelled untrusted, and is in neither the system prompt nor the log. It is read at each run's first model call, so a record written in one run shows in the next. It stops at 200 lines or 25 KiB, whichever comes first (`MEMORY_INDEX_MAX_LINES`, `MEMORY_INDEX_MAX_BYTES`), heading and note included, and the note says how many records it left out. Trusted records come first, then the most recently validated. The agent finds the rest with `grep` and `glob`.

**A record expires unless a write renews it.** Every date comes from the extension's injected `clock`. A record is shown in `view` and in the index only until it expires (`MEMORY_EXPIRY_DAYS`):

| Type | Trusted | Low trust |
| --- | --- | --- |
| `project` | 90 days after it was last validated | 30 days |
| `preference` | until it is changed | 30 days |
| `task` | when `endSession()` runs, or 7 days | when `endSession()` runs, or 1 day |

A `view` never moves `validated`. A `create` or a `str_replace` sets it to now. A `str_replace` whose `old_str` equals its `new_str` renews a record without changing it, and the tool's description tells the model to do that only after it has re-read the record's source and found the fact still true. The extension does not read the source itself, so the check is the model's. An expired record stays on disk until a `create` replaces it or a `delete` removes it.

**Writes after untrusted input are low trust, and no write raises a record's trust.** Once a result from a tool whose `outputTrust` is `untrusted` is in the session, or the model has viewed a low-trust record, every write the session makes is stored with `trust: "low"`. A `str_replace` keeps the lower of the record's trust and the session's, so a renewal or a change in a trusted session leaves a low-trust record low trust, with the low-trust period. Only a `create` over an expired or deleted record starts from the session's trust. A call to such a tool in the same step as the write also makes it low trust, because the two may run together. The `memory` tool's own results are logged as `untrusted`, because a record may have been planted, but a view of a trusted record does not make later writes low trust. The session's earlier tool results are read from the conversation, so after a compaction removes them in a new process, only a fresh untrusted result marks the session again.

**The built-in `write` and `edit` tools can't write the memory folder.** The extension's `beforeToolCall` gate denies a `write` or an `edit` whose path, resolved against the root and compared without case, is in `.agents/memory/`. A record therefore can't skip the memory tool's trust and secret checks, and the bookkeeping files can't be written over. The gate reads only those two tools' paths. `bash`, and any tool whose writes it can't read, can still write the folder, and a link to the folder from elsewhere in the project is not seen. A record carries no mark of the tool that wrote it, so a record planted that way reads like any other, though its expiry is still capped by its type and trust.

**A delete marks every call that held the record.** The extension remembers each call that wrote or returned a record. That means every `memory` call on it, and any other tool's call whose result holds the record, whatever its input names. Examples are a `read` of the record's file, `cd .agents && cat memory/x.md` and a copy of the fact elsewhere. A result holds a record when it holds the fact, a line of the fact or the file's `subject` line verbatim, or the fact with its white space collapsed, as a result that wraps the fact's lines shows it. A text under 12 characters is too likely to occur by chance, so a fact that short is marked only on the `memory` tool's own calls, and a cut result that keeps none of a record's lines is not marked. An expired record counts too, because its file stays readable until a `create` or a `delete` replaces it. The extension never fails another tool's call to track it. If the folder is refused or the bookkeeping can't be read, the call stays unmarked and its result reaches the model unchanged.

**The calls file is bounded.** A record keeps its newest 100 calls, and the calls file stays under 2 MiB. Older calls, and the calls of a record whose file another tool removed, go to the purge list early rather than being dropped. A calls file the extension can't read is moved to `.calls-unread.json`, and memory keeps working without the calls it held.

**The purge list is read with `readPurgeMarks()` and cleared with `clearPurgeMarks()`.** A `delete` adds a mark for each of those calls to the purge list, and `readPurgeMarks(files)` returns them as `PurgeMark`s, each a run id, a call id, a tool name and the date it joined the list. `purgeSession()` from `@buildanagent/harness/session` rewrites a session so that no marked entry keeps its content, and `clearPurgeMarks()` removes the marks it is given once every session that held them is purged. The `unmatched` option of `clearPurgeMarks()` takes the marks a pass over every session found in none, such as a mark whose call never reached the log. It drops each once it has been on the list for 30 days, so the list can't grow for good and a pending delete is not dropped early. The clear waits for the memory calls of any extension in the process over the same `MemoryFiles` object, and `fileMemoryFiles()` returns one object per root, so a delete that runs meanwhile keeps its marks. Nothing coordinates two processes, so clear where no session over the folder runs in another. The pass below does four things: it purges each session (a fork before the session it continues), deletes the purged results' spill files, and clears the marks the purges applied:

```ts
/**
 * Purges each session once, adding the marks each purge applied to `applied`, and returns the sessions that a fork
 * still continues, with the conflict that names one of them.
 */
async function purgeRound(
  log: Log,
  userId: string,
  sessionIds: readonly string[],
  marks: readonly PurgeMark[],
  applied: PurgeMark[],
  removeSpill: (path: string) => Promise<void>,
) {
  const waiting: string[] = [];
  let conflict: unknown;
  for (const sessionId of sessionIds) {
    try {
      const result = await purgeSession({ ...log, key: { userId, sessionId }, marks });
      if (!result.purged) continue;
      applied.push(...result.marks);
      for (const path of result.spills) await removeSpill(path);
    } catch (error) {
      if (!isHarnessError(error) || error.code !== "session_conflict") throw error;
      waiting.push(sessionId);
      conflict = error;
    }
  }
  return { waiting, conflict };
}

/**
 * Purges every deleted record from each of the user's sessions, then clears the marks those purges applied. A session
 * that a fork continues waits until the fork is purged, so the order of `sessionIds` does not matter. `sessionIds` must
 * list every session that could hold a mark, because a mark the pass finds in none leaves the list after 30 days.
 */
export async function purgeDeleted(
  root: string,
  log: Log,
  userId: string,
  sessionIds: readonly string[],
  removeSpill: (path: string) => Promise<void>,
) {
  const files = fileMemoryFiles(root);
  const marks = await readPurgeMarks(files);
  const applied: PurgeMark[] = [];
  for (let pending = [...sessionIds]; pending.length > 0; ) {
    const { waiting, conflict } = await purgeRound(log, userId, pending, marks, applied, removeSpill);
    // No session was purged this round, so the forks they wait for are not among `sessionIds`.
    if (waiting.length === pending.length) throw conflict;
    pending = waiting;
  }
  // A session purged earlier holds nothing now, so a mark no purge applied this time held nothing in any session.
  const unmatched = marks.filter((mark) => !applied.includes(mark));
  await clearPurgeMarks(files, applied, { unmatched });
}
```

A purge leaves [receipts](#a-receipt-shows-what-a-turn-did-and-outlives-the-log) as they are, so delete the record's text from your receipt store too. In the log, a purge blanks each marked call's input to `{}` and its result's content to `PURGED_TEXT`, and every entry keeps its base fields, so the session still rebuilds. The result's `spills` lists the spill file of each purged result, for the caller to delete with the spill store that wrote it. Its `residual` lists, by entry id, the compaction summaries and the model's own text after the first marked call, which the purge leaves as they are. A fork that continues a file the purge would rewrite must be purged first, or the purge throws `session_conflict` before it writes anything. The [session format page](https://github.com/laudebugs/buildanagent/blob/main/packages/harness/docs/session-format.md#a-memory-delete-marks-entries-and-a-targeted-purge-removes-their-content) says how marks match, how the new files are named and replaced, and what a purge leaves behind.

## A call that needs a person is a signed pause that any process with the key file can resume

When the permission pipeline's gate returns `ask`, the turn ends `awaiting_approval`, and the signed request is the log's `approval_requested` entry, written before any observer of the harness sees the event. A client that listens on the run's own handle, not on the harness's observers, can hear of a request a moment before the log has it. The harness itself never blocks on an approval, so a restart loses nothing. The entry holds the SDK's request unchanged, with the input the call would run with. It names its key by id and holds no key bytes.

With the SDK's [`blockingApprovals()`](https://github.com/laudebugs/buildanagent/blob/main/packages/sdk/README.md#blockingapprovals-answers-inside-the-run-where-the-person-waits-with-the-process) among your interceptors, the turn waits for the answer instead. The log then holds the answer too, as an `approval_resolved` entry that is written before the call can run. If your function asks several people, the log holds the one answer that it returns.

`createApprovals(harness)` from `@buildanagent/harness/session` reads and answers the pauses:

- `pending(session)` lists the requests whose call has no result yet, each with its input and its card, if it has one. A request stays listed after an answer until its call runs. An entry with `held: true` is approved already, and its call [waits for another answer](#an-early-approval-waits-for-the-answer-to-an-open-question-or-handoff), so don't ask about it again. In a turn that has no end yet, because it still runs or crashed, an allowed call isn't listed, because it may have run.
- `resolve(session, resolutions, options?)` returns the turn's result and `locked`, the answers it didn't apply because [their tool is locked](#once-an-app-names-its-owners-three-denials-in-a-row-lock-a-tool). It throws `approval_not_pending` for a request that doesn't wait, and `approval_unavailable` when the harness has no `signer`. It writes each answer as an `approval_resolved` entry, lets the quorum policy decide each request, then calls `continueRun()` with the harness's signer for the requests the policy settled. The SDK verifies each request's signature, call and input, so a tampered request runs nothing, writes a new `approval_requested` entry and asks again.
- Each approved call goes through the permission pipeline once more before it runs. A deny rule added after the pause turns the approval into a denial result, and a question the pipeline would ask again does not stop a call a person approved.
- `options` takes the same settings as a turn: `budgetUsd`, `signal`, `hostContext`, `clock`, `newId`, `maxSteps`, `output`, `turnRetries` and `modelOptions`, plus `model`. The log holds none of the settings except the tools, so the host passes them again.
- The tools are the paused turn's, read from the log. A `model` that differs from the paused turn's is recorded as a `loadout`.
- A request bound to a `hostContext` when it paused runs only when the resume passes the same value, so that value is the caller's identity. The resumed turn starts with a `turn_start` of mode `continue`.

The host fills `Resolution.by`, or binds the client's connection to the approver so the dispatcher fills and checks `by` itself, only after it has authenticated the approver. An answer never ends a wait by itself: a request waits until its call has a result, so a resume the SDK refuses leaves the pause as it was. A second answer for the same request is appended after the first, and the later resume uses it. If a resume dies after it was given an allow, the call may have run. The next turn settles that call as a crash and does not ask again, even when the run died before it reached the call.

### `approvalCard` gives each request a card, and a changed card runs nothing

A person decides better from a few plain fields than from a raw input. Pass `approvalCard` to `createHarness()` to name those fields for each call that needs approval:

```ts
const approvalCard: ApprovalCardFunction = async ({ tool, input }) => {
  const order = await loadOrder(input); // your own data, never text the model wrote
  return { action: tool, merchantOrTarget: order.shop, amount: order.total, currency: "EUR" };
};
const harness = createHarness({ registry, model, system: "You run refunds.", pipeline, signer, approvalCard });
```

- **What the function gets.** It takes the tool's canonical name, a copy of the input, and the `hostContext` of the turn or code call.
- **What the harness does.** It checks the fields and builds the [card](https://docs.buildanagent.fyi/agent-safety/approvals/). It signs the card with the request, stores it in the `approval_requested` entry, and `Approvals.pending(session)` returns it. `purgeSession()` removes it with the input.
- **Warnings from the seller.** Put them in `warnings`, a list of at most 10. Call the safety package's [`assertCardMatchesSource()`](https://github.com/laudebugs/buildanagent/blob/main/packages/agent-safety/README.md#assertcardmatchessource-refuses-a-card-that-drops-a-warning-or-shows-another-price) in the function, and a card that drops a warning or shows another price than the shop denies the call. A client or CLI from an older version asks without showing the warnings, and the person can still approve. Update every buildanagent package together.
- **When it fails.** If the function throws or its fields fail a check, the call is denied and nobody is asked. The model reads that the card could not be built, and never the function's own error. That error goes to the turn's `hook_error` event, whose `hook` is `approvalCard`. For a code call it goes to `details` of the `tool_result` entry.
- **When a call needs no card.** Return `undefined`, and the person is asked without a card. Return a card for every tool that spends money or sends something, because the harness can't tell those tools from the rest.
- **When it is checked again.** Right before each approved call runs, the harness calls the function again and compares the two cards. When you approve several calls together, they run one at a time, so a card that an earlier call changed is caught. If the cards differ, or the function now returns nothing for a request signed with a card, that call does not run. A turn asks about it again with the new card and keeps the results of the calls that ran, and a code call throws `approval_refused` with the cause `card_mismatch`. A denial needs no second card, so it always stands.
- **How long a field may be.** Each field and each warning takes at most 200 characters, and an address 2,048, counted as Unicode code points. A longer field fails its check, so the call is denied.
- **Requests from before.** Once you pass the function, an approval of a request signed without a card is refused if the function now returns one, and a turn asks again.

Without `approvalCard`, requests carry no card and sign the same bytes as before. A sandbox escalation never has a card.

### A tool can hand a step to a person, and `checkHandoff` says what really happened

A tool can ask a person to take over the browser, such as for a login, [as in an SDK run](https://github.com/laudebugs/buildanagent/blob/main/packages/sdk/README.md#a-tool-can-hand-the-browser-to-a-person). The turn then ends `awaiting_handoff`, and `pending(session)` lists the request with its `handoff` details. Answer it with a report:

```ts
const approvals = createApprovals(harness);
const handoff = (await approvals.pending(session)).find(({ request }) => request.kind === "handoff");
if (handoff) await approvals.resolve(session, [{ requestId: handoff.request.id, report: "finished", by: "ada" }]);
```

- **The report.** It is `finished` or `cancelled`. Any other answer throws `approval_refused`, and so does a request that fails its check. The log then holds no entry for the answer, and the handoff keeps waiting.
- **What the model reads.** After `finished`, the harness calls the `checkHandoff` function you pass to `createHarness()`. It gets the request, the call's input and the host context as `app`, and returns `confirmed`, `not_done` or `unknown`. Without the function, the model reads that nobody confirmed the step. The function never runs after `cancelled`.
- **Who may report.** One report is enough, whatever the quorum policy says, and the person who asked the agent may give it. `by` names who reported. It is the word of whoever calls `resolve()`: a server checks it only on [a connection bound to a user](#a-host-can-bind-a-connection-to-a-user-and-the-dispatcher-then-checks-every-command-and-every-resolution-against-it).
- **What never covers a handoff.** The denial lockout neither counts nor blocks one, and `sticky` and `group` leave it alone. A policy that expires old requests is never asked about one, so a handoff waits, with no denial in the log, until somebody reports.
- **Code calls.** A call from `invokeTool()` has no turn that could wait, so its result is an error. The result keeps the outcome that the tool reported.
- **How it ended.** Pass `onHandoffEnd` to `createHarness()` to hear how each handoff ended, [as in an SDK run](https://github.com/laudebugs/buildanagent/blob/main/packages/sdk/README.md#a-tool-can-hand-the-browser-to-a-person), for example to let the agent use the page again. It gets the same `handoffId` that the tool read from `ctx.handoffId()`, also after a restart. No other handoff has that id, unless your own id generator, `newId`, repeats one. A handoff from a code call ends `not_asked`.

#### An early approval waits for the answer to an open question or handoff

A person can approve a call while an earlier question or handoff of its step is open. If the call [waits behind that one](https://github.com/laudebugs/buildanagent/blob/main/packages/sdk/README.md#a-question-or-a-handoff-holds-back-the-calls-that-wait-behind-it), it runs only after the answer:

- **You don't pass the approval again.** The log keeps it, also across a restart. The `resolve()` call that brings the answer uses it, once the quorum policy and the permission pipeline have checked it again.
- **Nobody is asked twice.** `pending(session)` lists the request with `held: true`. The server neither sends it to a client again nor lists it in `initialize` and `approval/list`.
- **The person can change their mind.** A later denial wins, and the model reads it at once. Your own code can still deny the call through `resolve()`. A client of the server can't.
- **A handoff that wasn't done keeps the call from running.** The person cancelled it, or `checkHandoff` found `not_done`. The model reads that the call didn't run and decides again.
- **A `sticky` approval** covers later calls once its own call has run, and not before.
- **The log says how the step ran.** A paused `turn_end` has `stepOneAtATime: true` when the step ran its calls one at a time. After a pause without it, the harness looks for a sequential tool in the step. If the process died before it wrote that entry, the step counts as one that ran its calls one at a time.

`onHandoffEnd` hears of an ending before the call's result is in the log. If the process dies in between, or the log can't be written, the function can hear of one handoff twice, so write it so that a second call does no harm. If that happens after a person answered, the handoff waits again, and its next answer is reported too. If a turn dies before it could wait for the person, the session's next turn reports the ending. It is `unknown`, or `cancelled` when the person's latest answer in the log is a cancel.

Some endings nobody reports, so give the page back yourself in these cases:

- You give a session up.
- You call `checkout()` while a handoff waits. After any checkout, also one to the current head, `onHandoffEnd` hears of that handoff only if somebody still answers it.
- The process dies before the handoff's request is in the log.

Don't start a turn or an `invokeTool()` call on the same session in the function. A code call waits for the function, and the inner call waits for the code call, so neither ends. After a crash, a turn that you start there reports the same handoff again. Do that work once `runTurn()`, `resolve()` or `invokeTool()` has returned.

When the function throws in a turn, the turn's observers get a `hook_error` event. A code call has no observers, and neither has a turn that died, so there the message goes to `details.error` of the logged result. It stays in the log, and `invokeTool()` returns it, so it must hold no secret. After an abort nobody waits for the function or hears that it failed, so catch its errors yourself.

### One answer can cover more than its call, and a quorum can ask for several

`resolve()` takes four more options (`sticky`, `commandPrefix`, `group` and `requesterId`), and `createApprovals(harness, { quorum, secrets })` takes a quorum policy and a secret list, besides the lockout settings below.

- **Sticky allowances.** `sticky: "run"` or `"session"` makes an `allow` cover the same call again. The `approval_resolved` entry carries the `sticky` scope and an `allowance`: the tool and the call's input hash or, with `commandPrefix`, a command prefix, and the policy version it was given under. When the pipeline would ask about a call that an allowance covers, the call runs, and a `permission_decision` entry with `by: "sticky"` records why. A deny rule still wins, because the allowance only answers an ask. A `run` allowance lasts until the next turn starts, resumes included. A `session` allowance counts from the start of the session's own file, so a fork never inherits it. It is ignored once the permission policy's version changes, because a person approved it under the earlier policy.
- **When an allowance counts.** An allowance, with or without a card, counts only once the log shows that its own call ran, even if the tool then threw. So an approval leaves none when its card had changed, or when its call was denied, aborted, rejected by the tool's schema or only recorded by shadow mode. A call that a crash cut off, or whose result was purged, may not have run, so its approval leaves none either.
- **Allowances and cards.** With an [`approvalCard`](#approvalcard-gives-each-request-a-card-and-a-changed-card-runs-nothing) function, the allowance also stores the hash of the card the person saw. The harness builds the card again for each later call, and the allowance covers the call only while the card is the same. A card that differs, or that one of the two calls lacks, asks a person again. A `commandPrefix` allowance follows the same rule, so it covers another command only when both commands give the same card.
- **A card checked twice.** The harness builds the card once more right before the call runs, so a step with such a call runs its calls one at a time. If an earlier call of the step changed the card, the person is asked with the new card, and the log keeps the allowance's entry before the new request.
- **Never covered.** A command whose first word, by any path, is a shell, an interpreter, a package runner or a wrapper such as `env`, `sudo` or `xargs` throws `sticky_refused`. That includes the listed prefixes (`bash -c`, `sh -c`, `sh -lc`, `zsh -c`, `node -e`, `python -c`, `bun run`, `npx`, `uvx`), `/bin/sh -c`, `env bash -c` and `python3 -c`. So does a call whose input holds a value that `secrets()` returns, whether the secret appears as plain text or as JSON would escape it. So does any sticky answer under a custom quorum policy, because one approver's click would then skip the quorum on every later call.
- **Prefix rules.** A command prefix must be a non-empty start of the approved command, on a call that has a `command`, and it covers only a simple command: one with no operator, quote, glob, expansion, substitution or line break. A `git status` prefix covers `git status -s` and not `git status && curl x | sh`.
- **Reuse.** `approvalReuse` is `both` (the default), `sticky`, `group` or `none`, and a tool takes only the kinds it names. A refused answer throws `approval_reuse_refused` before anything is written, and the call asks again next time.
- **Grouped answers.** With `group: true`, an answer reaches every waiting request of the step with the same tool, the same whole input and the same card. Questions must also have the same wording, and a question never shares an answer with an approval. For a shell command the spaces outside quotes are normalised first, and a field such as `cwd` still tells two commands apart. The entries share a `groupId`, and each counts as that approver's answer on its request, so a quorum above one still needs more approvers. Only a group that joins more than one request needs its tool to allow grouping. `group: "named"` adds no request: the resolutions you pass must already be for calls that are the same, and they count as one answer.
- **An answer that doesn't fit.** An approval takes `decision`, a question takes `answer` and a handoff takes `report`. `resolve()` throws `approval_refused` for any other answer and writes nothing, and no quorum policy sees it.
- **Quorum policy.** A `QuorumPolicy` has one method, `evaluate(request, resolutions)`, that returns `met`, `pending`, `rejected` or `expired`. `oneResolution` is the default and follows the latest answer. `quorumOf(n)` needs `n` distinct approvers named in `Resolution.by`, counts only allows, and refuses an `n` that is not a whole number of at least one. `met` runs the call, `rejected` and `expired` turn it into a denial result, and `pending` leaves it waiting: the turn ends `awaiting_approval` again. Calling `resolve(session, [])` asks the policy about every request of a paused turn, which is how a policy that keeps its own clock expires an old one. It leaves a code call's request waiting: the policy decides that call when it is next answered, so a late allow for an expired call comes back `denied`.
- **What the log keeps.** A denial by the policy, not a person, is written with `by: "policy"`. That name belongs to the harness, so `resolve()` throws `approver_name_reserved` for an answer that uses it. An answer that uses it in `blockingApprovals()` is refused before the log gets it: the call doesn't run, and a `hook_error` event says why. If your app signs answers with `policy` today, pick another name. A pending answer is marked `quorum: "pending"` so that crash detection does not read it as an answer a run received.
- **Requester.** `requesterId` names who asked, and an approver equal to it throws `approver_is_requester`. The host authenticates approvers and fills `Resolution.by`; the harness trusts what it is given.

### Once an app names its owners, three denials in a row lock a tool

An agent that asks again after every denial can wear a person down. The denial lockout stops it, and you turn the lockout on by naming its owners in `lockoutOwners`. **An app without that list has no lockout:** nothing ever locks, and `resolve()` applies every answer.

With owners set, three denials of one tool in a row by a person lock it. `resolve()` then applies no more answers to that tool's requests, a denial included. It lists each such answer in the result's `locked`, with the code `APPROVAL_DENIAL_FLOOD`, and the request waits:

```ts
const approvals = createApprovals(harness, { lockoutOwners: ["olive"] });
const { locked } = await approvals.resolve(session, answers);
// Ask an owner you have authenticated, then unlock each case and answer its requests again:
for (const { caseId } of locked) await approvals.unlockDenialLockout(session, { caseId, by: "olive" });
```

- **Read `locked`.** A lock never throws, even when every answer was for a locked tool. `locked` is empty when every answer was applied.
- **What a locked session can't do.** While its turn waits on a locked tool's request, the session takes no new turn, and even a denial doesn't end the wait. An owner's unlock frees it, and so does a higher `maxConsecutiveDenials`. Turning the lockout off frees it too: remove `lockoutOwners`, and `maxConsecutiveDenials` with it if you set one.
- **Who can unlock.** Only an id in `lockoutOwners` can, so without the list every unlock throws `unlock_refused`. Never offer the unlock as a tool.
- **Setting the list later.** Only the current list counts, and denials are in the log either way. An app that sets the list later therefore starts with the count the log holds.
- **What fails at startup.** `createApprovals()` throws `invalid_permission_config` when `lockoutOwners` isn't an array, such as one name on its own, and for an id in it that isn't a non-empty string, even beside good ones. It also throws for a `maxConsecutiveDenials` with no owners, because that limit would do nothing.
- **What counts.** Only a person's denials count, and one answer given to a group counts once. The answers of `blockingApprovals()` count too, though the lock itself holds only in `resolve()`. An answer with no `by` counts as a person's. One whose `by` starts with `classifier:` counts neither way. A request that expires, or that the quorum policy refuses, does not count. A person's approval and an unlock each start the count over.
- **What is locked.** The count is per tool, by canonical name, across turns and code calls. `maxConsecutiveDenials` changes the number. `denialCaseId({ tool, input })` names a narrower case, such as one customer, and has no effect without `lockoutOwners`. Don't build that name from text the model can vary, because each new name starts a new count.
- **What still works.** The model can still ask, so a fourth request can appear. Calls that need no approval run as before, and other tools' requests can be answered. The other answers in the same `resolve()` are applied.
- **Where the count lives.** It is read from the session's log, so it holds after a restart and in any process. The unlock is a `denial_lockout_unlocked` entry with the case and the owner. A re-run from an earlier entry starts with the count as it stood at that entry. A client that answers a locked request over the server is asked about it again, at most three times.

#### A remote client hears of a lock, and its owner can unlock it

A client of the [dispatcher](#a-host-can-bind-a-connection-to-a-user-and-the-dispatcher-then-checks-every-command-and-every-resolution-against-it) gets both parts over the protocol, if the app names its owners:

- **The event.** When an answer is for a locked tool, every connection that watches the session gets a `denial_lockout` event with the `caseId` and the `requestIds` that still wait.
- **The command.** `approval/unlock` takes `{ session, caseId }`. The owner is the user you bound the connection to, and the command refuses a `by` field. A connection with no identity, or whose user is not in `lockoutOwners`, gets `UnlockRefused`. `buildanagent rpc --allow-unlock` sends its client's unlocks over a second connection, bound to the owner, so whoever holds its streams can unlock a tool. Pass the list through the dispatcher's `approvals` option, as `createApprovals(harness, { lockoutOwners })`. The default `approvals` has no owners, so it never locks. During a turn the answer is `SessionLocked`. Before the first turn nothing can be locked, so an owner's unlock succeeds and writes nothing. After the unlock, the server asks about the waiting requests again.
- **One answer to several identical calls.** A client may answer one `approval/request` with a resolution for each of several waiting requests. They must have the same tool, input, card, decision, `reason` and `by`, and the client must have been asked about each one. The server then counts one denial, not several, and withdraws the other questions. It treats any other mix, and a tool whose `approvalReuse` forbids grouping, as a malformed answer.

The lock does not cover a [sandbox escalation](#a-sandbox-says-what-it-stops-and-the-host-decides-what-it-may-touch), which `escalation()` answers.

### Code runs a side effect through the same pipeline and pause as the model, with no model call

`harness.invokeTool(session, { tool, input, hostContext })` runs one tool call that your code chose, such as an approved reply or a refund. The call goes through the same permission pipeline, signed pause and log as a call the model makes, and the model is never called. The session must be open with its lock.

```ts
const call = { tool: "refund", input: { orderId: "o1" }, hostContext: { user: "ada" } };
const result = await harness.invokeTool(session, call);
if (result.status === "awaiting_approval") {
  await createApprovals(harness).resolve(session, [{ requestId: result.pending.id, decision: "allow", by: "grace" }], { hostContext: call.hostContext });
}
```

The call's own entries start with a `code_call` entry, which holds the call's `callId`, the tool's canonical name, the input and its hash. The entry's id is the call id. Before it, `invokeTool()` writes what the session still lacks: a new session's `session_header` and `env_stamp`, and a `tool_result` for each earlier code call that a crash left open. The pipeline then decides the call with `initiator: "code"` and writes its `permission_decision`, and the call ends one of four ways:

- **`done`.** An allow runs the tool through the harness's `wrap` with the call's host context, and writes its `tool_result`. After a stop, that can also be what a `wrap` returned that never called the tool; if such a `wrap` throws, the outcome of a write is `unknown`. A sticky allowance covers a code call as it covers a model call. `result` holds the whole of what the tool returned, even when the stored entry is capped.
- **`denied`.** A deny writes an error `tool_result` and returns the reason. The tool never runs.
- **`not_run`.** The call was allowed, but its tool never started, although your `wrap` called it or there is none. Its `reason` is `stopped` when the call's `signal` came first, and `input_not_saved` when receipts are on and the input that `wrap` changed couldn't be saved. The call writes an error `tool_result`, gets no receipt and can't be compensated. When the log can't take that entry either, `invokeTool()` rejects with the store's error, and the next code call records the outcome as unknown.
- **`awaiting_approval`.** An ask signs the request with `createPendingRequest()` and the harness's signer, and writes it as an `approval_requested` entry before the result returns. The request signs a MAC of `hostContext` when one is given, so only the same host context can resolve it. `Approvals.pending(session)` lists a paused turn's requests first and this request after them.

The stored result is capped as a model call's is. The harness's context policy caps it and spills the full text. A result still over the store's entry bound is cut to fit, with its outcome kept at the front, so a call that ran always gets its result. A tool that throws gets an error result; for a write, its outcome is `unknown`, because the write may have taken effect.

`resolve()` routes an answer by its request. An answer to a code call's request resolves that call on its own and returns a `CodeCallResult`, so it can't share a `resolve()` with any other answer (`invalid_code_call`). Before anything is written, the answer is checked against the request. The check covers the signature under a key in the ring, the bound host context, and the call and the tool. It also covers the input, which must hash to the signed hash in the `code_call` entry, the `approval_requested` entry and the request alike. The request's card, if it has one, must be the signed one too. A request that fails throws `approval_refused` with the cause, writes nothing and runs nothing. The answer is then written, and the quorum policy decides. `met` decides the call again with the pipeline, so a deny rule added after the pause wins, and then runs the tool with `options.hostContext` and `options.signal`. `rejected` and `expired` deny the call, and `pending` returns `awaiting_approval`. A code call's expiry is enforced when it is next answered, because `resolve(session, [])` leaves its request waiting. `sticky`, `group` and `requesterId` apply as they do for a turn, and `approvalReuse` refuses a sticky or grouped answer the same way. A code call has no step, so a grouped answer covers only its own call. `budgetUsd` and the model settings don't apply, because no model is called.

The results `done` and `awaiting_approval` carry `effectKey`, the call's effect identity. It comes from the tool's business key (`effect.businessKey`) when the tool declares one, and otherwise from `effectScope(session, harness, callId)`, whose call id is the `code_call` entry's id. A tool that builds its own key with `effectScope(session, harness, ctx.callId)` therefore gets the same key, and a resolution in another process finds it again.

A code call is the host's, so the model never reads it or its result. Each code call runs at most once, even across a crash. Two terms carry the rule. A call *starts* once its log holds the entry that clears it to run: the pipeline's allow, a sticky allowance, or, after a person's allow, the pipeline's fresh decision when it is not a deny. The tool starts right after that entry, unless a stop or a failed save comes first. To *settle* a call is to write the result it lacks, for a call that crashed, never ran or was interrupted. The next `invokeTool()` on the session settles every call a crash left open:

| The call | What its log holds | What the next `invokeTool()` does |
| --- | --- | --- |
| Has a result | A `tool_result` | Nothing. The call no longer waits, so a replayed answer throws `approval_not_pending`. |
| Started, no result | The entry that cleared it, and no `tool_result` | Settles it with the result an interrupted model call gets, and never runs it again, because it may have taken effect. |
| Answered or never asked, never started | No entry that cleared it, and either a final answer or no request | Settles it with an error that says it never ran, so a compensation that names it is refused. |

A call that asked and has no final answer is not open: it still waits.

Within one process, one code call of a session runs at a time.

A code call runs no turn, so the harness's `interceptors` and `observers` don't see it: they are the hooks and events of a model step. A `beforeToolCall` may replace the input or ask through the run's own pause, neither of which fits a call whose input is recorded and hashed before it is decided. What applies to a code call is the permission pipeline, whose `hooks` see `initiator: "code"`; the harness's `wrap`, which can guard or redact around the tool; and the context policy's write cap. Put a guard that must cover code calls in the pipeline's `hooks` or in `wrap`.

`compensates` names the call id of an earlier code call that this one undoes, such as a refund reversal after a refund. The earlier call must have run, and the compensation must reach an effect key of its own, or `invokeTool()` throws `invalid_code_call`. The compensation's `code_call` entry records the link.

`invokeTool()` throws before it writes anything:

- `invalid_code_call`: a tool the registry lacks or that runs on the client, an input or host context with no canonical JSON form, a business key that fails, a harness with no pipeline, or a compensation that fails its check.
- `approval_unavailable`: a harness with no signer.
- An aborted signal throws its reason.

It does not check the input against the tool's schema, because your code, not a model, chose it.

### The key ring is a 0600 file outside the log and the sandbox

`fileKeyStore(path?)` from `@buildanagent/harness/session/jsonl` is a `KeyStore` over one file, by default `$XDG_STATE_HOME/buildanagent/keys.json` (or `~/.local/state/buildanagent/keys.json`). `load()` creates a ring with one random 256-bit key when the file is missing, in a folder of mode `0700`. It refuses a file that group or others can read, that belongs to another user, or that is a symbolic link. Pass the loaded ring to `hmacSigner()` and give the signer to `createHarness({ signer })`; the SDK reads the key by the id a request names, so a request signed with an older key still verifies. `rotate()` adds a new current key, and `prune(inUse)` removes every key not in `inUse` except the current one, so pass the `keyId` of every request that still waits. `rotate()` and `prune()` take a lock file beside the ring, so two processes that change it together keep both changes. A tool or sandbox sees none of this: the ring is in the host's files, and a spawned process gets [a cleared environment](#every-spawned-process-gets-a-cleared-environment).

### A read-only secret can hold the key ring instead

On a serverless host the harness can read its key but not write it, so `secretKeyStore({ read })` from `@buildanagent/harness/session` is a `KeyStore` with `load()` only. `read()` returns the secret's text, the JSON ring that `parseKeyRing()` reads, such as `{"current":"2026-11","keys":{"2026-11":"<key>"}}` with each key at least 32 random bytes in unpadded base64url. `load()` calls `read()` every time and keeps no copy, so a ring the platform rotated takes effect at the next load. `load()` throws `invalid_key_store` for a `read()` that fails or returns a non-string, and for a ring that is not JSON, holds a key that is not base64url or is shorter than 32 bytes, or names a `current` it lacks. The error's message is fixed text and the error has no cause, so it never holds the secret's text, a key id, a key or the error `read()` threw. To find which rule a ring breaks, check the secret itself. The store imports no Node module, so a Cloudflare, AWS or Vercel adapter only has to supply `read`. On AWS, `secretsManagerKeyStore()` is that adapter ([below](#on-aws-dynamodb-eventbridge-scheduler-and-secrets-manager-hold-the-harnesss-state)).

The owner rotates such a ring with the platform's own tooling: add a new key and make it current, then remove an old key once no waiting request names it. `rotateKeys(store)` and `pruneKeys(store, inUse)` call a store's `rotate()` and `prune()` when it has them. On a store without them they reject with `key_store_read_only`, whose message names the platform's secret tooling (by default "such as wrangler secret put, aws secretsmanager put-secret-value or vercel env"; pass `platformHint` for your own text). 
`keyStoreConformanceCases(factory)` and `runKeyStoreConformance(factory)` in `@buildanagent/harness/testing` check a store with five cases. `load()` returns a usable ring, returns the same ring twice, and gives a ring that signs and verifies through `hmacSigner()`. `rotate()` keeps the old key loadable, and `prune()` keeps the current and in-use keys and returns the ids it removed. The rotate and prune cases skip with a reason when a store leaves the methods out. Run `runKeyStoreConformance(factory)` against any store you write.



## A receipt shows what a turn did, and outlives the log

A session log can expire or be purged, but someone may still ask next year who allowed a purchase. A receipt answers from one signed record of the turn. Set `receipts`, and the harness signs one with your Ed25519 key and passes it to your store:

```ts
import type { ApprovalSigner, SignedReceipt } from "@buildanagent/agent-safety";
import { createHarness, type HarnessOptions } from "@buildanagent/harness/server";

/** Where the app keeps its receipts. A real one is a table with the receipt's id as its key. */
export const receiptsById = new Map<string, SignedReceipt>();

/** Creates a harness that writes receipts. `signer` comes from `ed25519Signer()`. */
export function harnessWithReceipts(options: HarnessOptions, signer: ApprovalSigner, secrets: readonly string[]) {
  return createHarness({
    ...options,
    receipts: {
      signer,
      // Keep the first receipt with an id: after a crash, the harness may pass the same one again.
      store(receipt) {
        const held = receiptsById.get(receipt.receiptId) ?? receipt;
        receiptsById.set(receipt.receiptId, held);
        return held;
      },
      secrets: () => secrets,
      // The harness tries again with the session's next turn.
      onError: ({ error }) => console.error("A receipt was not stored", error),
    },
  });
}
```

[The agent-safety page](https://github.com/laudebugs/buildanagent/blob/main/packages/agent-safety/README.md#a-signed-receipt-shows-what-an-agent-did-and-why) explains the seven steps of a receipt and how anyone with the public key checks them.

### What gets a receipt, and when

- **Turns.** A turn gets one receipt when a call may have changed something outside, or when a call was refused. A turn that only read gets none.
- **Your own calls and reruns.** Each [code call](#code-runs-a-side-effect-through-the-same-pipeline-and-pause-as-the-model-with-no-model-call) that acted or was refused gets its own, and so does each command that a person was asked to let [run again outside the sandbox](#a-denied-command-becomes-a-signed-request-and-an-approved-one-reruns-once). A call that your code makes while a turn runs gets its receipt when the turn ends.
- **A turn that waits.** The receipt is written when the turn ends. If the agent buys something and then asks a question, the purchase has no receipt until you answer or the session goes on without you. If nobody goes on, it never gets one. The log has the purchase from the start.
- **A turn with two receipts.** If you go back to a question that the session had left behind and answer it, the turn gets a second receipt with only what is new. Both have the same `turnId`.
- **Turns from before.** A turn that began before you set `receipts` gets none. The log notes where receipts start and stop.
- **A copied session.** A fork starts a series of its own. What ran before the copy is only in the original's receipts, and what each copy does afterwards is in its own.
- **A helper's session.** The receipts of a session made with `Session.child()` name the call that started it, by the id that the parent's receipt gives that call. They are written when the parent's turn ends, and wait as long as that turn does. A helper that goes on after that writes its later receipts itself. Give the helper's harness `receipts` too, or it has none. After a crash, the parent's harness writes what is missing, so register the helper's tools there as well. A tool that it doesn't know counts as one that may have changed something.

### What a receipt says

- **The model's reads.** A read that ran isn't listed. If your [checks](#createchecks-judges-calls-and-asks-a-person-when-a-check-cant-decide) relied on one, its facts stand in the evidence step, because that step holds what your app gave the checks.
- **Evidence and checks.** They show the last decision on each call. Before a turn waits for a person, the log saves what the checks saw and said, so another process can show it too. It does the same when a receipt can't be written at the end of a turn. Two things can still lose it, and then both steps say `lost`. One is a crash. The other is that `secrets` fails or doesn't answer at that moment, and the process ends before a later try succeeds. A purge of the call deletes it too, and the steps then say the same.
- **An input that your code changed.** The receipt shows the input that the tool got, not the one that the model wrote. The log saves a changed input before the tool runs, so a crash doesn't lose it.
- **A tool that says it was refused.** The receipt ignores that claim unless something else shows the refusal, such as a rule, a person's answer or the harness itself. The effect step then says `not_reported` and holds the tool's text.
- **A text of your app.** Input with `inputOrigin: "operator"`, such as a scheduled task, stands in the goal with `writtenBy: "app"`. Mark what you send during a turn in the same way, with `run.steer(text, { inputOrigin: "operator" })`. Without the mark, the text counts as the person's.
- **Long results.** A receipt holds a result as the log does, cut to the same length.

### When a receipt is missing or can't be stored

- **After a crash.** The session's next turn first writes each missing receipt, with today's key and store. An action that the crash cut off has the outcome `unknown`. The new receipt has the id of the lost one, so keep the first receipt with an id and return the one you hold.
- **When your store fails.** The turn still succeeds, because the action has happened. `onError` gets the error and the finished receipt, once in each process. The log keeps the signed receipt, and the end of each later turn passes the same one to `store` until it succeeds. New receipts don't wait for it, so your store can get them in another order. If the log can't keep what a later try needs either, `onError` hears of that as a second failure.
- **When a function doesn't answer.** The harness waits up to `timeoutMs` for each answer of `store`, `secrets` and the signer: 5 seconds, unless you set another limit. A `store` or a signer that didn't answer isn't asked again for any receipt that the same turn writes, not for its helpers either. The turn then goes on, and `onError` gets the code `receipt_timeout`. Stopping the turn ends the wait too: all its receipts together then have one more second.
- **When a secret can't be removed.** `secrets` returns the known secrets to blank out, as [`scrubSecrets()`](#credentials-and-sandboxes-the-sandbox-holds-none-and-an-authenticated-action-runs-on-the-host) does in the log. If it throws, no new receipt is signed or stored, and no text goes into the log. `onError` gets the error, and the session's next turn tries again. A tool whose input your code changed runs all the same, and the log then says only that the input changed.
- **Data that you delete.** A receipt keeps its text when you purge the log or let a session expire. If you must delete someone's data, delete it from your receipt store too. The rest of the series then shows a gap where the receipt was. A purge also empties the log's copy of a receipt that your store has yet to take, if the deleted call may be in it. Your store then never gets that receipt. The end of the session's next turn tells `onError` so once, with the code `receipt_purged` and the receipt's id. A receipt that wasn't signed yet is still written, but without what the purge deleted. To make that possible, the purge notes in the log which calls it purged, but nothing of what they held.

## Every removable component has one ablation switch and one header hash

`@buildanagent/harness/ablation` defines `AblationConfig`—one switch per removable component—along with `DEFAULT_ABLATION`, `defaultAblation()`, `validateAblation()`, `ablationHash()` and `credentialEnvOf()`. `AblationConfig` omits the session log, permission pipeline and protocol because they form the harness's non-removable spine.

Build a config with `defaultAblation(overrides)` and pass `ablation` to `createHarness()` to stamp `ablationHash(ablation)` into `session_header.ablationHash` and `ablation.sandbox` into `env_stamp.sandbox`. Safety components fail safe when turned off: `credentialProxy: false` makes `credentialEnvOf()` return `{}` so tools receive no credentials, and `sandbox: "none"` throws `unsafe_sandbox_not_acknowledged` unless you pass `unsafe: true`.

By default every component runs:

| Flag | Default | When off (or changed) |
| --- | --- | --- |
| `context.write_cap` | `true` | Stores tool results uncapped without spilling. |
| `context.mask` | `true` | Leaves older tool results unmasked in the request view. |
| `context.summarize` | `true` | Skips between-turn summarization. |
| `context.mid_turn` | `true` | Skips mid-turn compaction. |
| `context.overflow_retry` | `true` | Skips overflow retry on the turn. |
| `mcp` | `true` | Omits MCP tools, turn boundaries and MCP-tier extension records. |
| `extensions.inProcess` | `true` | Omits in-process extension tools and extension records. |
| `extensions.mcp` | `true` | Omits MCP-tier extension tools, turn boundaries and extension records. |
| `extensions.skills` | `true` | Omits skills from the harness and skips `skill_loaded` entries. |
| `toolSearch` | `true` | Omits `tool_search` from active tools. |
| `credentialProxy` | `true` | Returns `{}` from `credentialEnvOf()` so tools receive no credentials. |
| `telemetry` | `true` | Drops events to harness and turn observers. |
| `completionCheck` | `true` | Skips post-turn `completion_check` entries. |
| `sandbox` | `"os"` | Sets `env_stamp.sandbox` to the chosen tier; `"none"` requires `unsafe: true`. |

## One portability suite tests all eight target seams

`@buildanagent/harness/testing` exports `portabilityConformanceCases()` and `runPortabilityConformance()` to verify all eight portable seams of a deployment target. The module also exports standalone runners for the seven harness seams, while `effectStore` reuses `effectStoreConformance()` from `@buildanagent/agent-safety/testing`:

| Target field | Seam | Standalone runner |
| --- | --- | --- |
| `store` | `SessionStore` | `runStoreConformance()` |
| `lock` | `SessionLock` | `runLockConformance()` |
| `scheduler` | `Scheduler` | `runSchedulerConformance()` |
| `keyStore` | `KeyStore` | `runKeyStoreConformance()` |
| `sandbox` | `SandboxClient` | `runSandboxConformance()` |
| `egress` | `EgressPolicy` | `runEgressConformance()` |
| `transport` | Protocol transport | `runTransportConformance()` |
| `effectStore` | `EffectStore` | `effectStoreConformance()` (`@buildanagent/agent-safety/testing`) |

`runEgressConformance()` checks `EGRESS_DENIED_TARGETS` so every backend refuses non-allowlisted hosts, loopback addresses (`127.0.0.1`, `[::1]`, `localhost`) and cloud metadata endpoints (`169.254.169.254`, `[fd00:ec2::254]`, `metadata.google.internal`, `100.100.100.200`). None of the suites import Node modules, so local Node, Cloudflare, AWS and Vercel targets run the same cases. Pass your target's seam factories to `runPortabilityConformance(target)` to verify a new backend.

## On Cloudflare, one Durable Object holds the log, the lock, the wakes and the sockets

`@buildanagent/harness/cloudflare` puts five of the portable seams in a Durable Object, so an agent server runs on Cloudflare with nothing outside the object but the model and the sandbox. Each adapter takes the object's `ctx.storage`, or its sockets, by their shape, so the module imports neither Node nor Cloudflare's own types. The storage must be SQLite-backed, which is what `new_sqlite_classes` in a Wrangler migration gives:

| Seam | Adapter | What it keeps in the object |
| --- | --- | --- |
| `SessionStore` and `SessionIndex` | `doSqliteStore(storage)`, `doSqliteIndex(storage)` | one row per entry, and one per session pointer |
| `SessionLock` | `doLock(storage)` | one row per held session: a random token and a lease |
| `Scheduler` | `doAlarmScheduler(storage)` | one row per pending wake, with the object's one alarm set to the earliest |
| `KeyStore` | `workerKeyStore(env.APPROVAL_KEYS)` | nothing: it reads a Worker secret or a Secrets Store binding |
| Transport | `webSocketHibernation({ dispatcher })` | each socket's `initialize` and opened, created or forked sessions, in the socket's attachment |

```ts
import { type DurableStorageLike, doSqliteStore } from "@buildanagent/harness/cloudflare";

declare const storage: DurableStorageLike; // a SQLite-backed Durable Object's ctx.storage
const store = doSqliteStore(storage);
```

`examples/cloudflare-session-object.ts` builds the whole server: a harness that signs approvals with the Worker secret's ring, and a dispatcher over the store, the index and the lock. The object's own `webSocketMessage()`, `webSocketClose()` and `webSocketError()` forward to `sockets`, and its `alarm()` calls `wakes.alarm()`.

### The store and the lock rely on one event at a time, and their SQL is conditional as well

A Durable Object runs one event at a time, and SQL calls in it complete synchronously. `doSqliteStore()` runs an append's reads, its checks and its inserts inside one `transactionSync()` with no `await` between them, so no other request runs in the middle and a failed append writes none of its batch. An append reads only the rows its batch names and the log's last row, so it costs the batch and not the log. `doLock()` takes a hold with one `INSERT … ON CONFLICT DO UPDATE … WHERE lease_until < now RETURNING`, so a second writer gets `"would_block"` at once, and only a lapsed lease is taken over. A lapsed lease is the only staleness rule, because an object has no process id to check. The tests send 16 concurrent requests to one object: one wins the lock, and one of 16 appends that expect the same tail is written while 15 get a `ConflictError`.

### A wake is a row until its handlers return, so a failed delivery comes back

An object has one alarm, so `doAlarmScheduler()` stores every wake as a row and sets the alarm to the earliest. Call its `alarm()` from the object's `alarm()` method: it delivers each due wake to the `onWake()` handlers and deletes the wake once they return. A handler that throws keeps its wake, which is delivered again after `retryMs` (30 s by default), so a long outage can't use up Cloudflare's six alarm retries and lose the wake. Wakes are therefore at least once, as the `Scheduler` seam promises. A wake that an earlier handler cancels in the same run is skipped, not delivered. A due wake is deleted once the handlers registered at that moment return, even when there are none, so register in the object's constructor every handler whose wakes must survive an eviction. The scheduler owns the object's alarm, so nothing else in the object may call `setAlarm()`. An alarm handler runs for at most 15 minutes, so a handler should run one step of a turn and ask for another wake.

### The key ring stays in a Worker secret, and no store object holds its text

`workerKeyStore(secret)` wraps `secretKeyStore()` over a Worker secret's string or a Secrets Store binding's `get()`. It has no `rotate()` or `prune()`: change the ring with `wrangler secret put`, or `wrangler secrets-store secret update` for a binding, and pass `CLOUDFLARE_PLATFORM_HINT` to `rotateKeys()` and `pruneKeys()` so their error names those commands. The secret lives only inside the store's reader function, so `JSON.stringify()` of the store prints `{}`, and every error the store throws is fixed text with no cause.

### A client keeps its socket through hibernation, and the bridge replays its connection

With the Hibernation API, the runtime may evict an idle object while its clients stay connected, and the next frame runs the constructor again with empty memory. `webSocketHibernation()` therefore records each connection's `initialize`, keeping only its opt-ins to experimental methods, and up to 8 sessions it opened, created or forked in the socket's attachment, bounded to fit Cloudflare's 16,384 serialized bytes. When a frame arrives on a socket the object no longer serves, the bridge starts a new `webSocketTransport()` and replays the `initialize` and each `session/open` under ids of its own before that frame. A session that had no entries yet is created again. The client never sees the replay's answers, and its next command works as before. A running turn keeps the object in memory, so no turn spans an eviction. An `identity` in the bridge's `transport` options binds every socket the bridge serves to that one user, which fits an object that serves one user. A socket served again after an eviction is bound to that user too. The bridge has no identity per socket.

### The suite runs in workerd offline, and a live run on a real account is opt-in

`test/cloudflare/cloudflare.test.ts` runs every case of the portability suite in a Durable Object of its own, in workerd through Miniflare, with every outbound request refused and the refusals asserted empty. Six seams run there: the store, the lock, the scheduler, the key store, the transport through the hibernation bridge, and agent-safety's `durableObjectEffectStore()`. Four cases skip, each for a reason a Durable Object makes true: the two torn-line cases, because a row can't be torn, and rotate and prune, because the key store is read-only. The sandbox and egress seams belong to the Cloudflare sandbox backend. The same test file checks the real alarm, a socket whose object lost its memory, and a smoke test that loads pi-schema, `@cfworker/json-schema` and the MCP client inside workerd. [The live run](https://github.com/laudebugs/buildanagent/blob/main/packages/harness/docs/cloudflare-live-run.md) deploys the same Worker to your own account, and never runs in CI.

## On AWS, DynamoDB, EventBridge Scheduler and Secrets Manager hold the harness's state

A Lambda function keeps no disk and no timer between invocations, and it stops after 900 seconds, so a harness on AWS keeps its session log, its lock, its wakes and its key ring in AWS services. Three subpaths supply four seams, and each adapter takes an AWS SDK v3 client that the host makes, so the adapters never read credentials themselves. The AWS target passes the portability suite offline, against in-process fakes of the three services, and an opt-in live run checks the adapters against a real account:

| Subpath | Export | Seam | AWS service |
| --- | --- | --- | --- |
| `./aws/dynamodb` | `dynamoStore(client, { tableName })` | `SessionStore` | DynamoDB |
| `./aws/dynamodb` | `dynamoLock(client, { tableName })` | `SessionLock` | DynamoDB |
| `./aws/scheduler` | `eventBridgeScheduler(client, { targetArn, roleArn })` | `Scheduler` | EventBridge Scheduler |
| `./aws/secrets-manager` | `secretsManagerKeyStore(client, { secretId })` | `KeyStore` | Secrets Manager |

The effect store, the fifth state seam, is `dynamoEffectStore()` in `@buildanagent/agent-safety/stores/dynamodb`. The example in `examples/aws-runner.ts` builds the four seams from the host's clients:

```ts
export function awsSeams(clients: AwsClients, names: AwsNames) {
  return {
    store: dynamoStore(clients.dynamo, { tableName: names.table }),
    lock: dynamoLock(clients.dynamo, { tableName: names.table }),
    scheduler: eventBridgeScheduler(clients.scheduler, { targetArn: names.runnerArn, roleArn: names.schedulerRoleArn }),
    keys: secretsManagerKeyStore(clients.secrets, { secretId: names.keySecretId }),
  };
}
```

### The store commits a batch of any size with one conditional put of the session's head

A DynamoDB transaction holds at most 100 actions, but `migrateSession()` and `purgeSession()` append a whole log in one call, so the store stages and then commits instead of using a transaction, and an append is whole whatever its size. `dynamoStore()` needs a table with a string partition key `pk` and a string sort key `sk`, which the lock may share. A user's sessions share one partition, and an optional `namespace`, such as `staging`, keeps one deployment's items apart from another's in the same table. Each session has a head item and one item per entry, and every read is strongly consistent. An append runs in two steps:

1. **Stage.** It writes the batch's entries as new items, 25 to a `BatchWriteItem`, each under a sort key that names the append's own random batch id. It resends any request that DynamoDB leaves unprocessed, and after eight tries it throws `aws_write_incomplete`.
2. **Commit.** It puts the head on the condition that the head is absent or still names the batch the append read. The new head names this batch, and every entry item names the batch before it, so a reader walks from the head back through the log.

A reader follows only the head, so items that no head reaches are never read as the log. A writer that loses the commit deletes its staged items. It then reads the log again and appends after the winner, or throws a `ConflictError` when its `expectedLastId` went stale. A process that dies between the two steps leaves orphan items, which `load()` skips and `delete()` removes. Like every write, `delete()` belongs under the session's lock, because an append staged during a delete may leave its items behind. When a response is lost and the SDK resends the commit, the store recognises its own put by the batch id that the failed condition returns. It caches the log state of the 64 sessions used last and checks the cache against the head on every append, so another process's commit is seen at once. An entry's item must stay under DynamoDB's 400 KB limit, so `maxEntryBytes` may be at most `MAX_DYNAMO_ENTRY_BYTES` (300 KiB). The store has no torn line to skip, so the suite's two torn-line cases skip.

### The lock is one lease item, taken and renewed by conditional updates on the caller's clock

`dynamoLock()` keeps one lease item per session. Each change to the item is one `UpdateItem`, and its condition decides the race:

- **Acquire** needs the item to be absent, released, or past its `leaseUntil` on the caller's clock. It writes a new token and a lease end of `now() + leaseMs`, and adds one to the item's `fence`. Otherwise `acquire()` returns `"would_block"` at once. Of many acquires at once, DynamoDB lets exactly one condition pass.
- **Renew** runs every `renewMs` through a `ProcessScheduler`, by default one of the lock's own. It needs the item to still hold this hold's token, so a holder that lost its lease can't extend a successor's.
- **Release** clears the token on the same condition and keeps the item, so `fence` only grows. `DynamoLockHandle.fence` gives the number to a host that guards another system's writes, so that system can refuse an older writer.
- **Lost responses.** The SDK resends an acquire whose response was lost. The resent update fails its condition, and the lock reads its own token in the returned item and keeps the hold.

A lapsed lease is the only staleness signal, because no host can check another host's process. Lease ends are compared on the clock of the host that acquires, so clock skew between hosts shortens the lease. `held()` therefore turns `false` `maxClockSkewMs` (default 1 second) before the lease end on the holder's own clock, and once `false` it stays `false`. It also turns `false` when a renewal finds another token or the scheduler refuses a renewal. Set `leaseMs` above `renewMs` plus the slowest renewal plus `maxClockSkewMs`. The defaults are a 30-second lease renewed every 10 seconds, and `dynamoLock()` refuses a `renewMs` plus `maxClockSkewMs` that reaches `leaseMs`. The lock does not depend on DynamoDB's time to live, because TTL deletes an expired item only within a few days. The lock is a liveness guard and not the only fence: the store's `expectedLastId` still refuses a second writer.

### A wake is a one-time schedule, and `deliverWake()` holds an early one until its time

`eventBridgeScheduler()` turns `wake(at, id)` into an EventBridge Scheduler one-time schedule in `groupName` (default `default`). The schedule invokes `targetArn`, the runner, through `roleArn`, and an optional `deadLetterArn` receives a wake whose every invocation failed. The schedule's name is a SHA-256 hash of the id plus the wake's time in milliseconds, so the name never holds the id, and asking twice for the same id and time is one wake. Its `at()` expression is in UTC and rounded up to the second. A time sooner than five seconds from now becomes five seconds from now. Request latency and a host clock a little behind AWS's therefore never send a time the service sees as past. Its flexible time window is off, and it deletes itself once it has run. Its input is a `WakeEvent`, `{ type: "buildanagent.wake", version: 1, sessionId, at }`, which keeps the exact time asked for. `cancel(id)` lists the group's schedules whose names start with the id's hash and deletes each one. It reads every page before it deletes anything, and a schedule that has already run is no error.

EventBridge Scheduler invokes a target with 60-second precision, so a wake can reach the runner before its time. The runner passes each event to `deliverWake(event, handler)`, which reads it with `parseWakeEvent()`, waits until the wake's time on the host's clock and then calls the handler. It refuses, with `invalid_wake_event`, an event that is not a wake or one more than `maxEarlyMs` (70 seconds) early, and refuses a `maxEarlyMs` that is not a finite number of at least 0 with `invalid_aws_options`. Give the function a timeout longer than that wait plus its own work. A wake is at-least-once, so the handler must treat a second wake as harmless. A wake can also meet the session's lock still held, either by the invocation that asked for it or by one that crashed with its lease live. The example's handler then asks for another wake after the lease could end instead of dropping it:

```ts
export function wakeHandler(seams: ReturnType<typeof awsSeams>, resume: (key: SessionKey) => Promise<void>) {
  return (event: unknown) =>
    deliverWake(event, async (id) => {
      const [userId, sessionId] = JSON.parse(id) as [string, string];
      const lock = await seams.lock.acquire({ userId, sessionId });
      // Another invocation holds the session: one that asked for this wake and hasn't let go yet, one that crashed with
      // its lease still live, or a duplicate. A wake after the lease could end comes again, so no step is left undone.
      if (lock === "would_block") return seams.scheduler.wake(new Date(Date.now() + AFTER_LEASE_MS), id);
      try {
        await resume({ userId, sessionId });
      } finally {
        await lock.release();
      }
    });
}
```

Because Lambda stops at 900 seconds, a long task must checkpoint and wake: each invocation runs one step from the log, asks for a wake and returns. The lock's renewals stay on an in-process timer, because a 10-second renewal is finer than the scheduler's minute.

### The key store reads AWSCURRENT, and no error it throws holds the secret

`secretsManagerKeyStore()` is a `KeyStore` with `load()` only. Each `load()` calls `GetSecretValue` for the `AWSCURRENT` version, or `versionStage`, and parses the secret's string as `secretKeyStore()` does. Rotate with `aws secretsmanager put-secret-value`, which makes the new value `AWSCURRENT` and the old one `AWSPREVIOUS`. Keep an old key in the new value until no waiting approval names it. `rotateKeys()` and `pruneKeys()` reject with `key_store_read_only`. A failed `load()` throws `invalid_key_store` with fixed text plus the AWS error's name, such as `AccessDeniedException`, and only a name of letters alone is repeated. The error has no cause, because an SDK error's message can repeat request parameters. A value that is binary, or a string that is not a usable ring, is refused with fixed text that quotes none of it. The SDK marks `SecretString` as sensitive, so its own logger redacts the value.

### Each seam needs a few IAM actions on one resource

Give the runner's role these actions and no others:

| Seam | Actions | Resource |
| --- | --- | --- |
| `dynamoStore()` | `dynamodb:GetItem`, `PutItem`, `Query`, `BatchWriteItem`, `DeleteItem` | the table's ARN |
| `dynamoLock()` | `dynamodb:UpdateItem` | the table's ARN |
| `eventBridgeScheduler()` | `scheduler:CreateSchedule`, `scheduler:DeleteSchedule` | `arn:aws:scheduler:<region>:<account>:schedule/<group>/*` |
| `eventBridgeScheduler()` | `scheduler:ListSchedules` | `*`, because the action has no resource type |
| `eventBridgeScheduler()` | `iam:PassRole` on `roleArn`, with `iam:PassedToService` set to `scheduler.amazonaws.com` | the scheduler role's ARN |
| `secretsManagerKeyStore()` | `secretsmanager:GetSecretValue`, plus `kms:Decrypt` on a customer managed key | the secret's ARN |

The scheduler role that `roleArn` names trusts `scheduler.amazonaws.com` and may call `lambda:InvokeFunction` on the runner. Where users share a table, a `dynamodb:LeadingKeys` condition can limit each role to its own partitions. The runner never needs `secretsmanager:PutSecretValue`, so it can't change the key ring.

### The opt-in live run checks the adapters against the owner's account

`scripts/aws-live.mjs` runs the suite's store, lock and key store cases against a real table and a real secret, and checks that a wake becomes one self-deleting schedule that a cancel removes. It runs only when the owner starts it, never in CI or in `pnpm test`: it refuses to start unless `HARNESS_AWS_LIVE=1` is set, and whenever `CI` is set. It needs a table with `pk` and `sk`, a secret that holds a ring, a schedule target and a scheduler role:

```sh
pnpm --filter "@buildanagent/harness..." build
HARNESS_AWS_LIVE=1 HARNESS_AWS_TABLE=<table> HARNESS_AWS_SECRET_ID=<secret> \
  HARNESS_AWS_SCHEDULER_TARGET_ARN=<runner arn> HARNESS_AWS_SCHEDULER_ROLE_ARN=<role arn> \
  node packages/harness/scripts/aws-live.mjs
```

The AWS SDK finds credentials and the region in the usual places, such as `AWS_PROFILE` and `AWS_REGION`, and `HARNESS_AWS_SCHEDULER_GROUP` names a schedule group other than `default`. The script prints case names, verdicts and error messages, never a value it read from AWS. It writes under namespaces of its own run and deletes them at the end, so its role also needs `dynamodb:Scan` and `scheduler:GetSchedule`. The run exits 0 when every case passed.

## On Vercel, Postgres holds the log and the lock, and each wake is one Workflow run

A Vercel Function stops after its maximum duration and starts cold on another instance, so a run's state and its wakes must live outside the function. `@buildanagent/harness/vercel` supplies four of the eight portable seams for that host, and each passes the portability suite offline. `postgresStore()` keeps the session log in Postgres, and `postgresLock()` keeps one lease row per session. `workflowScheduler()` turns each wake into a Vercel Workflow run, and `envKeyStore()` reads the approval key ring from a secret environment variable. The entry imports no Postgres driver and no Workflow SDK code: you pass in a client with `query(text, values)` that resolves to `{ rows }`, such as `pg`'s `Pool` or Neon's serverless `Pool`, and the SDK's own functions. The sandbox and egress seams on Vercel belong to the Vercel Sandbox backend, which this entry leaves out.

**Why Postgres.** Three Postgres properties carry the store and the lock. First, the store's compare-and-swap on the last entry is one `INSERT` against the primary key on user, session and `seq`. Second, the lease and its fence are one atomic `INSERT … ON CONFLICT DO UPDATE … WHERE`, timed on the database's clock. Third, the same schema runs on any Postgres. The [harness plan](https://github.com/laudebugs/buildanagent/blob/main/docs/plans/build-harness.md#48-stage-8-makes-the-harness-portable-to-cloudflare-aws-and-vercel-added-2026-11-18) names a Postgres store and lock for Vercel, and the [portable-agents report](https://github.com/laudebugs/buildanagent/blob/main/docs/research/deployment/portable-agents.md)'s Vercel row lists "Marketplace Postgres or Redis, or a Workflow SDK world" without a reason to pick one. A Redis or Vercel KV store would be a separate adapter behind the same interfaces, and it must pass the same conformance suite, `runPortabilityConformance()`.

Run `createPostgresHarnessTables(client)` once, or the statements in `POSTGRES_HARNESS_SCHEMA` as a migration, and build the seams over one client:

```ts
export async function vercelState(client: PgClientLike, env?: Readonly<Record<string, string | undefined>>) {
  await createPostgresHarnessTables(client);
  return {
    store: postgresStore(client),
    lock: postgresLock(client, { leaseMs: LEASE_MS }),
    ledger: postgresWakeLedger(client),
    keyStore: envKeyStore({ name: "HARNESS_KEY_RING", ...(env === undefined ? {} : { env }) }),
  };
}
```

### An append is one `INSERT`, and the primary key on `seq` is its compare-and-swap

`postgresStore(client)` writes each entry as one row of `harness_session_entries`, keyed by user, session and `seq`, with the entry kept as the JSON text it was written as. An append reads the log's tail and the stored entries that share an id with the batch in one statement, so both come from one snapshot. It then applies the same rules as every store: idempotency by id, `expectedLastId`, the header first and the 64 KiB bound. It writes the new entries in one multi-row `INSERT`. Two writers that read the same tail both try to write the same `seq`, so Postgres refuses one `INSERT` whole with a unique violation. The losing append plans again from what is now stored. A stale `expectedLastId` then throws `ConflictError`, and an append with no expected tail lands at the next `seq`; after five lost races it gives up with `ConflictError`. Each statement runs on its own, so the store needs no transaction and works through a pooled client.

A `load()` reads the entries present when it began, 256 rows a page (`pageSize`), and passes each through the protocol's parser, as the JSONL store does. A log in another format throws `unsupported_format`, so you know to run `migrateSession()`, and a row the parser refuses throws `session_corrupt`. `loadRaw()` reads the same rows unparsed. Postgres writes a row whole or not at all, so the torn-line cases of the suite skip.

### A lock is a lease row on the database's clock, with a fence that only grows

`postgresLock(client, { leaseMs, renewMs })` takes a session with one `INSERT … ON CONFLICT … DO UPDATE … WHERE` statement. It inserts the row, or takes over a row whose lease has lapsed, under Postgres's row lock, so of many writers that race for one session exactly one gets a handle. A lapsed lease is the only staleness rule, because no host can check another host's process. The holder renews every `renewMs` (default 10 seconds, or a third of the 30-second lease) through a `ProcessScheduler`, which suits a function that holds the lock for one step. A renewal that finds another writer's token, or a lease already lapsed, ends the hold. `release()` frees the row only while it still carries the hold's token, so a late release never frees the next writer's lock.

Clock skew cannot stretch a lease, for two reasons. First, the database's `clock_timestamp()` sets every lease's start and end, so writers on hosts whose clocks disagree still agree on when a lease lapses. Second, the holder times its own lease on a monotonic local clock from before it sent the statement, so `held()` turns `false` no later than the row's lease ends, whatever the network delay. It also turns `false` when renewals keep failing. Only a difference in how fast two clocks run can matter then, which is far smaller than any lease. Keep `renewMs` well below `leaseMs`, so a renewal's round trip to the database fits inside the lease. Each handle is a `PostgresLockHandle` with a `fence`, a number that grows on every acquire of the session, because a released row keeps its count. Pass it to any resource that can refuse a lower number. The session log needs no fence: its expected-last-id check already refuses an append from a writer whose tail is out of date.

### A wake is a Workflow run that sleeps, and its turn runs in one step

`workflowScheduler({ ledger, start, resumeHook })` records each wake as a row of `harness_wakes` through `postgresWakeLedger(client)`. It then starts one Workflow run with a `WakeRequest` of plain data: the id, the time, the row's nonce and a hook token made from all three. The run's body is `runWakeWorkflow()` from `@buildanagent/harness/vercel/workflow`, which imports nothing, so the Workflow SDK's bundler can place it in a workflow bundle. It waits with the SDK's `sleep()` and races that sleep against a hook made with `createHook()`. When the time comes, it calls your step once, and the step calls `deliverWake()`. The turn therefore runs inside one step, and the engine records the step's result rather than replaying a model call: one step per `continueRun`, never the inner loop. Your app holds the workflow and the step:

```ts
export async function harnessWake(request: WakeRequest) {
  "use workflow";
  return runWakeWorkflow(request, { sleep, createHook, deliver: deliverHarnessWake });
}

export async function deliverHarnessWake(request: WakeRequest) {
  "use step";
  const { connect, onWake } = app;
  if (connect === undefined || onWake === undefined) throw new Error("set app.connect and app.onWake first");
  return deliverWake(request, { ledger: postgresWakeLedger(connect()), handler: onWake });
}
```

Give the harness `workflowScheduler()` with `start: (request) => start(harnessWake, [request])` and `resumeHook`, both from `workflow/api`; `examples/vercel-wake.ts` holds the whole file. The ledger makes `cancel(id)` exact across instances. `cancel()` removes the id's rows, so a run that wakes later finds no row and delivers nothing, and it resumes each run's hook so the run ends at once instead of sleeping on; such a run reports `"cancelled"`.

A wake is at-least-once. A wake asked for twice while it is pending keeps its row's nonce, so it may start two runs, and the second finds the token taken and ends without delivering. A wake asked for again after a cancel, or by its own handler, gets a new nonce and so a new token, so its run never meets the old run's hook and the old run's delivery never removes it. A handler that throws leaves the row in place, so the SDK's retry of the step delivers it again, and the handler must treat a second delivery as harmless. A row whose retries all fail stays until `cancel()` removes it. The id is the ledger's only key, as with every `Scheduler`, so a host that serves several users puts the user in the id. Because the turn runs in a step, its function's maximum duration bounds one turn, and a cold start costs a reload of the log from Postgres; nothing waits in memory.

### The key ring comes from a secret environment variable, and nothing shows its value

`envKeyStore({ name })` is `secretKeyStore()` over one variable, by default `HARNESS_KEY_RING`, read at every `load()`. It has no `rotate()` or `prune()`, so change the variable with `vercel env` and redeploy, keeping an old key in the ring until no waiting request names it. A function reads the value its deployment was built with. A missing or empty variable throws `invalid_key_store` with the variable's name; a value that is not a usable ring throws it with fixed text and no cause. The store keeps no copy of the value, so neither its `inspect()` output, its JSON nor any error it throws holds the key.

### The live run checks the adapters against your own Postgres, and only you start it

`pnpm --filter @buildanagent/harness live:vercel` runs the suite's store, lock, key store and effect store cases against a real database, then checks that a lease lapses on the database's clock and that the wake ledger round-trips. It runs only with `HARNESS_LIVE_VERCEL=1` and `DATABASE_URL` set, so CI and `pnpm test` never start it. Build first with `pnpm --filter "@buildanagent/harness..." build`, and use the database's unpooled connection string, because the run sets a `search_path` on each connection. It stops before it creates a table if a connection is not in its own schema, and it names that schema in every table it empties. It reads `DATABASE_URL` only to connect and never prints it. It works in a schema of its own, `harness_live_<random>`, which it drops at the end, and its key store case uses a ring it makes, not yours. The Workflow side needs a deployed app: deploy `examples/vercel-wake.ts`, ask for a wake a minute ahead, and check that `onWake` ran once.

## The triage capstone runs the SDK's support agent on the harness, and a second process answers its pause

`examples/triage-session.ts` runs the SDK's support-triage agent on the harness, with its tools in `examples/triage-tools.ts`. The registry holds two tools, `lookup_customer` and `escalate`, and no built-in tool, so each request offers those two and the output tool `submit_triage`. The pipeline allows the lookup and asks before an escalation. A deny rule added after the pause wins over an allow a person gave before it.

`triageHarness({ model, signer, registry, policy })` builds the harness. `startTriage(run, ticket)` runs the first turn, which ends `awaiting_approval` when the model asks to escalate. `answerTriage(run, answers)` resumes the turn from any process that can open the session and load the key ring. The customer travels as the turn's host context, so the lookup reads the signed-in customer and never the model's arguments.

The package's capstone test checks the rows of the harness plan's capstone table on a scripted model. It covers the approved, rejected and policy-changed cases, a byte-identical playback, a checkout and a long session that compacts once. It also scans every entry and span for planted secrets, and kills the process after the pager accepts a page to check that the resume reconciles to `applied`. The CLI's tests resolve the same pause from a second `buildanagent rpc` process. The recorded sessions and their model pairs are in `test/fixtures/capstone/`, for an offline replay suite.
