// Runs a test Worker in workerd, Cloudflare's runtime, through Miniflare, for the tests that need a real `AIChatAgent`
// Durable Object with SQLite storage. The Worker is bundled with esbuild, and every outbound request is refused and
// recorded, so nothing leaves the machine.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from "miniflare";

// The date of the pinned workerd release, as in the Cloudflare verify harness.
const COMPAT_DATE = "2026-11-03";
const BUILTINS = new Set(builtinModules.filter((name) => !name.startsWith("_")));

// This is one of four copies of this workaround. The others are `scripts/workerd.mjs` in `verify/cloudflare-agents`,
// `test/cloudflare/dispatch.ts` in `packages/harness` and `test/dispatch.ts` in `packages/sdk`. Remove all four
// together once bun#39247 is fixed.
const REVIVABLE_ERRORS = [EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError];
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

interface JsonError {
  name?: string | undefined;
  message?: string | undefined;
  stack?: string | undefined;
  cause?: JsonError | undefined;
}

// Rebuilds the Worker's uncaught exception as Miniflare's `reviveError` does, minus its source-map lookup.
function reviveError(json: JsonError): Error {
  const cause = json.cause === undefined ? undefined : reviveError(json.cause);
  const named = json.name === undefined ? undefined : REVIVABLE_ERRORS.find((ctor) => ctor.name === json.name);
  const error = new (named ?? Error)(json.message, { cause });
  if (json.name !== undefined) error.name = json.name;
  if (json.stack !== undefined) error.stack = json.stack;
  return error;
}

// The error header's text, or null when it is missing or malformed, as Miniflare reads it.
function decodePayload(payload: string | null): string | null {
  if (payload === null) return null;
  try {
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

// Throws the Worker's uncaught exception, which workerd reports as a 500 with an error-stack header.
async function throwWorkerError(response: Response): Promise<void> {
  if (response.status !== 500 || response.headers.get("MF-Experimental-Error-Stack") === null) return;
  // workerd drops the body of a HEAD response, so the error also travels in a header.
  const payload = response.headers.get("MF-Experimental-Error-Stack-Payload");
  const serialised = (await response.text()) || decodePayload(payload);
  if (serialised === null) throw new Error("Worker threw an uncaught exception");
  throw reviveError(JSON.parse(serialised) as JsonError);
}

// Whether a redirect turns the request into a GET, as in undici.
function becomesGet(status: number, method: string): boolean {
  if (status === 303) return method !== "GET" && method !== "HEAD";
  return (status === 301 || status === 302) && method === "POST";
}

// Where a redirect response sends the next hop, or undefined when the request's `redirect` mode stops here.
function nextHop(
  request: Request,
  response: Response,
  url: URL,
  method: string,
  hops: number,
): { url: URL; method: string; dropBody: boolean } | undefined {
  const location = response.headers.get("Location");
  if (request.redirect === "manual" || location === null || !REDIRECT_STATUSES.has(response.status)) return undefined;
  if (request.redirect === "error") throw new TypeError(`Unexpected redirect to ${location}`);
  if (hops >= 20) throw new TypeError("Too many redirects");
  const toGet = becomesGet(response.status, method);
  return { url: new URL(location, url), method: toGet ? "GET" : method, dropBody: toGet };
}

// The URL of `url`'s path on workerd's address. Setting the parts keeps a path that starts with `//` on that host.
function workerUrl(runtime: URL, url: URL): URL {
  const target = new URL(runtime);
  target.pathname = url.pathname;
  target.search = url.search;
  return target;
}

// The request's headers for one hop. A hop to the Worker carries the headers that `dispatchFetch`'s dispatcher adds.
function hopHeaders(request: Request, url: URL, hasBody: boolean, toWorker: boolean): Headers {
  const headers = new Headers(request.headers);
  if (!hasBody) {
    headers.delete("Content-Length");
    headers.delete("Content-Type");
  }
  if (toWorker) {
    headers.set("MF-Original-URL", url.href);
    headers.set("MF-Disable-Pretty-Error", "true");
  } else {
    // Like undici, drop the credentials on a hop to another origin.
    for (const name of ["Authorization", "Cookie", "Proxy-Authorization"]) headers.delete(name);
  }
  return headers;
}

/**
 * Sends a request to the Worker in `mf`, as `mf.dispatchFetch` does.
 *
 * Under Bun, `dispatchFetch` can't reach workerd. It passes undici's `fetch` a `dispatcher` that rewrites the request's
 * origin to workerd's real address, and Bun's built-in `undici` replacement ignores that option, so the request goes
 * to the original host and port and is refused (https://github.com/oven-sh/bun/issues/39247). Under Bun, this function
 * does the dispatcher's work itself:
 * - It sends the request to workerd's address with `MF-Original-URL` and `MF-Disable-Pretty-Error` headers.
 * - It follows redirects as the request's `redirect` mode asks, adding both headers again on each hop to the Worker.
 * - It throws the Worker's uncaught exception when workerd reports one.
 *
 * Under Node, it calls `mf.dispatchFetch`.
 */
async function dispatchFetch(mf: Miniflare, input: string | URL | Request, init?: RequestInit): Promise<Response> {
  if (!process.versions.bun) return mf.dispatchFetch(input, init as never) as unknown as Promise<Response>;
  const request = new Request(input, init);
  const runtime = await mf.ready;
  const origin = new URL(request.url).origin;
  let url = new URL(request.url);
  let method = request.method;
  let body = request.body === null ? undefined : await request.arrayBuffer();
  for (let hops = 0; ; hops++) {
    const toWorker = url.origin === origin;
    const headers = hopHeaders(request, url, body !== undefined, toWorker);
    const target = toWorker ? workerUrl(runtime, url) : url;
    const response = await fetch(target, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
      redirect: "manual",
    });
    if (toWorker) await throwWorkerError(response);
    const next = nextHop(request, response, url, method, hops);
    if (next === undefined) return response;
    await response.body?.cancel();
    ({ url, method } = next);
    if (next.dropBody) body = undefined;
  }
}

// Bare Node built-ins that a dependency imports without the `node:` prefix resolve to workerd's nodejs_compat modules.
const nodeBuiltins: Plugin = {
  name: "node-builtins",
  setup(b) {
    b.onResolve({ filter: /^[a-z_/]+$/ }, (args) => {
      const name = args.path.replace(/\/$/, "");
      return BUILTINS.has(name) ? { path: `node:${name}`, external: true } : undefined;
    });
  },
};

// Our workspace packages resolve to their `source` entries, as they do in every other test, so a Worker bundles the
// gateway's src/ and needs no build. Only these packages go through `source`: a third-party package's `source`
// condition may name files its tarball lacks.
const workspaceSource: Plugin = {
  name: "workspace-source",
  setup(b) {
    for (const [name, dir] of [
      ["@buildanagent/gateway", "../../gateway/"],
      ["@buildanagent/agent-safety", "../"],
    ] as const) {
      b.onResolve({ filter: new RegExp(`^${name}(/|$)`) }, (args) => {
        const root = fileURLToPath(new URL(dir, import.meta.url));
        const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
          exports: Record<string, { source?: string }>;
        };
        const source = manifest.exports[`.${args.path.slice(name.length)}`]?.source;
        return source === undefined ? undefined : { path: join(root, source) };
      });
    }
  },
};

