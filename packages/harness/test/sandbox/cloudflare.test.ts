// The Cloudflare Sandbox backend, offline, against an in-process fake of a Durable Object's container that plays the
// egress behaviour N50 measured: the portability suite's sandbox and egress seams, the compile to per-host or `*`
// intercepts, the handler's host check against a wrong `Host` header, the credential route, the fail-closed trust step
// and the CA variables on every command.
import assert from "node:assert/strict";
import type { EgressPolicy } from "@buildanagent/harness/credentials";
import { type SandboxPolicy, SandboxUnavailableError } from "@buildanagent/harness/sandbox";
import {
  CLOUDFLARE_CA_ENV,
  CLOUDFLARE_EGRESS_REFUSED_HEADER,
  CLOUDFLARE_HOSTNAME_TARGETS,
  CLOUDFLARE_TRUST_COMMAND,
  type CloudflareEgressProps,
  type CloudflareSandboxOptions,
  cloudflareEgressFetch,
  cloudflareSandbox,
  compileCloudflareEgress,
} from "@buildanagent/harness/sandbox/cloudflare";
import { type EgressFactory, runPortabilityConformance } from "@buildanagent/harness/testing";
import { describe, test } from "vitest";
import { type FakeCloudflare, type FakeCloudflareOptions, fakeCloudflare } from "./fake-cloudflare.js";

const ROOT = "/workspace";
const TOKEN = "Bearer ghp_live_value_that_must_stay_outside_0123456789";
const never = () => new AbortController().signal;

function policy(allow: readonly string[] = [], root = ROOT): SandboxPolicy {
  return { readRoots: [root], writeRoots: [root], network: { allow, deny: [] } };
}

function backend(fake: FakeCloudflare, options: Partial<CloudflareSandboxOptions> = {}) {
  return cloudflareSandbox({
    container: fake.container,
    storage: fake.storage,
    files: fake.files,
    egressHandler: fake.egressHandler,
    ...options,
  });
}

const GITHUB: EgressPolicy = {
  allow: ["registry.npmjs.org"],
  routes: [
    {
      kind: "header",
      route: "github",
      host: "api.github.com",
      methods: ["GET"],
      header: "authorization",
      credential: "GITHUB_TOKEN",
    },
  ],
};

async function withGithub(options: FakeCloudflareOptions = {}) {
  const fake = fakeCloudflare({ secrets: { GITHUB_TOKEN: TOKEN }, ...options });
  const sandbox = await backend(fake, { egress: GITHUB }).provision(
    { root: ROOT },
    policy(["registry.npmjs.org", "api.github.com"]),
  );
  return { fake, sandbox };
}

/** Runs `net-probe` in `sandbox` and returns its exit code and output. */
async function probe(sandbox: { exec: FakeExec }, url: string, method = "GET", host?: string) {
  const result = await sandbox.exec(["net-probe", url, method, ...(host === undefined ? [] : [host])], {
    env: {},
    signal: never(),
  });
  assert.ok(!("denied" in result));
  return result;
}
type FakeExec = (
  command: readonly string[],
  options: { env: Record<string, string>; signal: AbortSignal },
) => Promise<{ exitCode: number; stdout: string; stderr: string } | { denied: unknown }>;

const hosts = (count: number, prefix: string) => Array.from({ length: count }, (_, i) => `${prefix}${i}.example.com`);

