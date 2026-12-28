/**
 * The egress handler of the Cloudflare backend: the one function that every outbound intercept of a sandbox's container
 * reaches. The Worker wraps it in a `WorkerEntrypoint` class, and the backend gives each intercept the props that say
 * what it may forward. The intercept that selects a handler matches the TLS server name, but the request's URL comes
 * from its `Host` header, which the sandbox controls, so this check of the URL is the whole boundary (ADR 0061). It is
 * pure and portable: it imports no Node or Cloudflare module.
 */

import { headerSecretParts, scrubString, secretForms } from "@buildanagent/agent-safety/secrets";
import { isAddressLiteral } from "../../credentials/addresses.js";
import { redactingStream } from "./redact-stream.js";

/**
 * A credential route, as one handler applies it: the host, the path, the methods and the header it adds a Worker
 * secret to. The sandbox asks for `https://<host>/<route>/<path>`, and the handler sends `https://<host>/<path>` with
 * the credential, as the local egress proxy sends `<proxy>/<route>/<path>`.
 */
export interface CloudflareEgressRoute {
  /** The HTTPS host the credential is for, such as `api.github.com`. */
  readonly host: string;
  /**
   * The route's name, such as `github`: the first part of the path the sandbox requests, which the handler removes
   * before it forwards. A request for any other path on the host gets no credential.
   */
  readonly route: string;
  /** The methods that carry the credential, in upper case, such as `["GET"]`. */
  readonly methods: readonly string[];
  /** The request header the credential goes in, in lower case, such as `authorization`. */
  readonly header: string;
  /** The name of the Worker secret that holds the header's whole value, such as `GITHUB_TOKEN`. Never the value. */
  readonly credential: string;
  /** Whether the host is also allowed without the credential, so a request with another method passes unchanged. */
  readonly tunnel: boolean;
}

/**
 * What one intercept's handler may forward: plain data, passed as the `WorkerEntrypoint`'s props. A request whose
 * protocol and host aren't listed here is refused with `403`.
 */
export interface CloudflareEgressProps {
  /** The host names the handler forwards HTTPS requests to, unchanged. */
  readonly https: readonly string[];
  /** The host names the handler forwards plain-HTTP requests to, unchanged. */
  readonly http: readonly string[];
  /** The credential route this handler serves. Only a credential route's own handler has one. */
  readonly route?: CloudflareEgressRoute;
}

/** What `cloudflareEgressFetch()` calls out to. */
export interface CloudflareEgressDeps {
  /**
   * Reads a credential route's Worker secret by name, at each request, such as `(name) => env[name]`. Only a route's
   * handler calls it, and a missing or empty value refuses the request instead of sending it without the credential.
   */
  readonly secret?: (name: string) => unknown;
  /** Sends an allowed request on. Defaults to the runtime's `fetch`. */
  readonly fetch?: (request: Request) => Promise<Response>;
}

/** The header every refusal carries, so a test or a log can tell the handler's answer from the upstream's. */
export const CLOUDFLARE_EGRESS_REFUSED_HEADER = "x-buildanagent-egress";

// Suffixes, and whole names, that never name a public host: a request for one is refused whatever the props say.
const INTERNAL_SUFFIXES = ["localhost", "local", "internal", "localdomain", "lan", "intranet", "home.arpa"];
const CREDENTIAL_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const ROUTE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;

/** Whether `host` is an internal name: one label, or a name under a suffix that only a private network resolves. */
export function isInternalName(host: string): boolean {
  if (!host.includes(".")) return true;
  return INTERNAL_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** A refusal, which never echoes what the sandbox sent beyond the protocol and host it asked for. */
function refuse(status: number, reason: string): Response {
  return new Response(`buildanagent egress: ${reason}\n`, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", [CLOUDFLARE_EGRESS_REFUSED_HEADER]: "refused" },
  });
}

/** The request's URL when its protocol, port, user info and host can be forwarded at all, or why not. */
function checkedUrl(request: Request): URL | string {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return "the request has no usable URL";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "only HTTP and HTTPS are forwarded";
  if (url.username !== "" || url.password !== "") return "a URL with user info is refused";
  // The `Host` header can name any port; the intercepts carry only the protocol's own.
  if (url.port !== "") return "only the protocol's default port is forwarded";
  const host = url.hostname;
  if (host === "" || host.endsWith(".") || isAddressLiteral(host)) return "an address or an empty host is refused";
  if (isInternalName(host)) return "an internal name is refused";
  return url;
}

/** Whether `value` can be sent as a header value: a non-empty string with no control character. */
const usableValue = (value: unknown): value is string =>
  typeof value === "string" &&
  value !== "" &&
  [...value].every((char) => {
    const code = char.charCodeAt(0);
    return code === 0x09 || (code >= 0x20 && code !== 0x7f);
  });

