// Host-side helpers: bundle an example into a Worker module with esbuild, then run it in workerd
// through Miniflare. Used by scripts/worker-run.mjs, which run-examples.mjs spawns per example.
//
// Bundling: the entry re-exports the example (so its Agent classes are exported Durable Object
// classes) and wraps its default handler with scripts/worker-harness.mjs. Model providers resolve
// to the shims in shims/ (mock language models): @ai-sdk/openai, @ai-sdk/anthropic,
// workers-ai-provider and agents/models/ai-sdk. Bare Node built-ins become `node:` imports, served
// by workerd's nodejs_compat.
//
// Running: one Worker ("example") with every Durable Object binding SQLite-backed, plus a Workers
// AI stand-in ("aimock", bound as AI) whose run() returns a canned answer. Every outbound fetch goes
// to outboundService, which loops localhost back into the example Worker and refuses every other
// host (recording it), so nothing leaves the machine.
import { writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from "miniflare";
import { MOCK_MARKER } from "./mock-model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const PKG = resolve(here, "..");
export const COMPAT_DATE = "2026-11-03"; // kept at the date the harness first ran on: workerd accepts any date up to its own release, and workers-types may run a few days ahead of workerd
const SHIMS = {
  "@ai-sdk/openai": join(PKG, "shims/openai.mjs"),
  "@ai-sdk/anthropic": join(PKG, "shims/anthropic.mjs"),
  "workers-ai-provider": join(PKG, "shims/workers-ai-provider.mjs"),
  "agents/models/ai-sdk": join(PKG, "shims/agents-models-ai-sdk.mjs"),
};
const BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith("_")));

const harnessPlugin = (mock) => ({
  name: "verify-harness",
  setup(b) {
    // Bare Node built-ins ("buffer", "events/") -> "node:" imports for nodejs_compat.
    b.onResolve({ filter: /^[a-z_/]+$/ }, (args) => {
      const name = args.path.replace(/\/$/, "");
      return BUILTINS.has(name) ? { path: `node:${name}`, external: true } : undefined;
    });
    if (!mock) return;
    b.onResolve({ filter: /^(@ai-sdk\/(openai|anthropic)|workers-ai-provider|agents\/models\/ai-sdk)$/ }, (args) =>
      args.importer.startsWith(join(PKG, "shims")) ? undefined : { path: SHIMS[args.path] },
    );
  },
});

/**
 * Bundle `example` (absolute path) into `outDir/worker.mjs`. With `mock`, model providers resolve
 * to the shims. Returns { ok, file } or { ok: false, error }.
 */
export async function bundle(example, outDir, { mock = true, define = {} } = {}) {
  const entry = join(outDir, "entry.mjs");
  const spec = JSON.stringify(example);
  await writeFile(
    entry,
    `import * as mod from ${spec};\nimport { harness } from ${JSON.stringify(join(here, "worker-harness.mjs"))};\n` +
      `export * from ${spec};\nexport default harness(mod);\n`,
  );
  const file = join(outDir, "worker.mjs");
  try {
    await build({
      entryPoints: [entry],
      outfile: file,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022", // lowers TC39 decorators such as @callable()
      conditions: ["workerd", "worker", "browser"],
      mainFields: ["browser", "module", "main"],
      external: ["cloudflare:*", "node:*"],
      nodePaths: [join(PKG, "node_modules")],
      plugins: [harnessPlugin(mock)],
      // Build-time constants, such as the transcript recorder's per-run marker (scripts/run-examples.mjs).
      define,
      logLevel: "silent",
      sourcemap: false,
      // Doc blocks that only declare types compile to nothing; keep their (empty) exports.
      treeShaking: true,
    });
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: (e.errors ?? []).map((x) => x.text).join("; ") || String(e) };
  }
}

const AI_MOCK = `
import { WorkerEntrypoint } from "cloudflare:workers";
export class AIMock extends WorkerEntrypoint {
  async run(model, inputs) {
    console.log(${JSON.stringify(MOCK_MARKER)});
    return { response: "Mock Workers AI: hello from the offline model." };
  }
}
export default { fetch() { return new Response("Workers AI mock"); } };
`;

/** The host a live run's scripted() model asks for each answer; outboundService hands it to `liveModel`. */
export const LIVE_MODEL_HOST = "live-model.invalid";

// This is one of four copies of this workaround. The others are `test/miniflare.ts` in `packages/agent-safety`,
// `test/cloudflare/dispatch.ts` in `packages/harness` and `test/dispatch.ts` in `packages/sdk`. Remove all four
// together once bun#39247 is fixed.
const REVIVABLE_ERRORS = [EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError];
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// Rebuilds the Worker's uncaught exception as Miniflare's `reviveError` does, minus its source-map lookup.
function reviveError(json) {
  const cause = json.cause === undefined ? undefined : reviveError(json.cause);
  const named = json.name === undefined ? undefined : REVIVABLE_ERRORS.find((ctor) => ctor.name === json.name);
  const error = new (named ?? Error)(json.message, { cause });
  if (json.name !== undefined) error.name = json.name;
  if (json.stack !== undefined) error.stack = json.stack;
  return error;
}

