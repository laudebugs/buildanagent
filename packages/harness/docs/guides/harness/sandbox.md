# A sandbox confines commands and keeps credentials out

How a sandbox policy limits the folders and hosts a command may touch, what each backend stops, and how the egress proxy keeps credentials on the host.

You will run an agent's commands in a confined workspace and keep credentials out of it. You need this when an agent runs shell commands, installs packages or reaches the web.

A sandbox is a confined place where commands run, and a credential is a secret such as an API key or a token. By default a sandbox holds no credentials, and you choose whether any reaches it. An authenticated action, such as a push or an API call, runs as a tool in the harness's own process behind the [permission pipeline](permissions.md), or through a route of the egress proxy.

With the egress proxy on the host, the secret stays on the host and the sandbox holds a placeholder. A hosted backend given a credential route behaves differently: it sends the secret to its provider, which adds it outside the sandbox. Both cases are explained below.

## A sandbox policy lists the folders and hosts a sandbox may touch

A backend is one implementation of the sandbox interface, such as `srtSandbox()`; the [API reference](https://docs.buildanagent.fyi/reference/harness.md) documents each one. It provisions a sandbox for one workspace and one sandbox policy. The policy lists the folders the sandbox may read, the folders it may write and the hosts it may reach. The model never changes it. This example allows reads in the workspace and a tool cache, writes only in the workspace and no host:

```ts title="sandbox-fake.ts"
// The agent may read and write its workspace, may only read the shared tool cache, and may reach no host.
const policy: SandboxPolicy = {
  readRoots: [WORKSPACE, "/opt/tool-cache"],
  writeRoots: [WORKSPACE],
  network: { allow: [], deny: [] },
};
```

The example runs on `fakeSandbox()` from `@buildanagent/harness/testing`. The fake keeps its workspace in memory, enforces the policy it is given and starts no program. A real backend replaces it and keeps the same calls. Provisioning creates the workspace with its files:

```ts title="sandbox-fake.ts"
const client = fakeSandbox();
const sandbox = await client.provision({ root: WORKSPACE, files: { "README.md": "# repo\n" } }, policy);
```

`exec()` takes a program and its arguments, with no shell. The command's environment is exactly the `env` you pass, so nothing is copied from the host:

```ts title="sandbox-fake.ts"
// The command's environment is exactly `env`: nothing is copied from the host.
const options = { env: {}, signal: new AbortController().signal, timeoutMs: TIMEOUT_MS };
const shown = await sandbox.exec(["cat", "README.md"], options);
```

A command the policy refuses is a result, not an error. Writing outside the workspace resolves with `{ denied }` and writes nothing. Here the denial reads `filesystem_write` for `/work/outside.txt`, with the reason "the path is outside the write roots":

```ts title="sandbox-fake.ts"
// A write that climbs out of the workspace resolves with the denial instead of an exit code, and writes nothing.
const attempt = await sandbox.exec(["write", "../outside.txt", "escaped"], options);
const denied = "denied" in attempt ? attempt.denied : undefined;
```

A backend that enforces a policy also reads it back, so `provision()` can compare what the sandbox enforces with what you asked for. It throws `SandboxPolicyMismatchError` on any difference:

```ts title="sandbox-fake.ts"
// The sandbox reports the policy it enforces. `provision()` already compared it with the request and would have
// thrown `SandboxPolicyMismatchError` on any difference.
const reported = await sandbox.readBack?.();
```

**Output**

```text
{
  "tier": "os",
  "stops": [
    "mistakes",
    "exfiltration"
  ],
  "output": "# repo\n",
  "denied": {
    "kind": "filesystem_write",
    "target": "/work/outside.txt",
    "reason": "the path is outside the write roots"
  },
  "reported": {
    "readRoots": [
      "/work/repo",
      "/opt/tool-cache"
    ],
    "writeRoots": [
      "/work/repo"
    ],
    "network": {
      "allow": [],
      "deny": []
    }
  },
  "execs": 2
}
```

The example returns this JSON. Its `output` field is the text `cat README.md` printed, `denied` is the refused write, and `reported` is the policy the fake read back. `execs` is 2, because both commands reached the sandbox and its policy refused the write there.

## A backend says what it stops

A tier is the strength class of a backend, such as `none`, `os`, `container` or `microvm`. The type also names `gvisor`, a user-space kernel, which no backend here uses. Each backend reports its tier and the stops it claims.

- `mistakes` are the agent's own errors, such as a write outside the workspace.
- `exfiltration` is sending data to a host that is not allowed.
- A `hostile_process` is a program built to attack the host.

The claims depend on the sandbox policy. A backend claims `mistakes` only when no root is `/`, and `exfiltration` only when `network.allow` holds no entry that opens every host, such as `*`. Only a `microvm` claims to stop a `hostile_process`, because a sandbox that shares your kernel cannot promise it. With a policy that names narrow roots and hosts:

- **`none`**, from `noneSandbox({ unsafe: true })`, stops nothing.
- **`os`**, from `srtSandbox()`, stops mistakes and exfiltration, on Linux only.
- **`container`**, from `dockerSandbox()`, stops mistakes and exfiltration, on Linux only. It mounts only the policy's folders and has no network except a proxy socket you mount.
- **`microvm`**, from `e2bSandbox()` and `vercelSandbox()`, stops all three.

The `none` tier runs a command as you, with the machine's files and network, so use it only on a machine that is already disposable. Leaving out `unsafe: true` is a type error, and a JavaScript caller gets a `HarnessError` with the code `unsafe_sandbox_not_acknowledged`. A backend that cannot start throws `SandboxUnavailableError`. No backend falls back to `none`, because a host must not run unconfined by accident.

## A denied command can become a request for a person

`escalation()` from `@buildanagent/harness/sandbox` decides what happens when a sandbox denies a command. Its `approvalPolicy` option is `never`, `on-request` or `granular`, and `never` asks nobody. Under `on-request`, the harness writes a signed request, and a person's verified answer lets the command run once more in a fresh sandbox. Only the path or host that was denied is added, and the rerun runs at most once. Escalation uses the same signed pause as [permissions](permissions.md).

Some denials are never offered for widening: a path of `/`, a host with a wildcard, and any host that the policy's own deny list closes. The [package README](https://github.com/laudebugs/buildanagent/blob/main/packages/harness/README.md#a-denied-command-becomes-a-signed-request-and-an-approved-one-reruns-once) lists them all.

## Web access goes through an egress proxy or a provider firewall

Egress is traffic that leaves the sandbox. The egress proxy is a program on the host that the sandbox's web requests go through. Not every backend uses it:

- `dockerSandbox()` reaches a proxy you start with `startEgressProxy()` through `proxySocket`, a Unix socket on the host. That proxy may carry credential routes.
- `srtSandbox()` runs a proxy of its own, which allows hosts and takes no credential routes.
- `e2bSandbox()` and `vercelSandbox()` take the same egress policy as their `egress` option and compile it into the provider's firewall. No proxy runs on your host.

The egress proxy enforces route limits that the firewalls do not. E2B adds a route's header to every HTTPS request to the route's host, from every process in the sandbox, whatever the method or path, so it needs `unscopedInjection: true`. Both E2B and Vercel refuse a git route, a route for git over HTTPS, with `invalid_egress_options`.

## The egress proxy refuses every host that is not listed

A proxy you start yourself listens on `127.0.0.1`, and you give the sandbox its address as `HTTPS_PROXY`. It refuses every host that is not on its allowlist with a 403. It writes one log record per request: the host, the method, the status and the byte count. A record never holds a header, a body or a secret.

A tunnel is an HTTPS connection that the proxy relays without reading it. The proxy opens one only to an allowlisted name and port. It resolves each name itself and refuses a name that points at a private, loopback or link-local address, which includes the cloud metadata address `169.254.169.254`.

## A route adds a credential outside the sandbox

A route lets a command in the sandbox call one host without holding its credential. The sandbox sends its request to the proxy and puts a random placeholder where the credential goes. The code calls it a sentinel, in `proxy.sentinels`. The proxy checks the route, the method and the placeholder, swaps in the real secret and forwards the request over HTTPS.

The proxy reads the secret from the host for every request, so a rotated key takes effect at once.

**Figure: With the egress proxy, the sandbox reaches the web only through the proxy.** With the egress proxy, the sandbox reaches the web only through a proxy that holds the secrets and refuses hosts that are not listed.

An egress policy is plain data that names a credential and never holds one. It differs from the sandbox policy, which lists folders and hosts. This egress policy lets the sandbox tunnel to the npm registry and push to branches under `agent/` in one repository, using the credential that the host reads under the name `GITHUB_TOKEN`:

```ts title="egress-proxy.ts"
// A sandbox may tunnel to the package registry. A git route lets it push to branches under agent/ in one repository,
// with the credential that the host reads under the name GITHUB_TOKEN.
const policy: EgressPolicy = {
  allow: ["registry.npmjs.org"],
  routes: [
    {
      kind: "git",
      route: "git",
      host: "github.com",
      repositories: ["acme/app"],
      pushRefs: ["refs/heads/agent/*"],
      credential: "GITHUB_TOKEN",
    },
  ],
};
```

`compileEgressPolicy()` checks the policy and returns what `startEgressProxy()` takes. It throws `invalid_egress_options` for a credential-shaped string, a wildcard or address in `allow`, or a credential name that is not upper case. You pass the function that reads each secret on the host:

```ts title="egress-proxy.ts"
const compiled = compileEgressPolicy(policy, { secret });
const proxy = await startEgressProxy({ ...compiled, log: (record) => records.push(record) });
```

A host that is not in `allow` is refused before the proxy opens a connection. The refusal is an `egress_denied` error, and the log records a 403:

```ts title="egress-proxy.ts"
// The proxy refuses a host that is not in `allow` before it opens a connection.
const refusal = await proxy.fetch("https://evil.example/").then(
  () => "reached it",
  (error: unknown) => (error instanceof Error ? error.message : String(error)),
);
```

The message reads `the egress proxy refused evil.example: not_allowed`. The sandbox holds `proxy.sentinels.git`, a placeholder that is useless to any other server.

## What the egress proxy does not stop

- **A hosted backend's provider holds the secret.** `e2bSandbox()` and `vercelSandbox()` read each route's credential on the host and give it to the provider, which adds it outside the sandbox. The placeholder-only guarantee below holds for the egress proxy, not for them.
- **An allowed credential can still act.** The sandbox holds a placeholder, but it can ask the proxy to use the real secret on that route's host and methods. Scope each route to what the task needs. Use a route only for a narrow, short-lived, low-value credential, such as a repository-scoped token for one run. A credential that can spend money without a cap or reach production data stays in a host-side tool.
- **The proxy does not read responses or inspect TLS.** A route to a service that echoes request headers hands the secret back to the sandbox, so do not route to one.
- **Any process on the host can reach a loopback proxy.** Only a process that knows a route's placeholder can use the route. A Unix socket narrows access to the socket file's permissions.

A git route limits a push to the branches it lists and refuses deletions and tags. It cannot judge what a pushed commit contains.

## Two more guards keep secrets out

`spawnEnv()` builds a spawned program's whole environment from `PATH`, a temporary `HOME`, `TMPDIR`, `LANG`, the variables you list to copy from your own environment, and any values you write yourself.

It refuses to copy a credential-shaped name such as `ANTHROPIC_API_KEY`, so a credential reaches a child only if you write its value yourself in `extra`. `scrubSecrets()` replaces known secrets in a session entry with `[REDACTED]`. Apply it before each append.

Next, connect a client with the [server](server.md).
