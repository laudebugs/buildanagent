// An in-process fake of a Durable Object's container, of `@cloudflare/sandbox`'s `Files` and of the Worker bindings the
// Cloudflare backend registers. It plays the egress behaviour N50 measured on a real container: with internet off, an
// HTTPS request leaves only through an HTTPS intercept that matches its TLS server name (the URL's host), never for an
// IP address; a plain-HTTP request leaves only through an HTTP intercept that matches its `Host` header. Anything else
// fails as the live run of 2026-11-28 saw it: an unmatched name times out resolving, HTTPS to an address is reset,
// plain HTTP to an address times out connecting, and loopback is refused. `destroy()` of a started container clears
// its intercepts and a restart of the Durable Object keeps them, as that run measured. A matched request reaches the backend's real `cloudflareEgressFetch()` with its URL built from the
// `Host` header, as the platform builds it, and an allowed one reaches the fake upstream, which records it.
//
// Three things it plays were not measured, and are chosen so a test can't lean on them: `destroy()` of a container that
// never started keeps its intercepts; registering a target again with other props throws (N50 saw only that
// registering a target again succeeds); and `restart()` keeps whether the container runs (the live run restarted only
// a Durable Object whose container had never started).
//
// Its file system holds folders and symlinks, and it understands the programs the backend and the suites run: `echo`,
// `env`, `true`, `false`, `sleep [seconds [printed-first]]`, `flood`, `mkdir -p`, `realpath -m`, the trust step and
// `net-probe <url> [method] [host-header]`.

import {
  CLOUDFLARE_CA_PATH,
  CLOUDFLARE_TRUST_COMMAND,
  type CloudflareContainerLike,
  type CloudflareEgressProps,
  type CloudflareExecOptions,
  type CloudflareFetcherLike,
  type CloudflareFilesLike,
  type CloudflareProcessLike,
  type CloudflareStartOptions,
  type CloudflareStorageLike,
  cloudflareEgressFetch,
} from "@buildanagent/harness/sandbox/cloudflare";

type Node = { kind: "dir" } | { kind: "file"; data: Uint8Array } | { kind: "link"; target: string };

/** One request that reached the fake internet. */
export interface UpstreamRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
}

/** Everything the backend asked of the fake, in order. */
export type FakeCall =
  | { readonly kind: "intercept"; readonly call: "https" | "http" | "all-http"; readonly target: string }
  | { readonly kind: "start"; readonly options: CloudflareStartOptions }
  | {
      readonly kind: "exec";
      readonly command: readonly string[];
      readonly env: Record<string, string>;
      readonly cwd: string;
    }
  | { readonly kind: "kill"; readonly command: readonly string[] }
  | { readonly kind: "destroy" }
  | { readonly kind: "write"; readonly path: string };

/** The ways a test can make the fake misbehave. */
export interface FakeCloudflareOptions {
  /** The trust step's exit code. Leave it out for the real behaviour: 0 once the CA exists, 1 when it never appears. */
  readonly trustExitCode?: number;
  /** Makes the named step throw. */
  readonly fail?: ReadonlySet<"intercept" | "start" | "exec" | "destroy" | "write">;
  /** The Worker secrets the route handlers read, by name. */
  readonly secrets?: Record<string, string>;
  /** Makes the fake upstream answer with the request's headers in its body and an `x-echo` header, as an echo server does. */
  readonly echo?: boolean;
  /** Makes the fake upstream answer every request with this redirect. */
  readonly redirectTo?: string;
  /** How many hostname targets the container holds before it refuses one. Defaults to 64. */
  readonly targetLimit?: number;
}

/** The fake, and what it holds. */
export interface FakeCloudflare {
  /** The Durable Object's container, as this incarnation of the Durable Object sees it. */
  readonly container: CloudflareContainerLike;
  /** The Durable Object's storage, which outlives a restart. */
  readonly storage: CloudflareStorageLike & { readonly values: Map<string, string> };
  readonly files: CloudflareFilesLike;
  readonly egressHandler: (props: CloudflareEgressProps) => CloudflareFetcherLike;
  readonly calls: FakeCall[];
  /** Every request that reached the fake internet. */
  readonly upstream: UpstreamRequest[];
  /** The props of every handler binding the backend made. */
  readonly bindings: CloudflareEgressProps[];
  /** Whether the container is running. */
  running(): boolean;
  /** Makes `link` a symlink to `target` in the container. */
  symlink(link: string, target: string): void;
  /** Stops the container on its own, as a lost container does. */
  crash(): void;
  /**
   * Restarts the Durable Object: `container` becomes a new object, as `ctx.container` is after a restart, over the same
   * container, which keeps its intercepts (measured) and whether it runs (unmeasured); `storage` keeps its values.
   */
  restart(): void;
  /** The targets the container holds intercepts for, in registration order. */
  intercepted(): string[];
  /** The upstream handler, for tests that call `cloudflareEgressFetch()` directly. */
  readonly upstreamFetch: (request: Request) => Promise<Response>;
}

