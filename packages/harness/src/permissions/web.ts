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
import { CallHosts } from "./call-hosts.js";
import { PermissionConfigError } from "./errors.js";
import {
  hasEachPart,
  type NamedParts,
  namedPartsOf,
  type QueryParts,
  queryPartsOf,
  withEmptyValue,
  withoutEmptyValue,
} from "./query-parts.js";
import { OutOfSteps, StepBudget } from "./step-budget.js";
import type { PolicyContext, Rule, ToolCall, WebAccessReader, WebPartition } from "./types.js";
import { searchSteps, type Wildcard, wildcardMatches } from "./wildcard.js";

/** Whether a match would allow a call or hold it back. */
type MatchFor = "permit" | "restrict";

/** One URL in the form the matchers compare. */
interface WebUrl {
  /** The scheme without its colon, such as `https`. */
  readonly scheme: string;
  /** Lower case, in punycode and with no trailing dot. */
  readonly host: string;
  /** The port as written in the URL, or `undefined` when it is the scheme's default. */
  readonly port: number | undefined;
  /** The path and query as an allow pattern compares them. */
  readonly written: string;
  /** Whether servers agree on what the path means. */
  readonly hasOneReading: () => boolean;
  /** The address as each of `SERVERS` reads it, in that order, which a restriction compares. */
  readonly readings: readonly AddressReading[];
}

/** The web access of one call. An `undefined` value was not given or could not be read. */
interface WebTarget {
  readonly urls: readonly (WebUrl | undefined)[];
  /**
   * The addresses are longer than `MAX_ADDRESS_LENGTH` together. Nothing then compares a path or a query, so the URLs
   * hold neither.
   */
  readonly isTooLong: boolean;
  readonly method: string | undefined;
  readonly partition: WebPartition | undefined;
}

const UNREADABLE: WebTarget = { urls: [undefined], isTooLong: false, method: undefined, partition: undefined };
const PARTITIONS: readonly unknown[] = ["public", "auth"];
const DEFAULT_PORTS: Readonly<Record<string, number>> = { http: 80, https: 443 };
const WEB_SCHEMES: readonly string[] = Object.keys(DEFAULT_PORTS);

/**
 * The most characters that the addresses of one call may hold together and still be compared with a pattern. The time
 * grows with their length and with each `*` of the pattern, and nothing else runs meanwhile, so hostile addresses could
 * stop the process for seconds. Many servers refuse even a much shorter address by default.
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
function readWebUrl(text: unknown, isTooLong: boolean, budget: StepBudget): WebUrl | undefined {
  const url = typeof text === "string" ? parseUrl(text) : undefined;
  const host = url === undefined ? undefined : canonicalHost(url.hostname);
  if (url === undefined || host === undefined) return undefined;
  const [path, query] = isTooLong ? ["", ""] : [decodeUnreserved(url.pathname), decodeUnreserved(url.search)];
  return {
    scheme: url.protocol.slice(0, -1),
    host,
    port: url.port === "" ? undefined : Number(url.port),
    written: path + query,
    hasOneReading: once(() => hasOneReading(path)),
    readings: isTooLong ? [] : readingsBy(path, query, (server) => addressReadingOf(path, query, server, budget)),
  };
}

/**
 * Asks the host's function what the call reaches. `undefined` means the host declared a tool that never uses the web.
 * A tool with no function, and a function that throws or returns something else, gives a target with nothing readable.
 */
export async function webCallOf(
  reader: WebAccessReader | undefined,
  call: ToolCall,
  ctx: PolicyContext,
): Promise<WebCall | undefined> {
  const budget = new StepBudget();
  if (reader === undefined) return new WebCall(UNREADABLE, budget);
  try {
    const access: unknown = await reader(call, ctx);
    return access === "not_web" ? undefined : new WebCall(readAccess(access, budget), budget);
  } catch {
    return new WebCall(UNREADABLE, budget);
  }
}

