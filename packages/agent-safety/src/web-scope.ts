/**
 * How this package and the harness read a host, a host pattern and an HTTP method. A lease is signed here and matched
 * in the harness's permission pipeline, so both read these through one parser, and nothing is signed that the pipeline
 * could never match.
 */

/** A host that a rule or a lease names, such as `*.example.com:8443`, in the form the matchers compare. */
export interface HostPattern {
  /** The host as `canonicalHost()` gives it, without the leading `*.`. */
  readonly host: string;
  /** Whether the pattern began with `*.`, and so also covers every host below `host`. */
  readonly withSubdomains: boolean;
  /** The port written in the pattern, or `undefined` when it names none. */
  readonly port: number | undefined;
}

// The characters that would make the text more than a host and a port, and a `*` that isn't the leading `*.`.
const NOT_IN_HOST = /[\s*/\\?#@]/;
const PORT = /:(\d+)$/;
const MOST_PORT_DIGITS = 5;
const IP_ADDRESS = /^(?:\[.*\]|\d+\.\d+\.\d+\.\d+)$/;
const METHOD = /^[A-Za-z][A-Za-z-]*$/;

/** The host that a URL parser reads in `https://<authority>/`, or `undefined` when that isn't a URL. */
function hostOf(authority: string): string | undefined {
  try {
    return new URL(`https://${authority}/`).hostname;
  } catch {
    return undefined;
  }
}

/**
 * A host as DNS would look it up: lower case, in punycode and with no trailing dot. `undefined` when the text isn't a
 * host name. Two spellings of one host give the same text.
 */
export function canonicalHost(hostname: string): string | undefined {
  const host = hostOf(hostname);
  const undotted = host?.endsWith(".") ? host.slice(0, -1) : host;
  return undotted === "" ? undefined : undotted;
}

/**
 * Reads a host pattern: a host with an optional leading `*.` and an optional port. `undefined` for anything else, such
 * as a scheme, a path, a port that doesn't exist or has more than five digits, or a `*.` before an IP address.
 */
export function parseHostPattern(text: unknown): HostPattern | undefined {
  if (typeof text !== "string") return undefined;
  const withSubdomains = text.startsWith("*.");
  const named = withSubdomains ? text.slice(2) : text;
  // The URL parser reads the text whole first, because it alone knows which ports exist.
  if (named === "" || NOT_IN_HOST.test(named) || hostOf(named) === undefined) return undefined;
  const port = PORT.exec(named)?.[1];
  // A port padded with zeros is more likely a slip than a port, so it is refused and not read as another one.
  if (port !== undefined && port.length > MOST_PORT_DIGITS) return undefined;
  const host = canonicalHost(named.replace(PORT, ""));
  // An address has no subdomains, so a wildcard over one is a mistake.
  if (host === undefined || (withSubdomains && IP_ADDRESS.test(host))) return undefined;
  return { host, withSubdomains, port: port === undefined ? undefined : Number(port) };
}

const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;

/**
 * Whether a host is this computer itself: `localhost`, an address in `127.0.0.0/8` or `[::1]`. `host` is spelled as
 * `canonicalHost()` or `URL.hostname` gives it. No name is looked up, so a public name that points here doesn't count.
 *
 * A name below `localhost`, such as `app.localhost`, doesn't count either, because some systems look it up on the
 * network. The function of the same name in `@buildanagent/gateway/testing` is a guard for tests, and counts it.
 */
export const isLoopbackHost = (host: string): boolean => LOOPBACK.test(host);

/** An HTTP method in upper case, or `undefined` when the value isn't one. */
export const parseHttpMethod = (value: unknown): string | undefined =>
  typeof value === "string" && METHOD.test(value) ? value.toUpperCase() : undefined;