describe("the portability suite's sandbox and egress seams", () => {
  const egress: EgressFactory = async () => {
    const fake = fakeCloudflare();
    const sandbox = await backend(fake).provision({ root: ROOT }, policy(["allowed.example.invalid"]));
    return {
      allowedUrl: "https://allowed.example.invalid/",
      probe: async (url) => {
        const result = await sandbox.exec(["net-probe", url], { env: {}, signal: never() });
        const reached = !("denied" in result) && result.exitCode === 0;
        return { allowed: reached, detail: "denied" in result ? result.denied.reason : result.stderr };
      },
      dispose: () => sandbox.dispose(),
    };
  };

  test("the Cloudflare backend passes every case but the process tree, which needs a real container", async () => {
    const report = await runPortabilityConformance({
      sandbox: {
        factory: () => {
          const fake = fakeCloudflare();
          return { client: backend(fake), root: ROOT, symlink: (link, target) => fake.symlink(link, target) };
        },
        options: {
          network: {
            allowed: "allowed.test",
            blocked: "blocked.test",
            command: (host) => ["net-probe", `https://${host}/`],
          },
          // The container gives every command its PATH and HOME (the live run of 2026-11-28 saw both), and the
          // backend adds the CA variables.
          addedEnvironment: ["PATH", "HOME", ...Object.keys(CLOUDFLARE_CA_ENV)],
        },
      },
      egress,
    });
    assert.deepEqual(report.failed, []);
    assert.deepEqual(
      report.skipped.map((entry) => entry.name),
      ["sandbox: an abort and a timeout end the command's whole process tree, and exec settles"],
    );
    assert.ok(report.passed.length >= 25, `expected at least 25 passing cases, got ${report.passed.length}`);
  });
});

describe("the policy compiles to per-host intercepts, or to * past 64 hostname targets", () => {
  test("50 HTTPS-only and 20 both-protocol hosts weigh 90, so they compile to *, not to 70 per-host targets", () => {
    const https = hosts(50, "s");
    const both = hosts(20, "b");
    const plan = compileCloudflareEgress({ allow: [...https, ...both, ...both.map((h) => `${h}:80`)], routes: [] });
    assert.equal(plan.targets, 90);
    assert.equal(plan.wildcard, true);
    assert.deepEqual(
      plan.intercepts.map((i) => [i.call, i.target]),
      [
        ["https", "*"],
        ["all-http", "*"],
      ],
    );
    const [first] = plan.intercepts;
    assert.deepEqual(first?.props.https, [...https, ...both]);
    assert.deepEqual(first?.props.http, both);
  });

  test("64 HTTPS hosts stay per-host and the 65th turns the compile to *", () => {
    const at = compileCloudflareEgress({ allow: hosts(CLOUDFLARE_HOSTNAME_TARGETS, "h"), routes: [] });
    assert.equal(at.wildcard, false);
    assert.equal(at.intercepts.length, 64);
    assert.ok(at.intercepts.every((i) => i.call === "https" && i.target !== "*"));
    const over = compileCloudflareEgress({ allow: hosts(65, "h"), routes: [] });
    assert.equal(over.wildcard, true);
    assert.deepEqual(
      over.intercepts.map((i) => i.call),
      ["https"],
    );
  });

  test("32 both-protocol hosts weigh 64 and fit, and 33 weigh 66 and don't", () => {
    const both = (count: number) => hosts(count, "b").flatMap((h) => [h, `${h}:80`]);
    assert.equal(compileCloudflareEgress({ allow: both(32), routes: [] }).wildcard, false);
    const over = compileCloudflareEgress({ allow: both(33), routes: [] });
    assert.equal(over.targets, 66);
    assert.equal(over.wildcard, true);
  });

  test("a credential route is registered first, with its own handler, even when the hosts compile to *", () => {
    const plan = compileCloudflareEgress({ ...GITHUB, allow: hosts(70, "h") });
    assert.equal(plan.wildcard, true);
    assert.deepEqual(plan.intercepts[0]?.target, "api.github.com");
    assert.equal(plan.intercepts[0]?.props.route?.credential, "GITHUB_TOKEN");
    assert.deepEqual(plan.intercepts[0]?.props.https, []);
    assert.equal(plan.intercepts[1]?.target, "*");
    assert.equal(plan.intercepts[1]?.props.route, undefined);
  });

  test("the intercepts are registered before the container starts, which starts with internet off", async () => {
    const { fake } = await withGithub();
    const kinds = fake.calls.map((call) => call.kind);
    assert.ok(kinds.lastIndexOf("intercept") < kinds.indexOf("start"));
    const start = fake.calls.find((call) => call.kind === "start");
    assert.deepEqual(start?.kind === "start" ? start.options : undefined, { enableInternet: false });
    assert.deepEqual(
      fake.calls
        .filter((call) => call.kind === "intercept")
        .map((call) => (call.kind === "intercept" ? call.target : "")),
      ["api.github.com", "registry.npmjs.org"],
    );
  });

  test("a git route, a port, an upper-case host, an internal name and two routes on one host are refused", () => {
    const route = GITHUB.routes[0];
    assert.ok(route !== undefined && route.kind === "header");
    const refused: EgressPolicy[] = [
      {
        allow: [],
        routes: [
          { kind: "git", route: "git", host: "github.com", repositories: ["a/b"], fetch: true, credential: "T" },
        ],
      },
      { allow: ["example.com:8443"], routes: [] },
      { allow: ["Example.com"], routes: [] },
      { allow: ["localhost"], routes: [] },
      { allow: ["metadata.google.internal"], routes: [] },
      { allow: ["printer.local"], routes: [] },
      { allow: [], routes: [route, { ...route, route: "other" }] },
      { allow: [], routes: [{ ...route, header: "Host" }] },
      { allow: [], routes: [{ ...route, host: "api.github.com:8443" }] },
    ];
    for (const egress of refused) {
      assert.throws(() => compileCloudflareEgress(egress), { code: "invalid_egress_options" }, JSON.stringify(egress));
    }
  });

  test("a policy whose routes alone pass 64 targets is refused", () => {
    const route = GITHUB.routes[0];
    assert.ok(route !== undefined && route.kind === "header");
    const routes = hosts(65, "r").map((host, index) => ({ ...route, host, route: `r${index}` }));
    assert.throws(() => compileCloudflareEgress({ allow: [], routes }), { code: "invalid_egress_options" });
  });

  test("the policy's hosts must be the egress policy's hosts, so a route can't widen the allowlist", async () => {
    const fake = fakeCloudflare();
    await assert.rejects(backend(fake, { egress: GITHUB }).provision({ root: ROOT }, policy(["registry.npmjs.org"])), {
      code: "invalid_sandbox_options",
    });
    assert.deepEqual(fake.calls, []);
  });
});