function readAccess(access: unknown, budget: StepBudget): WebTarget {
  if (typeof access !== "object" || access === null) return UNREADABLE;
  const { urls, method, partition } = access as Record<string, unknown>;
  // `Array.from` also visits the holes of a sparse list, so a hole counts as an address that can't be read.
  const texts: unknown[] = Array.isArray(urls) ? Array.from(urls) : [];
  // Counted as the host's function returned them, because decoding a long address is part of the work to avoid.
  const length = texts.reduce<number>((sum, text) => sum + (typeof text === "string" ? text.length : 0), 0);
  const isTooLong = length > MAX_ADDRESS_LENGTH;
  return {
    urls: texts.length > 0 ? texts.map((text) => readWebUrl(text, isTooLong, budget)) : UNREADABLE.urls,
    isTooLong,
    method: parseHttpMethod(method),
    partition: PARTITIONS.includes(partition) ? (partition as WebPartition) : undefined,
  };
}

/** Whether a host pattern covers a host, whatever the port. */
function coversHost({ host, withSubdomains }: HostPattern, other: string): boolean {
  if (!withSubdomains || !other.endsWith(host)) return other === host;
  // The dot before the pattern's host counts, so `evil-example.com` is not below `example.com`.
  return other.length === host.length || other[other.length - host.length - 1] === ".";
}

function hostHits(pattern: HostPattern, url: WebUrl, use: MatchFor): boolean {
  if (use === "restrict" || !coversHost(pattern, url.host)) return coversHost(pattern, url.host);
  if (!WEB_SCHEMES.includes(url.scheme)) return false;
  return pattern.port === undefined ? url.port === undefined : (url.port ?? DEFAULT_PORTS[url.scheme]) === pattern.port;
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
    readings: readingsBy(path, query, (server) => patternReadingOf(path, query, server)),
  };
}

/** Makes letters that differ only in case the same. Each is folded alone, so its neighbours never change the result. */
function foldCase(text: string): string {
  // The same as letter by letter for ASCII and for scripts with no case, and much faster on a long address.
  if (!/[^ -~]/.test(text) || (text.toUpperCase() === text && text.toLowerCase() === text)) return text.toLowerCase();
  return Array.from(text, (char) => char.toUpperCase().toLowerCase()).join("");
}

/**
 * What a restriction compares of a scheme: `http` and `https` are one, so changing one for the other is no use.
 */
const schemeKind = (scheme: string): string => (WEB_SCHEMES.includes(scheme) ? "web" : scheme);

const schemeHits = (pattern: string, scheme: string, use: MatchFor): boolean =>
  pattern === scheme || (use === "restrict" && schemeKind(pattern) === schemeKind(scheme));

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

/** Which characters a server may drop at the end of a segment: dots, spaces and control characters. */
const isDroppable = (char: string): boolean => char === "." || isBlank(char);
const isBlank = (char: string): boolean => char <= " " || (char >= "\u007f" && char <= "\u009f");

/** The text without the characters at its end that `drops` accepts. A loop, because a pattern would try every run. */
function withoutEnd(text: string, drops: (char: string) => boolean): string {
  let end = text.length;
  while (end > 0 && drops(text[end - 1] as string)) end -= 1;
  return text.slice(0, end);
}

/**
 * Drops the dots, spaces and control characters at the end of each segment, as some servers do. A `.` or `..` followed
 * by spaces alone stays a dot segment.
 */
const withoutSegmentEnds = (path: string): string =>
  path
    .split(/([\\/])/)
    .map((segment) => {
      const unspaced = withoutEnd(segment, isBlank);
      return unspaced === "." || unspaced === ".." ? unspaced : withoutEnd(segment, isDroppable);
    })
    .join("");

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

/** Whether every server reads the path and the query as they are written, so they have one reading. */
const isPlain = (path: string, query: string): boolean => !/[%;\\]|\/\/|[. ](?:\/|$)/.test(path) && !/[%+]/.test(query);

/**
 * What `read` makes of a path and a query for each of `SERVERS`, in that order. Servers that must get the same result
 * share one, which lets `someDistinctPair()` skip the repeat: all of them for plain text, and all that route when
 * nothing is encoded.
 */
