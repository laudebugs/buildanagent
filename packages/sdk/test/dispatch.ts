// Sends a request to a Miniflare Worker, with a Bun-only path around Bun's undici gap, for the sdk's workerd test.
import type { Miniflare } from "miniflare";

// This is one of four copies of this workaround. The others are `scripts/workerd.mjs` in `verify/cloudflare-agents`,
// `test/miniflare.ts` in `packages/agent-safety` and `test/cloudflare/dispatch.ts` in `packages/harness`. Remove all
// four together once bun#39247 is fixed.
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
export async function dispatchFetch(
  mf: Miniflare,
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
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