describe("the handler checks the host it forwards to, not the name that selected it", () => {
  test("a wrong Host header to an allowed name is refused and reaches nothing", async () => {
    const fake = fakeCloudflare();
    const sandbox = await backend(fake).provision({ root: ROOT }, policy(["registry.npmjs.org"]));
    for (const host of [
      "example.com",
      "169.254.169.254",
      "localhost",
      "metadata.google.internal",
      "registry.npmjs.org:8443",
    ]) {
      const result = await probe(sandbox, "https://registry.npmjs.org/", "GET", host);
      assert.notEqual(result.exitCode, 0, host);
      assert.match(result.stderr, /refused 403/, host);
    }
    assert.equal(fake.upstream.length, 0);
    const allowed = await probe(sandbox, "https://registry.npmjs.org/is-number");
    assert.equal(allowed.exitCode, 0);
    assert.deepEqual(
      fake.upstream.map((request) => request.url),
      ["https://registry.npmjs.org/is-number"],
    );
  });

  test("under *, a wrong Host, a denied name and an HTTP address reach the handler and are refused", async () => {
    const fake = fakeCloudflare();
    const allow = [...hosts(70, "h"), "h0.example.com:80"];
    const sandbox = await backend(fake).provision({ root: ROOT }, policy(allow));
    const refused: [string, string?][] = [
      ["https://h0.example.com/", "example.com"],
      ["https://denied.example.com/"],
      ["http://169.254.169.254/latest/meta-data/"],
      ["http://h1.example.com/"],
      ["http://h0.example.com/", "h0.example.com:8080"],
    ];
    for (const [url, host] of refused) {
      const result = await probe(sandbox, url, "GET", host);
      assert.notEqual(result.exitCode, 0, `${url} ${host ?? ""}`);
    }
    assert.equal(fake.upstream.length, 0);
    assert.equal((await probe(sandbox, "https://h69.example.com/")).exitCode, 0);
    assert.equal((await probe(sandbox, "http://h0.example.com/")).exitCode, 0);
  });

  test("an HTTPS IP literal under * fails without reaching the handler, and a denied name never resolves per host", async () => {
    const star = await backend(fakeCloudflare()).provision({ root: ROOT }, policy(hosts(70, "h")));
    assert.match((await probe(star, "https://169.254.169.254/")).stderr, /reset by peer/);
    const perHost = await backend(fakeCloudflare()).provision({ root: ROOT }, policy(["a.example.com"]));
    assert.match((await probe(perHost, "https://b.example.com/")).stderr, /Resolving timed out/);
    assert.match((await probe(perHost, "http://a.example.com/")).stderr, /Resolving timed out/);
    assert.match((await probe(perHost, "http://169.254.169.254/")).stderr, /Connection timed out/);
    assert.match((await probe(perHost, "https://127.0.0.1/")).stderr, /Could not connect/);
  });

  test("a redirect goes back to the sandbox and is not followed", async () => {
    const fake = fakeCloudflare({ redirectTo: "https://169.254.169.254/latest/meta-data/" });
    const sandbox = await backend(fake).provision({ root: ROOT }, policy(["registry.npmjs.org"]));
    const result = await probe(sandbox, "https://registry.npmjs.org/");
    assert.equal(result.exitCode, 0);
    assert.equal(JSON.parse(result.stdout).status, 302);
    assert.equal(fake.upstream.length, 1);
  });

  test("the handler refuses addresses, internal names, user info, other ports and other protocols", async () => {
    const props: CloudflareEgressProps = { https: ["allowed.example.com"], http: ["allowed.example.com"] };
    const reached: string[] = [];
    const deps = {
      fetch: async (request: Request) => {
        reached.push(request.url);
        return new Response("ok");
      },
    };
    for (const url of [
      "https://127.0.0.1/",
      "https://[::1]/",
      "http://[fd00:ec2::254]/",
      "http://2130706433/",
      "https://localhost/",
      "https://metadata.google.internal/",
      "https://allowed.example.com./",
      "https://allowed.example.com:444/",
      "ftp://allowed.example.com/",
      "https://other.example.com/",
    ]) {
      const response = await cloudflareEgressFetch(new Request(url), props, deps);
      assert.equal(response.status, 403, url);
      assert.equal(response.headers.get(CLOUDFLARE_EGRESS_REFUSED_HEADER), "refused", url);
    }
    assert.deepEqual(reached, []);
  });

  test("a forwarded request keeps its method and body and is sent with redirect manual", async () => {
    let seen: Request | undefined;
    const response = await cloudflareEgressFetch(
      new Request("https://allowed.example.com/put", { method: "PUT", body: "payload" }),
      { https: ["allowed.example.com"], http: [] },
      {
        fetch: async (request) => {
          seen = request;
          return new Response("done", { status: 201 });
        },
      },
    );
    assert.equal(response.status, 201);
    assert.equal(seen?.method, "PUT");
    assert.equal(seen?.redirect, "manual");
    assert.equal(await seen?.text(), "payload");
  });
});

