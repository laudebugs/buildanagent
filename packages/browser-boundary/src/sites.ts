/** The lists of sites that the two browser profiles may open, and how an address is compared with them. */
import { canonicalHost, type HostPattern, parseHostPattern } from "@buildanagent/agent-safety";
import type { BrowserPartition } from "./adapter.js";
import { BrowserBoundaryError } from "./errors.js";

/**
 * The sites that each profile may open, such as `shop.example`, `*.shop.example` or `shop.example:8443`. A `*.` covers
 * the host and every host below it. A site without a port covers only the scheme's own port. An empty list opens
 * nothing.
 */
export interface BrowserSites {
  readonly public: readonly string[];
  readonly auth: readonly string[];
}

/** `BrowserSites` in the form that addresses are compared with. */
export type SiteLists = Readonly<Record<BrowserPartition, readonly HostPattern[]>>;

const DEFAULT_PORTS: Readonly<Record<string, number>> = { "http:": 80, "https:": 443 };

/** `auth` sends the user's sign-ins, so it opens nothing that others on the network could read. */
const SCHEMES: Readonly<Record<BrowserPartition, readonly string[]>> = {
  public: ["http:", "https:"],
  auth: ["https:"],
};

function parseList(sites: unknown, partition: BrowserPartition): readonly HostPattern[] {
  if (!Array.isArray(sites)) {
    throw new BrowserBoundaryError("invalid_sites", `sites.${partition} must be a list of sites`);
  }
  return sites.map((site: unknown) => {
    const pattern = parseHostPattern(site);
    if (pattern === undefined) {
      const problem = `${JSON.stringify(site)} in sites.${partition} is not a host such as "shop.example"`;
      throw new BrowserBoundaryError("invalid_sites", problem);
    }
    return pattern;
  });
}

/** Reads both lists, and throws `invalid_sites` for one that is missing or names something other than a host. */
export function parseSites(sites: BrowserSites): SiteLists {
  // An app in plain JavaScript can leave the lists out.
  const { public: publicSites, auth } = (sites ?? {}) as Partial<BrowserSites>;
  return { public: parseList(publicSites, "public"), auth: parseList(auth, "auth") };
}

/** Reads an address, or gives `undefined` when the value isn't one. */
export function parseAddress(address: unknown): URL | undefined {
  return typeof address === "string" && URL.canParse(address) ? new URL(address) : undefined;
}

function coversUrl({ host, withSubdomains, port }: HostPattern, url: URL): boolean {
  const other = canonicalHost(url.hostname);
  // The dot counts, so `evilshop.example` is not below `shop.example`.
  const isHostCovered = other === host || (withSubdomains && other?.endsWith(`.${host}`) === true);
  if (!isHostCovered) return false;
  // A URL drops its scheme's own port, so an empty one means exactly that port.
  const isDefaultPort = url.port === "";
  if (port === undefined) return isDefaultPort;
  return port === (isDefaultPort ? DEFAULT_PORTS[url.protocol] : Number(url.port));
}

/** Whether a site on `list` covers the address. It says nothing about the scheme. */
export const isListed = (url: URL, list: readonly HostPattern[]): boolean =>
  list.some((pattern) => coversUrl(pattern, url));

/** The address as a `URL` when a profile may show it, or otherwise why not, as a sentence for the model. */
export type AddressVerdict =
  | { readonly url: URL; readonly blockedBecause?: undefined }
  | { readonly blockedBecause: string };

/**
 * Compares an address with a profile's schemes and sites. The sentence names the host and nothing else of the address,
 * which can carry text from a page.
 */
export function judgeAddress(address: unknown, partition: BrowserPartition, sites: SiteLists): AddressVerdict {
  const url = parseAddress(address);
  if (url === undefined || !SCHEMES[partition].includes(url.protocol)) {
    const schemes = SCHEMES[partition].map((scheme) => scheme.slice(0, -1)).join(" and ");
    return { blockedBecause: `The ${partition} profile opens only ${schemes} addresses.` };
  }
  if (isListed(url, sites[partition])) return { url };
  return { blockedBecause: `${url.host} is not on the list of sites for the ${partition} profile.` };
}
