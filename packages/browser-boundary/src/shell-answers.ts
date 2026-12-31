/**
 * Reads what a shell returned. A shell can sit in another process or be written in plain JavaScript, so its types prove
 * nothing. Each function copies the fields of the contract and drops every other one, and throws a `TypeError` for an
 * answer that breaks the contract. The error never repeats the answer.
 */
import {
  type NavigateResult,
  OBSTACLE_KINDS,
  type Obstacle,
  type PageSnapshot,
  type SessionReadySignal,
  type SnapshotNode,
} from "./adapter.js";

type Fields = Readonly<Record<string, unknown>>;

function fieldsOf(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null) throw new TypeError(`${what} is not an object`);
  return value as Fields;
}

function listOf(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${what} is not a list`);
  return value;
}

function textOf(value: unknown, what: string): string {
  if (typeof value !== "string") throw new TypeError(`${what} is not a text`);
  return value;
}

function booleanOf(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`${what} is neither true nor false`);
  return value;
}

function readObstacle(value: unknown): Obstacle {
  const { kind, externalUrl } = fieldsOf(value, "an obstacle");
  const knownKind = OBSTACLE_KINDS.find((known) => known === kind);
  if (knownKind === undefined) throw new TypeError("an obstacle has a kind that is not on the list");
  return externalUrl === undefined
    ? { kind: knownKind }
    : { kind: knownKind, externalUrl: textOf(externalUrl, "an obstacle's address") };
}

/**
 * The obstacles of a page in the order of `OBSTACLE_KINDS`, which a shell need not keep. Those of one kind stay in the
 * shell's order. An obstacle that says the same as another one is dropped.
 */
function readObstacles(value: unknown): readonly Obstacle[] {
  const obstacles = listOf(value, "the obstacles").map(readObstacle);
  return OBSTACLE_KINDS.flatMap((kind) => {
    const ofKind = obstacles.filter((obstacle) => obstacle.kind === kind);
    const addresses = new Set(ofKind.map(({ externalUrl }) => externalUrl));
    return [...addresses].map((externalUrl) => (externalUrl === undefined ? { kind } : { kind, externalUrl }));
  });
}

/** The answer of `navigate()`. */
export function readNavigateResult(value: unknown): NavigateResult {
  const { finalUrl, status, obstacles } = fieldsOf(value, "the result of navigate()");
  if (typeof status !== "number") throw new TypeError("the status is not a number");
  return {
    finalUrl: textOf(finalUrl, "the final address"),
    status,
    obstacles: readObstacles(obstacles),
  };
}

/** The site of a frame, or the text `null` for a frame without one. */
function siteOfFrame(value: unknown): string {
  const site = textOf(value, "a frame's site");
  const isOrigin = site === "null" || (URL.canParse(site) && new URL(site).origin === site);
  if (!isOrigin) throw new TypeError("a frame's site is not an origin");
  return site;
}

function readNode(value: unknown): SnapshotNode {
  const { ref, role, name, value: held, isPassword, frames } = fieldsOf(value, "an element");
  return {
    ref: textOf(ref, "an element's ref"),
    role: textOf(role, "an element's role"),
    name: textOf(name, "an element's name"),
    ...(held === undefined ? {} : { value: textOf(held, "an element's value") }),
    ...(isPassword === undefined ? {} : { isPassword: booleanOf(isPassword, "isPassword") }),
    ...(frames === undefined ? {} : { frames: listOf(frames, "an element's frames").map(siteOfFrame) }),
  };
}

/**
 * The answer of `snapshotAccessibility()`. It keeps no element and no obstacle of a page that failed to load, because a
 * shell can list those of the browser's own error page.
 */
export function readSnapshot(value: unknown): PageSnapshot {
  const { url, isWithoutSite, hasLoadFailed, nodes, isTruncated, obstacles } = fieldsOf(value, "the snapshot");
  const snapshot: PageSnapshot = {
    url: textOf(url, "the snapshot's address"),
    ...(isWithoutSite === undefined ? {} : { isWithoutSite: booleanOf(isWithoutSite, "isWithoutSite") }),
    ...(hasLoadFailed === undefined ? {} : { hasLoadFailed: booleanOf(hasLoadFailed, "hasLoadFailed") }),
    nodes: listOf(nodes, "the snapshot's elements").map(readNode),
    isTruncated: booleanOf(isTruncated, "isTruncated"),
    obstacles: readObstacles(obstacles),
  };
  return snapshot.hasLoadFailed ? { ...snapshot, nodes: [], isTruncated: false, obstacles: [] } : snapshot;
}

/** `=` ends a cookie's name and `;` ends its value, so a text with either is more than a name. */
const MORE_THAN_NAME = /[=;]/;

/**
 * The answer of `readSessionReadySignal()`. It refuses any other field, and a name with more attached to it, because
 * either could carry a cookie's value.
 */
export function readLoginSignal(value: unknown): SessionReadySignal {
  const signal = fieldsOf(value, "the login signal");
  const hasOtherField = Reflect.ownKeys(signal).some((key) => key !== "cookieNames");
  if (hasOtherField) throw new TypeError("the login signal holds more than cookieNames");
  const cookieNames = listOf(signal.cookieNames, "cookieNames").map((name) => textOf(name, "a cookie's name"));
  if (cookieNames.some((name) => MORE_THAN_NAME.test(name))) {
    throw new TypeError("a cookie's name has more attached to it");
  }
  return { cookieNames };
}
