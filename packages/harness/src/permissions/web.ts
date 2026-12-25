/**
 * What a rule or a lease reads about a call's web access: its URLs, HTTP method and browser partition. The host's own
 * function supplies all of it, and this file never looks in the call's input, because a field name says nothing about
 * where a tool really sends a request.
 *
 * Matching is one-sided on purpose. `permit` reads narrowly: default ports unless the pattern writes one out, and the
 * whole address must match. `restrict` reads widely: every port, `http` and `https` alike, and the readings of an
 * address that servers are known to take. So a value written an odd way loses a permission and escapes no refusal.
 */
import { canonicalHost, type HostPattern, parseHostPattern, parseHttpMethod } from "@buildanagent/agent-safety";
import { PermissionConfigError } from "./errors.js";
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
const DEFAULT_PORTS: Readonly<Record<string, number>> = { http: 80, https: 443 };
const WEB_SCHEMES: readonly string[] = Object.keys(DEFAULT_PORTS);

function parseUrl(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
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
    // `Array.from` also visits the holes of a sparse list, so a hole counts as an address that can't be read.
    urls:
      Array.isArray(urls) && urls.length > 0 ? Array.from(urls, (url: unknown) => readWebUrl(url)) : UNREADABLE.urls,
    method: parseHttpMethod(method),
    partition: PARTITIONS.includes(partition) ? (partition as WebPartition) : undefined,
  };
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
  /** The path and query as written, which an allow pattern compares. */
  readonly rest: string;
  /** The path and query as each of `DECODERS` reads them, in that order, which a restriction compares too. */
  readonly readings: readonly string[];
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
  return {
    scheme: scheme.toLowerCase(),
    host,
    rest: decodeUnreserved(parsed.pathname + parsed.search),
    readings: DECODERS.map((decode) => routed(decode(parsed.pathname)) + decodedQuery(parsed.search, decode)),
  };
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

/**
 * Whether the schemes match. A restriction on `http` or `https` covers both, so changing one for the other is no use.
 */
const schemeHits = (pattern: string, scheme: string, use: MatchFor): boolean =>
  pattern === scheme || (use === "restrict" && WEB_SCHEMES.includes(pattern) && WEB_SCHEMES.includes(scheme));

// A run of escapes that may be one UTF-8 character, or a single escape that is part of none.
const ESCAPES =
  /%[0-7][0-9a-f]|%[cd][0-9a-f]%[89ab][0-9a-f]|%e[0-9a-f](?:%[89ab][0-9a-f]){2}|%f[0-7](?:%[89ab][0-9a-f]){3}|%[0-9a-f]{2}/gi;
const ENCODED_SEPARATOR = /%2f|%5c/i;
const ESCAPED_ASCII = /^%[0-7][0-9a-f]$/i;

/** Decodes each character on its own, so an escape that isn't UTF-8 stays, in upper case, and stops no other. */
const decodeOnce = (text: string): string =>
  text.replace(ESCAPES, (escapes) => {
    try {
      return decodeURIComponent(escapes);
    } catch {
      return escapes.toUpperCase();
    }
  });

/** Decodes all but an encoded slash or backslash, as a server does that routes before it decodes those. */
const decodeWithinSegments = (text: string): string =>
  text
    .split(/(%2f|%5c)/i)
    .map((part) => (ENCODED_SEPARATOR.test(part) ? part.toUpperCase() : decodeOnce(part)))
    .join("");

/**
 * Decodes until nothing is left to decode, so `%252e` and `%25%32%65` both become `.`. Each step takes three characters
 * and leaves one, so the time grows linearly with the text.
 */
function decodeFully(text: string): string {
  const read: string[] = [];
  for (const char of text) {
    read.push(char);
    for (let last = read.slice(-3).join(""); ESCAPED_ASCII.test(last); last = read.slice(-3).join("")) {
      read.splice(-3, 3, decodeURIComponent(last));
    }
  }
  return decodeOnce(read.join(""));
}

/** The ways a server may decode an address. A restriction compares its pattern and the address under each of them. */
const DECODERS: readonly ((text: string) => string)[] = [decodeWithinSegments, decodeOnce, decodeFully];

/** A `+` in a query may mean a space, so a restriction takes the two for one. */
const decodedQuery = (query: string, decode: (text: string) => string): string => decode(query).replaceAll("+", " ");

/** Drops what follows a `;` in a dot segment, as a server does that takes it for a parameter of the segment. */
const withoutDotParameters = (segment: string): string => /^\.{1,2}(?=;)/.exec(segment)?.[0] ?? segment;

