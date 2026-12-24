/**
 * What a rule or a lease reads about a call's web access: its URLs, HTTP method and browser partition. The host's own
 * function supplies all of it, and this file never looks in the call's input, because a field name says nothing about
 * where a tool really sends a request.
 *
 * Matching is one-sided on purpose. `permit` reads narrowly: default ports only, and the whole address must match.
 * `restrict` reads widely: every port, `http` and `https` alike, and any reading of the address that a server could take. So a value written an
 * odd way loses a permission and never escapes a refusal.
 */
import { PermissionConfigError } from "./errors.js";
import { normalizePath } from "./match.js";
import type { PolicyContext, Rule, ToolCall, WebAccessReader, WebPartition } from "./types.js";

/** Whether a match would allow a call or hold it back. */
export type MatchFor = "permit" | "restrict";

/** One URL in the form the matchers compare. */
export interface WebUrl {
  /** The scheme without its colon, such as `https`. */
  readonly scheme: string;
  /** Lower case, in punycode and with no trailing dot. */
  readonly host: string;
  /** The port as written in the URL, or `undefined` when it is the scheme's default. */
  readonly port: number | undefined;
  readonly path: string;
  /** The query with its `?`, or the empty string. */
  readonly query: string;
}

/** The web access of one call. An `undefined` value was not given or could not be read. */
export interface WebTarget {
  readonly urls: readonly (WebUrl | undefined)[];
  readonly method: string | undefined;
  readonly partition: WebPartition | undefined;
}

const UNREADABLE: WebTarget = { urls: [undefined], method: undefined, partition: undefined };
const PARTITIONS: readonly unknown[] = ["public", "auth"];
const METHOD = /^[A-Za-z][A-Za-z-]*$/;
const DEFAULT_PORTS: Readonly<Record<string, number>> = { http: 80, https: 443 };
const WEB_SCHEMES: readonly string[] = Object.keys(DEFAULT_PORTS);

function parseUrl(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}

/** The host as DNS would look it up: lower case, punycode, no trailing dot. `undefined` when it isn't a host name. */
function canonicalHost(hostname: string): string | undefined {
  // Only some schemes have their host normalised by the URL parser, so every host is read again as an https one.
  const host = parseUrl(`https://${hostname}/`)?.hostname;
  const undotted = host?.endsWith(".") ? host.slice(0, -1) : host;
  return undotted === "" ? undefined : undotted;
}

/** Decodes the percent-encoded characters that mean the same written plainly, so `/c%61rt` and `/cart` are one path. */
const decodeUnreserved = (text: string): string =>
  text.replace(/%([0-9a-f]{2})/gi, (encoded, hex: string) => {
    const char = String.fromCharCode(Number.parseInt(hex, 16));
    return /[A-Za-z0-9._~-]/.test(char) ? char : encoded.toUpperCase();
  });

/** Reads an absolute URL, or `undefined` when it isn't one or names no host. */
export function readWebUrl(text: unknown): WebUrl | undefined {
  const url = typeof text === "string" ? parseUrl(text) : undefined;
  const host = url === undefined ? undefined : canonicalHost(url.hostname);
  if (url === undefined || host === undefined) return undefined;
  return {
    scheme: url.protocol.slice(0, -1),
    host,
    port: url.port === "" ? undefined : Number(url.port),
    path: decodeUnreserved(url.pathname),
    query: decodeUnreserved(url.search),
  };
}

/** An HTTP method in upper case, or `undefined` when the value isn't one. */
const readMethod = (value: unknown): string | undefined =>
  typeof value === "string" && METHOD.test(value) ? value.toUpperCase() : undefined;

/**
 * Asks the host's function what the call reaches. `undefined` means the host declared a tool that never uses the web.
 * A tool with no function, and a function that throws or returns something else, gives a target with nothing readable.
 */
export async function webTargetOf(
  reader: WebAccessReader | undefined,
  call: ToolCall,
  ctx: PolicyContext,
): Promise<WebTarget | undefined> {
  if (reader === undefined) return UNREADABLE;
  try {
    const access: unknown = await reader(call, ctx);
    return access === "not_web" ? undefined : readAccess(access);
  } catch {
    return UNREADABLE;
  }
}