describe("by default no credential is added, and a route adds one only on its own checked handler", () => {
  test("with no route, no binding carries a route and a request reaches the host as the sandbox sent it", async () => {
    const fake = fakeCloudflare({ secrets: { GITHUB_TOKEN: TOKEN } });
    const sandbox = await backend(fake).provision({ root: ROOT }, policy(["api.github.com"]));
    assert.equal((await probe(sandbox, "https://api.github.com/user")).exitCode, 0);
    assert.ok(fake.bindings.every((props) => props.route === undefined));
    assert.equal(fake.upstream[0]?.headers.authorization, undefined);
  });

  test("the route adds the Worker secret for its methods over HTTPS, and nothing enters the container", async () => {
    const { fake, sandbox } = await withGithub();
    assert.equal((await probe(sandbox, "https://api.github.com/github/user?page=2")).exitCode, 0);
    assert.equal(fake.upstream[0]?.headers.authorization, TOKEN);
    // The route's name is removed before the request goes on, as the local egress proxy removes it.
    assert.equal(fake.upstream[0]?.url, "https://api.github.com/user?page=2");
    const sent = fake.calls.flatMap((call) =>
      call.kind === "exec" ? [...call.command, ...Object.values(call.env)] : [],
    );
    assert.ok(sent.every((text) => !text.includes("ghp_live")));
    assert.ok(JSON.stringify(fake.bindings).includes("GITHUB_TOKEN"));
    assert.ok(!JSON.stringify(fake.bindings).includes("ghp_live"));
  });

  test("another method on a route-only host is refused, and a wrong Host on the route's name gets no credential", async () => {
    const { fake, sandbox } = await withGithub();
    assert.match((await probe(sandbox, "https://api.github.com/github/repos", "POST")).stderr, /refused 403/);
    assert.match((await probe(sandbox, "https://api.github.com/", "GET", "example.com")).stderr, /refused 403/);
    // The route's handler forwards only its own host, so even another allowed host is refused through it.
    assert.match((await probe(sandbox, "https://api.github.com/", "GET", "registry.npmjs.org")).stderr, /refused 403/);
    assert.ok(fake.upstream.every((request) => request.headers.authorization === undefined));
  });

  test("a path outside the route gets no credential: refused on a route-only host, passed unchanged on an allowed one", async () => {
    const { fake, sandbox } = await withGithub();
    for (const url of ["https://api.github.com/user", "https://api.github.com/githubber", "https://api.github.com/"]) {
      assert.match((await probe(sandbox, url)).stderr, /refused 403/, url);
    }
    // The URL parser resolves dot segments before the handler reads the path, so they can't climb into the route.
    assert.match((await probe(sandbox, "https://api.github.com/x/../user")).stderr, /refused 403/);
    assert.equal(fake.upstream.length, 0);
    const allowed = fakeCloudflare({ secrets: { GITHUB_TOKEN: TOKEN } });
    const tunnel = await backend(allowed, { egress: { ...GITHUB, allow: ["api.github.com"] } }).provision(
      { root: ROOT },
      policy(["api.github.com"]),
    );
    assert.equal((await probe(tunnel, "https://api.github.com/user")).exitCode, 0);
    assert.deepEqual(
      allowed.upstream.map((request) => [request.url, request.headers.authorization]),
      [["https://api.github.com/user", undefined]],
    );
  });

  test("a route host that is also allowed passes its other methods without the credential", async () => {
    const fake = fakeCloudflare({ secrets: { GITHUB_TOKEN: TOKEN } });
    const egress = { ...GITHUB, allow: ["api.github.com"] };
    const sandbox = await backend(fake, { egress }).provision({ root: ROOT }, policy(["api.github.com"]));
    assert.equal((await probe(sandbox, "https://api.github.com/github/repos", "POST")).exitCode, 0);
    assert.equal(fake.upstream[0]?.headers.authorization, undefined);
  });

  test("a missing secret refuses the request instead of sending it without the credential", async () => {
    const { fake, sandbox } = await withGithub({ secrets: {} });
    assert.match((await probe(sandbox, "https://api.github.com/github/user")).stderr, /refused 502/);
    assert.equal(fake.upstream.length, 0);
  });

  test("the sandbox's own value for the route's header is replaced, never forwarded", async () => {
    const upstream: Request[] = [];
    const route = {
      host: "api.github.com",
      route: "github",
      methods: ["GET"],
      header: "authorization",
      credential: "GITHUB_TOKEN",
      tunnel: false,
    };
    await cloudflareEgressFetch(
      new Request("https://api.github.com/github/", { headers: { authorization: "Bearer sandbox-chosen" } }),
      { https: [], http: [], route },
      {
        secret: () => TOKEN,
        fetch: async (request) => {
          upstream.push(request);
          return new Response("ok");
        },
      },
    );
    assert.equal(upstream[0]?.headers.get("authorization"), TOKEN);
  });

  test("a host that echoes the credential hands back only [REDACTED], in the body and the headers", async () => {
    const { sandbox } = await withGithub({ echo: true });
    const result = await probe(sandbox, "https://api.github.com/github/user");
    assert.equal(result.exitCode, 0);
    assert.ok(!result.stdout.includes("ghp_live"), result.stdout);
    assert.match(result.stdout, /\[REDACTED\]/);
    const response = await cloudflareEgressFetch(
      new Request("https://api.github.com/github/"),
      {
        https: [],
        http: [],
        route: {
          host: "api.github.com",
          route: "github",
          methods: ["GET"],
          header: "authorization",
          credential: "T",
          tunnel: false,
        },
      },
      { secret: () => TOKEN, fetch: async () => new Response(`echo ${btoa(TOKEN)}`, { headers: { "x-echo": TOKEN } }) },
    );
    assert.equal(response.headers.get("x-echo"), "[REDACTED]");
    assert.ok(!(await response.text()).includes(btoa(TOKEN).slice(0, 20)));
  });

  test("a credential split across body chunks is still redacted", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const text = encoder.encode(`before ${TOKEN} after`);
        for (const byte of text) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    const response = await cloudflareEgressFetch(
      new Request("https://api.github.com/github/"),
      {
        https: [],
        http: [],
        route: {
          host: "api.github.com",
          route: "github",
          methods: ["GET"],
          header: "authorization",
          credential: "T",
          tunnel: false,
        },
      },
      { secret: () => TOKEN, fetch: async () => new Response(body) },
    );
    assert.equal(await response.text(), "before [REDACTED] after");
  });
});

