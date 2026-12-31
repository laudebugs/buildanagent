/** The agent's clicks, texts and scrolls: what it asks for, what the broker checks, and what it answers. */

import { isSameElement, type NamedElement } from "./action-allowances.js";
import type {
  ActionDone,
  ActionRefusal,
  BrowserPartition,
  ObstacleKind,
  PageSnapshot,
  PreventedEffect,
  SnapshotNode,
  SnapshotOptions,
} from "./adapter.js";
import { BrowserBoundaryError } from "./errors.js";
import { isSignIn } from "./handoff.js";
import type { ShownElement } from "./shown-element.js";

/** What an agent wants to read, for the broker's `snapshotAccessibility()`. */
export interface AgentSnapshotOptions extends SnapshotOptions {
  /** The session whose agent reads the page. Only this session can act on what the snapshot shows. */
  readonly sessionId: string;
}

/** The element to click, for `click()`. */
export interface ClickAction {
  /**
   * The session whose agent clicks. It must have read the element itself. In the `auth` profile, a person must have
   * allowed it to act on the site.
   */
  readonly sessionId: string;
  readonly partition: BrowserPartition;
  /** The element's `ref`, from a snapshot. */
  readonly targetRef: string;
  /** Stops the call when it aborts. The page may have got the click by then. */
  readonly signal?: AbortSignal;
}

/** The ordinary text to put into a field, for `typeText()`. */
export interface TextAction extends ClickAction {
  /** What the field holds afterwards, in place of what it held. An empty text clears it. */
  readonly text: string;
  /** Whether to press Enter afterwards, which sends many searches and forms. The default is false. */
  readonly pressEnter?: boolean;
}

/** Where to scroll, for `scroll()`: by the height of the window, or until an element can be seen. */
export type ScrollAction = {
  /** The session whose agent scrolls. It must have read the element itself. */
  readonly sessionId: string;
  readonly partition: BrowserPartition;
  /** Stops the call when it aborts. */
  readonly signal?: AbortSignal;
} & ({ readonly direction: "up" | "down" } | { readonly targetRef: string });

/** What came of a click. */
export interface ClickResult {
  /**
   * Whether the profile shows another page now. The agent must read it with a new snapshot, which fails if the page's
   * site isn't listed.
   */
  readonly hasNewPage: boolean;
  /**
   * What the click set off and the browser stopped, such as a `download`, or a `dialog` that was answered with Cancel.
   * A person can do such a step. Left out when nothing was stopped.
   */
  readonly prevented?: readonly PreventedEffect[];
  /**
   * True when a page began to open and its load failed. The site may have got the request all the same, so an order can
   * have been sent. The agent should find that out before it tries again. Left out when no load failed.
   */
  readonly hasLoadFailed?: boolean;
}

/** What came of typing a text. */
export interface TextResult extends ClickResult {
  /** False when the page cut the text or wrote it another way. The field then keeps what the page made of it. */
  readonly holdsText: boolean;
  /**
   * Why Enter wasn't pressed although the agent asked for it. The text is in the field, but the page changed before
   * Enter. With `obstacle`, it now asks for something that only a person may do. Left out when Enter was pressed, and
   * when nobody asked for it.
   */
  readonly enterRefused?: ActionRefusal;
}

/** What came of scrolling. */
export interface ScrollResult {
  /** False when nothing moved, for example because the page was at its end. */
  readonly hasMoved: boolean;
}

/** The steps that always go to a person. A plain sign-in page isn't one, because the agent presses "Sign in" itself. */
export const PERSON_STEPS: readonly ObstacleKind[] = ["payment", "mfa", "captcha", "oauth"];

const invalidAction = (problem: string) =>
  new BrowserBoundaryError("invalid_action", `Nothing was done, because ${problem}.`);

/** Throws `invalid_action` unless the call names a session. */
export function requireSessionOfAction({ sessionId }: { readonly sessionId: string }): void {
  if (typeof sessionId !== "string" || sessionId === "") throw invalidAction("the call names no session");
}

/** Throws `invalid_action` unless this is a text to type. A model's own words can reach this call. */
export function requireText({ text, pressEnter }: TextAction): void {
  if (typeof text !== "string") throw invalidAction("text must be a text");
  if (pressEnter !== undefined && typeof pressEnter !== "boolean") {
    throw invalidAction("pressEnter must be true or false");
  }
}

/** Where to scroll. Throws `invalid_action` unless the call names either a direction or an element. */
export function readScroll(
  action: ScrollAction,
): { readonly direction: "up" | "down" } | { readonly targetRef: string } {
  const { direction, targetRef } = action as { readonly direction?: unknown; readonly targetRef?: unknown };
  if (targetRef === undefined && (direction === "up" || direction === "down")) return { direction };
  if (direction === undefined && typeof targetRef === "string") return { targetRef };
  throw invalidAction('a scroll needs a direction, "up" or "down", or the targetRef of an element');
}