/** A Worker running in workerd. */
export interface TestWorker {
  /** Sends a request to the Worker's fetch handler. */
  dispatch(path: string): Promise<Response>;
  /** The hostnames of the outbound requests the Worker tried, which were all refused. */
  readonly blocked: readonly string[];
  /** Stops workerd and removes the bundle. */
  dispose(): Promise<void>;
}

/**
 * Bundles `entry` and starts it in workerd, with each class in `durableObjects` as a SQLite Durable Object. `alias`
 * maps a module name to a file for the bundle, as the suite's runner stands in for "vitest".
 */
export async function startWorker(
  entry: string,
  durableObjects: readonly string[],
  bindings: Record<string, string> = {},
  alias: Record<string, string> = {},
): Promise<TestWorker> {
  const outDir = mkdtempSync(join(tmpdir(), "agent-safety-workerd-"));
  try {
    return await start(entry, durableObjects, bindings, outDir, alias);
  } catch (error) {
    // Nothing returned a dispose() yet, so the bundle's folder would outlive a failed build or startup.
    rmSync(outDir, { recursive: true, force: true });
    throw error;
  }
}

async function start(
  entry: string,
  durableObjects: readonly string[],
  bindings: Record<string, string>,
  outDir: string,
  alias: Record<string, string>,
): Promise<TestWorker> {
  const outfile = join(outDir, "worker.mjs");
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    conditions: ["workerd", "worker", "browser"],
    mainFields: ["browser", "module", "main"],
    external: ["cloudflare:*", "node:*"],
    alias,
    // The package says `sideEffects: false`, which esbuild would honour by dropping a test file imported only for
    // the tests it registers as it loads.
    ignoreAnnotations: true,
    plugins: [nodeBuiltins, workspaceSource],
    logLevel: "silent",
  });
  const blocked: string[] = [];
  const options = {
    log: new Log(LogLevel.WARN),
    modules: true,
    scriptPath: outfile,
    modulesRoot: outDir,
    compatibilityDate: COMPAT_DATE,
    compatibilityFlags: ["nodejs_compat"],
    bindings,
    durableObjects: Object.fromEntries(durableObjects.map((name) => [name, { className: name, useSQLite: true }])),
    outboundService: (request: Request) => {
      blocked.push(new URL(request.url).hostname);
      return new Response("network disabled in this test", { status: 403 });
    },
  };
  const mf = new Miniflare(convertV4MiniflareOptions(options as never));
  await mf.ready;
  return {
    dispatch: (path) => dispatchFetch(mf, `http://localhost${path}`),
    blocked,
    async dispose() {
      await mf.dispose();
      rmSync(outDir, { recursive: true, force: true });
    },
  };
}