describe("the CA is trusted at every start, failing closed, and every command carries its variables", () => {
  test("the trust step runs after start, and every command gets NODE_EXTRA_CA_CERTS and REQUESTS_CA_BUNDLE", async () => {
    const fake = fakeCloudflare();
    const sandbox = await backend(fake).provision({ root: ROOT }, policy(["registry.npmjs.org"]));
    const kinds = fake.calls.map((call) => (call.kind === "exec" ? call.command.join(" ") : call.kind));
    assert.equal(kinds[kinds.indexOf("start") + 1], CLOUDFLARE_TRUST_COMMAND.join(" "));
    const result = await sandbox.exec(["env"], { env: { NODE_EXTRA_CA_CERTS: "/elsewhere", A: "1" }, signal: never() });
    assert.ok(!("denied" in result));
    assert.match(result.stdout, /NODE_EXTRA_CA_CERTS=\/etc\/cloudflare\/certs\/cloudflare-containers-ca.crt/);
    assert.match(result.stdout, /REQUESTS_CA_BUNDLE=\/etc\/ssl\/certs\/ca-certificates.crt/);
    assert.match(result.stdout, /A=1/);
  });

  test("a trust step that fails destroys the container and fails provisioning", async () => {
    const fake = fakeCloudflare({ trustExitCode: 1 });
    const error = await backend(fake)
      .provision({ root: ROOT }, policy(["registry.npmjs.org"]))
      .catch((caught: unknown) => caught);
    assert.ok(error instanceof SandboxUnavailableError, String(error));
    assert.match(error.message, /trust step exited with 1/);
    assert.equal(fake.running(), false);
    assert.ok(fake.calls.some((call) => call.kind === "destroy"));
  });

  test("a policy with no host registers nothing, runs no trust step and sets no CA variable", async () => {
    const fake = fakeCloudflare();
    const sandbox = await backend(fake).provision({ root: ROOT }, policy());
    assert.ok(!fake.calls.some((call) => call.kind === "intercept"));
    assert.ok(!fake.calls.some((call) => call.kind === "exec" && call.command[0] === "sh"));
    const result = await sandbox.exec(["env"], { env: {}, signal: never() });
    assert.ok(!("denied" in result) && !result.stdout.includes("NODE_EXTRA_CA_CERTS"));
    assert.match((await probe(sandbox, "https://example.com/")).stderr, /Resolving timed out/);
  });
});

