/**
 * A handoff: a person takes over a page where only they may act. This file turns the obstacle on a page into the
 * details that the app signs, and reads what the app gives the broker for handoffs.
 */
import { type HandoffDetails, type HostPattern, parseHostPattern } from "@buildanagent/agent-safety";
import { scrubString } from "@buildanagent/agent-safety/secrets";
import {
  type BrowserPartition,
  OBSTACLE_KINDS,
  type Obstacle,
  type ObstacleKind,
  type PageSnapshot,
} from "./adapter.js";
import { BrowserBoundaryError } from "./errors.js";
import { isHttpsOrigin, isListed, mayBeStep } from "./sites.js";

/** The page to hand over, for `handOver()`. */
export interface HandoffTarget {
  readonly partition: BrowserPartition;
  /**
   * Which obstacle of the page the person clears. Pass one from a snapshot as it is, with its `stepNumber` if it has
   * one. Without a number, you get the first of that `kind` that has none. When the page doesn't have the obstacle any
   * more, the call fails with `handoff_not_possible`, also if another one of the same kind is there. Left out, the
   * person gets the first obstacle of the page that may be handed over in this profile.
   */
  readonly obstacle?: { readonly kind: ObstacleKind; readonly stepNumber?: number };
  /** What `ctx.handoffId()` gives the tool that hands over. The signed request and the ending carry the same id. */
  readonly handoffId: string;
  /** Stops the call when it aborts. The page then isn't handed over. */
  readonly signal?: AbortSignal;
}

/** A page that a person takes over now, as `handOver()` returns it. */
export interface Handover {
  /** What the tool returns as its pause: `{ kind: "handoff", handoff: details }`. */
  readonly details: HandoffDetails;
  /**
   * Whether the site's cookie from `loginCookies` was there before the person took over. Left out when the step is no
   * sign-in, the site has no entry, or nobody can tell. Store it with the handoff's id for `restoreHandoffs()`.
   */
  readonly hadLoginCookie?: boolean;
}

/** A handoff that still waits for its person, for `restoreHandoffs()`. */
export interface WaitingHandoff extends Handover {
  /** The id of its signed request, which is the one that the tool gave `handOver()`. */
  readonly handoffId: string;
}

/** A handoff that waits for its person, as the broker keeps it. */
export interface Handoff extends WaitingHandoff {
  /** What the window shows. Its address can hold a secret, and then the details leave it out. */
  readonly obstacle: Obstacle;
}

/**
 * What came of a handoff that the person calls finished: the step is done (`confirmed`), it isn't (`not_done`), or
 * nobody can tell (`unknown`).
 */
export type HandoffOutcome = "confirmed" | "not_done" | "unknown";

/** How a handoff ended. The `HandoffEnd` of the SDK fits. */
export interface EndedHandoff {
  readonly handoffId: string;
  /** `cancelled` when the person gave up, and `not_asked` when nobody ever heard of the handoff. */
  readonly ending: HandoffOutcome | "cancelled" | "not_asked";
}

/** The cookie that means "signed in" on a site. */
export interface LoginCookie {
  readonly site: HostPattern;
  readonly name: string;
}

/** The longest address that a signed request takes. */
const MAX_SIGNED_ADDRESS_LENGTH = 2_048;

const notPossible = (message: string) => new BrowserBoundaryError("handoff_not_possible", message);

/** An error about a handoff that the app started twice or stored wrongly. */
export const invalidHandoff = (problem: string) => new BrowserBoundaryError("invalid_handoff", problem);

/** In `public`, a person only proves that they are human. A sign-in or a payment belongs in `auth`. */
const mayBeHandedOver = (kind: ObstacleKind, partition: BrowserPartition): boolean =>
  partition === "auth" || kind === "captcha";

/** Whether an address has a `*` in its host. A URL may, but a signed request refuses it. */
const hasWildcardHost = (address: string): boolean => new URL(address).hostname.includes("*");

/** Whether the step is a sign-in or a part of one, which the site's cookie proves. */
export const isSignIn = (kind: ObstacleKind): boolean => kind === "login" || kind === "mfa" || kind === "oauth";

/** An obstacle of a page, with the number of its step when it has one. */
export interface NumberedObstacle {
  readonly obstacle: Obstacle;
  readonly stepNumber: number | undefined;
}

/**
 * The obstacle that a tool asked for, or `undefined` when the page doesn't have it. One without a number is never taken
 * for one that has a number, because that can be the sign-in of another company.
 */
const findWanted = (
  found: readonly NumberedObstacle[],
  wanted: NonNullable<HandoffTarget["obstacle"]>,
): NumberedObstacle | undefined =>
  found.find(({ obstacle, stepNumber }) => obstacle.kind === wanted.kind && stepNumber === wanted.stepNumber);

/**
 * The obstacle that a person takes over: the one that the tool asked for, or the first that this profile may hand over.
 * Throws when the page doesn't have it, and when it belongs in the other profile.
 */
export function chooseObstacle(
  found: readonly NumberedObstacle[],
  partition: BrowserPartition,
  wanted: HandoffTarget["obstacle"],
): Obstacle {
  if (found.length === 0) {
    throw notPossible("The page asks for nothing that only a person can do, so there is nothing to hand over.");
  }
  const mayGo = ({ obstacle }: NumberedObstacle) => mayBeHandedOver(obstacle.kind, partition);
  // Without one that may go, the first says why nothing does.
  const chosen = wanted === undefined ? (found.find(mayGo) ?? found[0]) : findWanted(found, wanted);
  if (chosen === undefined) {
    throw notPossible("The page doesn't ask for this step now. Take a snapshot to see what it asks for.");
  }
  if (!mayGo(chosen)) {
    const message =
      "A sign-in or a payment is never handed over in the public profile. Open the page in the auth profile, and " +
      "hand it over there.";
    throw new BrowserBoundaryError("auth_partition_required", message);
  }
  return chosen.obstacle;
}