export const elementNotFound = (): BrowserBoundaryError =>
  new BrowserBoundaryError(
    "element_not_found",
    "The page has no element with this ref that you have read, so nothing was done. Take a new snapshot.",
  );

/** The error for an element that the agent got in a long snapshot and that isn't remembered. */
const afterLimit = () =>
  new BrowserBoundaryError(
    "element_not_found",
    "This element is after the first 10,000, so you can't act on it. Hand the page over or open another one.",
  );

/** The error for a session whose last snapshot doesn't count, because the page moved during it. */
const readingLost = () =>
  new BrowserBoundaryError(
    "element_not_found",
    "The page moved on or changed its address while you read it, so your last snapshot doesn't count. Nothing was " +
      "done. Take a new snapshot. If that keeps happening, you can't act on this page.",
  );

/** The error for a click on a box whose state the broker keeps from the agent. */
const stateNotShown = () =>
  new BrowserBoundaryError(
    "element_not_usable",
    "You aren't shown the states of boxes on this page until it loads anew. A click could turn this one the wrong " +
      "way, so nothing was done. Open the page again, or hand it over.",
  );

/** The error for a click on a box for which the shell gave no state. */
const stateUnknown = () =>
  new BrowserBoundaryError(
    "element_not_usable",
    "The browser doesn't say whether this box is ticked. A click could turn it the wrong way, so nothing was done. " +
      "Hand the page over.",
  );

const elementChanged = () =>
  new BrowserBoundaryError(
    "element_changed",
    "The element or its page has changed since you read it, so nothing was done. Take a new snapshot.",
  );

/** The error for a page that asks for a step that only a person takes. Without a `kind`, only the shell knows which. */
export function personRequired(partition: BrowserPartition, kind?: ObstacleKind): BrowserBoundaryError {
  const message = `This page asks for a step that only a person may take, so nothing was done. ${wayOn(partition, kind)}`;
  return new BrowserBoundaryError("person_required", message);
}

/** What the agent can do at a step for a person. In `public`, only a human check can be handed over. */
function wayOn(partition: BrowserPartition, kind: ObstacleKind | undefined): string {
  if (partition === "public" && kind === undefined) {
    return (
      "If it checks that the visitor is human, hand the page over. Otherwise open the page in the auth profile, and " +
      "hand it over there."
    );
  }
  const mustMove = partition === "public" && kind !== undefined && (kind === "payment" || isSignIn(kind));
  return mustMove
    ? "Open the page in the auth profile, and hand it over there."
    : "Hand the page over, or open another page.";
}

/** The error for a text that is meant for a password field. */
export const passwordFieldRefused = (): BrowserBoundaryError =>
  new BrowserBoundaryError(
    "password_field_refused",
    "This is a password field, and it takes no ordinary text. Fill in a stored password, or hand the page over.",
  );

/** The error for an action on an element that a person hasn't allowed on these sites. */
export const approvalRequired = (sites: readonly string[], element: ShownElement): BrowserBoundaryError =>
  new BrowserBoundaryError(
    "approval_required",
    "A person must allow you to act on this site first, so nothing was done. Ask for it, and then try again.",
    { sites, element },
  );

/** The error for an action that the shell refused, so nothing has happened. */
export function errorOfRefusal(reason: ActionRefusal, partition: BrowserPartition): BrowserBoundaryError {
  if (reason === "element_gone") return elementNotFound();
  if (reason === "obstacle") return personRequired(partition);
  if (reason === "not_usable") {
    const message =
      "This can't be done with the element now, for example because it is disabled or covered, or takes no text. " +
      "Nothing was done.";
    return new BrowserBoundaryError("element_not_usable", message);
  }
  return elementChanged();
}

/** The roles of elements that a click turns or chooses, so that their state decides what a click does. */
const ROLES_WITH_STATE: readonly string[] = ["checkbox", "radio", "switch"];

/** What the broker compares of an element. What a text field or a list holds isn't a part of it. */
export const namedElementOf = ({ role, name, value }: SnapshotNode): NamedElement =>
  ROLES_WITH_STATE.includes(role) && value !== undefined ? { role, name, state: value } : { role, name };

/** An element that a session's agent has read. */
interface ReadElement extends NamedElement {
  /** The same as the agent got it: without the secrets known then, and without a state that was kept from it. */
  readonly shown: NamedElement;
}

/**
 * How many elements of a page are remembered for each session, at most. A page can add new ones without end. Of a longer
 * snapshot, the first ones count.
 */
export const MAX_READ_ELEMENTS = 10_000;
/** How many sessions have what they read remembered. An app can start new ones without ending the old. */
export const MAX_READING_SESSIONS = 20;

/** What one session has read of the shown page. */
interface Reading {
  /** By their `ref`. The one that was read longest ago comes first. */
  readonly elements: Map<string, ReadElement>;
  /** Whether the page moved during the session's last snapshot, so that it doesn't count. */
  isLastSnapshotLost: boolean;
}

/**
 * The role, the name and the state of each element of the shown page, as each session's agent last read them. A session
 * acts only on what it has read itself, because another one can have read a newer name that this one doesn't know.
 */