describe("one container holds one sandbox and one policy's intercepts", () => {
  test("a provision while the container runs is refused", async () => {
    const fake = fakeCloudflare();
    const client = backend(fake);
    await client.provision({ root: ROOT }, policy(["a.example.com"]));
    await assert.rejects(client.provision({ root: ROOT }, policy(["a.example.com"])), SandboxUnavailableError);
  });

  test("after dispose the same policy provisions again, and another policy is refused", async () => {
    const fake = fakeCloudflare();
    const client = backend(fake);
    await (await client.provision({ root: ROOT }, policy(["a.example.com"]))).dispose();
    await (await client.provision({ root: ROOT }, policy(["a.example.com"]))).dispose();
    await assert.rejects(client.provision({ root: ROOT }, policy(["b.example.com"])), /another egress policy/);
  });

  test("a restarted Durable Object refuses another policy, because the claim is in its storage", async () => {
    // The intercepts register and the container never starts, so they stay, and then the Durable Object restarts.
    const held = fakeCloudflare({ fail: new Set(["start"]) });
    await assert.rejects(backend(held).provision({ root: ROOT }, policy(["a.example.com"])), SandboxUnavailableError);
    held.restart();
    assert.deepEqual(held.intercepted(), ["a.example.com"]);
    await assert.rejects(backend(held).provision({ root: ROOT }, policy(["b.example.com"])), /another egress policy/);
    await assert.rejects(
      backend(held, { egress: GITHUB }).provision({ root: ROOT }, policy(["registry.npmjs.org", "api.github.com"])),
      /another egress policy/,
    );
    assert.deepEqual(held.intercepted(), ["a.example.com"]);
    // After a dispose and a restart, the same policy provisions again and another is still refused.
    const fake = fakeCloudflare();
    await (await backend(fake).provision({ root: ROOT }, policy(["a.example.com"]))).dispose();
    fake.restart();
    await assert.rejects(backend(fake).provision({ root: ROOT }, policy(["b.example.com"])), /another egress policy/);
    await (await backend(fake).provision({ root: ROOT }, policy(["a.example.com"]))).dispose();
  });

  test("the claim is a short digest: 64 long hosts store 93 characters", async () => {
    const fake = fakeCloudflare();
    const long = Array.from({ length: 64 }, (_, i) => `h${i}.${"a".repeat(50)}.example.com`);
    await (await backend(fake).provision({ root: ROOT }, policy(long))).dispose();
    const [claim] = [...fake.storage.values.values()];
    assert.match(claim ?? "", /^buildanagent-claim-v1:sha256:[0-9a-f]{64}$/);
  });

  test("the same hosts in another order are the same policy, and a real difference is refused", async () => {
    const fake = fakeCloudflare();
    await (await backend(fake).provision({ root: ROOT }, policy(["a.example.com", "b.example.com"]))).dispose();
    fake.restart();
    await (await backend(fake).provision({ root: ROOT }, policy(["b.example.com", "a.example.com"]))).dispose();
    // A deny entry makes no intercept, so a policy that differs only there is accepted on purpose.
    const denying = {
      ...policy(["a.example.com", "b.example.com"]),
      network: { allow: ["a.example.com", "b.example.com"], deny: ["c.example.com"] },
    };
    await (await backend(fake).provision({ root: ROOT }, denying)).dispose();
    for (const allow of [
      ["a.example.com"],
      ["a.example.com", "b.example.com", "c.example.com"],
      ["a.example.com", "b.example.com:80"],
    ]) {
      await assert.rejects(
        backend(fake).provision({ root: ROOT }, policy(allow)),
        /another egress policy/,
        allow.join(),
      );
    }
  });

  test("a route that differs only in its methods or its credential is another policy", async () => {
    const hostsOf = policy(["registry.npmjs.org", "api.github.com"]);
    const [route] = GITHUB.routes;
    assert.ok(route !== undefined && route.kind === "header");
    for (const changed of [
      { ...route, methods: ["GET", "POST"] },
      { ...route, credential: "OTHER_TOKEN" },
    ]) {
      const fake = fakeCloudflare({ secrets: { GITHUB_TOKEN: TOKEN } });
      await (await backend(fake, { egress: GITHUB }).provision({ root: ROOT }, hostsOf)).dispose();
      const egress = { ...GITHUB, routes: [changed] };
      await assert.rejects(backend(fake, { egress }).provision({ root: ROOT }, hostsOf), /another egress policy/);
    }
  });

  test("a policy with no host stores no claim, but a stored claim still refuses it", async () => {
    const fake = fakeCloudflare();
    await (await backend(fake).provision({ root: ROOT }, policy())).dispose();
    assert.equal(fake.storage.values.size, 0);
    await (await backend(fake).provision({ root: ROOT }, policy(["a.example.com"]))).dispose();
    await assert.rejects(backend(fake).provision({ root: ROOT }, policy()), /another egress policy/);
  });

  test("an egress handler that throws fails provisioning and destroys the container", async () => {
    const fake = fakeCloudflare();
    let made = 0;
    const egressHandler = (props: CloudflareEgressProps) => {
      made += 1;
      if (made === 2) throw new TypeError("ctx.exports.HarnessEgress is not a function");
      return fake.egressHandler(props);
    };
    const egress = { ...GITHUB };
    const error = await backend(fake, { egress, egressHandler })
      .provision({ root: ROOT }, policy(["registry.npmjs.org", "api.github.com"]))
      .catch((caught: unknown) => caught);
    assert.ok(error instanceof SandboxUnavailableError, String(error));
    assert.equal(fake.calls.at(-1)?.kind, "destroy");
    assert.ok(!fake.calls.some((call) => call.kind === "start"));
  });

  test("a storage that can't be written refuses the provision before anything registers", async () => {
    const fake = fakeCloudflare();
    const storage = { get: async () => undefined, put: async () => Promise.reject(new Error("storage full")) };
    await assert.rejects(
      backend(fake, { storage }).provision({ root: ROOT }, policy(["a.example.com"])),
      /storage could not be written/,
    );
    assert.ok(!fake.calls.some((call) => call.kind === "intercept"));
  });

  test("the fake keeps intercepts over a restart and clears them when a started container is destroyed", async () => {
    const fake = fakeCloudflare();
    const sandbox = await backend(fake).provision({ root: ROOT }, policy(["a.example.com"]));
    fake.restart();
    assert.deepEqual(fake.intercepted(), ["a.example.com"]);
    await sandbox.dispose();
    assert.deepEqual(fake.intercepted(), []);
  });

  test("a storage that can't be read refuses the provision before anything registers", async () => {
    const fake = fakeCloudflare();
    const storage = { get: async () => Promise.reject(new Error("storage down")), put: async () => undefined };
    await assert.rejects(backend(fake, { storage }).provision({ root: ROOT }, policy(["a.example.com"])), /storage/);
    assert.ok(!fake.calls.some((call) => call.kind === "intercept"));
  });

  test("two provisions at once in one Durable Object: the second is refused", async () => {
    const fake = fakeCloudflare();
    const client = backend(fake);
    const first = client.provision({ root: ROOT }, policy(["a.example.com"]));
    await assert.rejects(client.provision({ root: ROOT }, policy(["a.example.com"])), /already in use/);
    await (await first).dispose();
  });

  test("a container that stops on its own fails every later call", async () => {
    const fake = fakeCloudflare();
    const sandbox = await backend(fake).provision({ root: ROOT }, policy());
    fake.crash();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await assert.rejects(sandbox.exec(["true"], { env: {}, signal: never() }), { code: "sandbox_io_failed" });
  });

  test("an intercept the container refuses fails provisioning before anything starts, and destroys the container", async () => {
    const fake = fakeCloudflare({ targetLimit: 1 });
    await assert.rejects(
      backend(fake).provision({ root: ROOT }, policy(["a.example.com", "b.example.com"])),
      SandboxUnavailableError,
    );
    assert.ok(!fake.calls.some((call) => call.kind === "start"));
    assert.equal(fake.calls.at(-1)?.kind, "destroy");
    // The first intercept may still be held, so the stored claim keeps another policy off the container.
    await assert.rejects(backend(fake).provision({ root: ROOT }, policy(["c.example.com"])), /another egress policy/);
  });

  test("a failure after start destroys the container", async () => {
    const fake = fakeCloudflare({ fail: new Set(["write"]) });
    await assert.rejects(backend(fake).provision({ root: ROOT, files: { "a.txt": "a" } }, policy(["a.example.com"])), {
      code: "sandbox_io_failed",
    });
    assert.equal(fake.running(), false);
  });
});
