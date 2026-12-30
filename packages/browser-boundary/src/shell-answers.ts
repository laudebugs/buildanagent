/**
 * Reads what a shell returned. A shell can sit in another process or be written in plain JavaScript, so its types prove
 * nothing. Each function copies the fields of the contract and drops every other one, and throws a `TypeError` for an
 * answer that breaks the contract. The error never repeats the answer.
 */
import {
  ACTION_REFUSALS,
  type ActionDone,
  type ActionRefusal,
  type ActionRefused,
  type ClickDone,
  type NavigateResult,
  OBSTACLE_KINDS,
  type Obstacle,
  type PageSnapshot,
  PREVENTED_EFFECTS,
  type PreventedEffect,
  type ScrollDone,
  type SessionReadySignal,
  type SnapshotNode,
  type TextEntryDone,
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

/** The answer of `snapshotAccessibility()`. */
export function readSnapshot(value: unknown): PageSnapshot {
  const { url, isWithoutSite, nodes, isTruncated, obstacles } = fieldsOf(value, "the snapshot");
  return {
    url: textOf(url, "the snapshot's address"),
    ...(isWithoutSite === undefined ? {} : { isWithoutSite: booleanOf(isWithoutSite, "isWithoutSite") }),
    nodes: listOf(nodes, "the snapshot's elements").map(readNode),
    isTruncated: booleanOf(isTruncated, "isTruncated"),
    obstacles: readObstacles(obstacles),
  };
}

/** The answer of a shell that did nothing, or the fields of one that did. */
function readActionAnswer(value: unknown): ActionRefused | { readonly isDone: true; readonly fields: Fields } {
  const fields = fieldsOf(value, "the answer to an action");
  if (booleanOf(fields.isDone, "isDone")) return { isDone: true, fields };
  return { isDone: false, reason: refusalOf(fields.reason) };
}

function refusalOf(reason: unknown): ActionRefusal {
  const known = ACTION_REFUSALS.find((name) => name === reason);
  if (known === undefined) throw new TypeError("an action was refused for a reason that is not on the list");
  return known;
}

function effectOf(effect: unknown): PreventedEffect {
  const known = PREVENTED_EFFECTS.find((name) => name === effect);
  if (known === undefined) throw new TypeError("prevented names an effect that is not on the list");
  return known;
}

/** What a click and a text share in an answer that says that they are done. */
function readActionDone({ prevented = [], hasLoadFailed = false }: Fields): ActionDone {
  const effects = listOf(prevented, "prevented").map(effectOf);
  return {
    isDone: true,
    ...(effects.length === 0 ? {} : { prevented: effects }),
    ...(booleanOf(hasLoadFailed, "hasLoadFailed") ? { hasLoadFailed: true } : {}),
  };
}

/** The answer of `clickElement()`. */
export function readClickAnswer(value: unknown): ClickDone | ActionRefused {
  const answer = readActionAnswer(value);
  return answer.isDone ? readActionDone(answer.fields) : answer;
}

/** The answer of `enterText()`. */
export function readTextAnswer(value: unknown): TextEntryDone | ActionRefused {
  const answer = readActionAnswer(value);
  if (!answer.isDone) return answer;
  const { holdsText, enterRefused } = answer.fields;
  return {
    ...readActionDone(answer.fields),
    holdsText: booleanOf(holdsText, "holdsText"),
    ...(enterRefused === undefined ? {} : { enterRefused: refusalOf(enterRefused) }),
  };
}

/** The answer of `scrollPage()`. */
export function readScrollAnswer(value: unknown): ScrollDone | ActionRefused {
  const answer = readActionAnswer(value);
  return answer.isDone ? { isDone: true, hasMoved: booleanOf(answer.fields.hasMoved, "hasMoved") } : answer;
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