export class ReadElements {
  /** The session that read last comes last. */
  readonly #bySession = new Map<string, Reading>();

  /** Takes the elements of a snapshot, and the same elements in the same order as the session's agent gets them. */
  remember(sessionId: string, nodes: readonly SnapshotNode[], shownNodes: readonly SnapshotNode[]): void {
    const { elements } = this.#noteReading(sessionId, false);
    for (const [index, node] of nodes.slice(0, MAX_READ_ELEMENTS).entries()) {
      const shownNode = shownNodes[index];
      if (shownNode === undefined) continue;
      // A map keeps an entry in its first place, so one that is read again must leave it to become the newest.
      elements.delete(node.ref);
      elements.set(node.ref, { ...namedElementOf(node), shown: namedElementOf(shownNode) });
    }
    const oldestRefs = [...elements.keys()].slice(0, Math.max(0, elements.size - MAX_READ_ELEMENTS));
    for (const ref of oldestRefs) elements.delete(ref);
  }

  /**
   * Notes that a session's snapshot doesn't count. What the session had read before stays, except each element that this
   * snapshot shows otherwise, because the agent has seen that too.
   */
  noteLost(sessionId: string, nodes: readonly SnapshotNode[]): void {
    const { elements } = this.#noteReading(sessionId, true);
    for (const node of nodes) {
      const read = elements.get(node.ref);
      if (read !== undefined && !isSameElement(read, namedElementOf(node))) elements.delete(node.ref);
    }
  }

  #noteReading(sessionId: string, isLastSnapshotLost: boolean): Reading {
    const reading = this.#bySession.get(sessionId) ?? { elements: new Map<string, ReadElement>(), isLastSnapshotLost };
    reading.isLastSnapshotLost = isLastSnapshotLost;
    this.#bySession.delete(sessionId);
    this.#bySession.set(sessionId, reading);
    const [longestAgo] = this.#bySession.keys();
    if (this.#bySession.size > MAX_READING_SESSIONS && longestAgo !== undefined) this.forgetSession(longestAgo);
    return reading;
  }

  get(sessionId: string, targetRef: string): ReadElement | undefined {
    return this.#bySession.get(sessionId)?.elements.get(targetRef);
  }

  /**
   * The same, but it throws `element_not_found` when the session hasn't read the element. `nodes` are those of the page
   * now, if the broker has just looked. They tell whether a new snapshot could help.
   */
  require(sessionId: string, targetRef: string, nodes: readonly SnapshotNode[] = []): ReadElement {
    const element = this.get(sessionId, targetRef);
    if (element !== undefined) return element;
    if (nodes.findIndex(({ ref }) => ref === targetRef) >= MAX_READ_ELEMENTS) throw afterLimit();
    throw this.#bySession.get(sessionId)?.isLastSnapshotLost === true ? readingLost() : elementNotFound();
  }

  forgetSession(sessionId: string): void {
    this.#bySession.delete(sessionId);
  }

  /** Forgets what every session has read, because the page is another one now or was in a person's hands. */
  clear(): void {
    this.#bySession.clear();
  }
}

/** An element that an agent wants to act on, as its session has read it. */
interface WantedElement {
  readonly targetRef: string;
  /** How the session had read it when the agent asked for the action. The agent decided on this one. */
  readonly asked: ReadElement | undefined;
  /** How the session has read it by now, when the action's turn has come. */
  readonly current: NamedElement;
  /** Whether the state of a box counts. It does for a click, and says nothing about a text or a scroll. */
  readonly comparesState: boolean;
}

/**
 * The element on the page, and the same as the agent read it. Throws unless it is still the one that the agent decided
 * on, and the session has read no other one there since.
 */
export function findWantedElement(
  snapshot: PageSnapshot,
  { targetRef, asked, current, comparesState }: WantedElement,
): { readonly element: SnapshotNode; readonly shown: NamedElement } {
  const [element, ...others] = snapshot.nodes.filter(({ ref }) => ref === targetRef);
  if (asked === undefined || element === undefined || others.length > 0) throw elementNotFound();
  const isAsAsked = ({ role, name, state }: NamedElement) =>
    role === asked.role && name === asked.name && (!comparesState || state === asked.state);
  if (comparesState && ROLES_WITH_STATE.includes(asked.role)) {
    if (asked.state === undefined) throw stateUnknown();
    if (asked.shown.state !== asked.state) throw stateNotShown();
  }
  if (!isAsAsked(namedElementOf(element)) || !isAsAsked(current)) throw elementChanged();
  return { element, shown: asked.shown };
}

/** What the agent learns of a click or an Enter, besides whether another page shows. */
export const effectsOf = ({ prevented, hasLoadFailed }: ActionDone): Omit<ClickResult, "hasNewPage"> => ({
  ...(prevented === undefined ? {} : { prevented }),
  ...(hasLoadFailed === undefined ? {} : { hasLoadFailed }),
});