/**
 * Sends `request` on without following a redirect, so a `3xx` goes back to the sandbox, whose next request is checked
 * again. `to`, when given, is the URL the copy is sent to, and `header` is set on the copy.
 */
function forward(
  request: Request,
  deps: CloudflareEgressDeps,
  to?: { readonly url: string; readonly header: [string, string] },
): Promise<Response> {
  // `duplex` is needed by runtimes that stream a request body, and ignored by those that don't.
  const init = { method: request.method, headers: request.headers, body: request.body, duplex: "half" };
  const outgoing =
    to === undefined
      ? new Request(request, { redirect: "manual" })
      : new Request(to.url, { ...(init as RequestInit), redirect: "manual" });
  if (to !== undefined) outgoing.headers.set(to.header[0], to.header[1]);
  return (deps.fetch ?? ((next: Request) => fetch(next)))(outgoing);
}

/**
 * The response with every form of the credential replaced by `[REDACTED]`, in its headers and as its body streams, so
 * a host that echoes request headers doesn't hand the credential back into the sandbox. Only the forms the harness
 * scrubs elsewhere are caught: as written, percent-encoded, JSON-escaped and base64.
 */
function redacted(response: Response, value: string): Response {
  const secrets = headerSecretParts([value]);
  const headers = new Headers();
  for (const [name, text] of response.headers) headers.append(name, scrubString(text, secrets));
  // Redaction can change the body's length.
  headers.delete("content-length");
  const body = response.body === null ? null : response.body.pipeThrough(redactingStream(secretForms(secrets)));
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

/** The path the route forwards for `url`, with the route's name removed, or `undefined` when it isn't the route's. */
function routedPath(url: URL, name: string): string | undefined {
  const prefix = `/${name}`;
  if (url.pathname === prefix) return "/";
  return url.pathname.startsWith(`${prefix}/`) ? url.pathname.slice(prefix.length) : undefined;
}

/**
 * Serves a request for a credential route's host: with the credential for the route's path and methods, or as a
 * tunnel, unchanged and without the credential, when the host is also allowed.
 */
async function serveRoute(
  request: Request,
  url: URL,
  route: CloudflareEgressRoute,
  deps: CloudflareEgressDeps,
): Promise<Response> {
  if (
    typeof route.route !== "string" ||
    !ROUTE_NAME.test(route.route) ||
    !CREDENTIAL_NAME.test(route.credential) ||
    !HEADER_NAME.test(route.header) ||
    route.header === "host"
  ) {
    return refuse(500, "the route is not usable");
  }
  const path = routedPath(url, route.route);
  if (path === undefined) {
    return route.tunnel ? forward(request, deps) : refuse(403, "the path is not under the route");
  }
  if (!route.methods.includes(request.method.toUpperCase())) {
    return route.tunnel ? forward(request, deps) : refuse(403, "the method is not one the route allows");
  }
  let value: unknown;
  try {
    value = await deps.secret?.(route.credential);
  } catch {
    value = undefined;
  }
  if (!usableValue(value)) return refuse(502, "the route's credential is not available");
  const to = `https://${route.host}${path}${url.search}`;
  return redacted(await forward(request, deps, { url: to, header: [route.header, value] }), value);
}

/**
 * Serves one request from a sandbox's container. It forwards only when the request's protocol and host, read from
 * `new URL(request.url)`, are in `props`. It refuses with `403` an IP address, an internal name such as
 * `localhost` or `metadata.google.internal`, a port other than the protocol's own, user info and any other host. A
 * forwarded request is sent with `redirect: "manual"`, so a redirect goes back to the sandbox and its next request is
 * checked again. With no credential route, a request is forwarded unchanged. A route's handler adds the credential,
 * read from a Worker secret through `deps.secret`, only to HTTPS requests for the route's host, path and methods:
 * `https://<host>/<route>/<path>` is sent to `https://<host>/<path>` with the credential, and the credential is
 * redacted from the response. Another path or method on the host is forwarded unchanged when the host is also
 * allowed, and refused otherwise. Export it from the Worker inside a `WorkerEntrypoint` whose `fetch()`
 * calls it with `this.ctx.props`, and never route other traffic to that class.
 */
export async function cloudflareEgressFetch(
  request: Request,
  props: CloudflareEgressProps,
  deps: CloudflareEgressDeps = {},
): Promise<Response> {
  const url = checkedUrl(request);
  if (typeof url === "string") return refuse(403, url);
  const host = url.hostname;
  const https = url.protocol === "https:";
  const route = props.route;
  if (route !== undefined && https && host === route.host) return serveRoute(request, url, route, deps);
  const listed = https ? props.https : props.http;
  if (!Array.isArray(listed) || !listed.includes(host)) {
    return refuse(403, `${url.protocol}//${host} is not allowed`);
  }
  return forward(request, deps);
}