/** A path as a server routes it: `.` and `..` resolved, one slash between segments, and a slash at the end kept. */
function routed(path: string, readSegment = (segment: string): string => segment): string {
  const segments = path.split(/[\\/]+/).map(readSegment);
  const kept: string[] = [];
  for (const segment of segments) {
    if (segment === "..") kept.pop();
    else if (segment !== "" && segment !== ".") kept.push(segment);
  }
  const endsInSlash = kept.length > 0 && ["", ".", ".."].includes(segments.at(-1) as string);
  return `/${kept.join("/")}${endsInSlash ? "/" : ""}`;
}

const withoutLastSlash = (path: string): string => (path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path);

/** Every text a restriction compares for one decoder: with and without the query, and with and without a last slash. */
function readingsOf(url: WebUrl, decode: (text: string) => string): Set<string> {
  const path = decode(url.path);
  const paths = [routed(path), routed(path, withoutDotParameters)];
  const query = decodedQuery(url.query, decode);
  return new Set([...paths, ...paths.map(withoutLastSlash)].flatMap((each) => [each, each + query]));
}

/** Whether servers agree on what the path means. Some decode twice, and some take `..;` for `..`. */
function hasOneReading(path: string): boolean {
  const once = decodeOnce(path);
  return !ENCODED_SEPARATOR.test(path) && !/%(?:2[ef5]|5c)/i.test(once) && !/(?:^|[\\/])\.\.;/.test(once);
}

function urlPatternHits(pattern: UrlPattern, url: WebUrl, use: MatchFor): boolean {
  if (!schemeHits(pattern.scheme, url.scheme, use) || !hostHits(pattern.host, url, use)) return false;
  const whole = url.path + url.query;
  if (use === "permit") return hasOneReading(url.path) && wildcardMatches(pattern.rest, whole);
  // As written first, because a `*` may stand for text that a server would decode or resolve away.
  if ([whole, url.path].some((text) => wildcardMatches(pattern.rest, text))) return true;
  return DECODERS.some((decode, index) =>
    [...readingsOf(url, decode)].some((text) => wildcardMatches(pattern.readings[index] as string, text)),
  );
}

/** True for a rule that names a host, a URL, a method or a partition. */
export function hasWebCondition(rule: Rule): boolean {
  return [rule.hosts, rule.urlPatterns, rule.methods, rule.partition].some((condition) => condition !== undefined);
}

function parseAllOrThrow<T>(texts: readonly string[], parse: (text: string) => T | undefined, what: string): T[] {
  // An empty list matches nothing, so a deny rule whose blocklist failed to load would silently block nothing.
  if (texts.length === 0) throw new PermissionConfigError(`a rule has an empty list where it needs ${what}`);
  return texts.map((text) => {
    const pattern = typeof text === "string" ? parse(text) : undefined;
    if (pattern === undefined) throw new PermissionConfigError(`${JSON.stringify(text)} is not ${what}`);
    return pattern;
  });
}

interface WebConditions {
  readonly hostPatterns: readonly HostPattern[] | undefined;
  readonly urlPatterns: readonly UrlPattern[] | undefined;
  readonly methods: readonly string[] | undefined;
}

/** A rule's web conditions, parsed. Throws a `PermissionConfigError` for one that could never match as written. */
export function webConditionsOf(rule: Rule): WebConditions {
  if (rule.partition !== undefined && !PARTITIONS.includes(rule.partition)) {
    throw new PermissionConfigError(`${JSON.stringify(rule.partition)} is not a partition, "public" or "auth"`);
  }
  return {
    hostPatterns:
      rule.hosts && parseAllOrThrow(rule.hosts, parseHostPattern, "a host, such as www.example.com or *.example.com"),
    urlPatterns:
      rule.urlPatterns &&
      parseAllOrThrow(rule.urlPatterns, parseUrlPattern, "a URL pattern, such as https://www.example.com/products/*"),
    methods: rule.methods && parseAllOrThrow(rule.methods, parseHttpMethod, "an HTTP method"),
  };
}

const namesNoUrl = ({ hostPatterns, urlPatterns }: WebConditions): boolean =>
  hostPatterns === undefined && urlPatterns === undefined;

function urlHits({ hostPatterns, urlPatterns }: WebConditions, url: WebUrl, use: MatchFor): boolean {
  const onHost = hostPatterns === undefined || hostPatterns.some((pattern) => hostHits(pattern, url, use));
  return onHost && (urlPatterns === undefined || urlPatterns.some((pattern) => urlPatternHits(pattern, url, use)));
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