/**
 * What a person takes over on a page: the details to sign, and the obstacle to show in the window. Only the obstacle
 * holds an address with one of `secrets` in it, or one that is too long to sign. Throws when the page can't be handed
 * over.
 */
export function describeHandoff(
  { url, isWithoutSite }: PageSnapshot,
  { kind, externalUrl }: Obstacle,
  partition: BrowserPartition,
  secrets: readonly string[],
): { readonly details: HandoffDetails; readonly obstacle: Obstacle } {
  const { origin, protocol } = new URL(url);
  if (protocol !== "https:") {
    throw notPossible(
      "This page can't be handed over, because it has no https. Others on the network could read what a person types.",
    );
  }
  if (isWithoutSite === true) {
    throw notPossible("This page can't be handed over, because the browser can't tell which site it belongs to.");
  }
  if (scrubString(origin, secrets) !== origin) {
    throw notPossible(
      "This page can't be handed over, because the name of its site holds a secret, and a signed request would show it.",
    );
  }
  const details = { site: origin, obstacle: kind, partition };
  if (externalUrl === undefined || !mayBeStep(externalUrl)) return { details, obstacle: { kind } };
  // A URL parser drops line breaks, which can hide a secret in the text that the page wrote.
  const { href } = new URL(externalUrl);
  if (hasWildcardHost(href)) {
    throw notPossible("This page can't be handed over, because the address it asks to open names no real site.");
  }
  const maySign = href.length <= MAX_SIGNED_ADDRESS_LENGTH && scrubString(href, secrets) === href;
  return {
    details: maySign ? { ...details, externalUrl: href } : details,
    obstacle: { kind, externalUrl: href },
  };
}

/** Whether an address can be one that `describeHandoff()` put into the details. */
const mayBeInDetails = (address: unknown): boolean =>
  typeof address === "string" &&
  address.length <= MAX_SIGNED_ADDRESS_LENGTH &&
  mayBeStep(address) &&
  !hasWildcardHost(address);

/** The obstacle that a stored handoff names. Throws `invalid_handoff` when `handOver()` can't have returned it. */
function storedObstacle({ obstacle, partition, externalUrl }: HandoffDetails): Obstacle {
  const kind = OBSTACLE_KINDS.find((known) => known === obstacle);
  if (kind === undefined) throw invalidHandoff("a waiting handoff names no known obstacle");
  if (!mayBeHandedOver(kind, partition)) throw invalidHandoff("a waiting handoff in public is no human check");
  if (externalUrl !== undefined && !mayBeInDetails(externalUrl)) {
    throw invalidHandoff("a waiting handoff names an address that no signed request holds");
  }
  return externalUrl === undefined ? { kind } : { kind, externalUrl };
}

/** Copies the handoffs that an app stored. Throws `invalid_handoff` for one that `handOver()` can't have returned. */
export function readWaitingHandoffs(value: unknown): readonly Handoff[] {
  if (!Array.isArray(value)) throw invalidHandoff("the waiting handoffs must be a list");
  return value.map((entry: unknown) => {
    const { handoffId, details, hadLoginCookie } = (entry ?? {}) as Partial<WaitingHandoff>;
    const { site, partition } = details ?? {};
    if (typeof handoffId !== "string" || handoffId === "") throw invalidHandoff("a waiting handoff has no id");
    if (partition !== "public" && partition !== "auth") throw invalidHandoff("a waiting handoff names no profile");
    if (details === undefined || !isHttpsOrigin(site)) throw invalidHandoff("a waiting handoff names no https site");
    const obstacle = storedObstacle(details);
    return { handoffId, details, obstacle, ...(typeof hadLoginCookie === "boolean" ? { hadLoginCookie } : {}) };
  });
}

/** Sorts an exact host before a wildcard, and a longer host before a shorter one. */
const mostSpecificFirst = ({ site: one }: LoginCookie, { site: other }: LoginCookie): number =>
  Number(one.withSubdomains) - Number(other.withSubdomains) || other.host.length - one.host.length;

/**
 * Reads the app's cookie names, the most specific site first. Throws `invalid_login_cookies` for an entry without a
 * site or a cookie's name.
 */
export function parseLoginCookies(loginCookies: Readonly<Record<string, string>>): readonly LoginCookie[] {
  const entries = Object.entries(loginCookies).map(([host, name]: [string, unknown]) => {
    const site = parseHostPattern(host);
    const isName = typeof name === "string" && /^[^\s=;]+$/.test(name);
    if (site === undefined || !isName) {
      const entry = JSON.stringify(host);
      const problem = `the entry ${entry} of loginCookies must name a host such as "shop.example" and a cookie's name`;
      throw new BrowserBoundaryError("invalid_login_cookies", problem);
    }
    return { site, name };
  });
  return entries.sort(mostSpecificFirst);
}

/** The cookie that means "signed in" on a site, from the most specific entry that covers it. */
export const loginCookieNameOf = (site: string, loginCookies: readonly LoginCookie[]): string | undefined =>
  loginCookies.find((entry) => isListed(new URL(site), [entry.site]))?.name;