const ENCODER = new TextEncoder();

function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** Resolves every link in `path`, as `realpath -m` does, keeping a missing tail as written. */
function resolveLinks(files: Map<string, Node>, path: string, depth = 0): string {
  if (depth > 40) throw new Error("too many links");
  const parts = normalize(path).split("/").filter(Boolean);
  let current = "";
  for (const [index, part] of parts.entries()) {
    const next = `${current}/${part}`;
    const node = files.get(next);
    if (node?.kind === "link") {
      const target = node.target.startsWith("/") ? node.target : `${current}/${node.target}`;
      return resolveLinks(files, [target, ...parts.slice(index + 1)].join("/"), depth + 1);
    }
    current = next;
  }
  return current === "" ? "/" : current;
}

function mkdirs(files: Map<string, Node>, path: string): void {
  let current = "";
  for (const part of normalize(path).split("/").filter(Boolean)) {
    current += `/${part}`;
    if (!files.has(current)) files.set(current, { kind: "dir" });
  }
}

/** A finished command's result. */
interface Ran {
  readonly exitCode: number;
  readonly stdout: Uint8Array[];
  readonly stderr: string;
}

const done = (exitCode: number, stdout = "", stderr = ""): Ran => ({
  exitCode,
  stdout: stdout === "" ? [] : [ENCODER.encode(stdout)],
  stderr,
});

/** An address literal, which no HTTPS intercept matches by name. */
const isLiteral = (host: string) => host.startsWith("[") || /^[0-9.]+$/.test(host);
const isLoopback = (host: string) => host === "localhost" || host === "[::1]" || /^127\.[0-9.]+$/.test(host);

/** How curl fails for a request no intercept takes, by what the live run saw for each kind of target. */
function unmatched(url: URL): Ran {
  const host = url.hostname;
  if (isLoopback(host)) return done(7, "", `Failed to connect to ${host}: Could not connect to server\n`);
  if (isLiteral(host) && url.protocol === "https:") return done(35, "", "Recv failure: Connection reset by peer\n");
  if (isLiteral(host)) return done(28, "", "Connection timed out\n");
  return done(28, "", `Resolving timed out (${host})\n`);
}

interface Intercept {
  readonly call: "https" | "http" | "all-http";
  readonly target: string;
  readonly binding: CloudflareFetcherLike;
  /** The props of the handler behind the binding, as JSON, to tell a re-registration with other props apart. */
  readonly props: string;
}

/** The first intercept that takes a request, by the rules the platform applies, or `undefined`. */
function matchIntercept(intercepts: readonly Intercept[], url: URL, hostHeader: string): Intercept | undefined {
  if (url.protocol === "https:") {
    if (isLiteral(url.hostname)) return undefined;
    return intercepts.find((i) => i.call === "https" && (i.target === url.hostname || i.target === "*"));
  }
  const host = hostHeader.replace(/:[0-9]+$/, "");
  return intercepts.find((i) => (i.call === "http" && i.target === host) || i.call === "all-http");
}

class FakeProcess implements CloudflareProcessLike {
  readonly stdout: ReadableStream<Uint8Array>;
  readonly stderr: ReadableStream<Uint8Array>;
  readonly exitCode: Promise<number>;
  readonly #ran: Promise<Ran>;
  readonly #wake: () => void;
  readonly #onKill: () => void;