function readingsBy<T>(path: string, query: string, read: (server: Server) => T): readonly T[] {
  const [first, second, ...others] = SERVERS as [Server, Server, ...Server[]];
  const written = read(first);
  const routing = isPlain(path, query) ? written : read(second);
  const hasEscapes = (path + query).includes("%");
  return [written, routing, ...others.map((server) => (hasEscapes ? read(server) : routing))];
}

/** The path, and the path without its slash at the end or with one, because many servers show one page for both. */
function withEitherEnd(path: string): string[] {
  if (path === "/") return [path];
  return [path, path.endsWith("/") ? path.slice(0, -1) : `${path}/`];
}

/** Every path that a restriction compares for one server, with the letter case folded. */
function pathsOf(path: string, { decode, route }: Server): string[] {
  // Some servers drop the parameters before they decode, so an encoded slash in a parameter goes with it.
  const decoded = [decode(path), decode(withoutParameters(path))];
  const written = decoded.flatMap((text) => [text, withoutDotParameters(text), withoutParameters(text)]);
  const readings = [...written, ...written.map(withoutSegmentEnds)];
  return [...new Set([...new Set(readings)].flatMap((text) => withEitherEnd(foldCase(route(text)))))];
}

/** What stands between the parts of a query. Some servers take a `;` for a `&`. */
const SEPARATORS = [/&/, /[&;]/] as const;

/**
 * What `read` makes of the query for each of `SEPARATORS`. A query with no `;` gets the same result twice, which lets
 * `someDistinctPair()` skip the repeat.
 */
function forEachSeparator<T>(query: string, read: (separator: RegExp) => T): readonly T[] {
  const [ampersand, either] = SEPARATORS;
  const first = read(ampersand);
  return [first, query.includes(";") ? read(either) : first];
}

/** The parts of a query, split before they are decoded, so an encoded `&` stays within its part. */
const partsOf = (query: string, separator: RegExp, { decodeQuery }: Server): string[] =>
  query === ""
    ? []
    : query
        .slice(1)
        .split(separator)
        .map((part) => foldCase(decodeQuery(part)));

/** A query's parts as text again, each with its empty value written the one way or the other. */
const joined = (parts: readonly string[], write: (part: string) => string): string =>
  parts.length === 0 ? "" : `?${parts.map(write).join("&")}`;

/** A pattern's path and query as one server reads them, with the letter case folded. */
interface PatternReading {
  /**
   * The path with the query as written, and with `;` read as `&` and `name=` as `name`. Two that are the same are one
   * object, here and in an address, which lets `someDistinctPair()` skip the repeat.
   */
  readonly wholes: readonly Wildcard[];
  readonly path: Wildcard;
  /** The parts that the query names, for each of `SEPARATORS`. */
  readonly queries: readonly NamedParts[];
}

/** An address as one server reads it, with the letter case folded. Each part is worked out when it is first needed. */
interface AddressReading {
  readonly paths: () => readonly string[];
  /** What each of a pattern's `wholes` is compared with: each path without a query, and with the ways to write it. */
  readonly wholes: () => readonly (readonly string[])[];
  /** The query for each of `SEPARATORS`. */
  readonly queries: readonly (() => QueryParts)[];
}

/** The steps of working out one form of an address, beside those for its length. */
const STEPS_FOR_A_FORM = 20;

function addressReadingOf(path: string, query: string, server: Server, budget: StepBudget): AddressReading {
  const countedOnce = <T>(make: () => T) =>
    once(() => {
      budget.spend(STEPS_FOR_A_FORM + searchSteps(path.length + query.length));
      return make();
    });
  const paths = countedOnce(() => pathsOf(path, server));
  const wholes = countedOnce(() => {
    const parts = partsOf(query, /[&;]/, server);
    const written = foldCase(server.decodeQuery(query));
    const bare = joined(parts, withoutEmptyValue);
    const wholesWith = (queries: readonly string[]) => [
      ...new Set(paths().flatMap((each) => [each, ...queries.map((text) => each + text)])),
    ];
    const all = wholesWith([written, joined(parts, withEmptyValue)]);
    return [all, bare === written ? all : wholesWith([bare])];
  });
  return {
    paths,
    wholes,
    queries: forEachSeparator(query, (separator) => countedOnce(() => queryPartsOf(partsOf(query, separator, server)))),
  };
}