function readAccess(access: unknown): WebTarget {
  if (typeof access !== "object" || access === null) return UNREADABLE;
  const { urls, method, partition } = access as Record<string, unknown>;
  return {
    urls: Array.isArray(urls) && urls.length > 0 ? urls.map(readWebUrl) : UNREADABLE.urls,
    method: readMethod(method),
    partition: PARTITIONS.includes(partition) ? (partition as WebPartition) : undefined,
  };
}

/** A host a rule or a lease names, such as `*.example.com:8443`. */
interface HostPattern {
  readonly host: string;
  readonly withSubdomains: boolean;
  readonly port: number | undefined;
}

// The characters that would make the text more than a host and a port, and a `*` that isn't the leading `*.`.
const NOT_IN_HOST = /[\s*/\\?#@]/;
const PORT = /:(\d{1,5})$/;
const IP_ADDRESS = /^(?:\[.*\]|\d+\.\d+\.\d+\.\d+)$/;

function parseHostPattern(text: string): HostPattern | undefined {
  const withSubdomains = text.startsWith("*.");
  const named = withSubdomains ? text.slice(2) : text;
  if (named === "" || NOT_IN_HOST.test(named) || parseUrl(`https://${named}/`) === undefined) return undefined;
  const port = PORT.exec(named)?.[1];
  const host = canonicalHost(named.replace(PORT, ""));
  // An address has no subdomains, so a wildcard over one is a mistake.
  if (host === undefined || (withSubdomains && IP_ADDRESS.test(host))) return undefined;
  return { host, withSubdomains, port: port === undefined ? undefined : Number(port) };
}

function hostHits(pattern: HostPattern, url: WebUrl, use: MatchFor): boolean {
  // The dot is part of the comparison, so `evil-example.com` is not below `example.com`.
  const sameHost = url.host === pattern.host || (pattern.withSubdomains && url.host.endsWith(`.${pattern.host}`));
  if (!sameHost || use === "restrict") return sameHost;
  if (!WEB_SCHEMES.includes(url.scheme)) return false;
  return pattern.port === undefined ? url.port === undefined : (url.port ?? DEFAULT_PORTS[url.scheme]) === pattern.port;
}

/** Whether a host pattern covers the URL. Text that isn't a host pattern covers nothing. */
export function hostCovers(text: string, url: WebUrl, use: MatchFor): boolean {
  const pattern = parseHostPattern(text);
  return pattern !== undefined && hostHits(pattern, url, use);
}

/** A URL pattern split into its fixed scheme, its host and the text its path and query must match. */
interface UrlPattern {
  readonly scheme: string;
  readonly host: HostPattern;
  readonly rest: string;
}

// The scheme, the host up to the first character that could end it, and everything after.
const URL_PATTERN = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\\]+)(.*)$/i;

function parseUrlPattern(text: string): UrlPattern | undefined {
  const [, scheme, hostText, rest] = URL_PATTERN.exec(text) ?? [];
  if (scheme === undefined || hostText === undefined || rest === undefined || rest.includes("#")) return undefined;
  const host = parseHostPattern(hostText);
  // The path goes through the URL parser too, so a pattern and a URL are encoded alike. It leaves `*` as it is.
  const parsed = parseUrl(`https://pattern.invalid${rest}`);
  if (host === undefined || parsed === undefined) return undefined;
  return { scheme: scheme.toLowerCase(), host, rest: decodeUnreserved(parsed.pathname + parsed.search) };
}

/**
 * Whether `text` matches `pattern`, where `*` is any run of characters. Each piece between two stars is taken at the
 * first place it fits after the one before it, and never tried again, so for a given pattern the time grows linearly
 * with the text.
 */
export function wildcardMatches(pattern: string, text: string): boolean {
  const pieces = pattern.split("*");
  const first = pieces[0] as string;
  if (pieces.length === 1) return text === pattern;
  const last = pieces.at(-1) as string;
  if (text.length < first.length + last.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  const end = text.length - last.length;
  let from = first.length;
  for (const piece of pieces.slice(1, -1)) {
    const found = text.indexOf(piece, from);
    if (found < 0 || found + piece.length > end) return false;
    from = found + piece.length;
  }
  return true;
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    // An escape that isn't UTF-8 has no decoded form, so the path is compared as it is.
    return path;
  }
}