  constructor(body: (killed: Promise<void>, early: (text: string) => void) => Promise<Ran>, onKill: () => void) {
    let wake: () => void = () => undefined;
    const killed = new Promise<void>((resolve) => {
      wake = resolve;
    });
    this.#wake = wake;
    this.#onKill = onKill;
    const early: Uint8Array[] = [];
    this.#ran = body(killed, (text) => void early.push(ENCODER.encode(text)));
    const ran = this.#ran;
    this.stdout = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const chunk of early) controller.enqueue(chunk);
        const result = await ran;
        for (const chunk of result.stdout) controller.enqueue(chunk);
        controller.close();
      },
    });
    this.stderr = new ReadableStream<Uint8Array>({
      async start(controller) {
        const result = await ran;
        if (result.stderr !== "") controller.enqueue(ENCODER.encode(result.stderr));
        controller.close();
      },
    });
    this.exitCode = ran.then((result) => result.exitCode);
  }

  async output() {
    const result = await this.#ran;
    const join = (parts: readonly Uint8Array[]) => {
      const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
      let at = 0;
      for (const part of parts) {
        out.set(part, at);
        at += part.length;
      }
      return out.buffer;
    };
    return { stdout: join(result.stdout), stderr: ENCODER.encode(result.stderr).buffer, exitCode: result.exitCode };
  }

  kill(): void {
    this.#onKill();
    this.#wake();
  }
}

