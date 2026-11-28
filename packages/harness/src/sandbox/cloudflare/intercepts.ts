/**
 * The Cloudflare side of an `EgressPolicy`: it compiles the policy into the outbound intercepts a container registers
 * before it starts, in the order they must be registered, and reads the allowed hosts back from what was registered.
 * A container holds 64 hostname targets, and HTTP and HTTPS targets share that budget, so a policy that needs more
 * compiles to one `*` target for each protocol with the host list in the handler (ADR 0061, rule 1). It is pure.
 */
import { compileEgressPolicy, type EgressPolicy, type HeaderEgressRoute } from "../../credentials/egress-policy.js";
import { HarnessError } from "../../errors.js";
import { type CloudflareEgressProps, isInternalName } from "./handler.js";

/**
 * The hostname targets one container holds, measured on 2026-11-28: the 65th HTTPS hostname is refused, and an HTTP
 * target for a name takes a place of its own.
 */
export const CLOUDFLARE_HOSTNAME_TARGETS = 64;

/** One outbound intercept: which call registers it, on which target, and the props of the handler it reaches. */
export interface CloudflareIntercept {
  /** `https` is `interceptOutboundHttps()`, `http` is `interceptOutboundHttp()` and `all-http` is `interceptAllOutboundHttp()`. */
  readonly call: "https" | "http" | "all-http";
  /** The host name, or `*` for every name. */
  readonly target: string;
  /** What the handler behind this intercept forwards. */
  readonly props: CloudflareEgressProps;
}

/** A compiled policy: the intercepts in registration order, and how they were chosen. */
export interface CloudflareEgressPlan {
  /** Credential routes first, so no broader intercept takes their requests, then the allowed hosts. */
  readonly intercepts: readonly CloudflareIntercept[];
  /** Whether the hosts compiled to `*` targets, because the policy needs more than 64 hostname targets. */
  readonly wildcard: boolean;
  /** The hostname targets the policy needs: one for each host and protocol. */
  readonly targets: number;
}

const invalid = (message: string) => new HarnessError("invalid_egress_options", message);
// A host an intercept can match as written: lower case, with no port and no wildcard, as the URL parser spells it.
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const HTTP_PORT = ":80";

/** The host of an allow entry and its protocol: `name:80` is plain HTTP, a bare name is HTTPS. */
function splitEntry(entry: string, index: number): { readonly host: string; readonly protocol: "https" | "http" } {
  const http = entry.endsWith(HTTP_PORT);
  const host = http ? entry.slice(0, -HTTP_PORT.length) : entry;
  checkHost(host, `allow entry ${index}`);
  return { host, protocol: http ? "http" : "https" };
}

/** Throws unless `host` is one an intercept matches exactly, and one that names no internal network. */
function checkHost(host: string, where: string): void {
  if (!HOST.test(host)) {
    throw invalid(`${where} must be a lower-case host name, with no port but :80 for plain HTTP, for Cloudflare`);
  }
  if (isInternalName(host)) throw invalid(`${where} names an internal host, which the Cloudflare backend refuses`);
}

/** The header routes, checked: no git route, an HTTPS host each, no `host` header and one route per host. */
function headerRoutes(egress: EgressPolicy): HeaderEgressRoute[] {
  const seen = new Set<string>();
  return egress.routes.map((route, index) => {
    if (route.kind === "git") {
      throw invalid(`route ${index} is a git route, which the Cloudflare backend can't filter; push from the host`);
    }
    checkHost(route.host, `the host of route ${index}`);
    if (route.header.toLowerCase() === "host") throw invalid(`route ${index} sets the host header`);
    if (seen.has(route.host)) throw invalid(`route ${index} shares its host with another route`);
    seen.add(route.host);
    return route;
  });
}

/** The intercept and handler props for one credential route. */
function routeIntercept(route: HeaderEgressRoute, https: readonly string[]): CloudflareIntercept {
  return {
    call: "https",
    target: route.host,
    props: {
      https: [],
      http: [],
      route: {
        host: route.host,
        route: route.route,
        methods: route.methods.map((method) => method.toUpperCase()),
        header: route.header.toLowerCase(),
        credential: route.credential,
        tunnel: https.includes(route.host),
      },
    },
  };
}

/** The intercepts for the allowed hosts: one per host and protocol, or `*` targets with the lists in the props. */
function hostIntercepts(https: readonly string[], http: readonly string[], wildcard: boolean): CloudflareIntercept[] {
  const props: CloudflareEgressProps = { https: [...https], http: [...http] };
  if (wildcard) {
    return [
      ...(https.length > 0 ? [{ call: "https" as const, target: "*", props }] : []),
      ...(http.length > 0 ? [{ call: "all-http" as const, target: "*", props }] : []),
    ];
  }
  return [
    ...https.map((target) => ({ call: "https" as const, target, props })),
    ...http.map((target) => ({ call: "http" as const, target, props })),
  ];
}

/**
 * Checks `egress` and compiles it to the intercepts of one container. It runs `compileEgressPolicy()`'s checks, then
 * refuses, with `invalid_egress_options`, a git route, a port other than `:80`, a host that isn't lower case, an
 * internal name such as `localhost` or `*.internal`, a route that sets `host` and two routes on one host. A bare host
 * in `allow` is HTTPS, and `name:80` allows plain HTTP to it as well or alone. When the hosts need more than 64
 * hostname targets, one for each host and protocol, they compile to an HTTPS `*` and an HTTP `*` instead, and a
 * policy whose routes leave no room even for those is refused. It never reads a credential.
 */
export function compileCloudflareEgress(egress: EgressPolicy): CloudflareEgressPlan {
  compileEgressPolicy(egress, { secret: async () => "" });
  const routes = headerRoutes(egress);
  const entries = egress.allow.map(splitEntry);
  const https = [...new Set(entries.filter((entry) => entry.protocol === "https").map((entry) => entry.host))];
  const http = [...new Set(entries.filter((entry) => entry.protocol === "http").map((entry) => entry.host))];
  const routeHosts = new Set(routes.map((route) => route.host));
  // A route's host is reached through the route's own handler, which passes its other methods when it is also allowed.
  const tunnelled = https.filter((host) => !routeHosts.has(host));
  const targets = routes.length + tunnelled.length + http.length;
  const wildcard = targets > CLOUDFLARE_HOSTNAME_TARGETS;
  const intercepts = [
    ...routes.map((route) => routeIntercept(route, https)),
    ...hostIntercepts(tunnelled, http, wildcard),
  ];
  if (intercepts.length > CLOUDFLARE_HOSTNAME_TARGETS) {
    throw invalid(`the policy has more routes than the ${CLOUDFLARE_HOSTNAME_TARGETS} targets a container holds`);
  }
  return { intercepts, wildcard, targets };
}

/** The `network.allow` entries one intercept reaches, in the policy's spelling. */
function reachedBy({ call, target, props }: CloudflareIntercept): string[] {
  if (props.route !== undefined) return call === "https" && target === props.route.host ? [props.route.host] : [];
  const lists = call === "https" ? props.https : props.http;
  const reached = target === "*" ? lists : lists.filter((host) => host === target);
  return reached.map((host) => (call === "https" ? host : `${host}${HTTP_PORT}`));
}

/** The `network.allow` entries the given intercepts reach, in the policy's spelling: `name`, or `name:80` for HTTP. */
export function allowedByIntercepts(intercepts: readonly CloudflareIntercept[]): string[] {
  return [...new Set(intercepts.flatMap(reachedBy))];
}
