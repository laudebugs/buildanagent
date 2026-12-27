/**
 * What a handoff tells the person who takes over the browser: the site, what is in the way, the browser profile and an
 * optional address to open in their own browser. A request signs all of it, and stores each address in its coded form,
 * so a host name that imitates another shows as its ASCII code.
 */
import { UNSAFE_CHARACTER } from "./card-hygiene.js";
import { SafetyError } from "./errors.js";

/** Where a person takes over, and what they do there. A handoff's signature covers every field. */
export interface HandoffDetails {
  /**
   * The site, as an `https` origin such as `https://bank.example`, with a port only when it isn't 443. It has no path,
   * and a host name outside ASCII stands in its coded form, such as `xn--pple-43d.example`. An IP address and
   * `localhost` are sites too.
   */
  readonly site: string;
  /** What is in the way, as a short name such as `login`: 1 to 64 lower-case letters, digits and underscores. */
  readonly obstacle: string;
  /** The browser profile that shows the site: `public` holds no sign-ins, and `auth` holds the user's. */
  readonly partition: "public" | "auth";
  /**
   * An address to open in the person's own browser: `https`, in its coded form, at most 2,048 characters, and without a
   * user name or password. It may lead to another site than `site`.
   */
  readonly externalUrl?: string;
}

const DETAIL_NAMES = ["site", "obstacle", "partition", "externalUrl"] as const;
const PARTITIONS: readonly unknown[] = ["public", "auth"];
const OBSTACLE = /^[a-z0-9_]{1,64}$/;
/** An `https` scheme and a host with an optional port: no path, query, fragment, user name or wildcard. */
const HTTPS_ORIGIN = /^https:\/\/[^\s/\\?#@*]+$/i;
const HTTPS_PREFIX = /^https:\/\//i;
/**
 * A label that was coded twice, such as the `xn--xn--dma` that the parser makes of `xn-é`. Some runtimes read it back
 * and others refuse it, so a request signed on one could be malformed on another.
 */
const TWICE_CODED_LABEL = /(?:^|\.)xn--xn--/;
/** The longest host name that DNS can hold. */
const MAX_HOST_LENGTH = 253;
const MAX_URL_LENGTH = 2_048;

const invalid = (what: string) => new SafetyError("invalid_pending", `a handoff's ${what}`);

/** The parsed address, or `undefined` for one the URL parser refuses or that holds a space or a hidden character. */
function parseVisible(written: string): URL | undefined {
  // The parser drops some of these characters without an error, so the text is checked before it is parsed.
  if (/\s/.test(written) || UNSAFE_CHARACTER.test(written)) return undefined;
  try {
    return new URL(written);
  } catch {
    return undefined;
  }
}

/** Whether the parser reads a coded address as itself, and its host has no label that only some runtimes read. */
function canBeReadBack(coded: string): boolean {
  const url = parseVisible(coded);
  return url !== undefined && url.href === coded && !TWICE_CODED_LABEL.test(url.hostname);
}

/** The origin in its coded form: lower case, without the default port or the dot a full host name may end with. */
function codedSite(site: unknown): string {
  const refusal = () =>
    invalid('site must be an https address with no path or wildcard, such as "https://support.example"');
  if (typeof site !== "string" || !HTTPS_ORIGIN.test(site)) throw refusal();
  const url = parseVisible(site);
  if (url === undefined) throw refusal();
  const host = url.hostname.replace(/\.$/, "");
  const hasEmptyLabel = host.split(".").includes("");
  if (hasEmptyLabel || host.length > MAX_HOST_LENGTH) throw refusal();
  const coded = `https://${host}${url.port === "" ? "" : `:${url.port}`}`;
  // Coding can bring back what the written text hid, such as a wildcard written as %2A, so the result is checked too.
  if (!HTTPS_ORIGIN.test(coded) || !canBeReadBack(`${coded}/`)) throw refusal();
  return coded;
}

/** The address in the parser's coded form, with a caret in its path coded too, which only newer parsers do. */
function codedHref(url: URL): string {
  return url.href.replace(/^[^?#]*/, (beforeQuery) => beforeQuery.replaceAll("^", "%5E"));
}

function codedExternalUrl(externalUrl: unknown): string {
  const url = typeof externalUrl === "string" && HTTPS_PREFIX.test(externalUrl) ? parseVisible(externalUrl) : undefined;
  if (url === undefined) {
    throw invalid("externalUrl must be a full https address with no spaces or hidden characters");
  }
  if (url.username !== "" || url.password !== "") {
    throw invalid("externalUrl must not hold a user name or password");
  }
  const coded = codedHref(url);
  if (!HTTPS_ORIGIN.test(url.origin) || !canBeReadBack(coded)) {
    throw invalid("externalUrl must name a host that can be opened, with no wildcard");
  }
  if (coded.length > MAX_URL_LENGTH) {
    throw invalid(`externalUrl must have at most ${MAX_URL_LENGTH} characters in its coded form`);
  }
  return coded;
}

/**
 * Checks a handoff's details and returns a copy with both addresses in their coded form. Throws `invalid_pending` for a
 * detail that breaks its rule and for one it doesn't know. The message never repeats an address, which may hold a
 * secret. Not exported from the package.
 */
export function codedHandoffDetails(details: unknown): HandoffDetails {
  if (typeof details !== "object" || details === null || Array.isArray(details)) {
    throw invalid("details must be an object with a site, an obstacle and a partition");
  }
  const isKnown = (name: string) => (DETAIL_NAMES as readonly string[]).includes(name);
  if (!Object.keys(details).every(isKnown)) throw invalid(`details take only ${DETAIL_NAMES.join(", ")}`);
  const { site, obstacle, partition, externalUrl } = details as Record<string, unknown>;
  const codedOrigin = codedSite(site);
  if (typeof obstacle !== "string" || !OBSTACLE.test(obstacle)) {
    throw invalid("obstacle must be 1 to 64 lower-case letters, digits or underscores");
  }
  if (!PARTITIONS.includes(partition)) throw invalid('partition must be "public" or "auth"');
  return {
    site: codedOrigin,
    obstacle,
    partition: partition as HandoffDetails["partition"],
    ...(externalUrl === undefined ? {} : { externalUrl: codedExternalUrl(externalUrl) }),
  };
}

/** Whether stored details are exactly what `codedHandoffDetails()` returned at signing. Not exported from the package. */
export function isCodedHandoff(stored: unknown): stored is HandoffDetails {
  let coded: HandoffDetails;
  try {
    coded = codedHandoffDetails(stored);
  } catch {
    return false;
  }
  return DETAIL_NAMES.every((name) => coded[name] === (stored as HandoffDetails)[name]);
}