/** A fake Durable Object container, its files and the backend's handler bindings. */
export function fakeCloudflare(options: FakeCloudflareOptions = {}): FakeCloudflare {
  const calls: FakeCall[] = [];
  const upstream: UpstreamRequest[] = [];
  const bindings: CloudflareEgressProps[] = [];
  let intercepts: Intercept[] = [];
  // Whether the container has started since its intercepts were registered: only then does `destroy()` clear them.
  let startedSinceRegistering = false;
  const props = new WeakMap<CloudflareFetcherLike, string>();
  const values = new Map<string, string>();
  let files = new Map<string, Node>([["/", { kind: "dir" }]]);
  let running = false;
  let stopped: (() => void) | undefined;
  const fail = (step: "intercept" | "start" | "exec" | "destroy" | "write") => {
    if (options.fail?.has(step)) throw new Error(`${step} failed`);
  };

  const upstreamFetch = async (request: Request): Promise<Response> => {
    const headers = Object.fromEntries(request.headers);
    upstream.push({ url: request.url, method: request.method, headers });
    const marker = { "x-fake-upstream": new URL(request.url).hostname };
    if (options.redirectTo !== undefined) {
      return new Response(null, { status: 302, headers: { ...marker, location: options.redirectTo } });
    }
    if (options.echo === true) {
      return new Response(JSON.stringify(headers), {
        headers: { ...marker, "x-echo": headers.authorization ?? "" },
      });
    }
    return new Response("ok", { headers: marker });
  };

  const netProbe = async (args: readonly string[]): Promise<Ran> => {
    const url = new URL(args[0] ?? "");
    const hostHeader = args[2] ?? url.host;
    const intercept = matchIntercept(intercepts, url, hostHeader);
    if (intercept === undefined) return unmatched(url);
    const request = new Request(`${url.protocol}//${hostHeader}${url.pathname}${url.search}`, {
      method: args[1] ?? "GET",
    });
    const response = await intercept.binding.fetch(request);
    const body = await response.text();
    if (response.headers.get("x-fake-upstream") === null) return done(22, "", `refused ${response.status}: ${body}`);
    return done(0, JSON.stringify({ status: response.status, location: response.headers.get("location"), body }));
  };

  const trustStep = async (): Promise<Ran> => {
    if (options.trustExitCode !== undefined) return done(options.trustExitCode);
    return files.has(CLOUDFLARE_CA_PATH) ? done(0) : done(1, "", "timeout: the CA never appeared\n");
  };

  const program = async (
    argv: readonly string[],
    env: Record<string, string>,
    killed: Promise<void>,
    early: (text: string) => void,
  ): Promise<Ran> => {
    const [name = "", ...args] = argv;
    if (JSON.stringify(argv) === JSON.stringify(CLOUDFLARE_TRUST_COMMAND)) return trustStep();
    switch (name) {
      case "echo":
        return done(0, `${args.join(" ")}\n`);
      case "true":
        return done(0);
      case "false":
        return done(1);
      case "flood":
        return {
          exitCode: 0,
          stdout: Array.from({ length: 512 }, () => ENCODER.encode("y\n".repeat(32 * 1024))),
          stderr: "",
        };
      case "env":
        return done(
          0,
          Object.entries({ PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/root", ...env })
            .map(([key, value]) => `${key}=${value}\n`)
            .join(""),
        );
      case "sleep": {
        if (args[1] !== undefined) early(`${args[1]}\n`);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const slept = new Promise<"slept">((resolve) => {
          timer = setTimeout(() => resolve("slept"), Number(args[0]) * 1000);
        });
        const outcome = await Promise.race([slept, killed.then(() => "killed" as const)]);
        clearTimeout(timer);
        return outcome === "killed" ? done(137) : done(0);
      }
      case "mkdir":
        for (const path of args.filter((arg) => !arg.startsWith("-"))) mkdirs(files, resolveLinks(files, path));
        return done(0);
      case "realpath":
        return done(0, `${resolveLinks(files, args[args.length - 1] ?? "/")}\n`);
      case "net-probe":
        return netProbe(args);
      default:
        return done(127, "", `${name}: command not found\n`);
    }
  };

  const register = async (call: Intercept["call"], target: string, binding: CloudflareFetcherLike) => {
    calls.push({ kind: "intercept", call, target });
    fail("intercept");
    const json = props.get(binding) ?? "";
    const same = intercepts.find((i) => i.call === call && i.target === target);
    if (same !== undefined && same.props !== json) {
      throw new Error(
        `fake: which binding serves ${target} after it is registered again with other props is unmeasured`,
      );
    }
    if (same === undefined && intercepts.length >= (options.targetLimit ?? 64)) {
      throw new Error("You can't configure more than 128 egress interceptors");
    }
    if (same === undefined) intercepts.push({ call, target, binding, props: json });
  };

  const makeContainer = (): CloudflareContainerLike => ({
    get running() {
      return running;
    },
    start(startOptions) {
      calls.push({ kind: "start", options: structuredClone(startOptions) });
      fail("start");
      files = new Map([["/", { kind: "dir" }]]);
      startedSinceRegistering = true;
      if (intercepts.some((i) => i.call === "https")) {
        mkdirs(files, "/etc/cloudflare/certs");
        files.set(CLOUDFLARE_CA_PATH, { kind: "file", data: ENCODER.encode("-----BEGIN CERTIFICATE-----\n") });
      }
      running = true;
    },
    monitor: () =>
      new Promise<void>((resolve) => {
        stopped = resolve;
      }),
    async destroy() {
      calls.push({ kind: "destroy" });
      fail("destroy");
      running = false;
      if (startedSinceRegistering) intercepts = [];
      startedSinceRegistering = false;
      stopped?.();
    },
    async exec(command: string[], execOptions: CloudflareExecOptions) {
      calls.push({ kind: "exec", command: [...command], env: { ...execOptions.env }, cwd: execOptions.cwd });
      fail("exec");
      if (!running) throw new Error("exec() cannot be called on a container that is not running");
      return new FakeProcess(
        (killed, early) => program(command, execOptions.env, killed, early),
        () => calls.push({ kind: "kill", command: [...command] }),
      );
    },
    interceptOutboundHttps: (target, binding) => register("https", target, binding),
    interceptOutboundHttp: (target, binding) => register("http", target, binding),
    interceptAllOutboundHttp: (binding) => register("all-http", "*", binding),
  });
  let container = makeContainer();

  const fakeFiles: CloudflareFilesLike = {
    async readFile(path) {
      const node = files.get(resolveLinks(files, path));
      if (node?.kind !== "file")
        throw Object.assign(new Error(`ENOENT: ${path}`), { name: "SandboxFileError", code: "ENOENT" });
      return new Response(new Uint8Array(node.data));
    },
    async writeFile(path, content) {
      calls.push({ kind: "write", path });
      fail("write");
      files.set(resolveLinks(files, path), { kind: "file", data: new Uint8Array(content) });
    },
  };

  const egressHandler = (handlerProps: CloudflareEgressProps): CloudflareFetcherLike => {
    // The props cross into the binding as a Worker's props do: as a structured clone.
    const cloned = structuredClone(handlerProps);
    bindings.push(cloned);
    const binding: CloudflareFetcherLike = {
      fetch: (request) =>
        cloudflareEgressFetch(request, cloned, { fetch: upstreamFetch, secret: (name) => options.secrets?.[name] }),
    };
    props.set(binding, JSON.stringify(cloned));
    return binding;
  };

  const storage = {
    values,
    async get(key: string) {
      return values.get(key);
    },
    async put(key: string, value: string) {
      values.set(key, value);
    },
  };

  return {
    get container() {
      return container;
    },
    storage,
    files: fakeFiles,
    egressHandler,
    calls,
    upstream,
    bindings,
    running: () => running,
    symlink(link, target) {
      mkdirs(files, link.slice(0, link.lastIndexOf("/")) || "/");
      files.set(normalize(link), { kind: "link", target });
    },
    crash() {
      running = false;
      stopped?.();
    },
    restart() {
      container = makeContainer();
    },
    intercepted: () => intercepts.map((intercept) => intercept.target),
    upstreamFetch,
  };
}