function patternReadingOf(path: string, query: string, server: Server): PatternReading {
  const routedPath = foldCase(server.route(server.decode(path)));
  // `na*=` stays as it is, because `na*` would also cover `name=1`.
  const bareQuery = joined(partsOf(query, /[&;]/, server), (part) =>
    part.includes("*") ? part : withoutEmptyValue(part),
  );
  const written = foldCase(server.decodeQuery(query));
  const whole = (routedPath + written).split("*");
  return {
    wholes: [whole, bareQuery === written ? whole : (routedPath + bareQuery).split("*")],
    path: routedPath.split("*"),
    queries: forEachSeparator(query, (separator) =>
      // An empty part, as in `?a=1&`, names nothing.
      namedPartsOf(partsOf(query, separator, server).filter((part) => part !== "")),
    ),
  };
}

/** Whether a restriction's pattern covers the address as one server reads both. */
function readingHits(pattern: PatternReading, address: AddressReading, budget: StepBudget): boolean {
  const matchesWhole = someDistinctPair(pattern.wholes, address.wholes(), (wildcard, wholes) =>
    wholes.some((whole) => wildcardMatches(wildcard, whole, budget)),
  );
  if (matchesWhole) return true;
  if (pattern.queries.every(({ count }) => count === 0)) return false;
  if (!address.paths().some((path) => wildcardMatches(pattern.path, path, budget))) return false;
  return someDistinctPair(
    pattern.queries,
    address.queries,
    (named, query) => named.count > 0 && hasEachPart(named, query(), budget),
  );
}

/** Whether `hits` holds for any pair of items at the same place. A pair that repeats the one before it is skipped. */
const someDistinctPair = <A, B>(
  ones: readonly A[],
  others: readonly B[],
  hits: (one: A, other: B) => boolean,
): boolean =>
  ones.some((one, index) => {
    const other = others[index] as B;
    return !(index > 0 && one === ones[index - 1] && other === others[index - 1]) && hits(one, other);
  });

/** Whether servers agree on what the path means. Some decode twice, and some take `..;` for `..`. */
function hasOneReading(path: string): boolean {
  const decoded = decodeOnce(path);
  return !ENCODED_SEPARATOR.test(path) && !/%(?:2[ef5]|5c)/i.test(decoded) && !/(?:^|[\\/])\.\.;/.test(decoded);
}