/** Whether the schemes match. A restriction on `http` or `https` covers both, so switching between them is no way out. */
const schemeHits = (pattern: string, scheme: string, use: MatchFor): boolean =>
  pattern === scheme || (use === "restrict" && WEB_SCHEMES.includes(pattern) && WEB_SCHEMES.includes(scheme));

const ENCODED_SEPARATOR = /%2f|%5c/i;

function urlPatternHits(pattern: UrlPattern, url: WebUrl, use: MatchFor): boolean {
  if (!schemeHits(pattern.scheme, url.scheme, use) || !hostHits(pattern.host, url, use)) return false;
  const whole = url.path + url.query;
  // Some servers decode %2F before they route, so a path that holds one may lead somewhere the pattern doesn't say.
  if (use === "permit") return !ENCODED_SEPARATOR.test(url.path) && wildcardMatches(pattern.rest, whole);
  // Without the query, and decoded, because neither an extra parameter nor another spelling may escape a refusal.
  return [whole, url.path, normalizePath(decoded(url.path))].some((form) => wildcardMatches(pattern.rest, form));
}

/** True for a rule that names a host, a URL, a method or a partition. */
export function hasWebCondition(rule: Rule): boolean {
  return [rule.hosts, rule.urlPatterns, rule.methods, rule.partition].some((condition) => condition !== undefined);
}

function parsed<T>(texts: readonly string[], parse: (text: string) => T | undefined, what: string): T[] {
  return texts.map((text) => {
    const pattern = typeof text === "string" ? parse(text) : undefined;
    if (pattern === undefined) throw new PermissionConfigError(`${JSON.stringify(text)} is not ${what}`);
    return pattern;
  });
}

interface WebConditions {
  readonly hosts: readonly HostPattern[] | undefined;
  readonly urls: readonly UrlPattern[] | undefined;
  readonly methods: readonly string[] | undefined;
}

/** A rule's web conditions, parsed. Throws a `PermissionConfigError` for one that could never match as written. */
export function webConditionsOf(rule: Rule): WebConditions {
  if (rule.partition !== undefined && !PARTITIONS.includes(rule.partition)) {
    throw new PermissionConfigError(`${JSON.stringify(rule.partition)} is not a partition, "public" or "auth"`);
  }
  return {
    hosts: rule.hosts && parsed(rule.hosts, parseHostPattern, "a host, such as www.example.com or *.example.com"),
    urls:
      rule.urlPatterns &&
      parsed(rule.urlPatterns, parseUrlPattern, "a URL pattern, such as https://www.example.com/products/*"),
    methods: rule.methods && parsed(rule.methods, readMethod, "an HTTP method"),
  };
}

const namesNoUrl = ({ hosts, urls }: WebConditions): boolean => hosts === undefined && urls === undefined;

function urlHits({ hosts, urls }: WebConditions, url: WebUrl, use: MatchFor): boolean {
  const onHost = hosts === undefined || hosts.some((pattern) => hostHits(pattern, url, use));
  return onHost && (urls === undefined || urls.some((pattern) => urlPatternHits(pattern, url, use)));
}

/**
 * Whether a deny or ask rule's web conditions apply: some URL meets them, and so do the method and the partition. A
 * value the rule names and the call doesn't show counts as met, because hiding a value must not escape a restriction.
 */
export function webRestricts(rule: Rule, web: WebTarget | undefined): boolean {
  if (!hasWebCondition(rule)) return true;
  if (web === undefined) return false;
  const conditions = webConditionsOf(rule);
  const { method, partition } = web;
  return (
    (namesNoUrl(conditions) || web.urls.some((url) => url === undefined || urlHits(conditions, url, "restrict"))) &&
    (conditions.methods === undefined || method === undefined || conditions.methods.includes(method)) &&
    (rule.partition === undefined || partition === undefined || rule.partition === partition)
  );
}

/** Whether an allow rule's web conditions all hold, for every URL of the call. A value it can't read fails the rule. */
export function webPermits(rule: Rule, web: WebTarget | undefined): boolean {
  if (!hasWebCondition(rule)) return true;
  if (web === undefined) return false;
  const conditions = webConditionsOf(rule);
  return (
    (namesNoUrl(conditions) || web.urls.every((url) => url !== undefined && urlHits(conditions, url, "permit"))) &&
    (conditions.methods === undefined || (web.method !== undefined && conditions.methods.includes(web.method))) &&
    (rule.partition === undefined || rule.partition === web.partition)
  );
}
