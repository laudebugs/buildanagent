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

/** Whether the step is a sign-in or a part of one, which the site's cookie proves. */
export const isSignIn = (kind: ObstacleKind): boolean => kind === "login" || kind === "mfa" || kind === "oauth";

/**
 * What a person takes over on a page: the details to sign, and the obstacle to show in the window. Only the obstacle
 * holds an address with one of `secrets` in it, or one that is too long to sign. Throws when the page can't be handed
 * over.
 */
export function describeHandoff(
  { url, isWithoutSite, obstacle }: PageSnapshot,
  partition: BrowserPartition,
  secrets: readonly string[],
): { readonly details: HandoffDetails; readonly obstacle: Obstacle } {
  if (obstacle === undefined) {
    throw notPossible("The page asks for nothing that only a person can do, so there is nothing to hand over.");
  }
  const { origin, protocol } = new URL(url);
  if (protocol !== "https:") {
    throw notPossible(
      "This page can't be handed over, because it has no https. Others on the network could read what a person types.",
    );
  }
  if (isWithoutSite === true) {
    throw notPossible("This page can't be handed over, because the browser can't tell which site it belongs to.");
  }
  const { kind, externalUrl } = obstacle;
  if (partition === "public" && kind !== "captcha") {
    const message =
      "A sign-in or a payment is never handed over in the public profile. Open the page in the auth profile, and " +
      "hand it over there.";
    throw new BrowserBoundaryError("auth_partition_required", message);
  }
  const details = { site: origin, obstacle: kind, partition };
  if (externalUrl === undefined || !mayBeStep(externalUrl)) return { details, obstacle: { kind } };
  // A URL parser drops line breaks, which can hide a secret in the text that the page wrote.
  const { href } = new URL(externalUrl);
  const maySign = href.length <= MAX_SIGNED_ADDRESS_LENGTH && scrubString(href, secrets) === href;
  return {
    details: maySign ? { ...details, externalUrl: href } : details,
    obstacle: { kind, externalUrl: href },
  };
}

/** The obstacle that a stored handoff names. */
export function storedObstacle({ obstacle, externalUrl }: HandoffDetails): Obstacle {
  const kind = OBSTACLE_KINDS.find((known) => known === obstacle);
  if (kind === undefined) throw invalidHandoff("a waiting handoff names no known obstacle");
  return externalUrl === undefined ? { kind } : { kind, externalUrl };
}

/** Copies the handoffs that an app stored. Throws `invalid_handoff` for one that `handOver()` can't have returned. */
export function readWaitingHandoffs(value: unknown): readonly WaitingHandoff[] {
  if (!Array.isArray(value)) throw invalidHandoff("the waiting handoffs must be a list");
  return value.map((entry: unknown) => {
    const { handoffId, details, hadLoginCookie } = (entry ?? {}) as Partial<WaitingHandoff>;
    const { site, partition } = details ?? {};
    if (typeof handoffId !== "string" || handoffId === "") throw invalidHandoff("a waiting handoff has no id");
    if (partition !== "public" && partition !== "auth") throw invalidHandoff("a waiting handoff names no profile");
    if (details === undefined || !isHttpsOrigin(site)) throw invalidHandoff("a waiting handoff names no https site");
    storedObstacle(details);
    return { handoffId, details, ...(typeof hadLoginCookie === "boolean" ? { hadLoginCookie } : {}) };
  });
}

/** Reads the app's cookie names. Throws `invalid_login_cookies` for an entry without a site or a cookie's name. */
export function parseLoginCookies(loginCookies: Readonly<Record<string, string>>): readonly LoginCookie[] {
  return Object.entries(loginCookies).map(([host, name]: [string, unknown]) => {
    const site = parseHostPattern(host);
    const isName = typeof name === "string" && /^[^\s=;]+$/.test(name);
    if (site === undefined || !isName) {
      const entry = JSON.stringify(host);
      const problem = `the entry ${entry} of loginCookies must name a host such as "shop.example" and a cookie's name`;
      throw new BrowserBoundaryError("invalid_login_cookies", problem);
    }
    return { site, name };
  });
}

/** The cookie that means "signed in" on a site, from the first entry that covers it. */
export const loginCookieNameOf = (site: string, loginCookies: readonly LoginCookie[]): string | undefined =>
  loginCookies.find((entry) => isListed(new URL(site), [entry.site]))?.name;