function urlPatternHits(pattern: UrlPattern, url: WebUrl, use: MatchFor, budget: StepBudget): boolean {
  budget.spend(1);
  if (!schemeHits(pattern.scheme, url.scheme, use) || !hostHits(pattern.host, url, use)) return false;
  if (use === "permit") return url.hasOneReading() && wildcardMatches(pattern.rest, url.written, budget);
  return (
    pattern.namesNoPath ||
    someDistinctPair(pattern.readings, url.readings, (one, other) => readingHits(one, other, budget))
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

/** The host and URL patterns of the rules of one pipeline, each read once, because reading one takes many steps. */
export class WebPatterns {
  readonly #hosts = new Map<string, HostPattern | undefined>();
  readonly #urls = new Map<string, UrlPattern | undefined>();

  /** A rule's web conditions, parsed. Throws a `PermissionConfigError` for one that could never match as written. */
  conditionsOf(rule: Rule): WebConditions {
    if (rule.partition !== undefined && !PARTITIONS.includes(rule.partition)) {
      throw new PermissionConfigError(`${JSON.stringify(rule.partition)} is not a partition, "public" or "auth"`);
    }
    const hostOf = (text: string) => parseOnce(this.#hosts, text, parseHostPattern);
    const urlOf = (text: string) => parseOnce(this.#urls, text, parseUrlPattern);
    return {
      hostPatterns:
        rule.hosts && parseAllOrThrow(rule.hosts, hostOf, "a host, such as www.example.com or *.example.com"),
      urlPatterns:
        rule.urlPatterns &&
        parseAllOrThrow(rule.urlPatterns, urlOf, "a URL pattern, such as https://www.example.com/products/*"),
      methods: rule.methods && parseAllOrThrow(rule.methods, parseHttpMethod, "an HTTP method"),
    };
  }
}

function parseOnce<T>(known: Map<string, T | undefined>, text: string, read: (text: string) => T | undefined) {
  if (!known.has(text)) known.set(text, read(text));
  return known.get(text);
}

/** The pattern that covers just the hosts that two others both cover, or `undefined` when there are none. */
function bothOf(one: HostPattern, other: HostPattern): HostPattern | undefined {
  if (one.host === other.host) return one.withSubdomains ? other : one;
  if (coversHost(one, other.host)) return other;
  return coversHost(other, one.host) ? one : undefined;
}

/** The rules whose web conditions may bear on one call. */
export interface WebRules {
  /** The deny and ask rules. */
  readonly restricting: readonly Rule[];
  readonly permitting: readonly Rule[];
}

/**
 * The web access of one call, and what each rule makes of it. `judge()` compares the call with every rule before any
 * answer is used. When the addresses are too long, or the steps run out on the way, the call is over the limit: nothing
 * more is compared with a path or a query, a restriction applies for any of its hosts, and nothing permits the call.
 */
export class WebCall {
  readonly #target: WebTarget;
  readonly #budget: StepBudget;
  readonly #matched = {
    restrict: new Map<UrlPattern, readonly WebUrl[]>(),
    permit: new Map<UrlPattern, readonly WebUrl[]>(),
  };
  readonly #restrictions = new Map<Rule, WebConditions>();
  readonly #answers = { restrict: new Map<Rule, boolean>(), permit: new Map<Rule, boolean>() };
  readonly #hosts: () => CallHosts;
  #isOverLimit: boolean;

  constructor(target: WebTarget, budget: StepBudget) {
    this.#target = target;
    this.#budget = budget;
    this.#isOverLimit = target.isTooLong;
    this.#hosts = once(() => {
      const hosts = new CallHosts();
      for (const url of target.urls) if (url !== undefined) hosts.add(url.host, schemeKind(url.scheme));
      return hosts;
    });
  }

  get isOverLimit(): boolean {
    return this.#isOverLimit;
  }

  get method(): string | undefined {
    return this.#target.method;
  }

  /** Compares the call with every rule. None is left out once one matches, so their order never decides the limit. */
  judge({ restricting, permitting }: WebRules, patterns: WebPatterns): void {
    for (const rule of restricting) this.#restrictions.set(rule, patterns.conditionsOf(rule));
    this.#runWithinLimit(() => {
      for (const [rule, conditions] of this.#restrictions) {
        this.#answers.restrict.set(rule, this.#restricts(conditions, rule));
      }
      for (const rule of permitting) this.#answers.permit.set(rule, this.#permits(patterns.conditionsOf(rule), rule));
    });
  }

  /** Counts the comparison of so many of a lease's hosts with every address, before any lease is asked. */
  countLeaseHosts(hosts: number): void {
    this.#runWithinLimit(() => this.#budget.spend(hosts * this.#target.urls.length));
  }

  /** Whether a deny or ask rule that `judge()` was given applies. One it was not given does, to be safe. */
  restricts(rule: Rule): boolean {
    const conditions = this.#restrictions.get(rule);
    if (conditions === undefined) return true;
    // The call may have gone over the limit after its answers were worked out.
    return this.#isOverLimit ? this.#restricts(conditions, rule) : this.#answers.restrict.get(rule) !== false;
  }

  /** Whether an allow rule that `judge()` was given holds for every URL of the call. */
  permits(rule: Rule): boolean {
    return !this.#isOverLimit && this.#answers.permit.get(rule) === true;
  }

  /** Whether the call reaches any of these hosts, on any port. An address that can't be read reaches none. */
  reachesAny(hosts: readonly HostPattern[]): boolean {
    return hosts.some((host) => this.#hosts().hasAny(host));
  }

  /** Whether every address is on one of these hosts, as a permission reads them. */
  staysOn(hosts: readonly HostPattern[]): boolean {
    if (this.#isOverLimit) return false;
    return this.#target.urls.every((url) => url !== undefined && hosts.some((host) => hostHits(host, url, "permit")));
  }

  /** Runs a comparison, unless the call is over the limit. One that runs out of steps takes it over. */
  #runWithinLimit(run: () => void): void {
    if (this.#isOverLimit) return;
    try {
      run();
    } catch (error) {
      if (!(error instanceof OutOfSteps)) throw error;
      this.#isOverLimit = true;
    }
  }

  /**
   * Whether a deny or ask rule's web conditions apply: some URL meets them, and so do the method and the partition. A
   * value the rule names and the call doesn't show counts as met, because hiding a value must not escape a restriction.
   */
  #restricts(conditions: WebConditions, rule: Rule): boolean {
    const { method, partition, urls } = this.#target;
    if (conditions.methods !== undefined && method !== undefined && !conditions.methods.includes(method)) return false;
    if (rule.partition !== undefined && partition !== undefined && rule.partition !== partition) return false;
    const { hostPatterns, urlPatterns } = conditions;
    if (hostPatterns === undefined && urlPatterns === undefined) return true;
    if (urls.includes(undefined)) return true;
    if (this.#isOverLimit) return this.#namesAnyHost(conditions);
    if (urlPatterns !== undefined) return this.#urlsMeeting(conditions, "restrict").size > 0;
    this.#budget.spend(hostPatterns?.length ?? 0);
    return this.reachesAny(hostPatterns ?? []);
  }

  /** Whether an allow rule's web conditions all hold, for every URL of the call. A value it can't read fails the rule. */
  #permits(conditions: WebConditions, rule: Rule): boolean {
    const { method, partition, urls } = this.#target;
    if (conditions.methods !== undefined && (method === undefined || !conditions.methods.includes(method)))
      return false;
    if (rule.partition !== undefined && rule.partition !== partition) return false;
    if (conditions.hostPatterns === undefined && conditions.urlPatterns === undefined) return true;
    return !urls.includes(undefined) && this.#urlsMeeting(conditions, "permit").size === urls.length;
  }

  /** The URLs that are on one of the hosts and match one of the URL patterns, where the conditions name either. */
  #urlsMeeting({ hostPatterns, urlPatterns }: WebConditions, use: MatchFor): ReadonlySet<WebUrl> {
    const urls = this.#target.urls.filter((url) => url !== undefined);
    const matched =
      urlPatterns === undefined ? urls : [...new Set(urlPatterns.flatMap((each) => this.#matching(each, urls, use)))];
    if (hostPatterns === undefined) return new Set(matched);
    this.#budget.spend(hostPatterns.length * matched.length);
    return new Set(matched.filter((url) => hostPatterns.some((host) => hostHits(host, url, use))));
  }

  /** The URLs that match one pattern, worked out once for all the rules that name it. */
  #matching(pattern: UrlPattern, urls: readonly WebUrl[], use: MatchFor): readonly WebUrl[] {
    const known = this.#matched[use].get(pattern);
    if (known !== undefined) return known;
    const matching = urls.filter((url) => urlPatternHits(pattern, url, use, this.#budget));
    this.#matched[use].set(pattern, matching);
    return matching;
  }

  /** Whether a restriction names the host of any address. Over the limit, this is all that is compared. */
  #namesAnyHost({ hostPatterns, urlPatterns }: WebConditions): boolean {
    if (urlPatterns === undefined) return this.reachesAny(hostPatterns ?? []);
    return urlPatterns.some(({ host, scheme }) => {
      const shared = hostPatterns === undefined ? [host] : hostPatterns.map((other) => bothOf(host, other));
      return shared.some((each) => each !== undefined && this.#hosts().hasAny(each, schemeKind(scheme)));
    });
  }
}
