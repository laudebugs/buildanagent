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
  /** Longer than `MAX_ADDRESS_LENGTH`. Nothing then compares its path and query, so the fields below hold neither. */
  readonly isTooLong: boolean;
  /** The path and query as an allow pattern compares them. */
  readonly written: string;
  /** Whether servers agree on what the path means. */
  readonly hasOneReading: () => boolean;
  /** The address as each of `SERVERS` reads it, in that order, which a restriction compares. */
  readonly readings: readonly AddressReading[];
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

/**
 * The most characters of an address that are compared with a pattern. The time grows with the length of the address and
 * with each `*` of the pattern, and nothing else runs meanwhile, so a hostile address could stop the process for
 * seconds. Many servers refuse even a much shorter address by default.
 */
const MAX_ADDRESS_LENGTH = 65_536;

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

/** Calls `make` the first time its value is needed and never again. */
function once<T>(make: () => T): () => T {
  let made: { readonly value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
}

/**
 * Reads an absolute URL, or `undefined` when it isn't one or names no host. Reading a long address takes far longer than
 * comparing it, so what it holds is worked out once for every pattern that a decision compares it with.
 */
export function readWebUrl(text: unknown): WebUrl | undefined {
  const url = typeof text === "string" ? parseUrl(text) : undefined;
  const host = url === undefined ? undefined : canonicalHost(url.hostname);
  if (url === undefined || host === undefined) return undefined;
  // Counted as the host's function returned it, because decoding a long address is part of the work to avoid.
  const isTooLong = (text as string).length > MAX_ADDRESS_LENGTH;
  const [path, query] = isTooLong ? ["", ""] : [decodeUnreserved(url.pathname), decodeUnreserved(url.search)];
  return {
    scheme: url.protocol.slice(0, -1),
    host,
    port: url.port === "" ? undefined : Number(url.port),
    isTooLong,
    written: path + query,
    hasOneReading: once(() => hasOneReading(path)),
    readings: isTooLong ? [] : SERVERS.map((server) => addressReadingOf(path, query, server)),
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
  if (url.isTooLong || !WEB_SCHEMES.includes(url.scheme)) return false;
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
  readonly rest: Wildcard;
  /** Nothing follows the host, so a restriction covers the whole site. */
  readonly namesNoPath: boolean;
  /** The path and query as each of `SERVERS` reads them, in that order, which a restriction compares. */
  readonly readings: readonly PatternReading[];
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
  const [path, query] = [decodeUnreserved(parsed.pathname), decodeUnreserved(parsed.search)];
  return {
    scheme: scheme.toLowerCase(),
    host,
    rest: (path + query).split("*"),
    namesNoPath: rest === "",
    readings: SERVERS.map((server) => patternReadingOf(path, query, server)),
  };
}

/** A pattern as the texts between its stars. */
type Wildcard = readonly string[];

/**
 * Whether `text` matches the pattern, where a star is any run of characters. Each piece between two stars is taken at
 * the first place it fits after the one before it, and never tried again, so for a given pattern the time grows
 * linearly with the text.
 */
function wildcardMatches(pattern: Wildcard, text: string): boolean {
  const [first, last] = [pattern[0] as string, pattern.at(-1) as string];
  if (pattern.length === 1) return text === first;
  const end = text.length - last.length;
  if (end < first.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  let from = first.length;
  for (let index = 1; index < pattern.length - 1; index += 1) {
    const piece = pattern[index] as string;
    const found = text.indexOf(piece, from);
    if (found < 0 || found + piece.length > end) return false;
    from = found + piece.length;
  }
  return true;
}

/** Makes letters that differ only in case the same. Each is folded alone, so its neighbours never change the result. */
const foldCase = (text: string): string =>
  /[^ -~]/.test(text)
    ? Array.from(text, (char) => char.toUpperCase().toLowerCase()).join("")
    : // The same for ASCII, and much faster on a long address.
      text.toLowerCase();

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

/** Drops what follows a `;` in a segment, as a server does that takes it for a parameter of the segment. */
const withoutParameters = (path: string): string => path.replace(/;[^\\/]*/g, "");

/** The same for `.` and `..` alone, as a server does that keeps the parameters of other segments. */
const withoutDotParameters = (path: string): string => path.replace(/(^|[\\/])(\.{1,2});[^\\/]*/g, "$1$2");

/** A path as a server routes it: `.` and `..` resolved, one slash between segments, and a slash at the end kept. */
function routed(path: string): string {
  const segments = path.split(/[\\/]+/);
  const kept: string[] = [];
  for (const segment of segments) {
    if (segment === "..") kept.pop();
    else if (segment !== "" && segment !== ".") kept.push(segment);
  }
  const endsInSlash = kept.length > 0 && ["", ".", ".."].includes(segments.at(-1) as string);
  return `/${kept.join("/")}${endsInSlash ? "/" : ""}`;
}

/** How a server reads the path and the query of an address. */
interface Server {
  decode(path: string): string;
  route(path: string): string;
  decodeQuery(query: string): string;
}

const serverThat = (decode: (text: string) => string): Server => ({
  decode,
  route: routed,
  // A `+` in a query may mean a space, so the two are taken for one.
  decodeQuery: (query) => decode(query).replaceAll("+", " "),
});

const asWritten = (text: string): string => text;

/** The ways a server may read an address. A restriction compares its pattern and the address under each of them. */
const SERVERS: readonly Server[] = [
  // Nothing is decoded or routed here, because a `*` may stand for text that another server would resolve away.
  { decode: asWritten, route: asWritten, decodeQuery: asWritten },
  serverThat(decodeWithinSegments),
  serverThat(decodeOnce),
  serverThat(decodeFully),
];

/** The path, and the path without its slash at the end or with one, because many servers show one page for both. */
function withEitherEnd(path: string): string[] {
  if (path === "/") return [path];
  return [path, path.endsWith("/") ? path.slice(0, -1) : `${path}/`];
}

/** Every path that a restriction compares for one server, with the letter case folded. */
function pathsOf(path: string, { decode, route }: Server): string[] {
  // Some servers drop the parameters before they decode, so an encoded slash in a parameter goes with it.
  const decoded = [decode(path), decode(withoutParameters(path))];
  const readings = decoded.flatMap((text) => [text, withoutDotParameters(text), withoutParameters(text)]);
  return [...new Set([...new Set(readings)].flatMap((text) => withEitherEnd(foldCase(route(text)))))];
}

/** A pattern's path and query as one server reads them, with the letter case folded. */
interface PatternReading {
  readonly whole: Wildcard;
  readonly path: Wildcard;
  readonly queryParts: readonly Wildcard[];
}

/** The parts of a query, split before they are decoded, so an encoded `&` stays within its part. */
const partsOf = (query: string, { decodeQuery }: Server): string[] =>
  query === ""
    ? []
    : query
        .slice(1)
        .split("&")
        .map((part) => foldCase(decodeQuery(part)));

/** The parts of an address's query, and the places where each text stands among them. */
interface QueryReading {
  readonly parts: readonly string[];
  readonly places: ReadonlyMap<string, readonly number[]>;
}

/** An address as one server reads it, with the letter case folded. Each part is worked out when it is first needed. */
interface AddressReading {
  readonly paths: () => readonly string[];
  /** Each path with the query and without it. */
  readonly wholes: () => readonly string[];
  readonly query: () => QueryReading;
}

function addressReadingOf(path: string, query: string, server: Server): AddressReading {
  const paths = once(() => pathsOf(path, server));
  return {
    paths,
    wholes: once(() => {
      const decodedQuery = foldCase(server.decodeQuery(query));
      return [...new Set(paths().flatMap((each) => [each + decodedQuery, each]))];
    }),
    query: once(() => queryReadingOf(query, server)),
  };
}

function queryReadingOf(query: string, server: Server): QueryReading {
  const parts = partsOf(query, server);
  const places = new Map<string, number[]>();
  parts.forEach((part, index) => {
    const found = places.get(part);
    if (found === undefined) places.set(part, [index]);
    else found.push(index);
  });
  return { parts, places };
}

function patternReadingOf(path: string, query: string, server: Server): PatternReading {
  const routedPath = foldCase(server.route(server.decode(path)));
  return {
    whole: (routedPath + foldCase(server.decodeQuery(query))).split("*"),
    path: routedPath.split("*"),
    // An empty part, as in `?a=1&`, names nothing.
    queryParts: partsOf(query, server)
      .filter((part) => part !== "")
      .map((part) => part.split("*")),
  };
}

/**
 * Whether the query has a part of its own for each part the pattern names, in any order. With n parts in the pattern,
 * it reads the query once for each part with a star. It keeps at most n candidates for each part, so pairing them up
 * takes at most n * n * n steps, however long the query is.
 */
function hasEachPart(patterns: readonly Wildcard[], { parts, places }: QueryReading): boolean {
  if (parts.length < patterns.length) return false;
  const candidates: (readonly number[])[] = [];
  for (const pattern of patterns) {
    const found =
      pattern.length === 1
        ? places.get(pattern[0] as string)?.slice(0, patterns.length)
        : placesOf(pattern, parts, patterns.length);
    if (found === undefined || found.length === 0) return false;
    candidates.push(found);
  }
  return canAllChoose(candidates);
}

/** The first `most` parts that match. More are never needed when the pattern has `most` parts, as one is always free. */
function placesOf(pattern: Wildcard, parts: readonly string[], most: number): number[] {
  const found: number[] = [];
  for (let index = 0; index < parts.length && found.length < most; index += 1) {
    if (wildcardMatches(pattern, parts[index] as string)) found.push(index);
  }
  return found;
}

/** Whether every chooser can have one of its choices to itself. One that has a choice moves to another if it can. */
function canAllChoose(choices: readonly (readonly number[])[]): boolean {
  const chooserOf = new Map<number, number>();
  const settles = (chooser: number, tried: Set<number>): boolean =>
    (choices[chooser] as readonly number[]).some((choice) => {
      if (tried.has(choice)) return false;
      tried.add(choice);
      const holder = chooserOf.get(choice);
      if (holder !== undefined && !settles(holder, tried)) return false;
      chooserOf.set(choice, chooser);
      return true;
    });
  return choices.every((_, chooser) => settles(chooser, new Set()));
}

/** Whether a restriction's pattern covers the address as one server reads both. */
const restrictionHits = (pattern: PatternReading, address: AddressReading): boolean =>
  address.wholes().some((whole) => wildcardMatches(pattern.whole, whole)) ||
  (pattern.queryParts.length > 0 &&
    address.paths().some((path) => wildcardMatches(pattern.path, path)) &&
    hasEachPart(pattern.queryParts, address.query()));

/** Whether servers agree on what the path means. Some decode twice, and some take `..;` for `..`. */
function hasOneReading(path: string): boolean {
  const once = decodeOnce(path);
  return !ENCODED_SEPARATOR.test(path) && !/%(?:2[ef5]|5c)/i.test(once) && !/(?:^|[\\/])\.\.;/.test(once);
}

function urlPatternHits(pattern: UrlPattern, url: WebUrl, use: MatchFor): boolean {
  if (!schemeHits(pattern.scheme, url.scheme, use) || !hostHits(pattern.host, url, use)) return false;
  if (use === "permit") return url.hasOneReading() && wildcardMatches(pattern.rest, url.written);
  return (
    url.isTooLong ||
    pattern.namesNoPath ||
    pattern.readings.some((reading, index) => restrictionHits(reading, url.readings[index] as AddressReading))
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