// The error header's text, or null when it is missing or malformed, as Miniflare reads it.
function decodePayload(payload) {
  if (payload === null) return null;
  try {
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

// Throws the Worker's uncaught exception, which workerd reports as a 500 with an error-stack header.
async function throwWorkerError(response) {
  if (response.status !== 500 || response.headers.get("MF-Experimental-Error-Stack") === null) return;
  // workerd drops the body of a HEAD response, so the error also travels in a header.
  const payload = response.headers.get("MF-Experimental-Error-Stack-Payload");
  const serialised = (await response.text()) || decodePayload(payload);
  if (serialised === null) throw new Error("Worker threw an uncaught exception");
  throw reviveError(JSON.parse(serialised));
}

// Whether a redirect turns the request into a GET, as in undici.
function becomesGet(status, method) {
  if (status === 303) return method !== "GET" && method !== "HEAD";
  return (status === 301 || status === 302) && method === "POST";
}

// Where a redirect response sends the next hop, or undefined when the request's `redirect` mode stops here.
function nextHop(request, response, url, method, hops) {
  const location = response.headers.get("Location");
  if (request.redirect === "manual" || location === null || !REDIRECT_STATUSES.has(response.status)) return undefined;
  if (request.redirect === "error") throw new TypeError(`Unexpected redirect to ${location}`);
  if (hops >= 20) throw new TypeError("Too many redirects");
  const toGet = becomesGet(response.status, method);
  return { url: new URL(location, url), method: toGet ? "GET" : method, dropBody: toGet };
}

// The URL of `url`'s path on workerd's address. Setting the parts keeps a path that starts with `//` on that host.
function workerUrl(runtime, url) {
  const target = new URL(runtime);
  target.pathname = url.pathname;
  target.search = url.search;
  return target;
}

// The request's headers for one hop. A hop to the Worker carries the headers that `dispatchFetch`'s dispatcher adds.
function hopHeaders(request, url, hasBody, toWorker) {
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
export async function dispatch(mf, input, init) {
  if (!process.versions.bun) return mf.dispatchFetch(input, init);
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
    const response = await fetch(target, { method, headers, body, redirect: "manual" });
    if (toWorker) await throwWorkerError(response);
    const next = nextHop(request, response, url, method, hops);
    if (next === undefined) return response;
    await response.body?.cancel();
    ({ url, method } = next);
    if (next.dropBody) body = undefined;
  }
}

/**
 * Start a Miniflare instance for a bundled Worker. `durableObjects` maps binding name to class. `liveModel`, given
 * only in a live run, answers the Worker's requests to LIVE_MODEL_HOST from the host process.
 * Returns { mf, blocked } where `blocked` collects refused outbound hosts.
 */
export function start(
  file,
  { durableObjects = {}, compatibilityFlags = ["nodejs_compat"], vars = {}, onEvict, liveModel } = {},
) {
  const blocked = [];
  let mf;
  const options = {
    cf: {},
    log: new Log(LogLevel.WARN),
    workers: [
      {
        name: "example",
        modules: true,
        scriptPath: file,
        compatibilityDate: COMPAT_DATE,
        compatibilityFlags: [...new Set(["nodejs_compat", ...compatibilityFlags])],
        bindings: vars,
        durableObjects: Object.fromEntries(
          Object.entries(durableObjects).map(([name, className]) => [name, { className, useSQLite: true }]),
        ),
        serviceBindings: {
          AI: { name: "aimock", entrypoint: "AIMock" },
          HARNESS: async (request) => {
            const url = new URL(request.url);
            if (url.pathname === "/evict") {
              await mf.unsafeEvictDurableObject("example", url.searchParams.get("class"), {
                name: url.searchParams.get("name"),
                webSockets: "hibernate",
              });
              onEvict?.(url.searchParams.get("class"));
              return new Response("evicted");
            }
            return new Response("unknown harness request", { status: 404 });
          },
        },
        outboundService: (request) => {
          const host = new URL(request.url).hostname;
          // Loopback requests (an Agent's MCP client calling this Worker's own /mcp) are served
          // by the example Worker itself; nothing leaves the machine.
          if (["localhost", "127.0.0.1", "[::1]"].includes(host)) return dispatch(mf, request);
          // A live run's model call, answered by the host process, which holds the key (scripts/live-model.mjs).
          if (liveModel && host === LIVE_MODEL_HOST) return liveModel(request);
          blocked.push(host);
          return new Response(`verify harness: network disabled (blocked ${host})`, { status: 403 });
        },
      },
      { name: "aimock", modules: true, script: AI_MOCK, compatibilityDate: COMPAT_DATE },
    ],
  };
  mf = new Miniflare(convertV4MiniflareOptions(options));
  return { mf, blocked };
}
