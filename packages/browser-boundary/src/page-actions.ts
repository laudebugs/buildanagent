/** The agent's clicks, texts and scrolls: what it asks for, what the broker checks, and what it answers. */
import type {
  ActionRefusal,
  BrowserPartition,
  ObstacleKind,
  PageSnapshot,
  PreventedEffect,
  SnapshotNode,
} from "./adapter.js";
import { BrowserBoundaryError } from "./errors.js";
import { isSignIn } from "./handoff.js";

/** The element to click, for `click()`. */
export interface ClickAction {
  /** The session whose agent clicks. In the `auth` profile, a person must have allowed it to act on the site. */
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
}

/** What came of typing a text. */
export interface TextResult extends ClickResult {
  /** False when the page cut the text or wrote it another way. The field then keeps what the page made of it. */
  readonly holdsText: boolean;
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
export function requireSession({ sessionId }: ClickAction): void {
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

const elementNotFound = () =>
  new BrowserBoundaryError(
    "element_not_found",
    "The page has no element with this ref that you have read, so nothing was done. Take a new snapshot.",
  );

const elementChanged = () =>
  new BrowserBoundaryError(
    "element_changed",
    "The element or its page has changed since you read it, so nothing was done. Take a new snapshot.",
  );

/** The error for a page that asks for a step that only a person takes. */
export function personRequired(partition: BrowserPartition, kind?: ObstacleKind): BrowserBoundaryError {
  const mustMove = partition === "public" && kind !== undefined && (kind === "payment" || isSignIn(kind));
  const advice = mustMove
    ? "Open the page in the auth profile, and hand it over there."
    : "Hand the page over, or open another page.";
  const message = `This page asks for a step that only a person may take, so nothing was done. ${advice}`;
  return new BrowserBoundaryError("person_required", message);
}

/** The error for a text that is meant for a password field. */
export const passwordFieldRefused = (): BrowserBoundaryError =>
  new BrowserBoundaryError(
    "password_field_refused",
    "This is a password field, and it takes no ordinary text. Fill in a stored password, or hand the page over.",
  );

/** The error for an action that a person hasn't allowed on these sites. */
export const approvalRequired = (sites: readonly string[]): BrowserBoundaryError =>
  new BrowserBoundaryError(
    "approval_required",
    "A person must allow you to act on this site first, so nothing was done. Ask for it, and then try again.",
    { sites },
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

/** How many elements of a page are remembered. A page can add new ones without end. */
export const MAX_READ_ELEMENTS = 10_000;

/** The role and the name of each element of the shown page, as the agent last read them. */
export class ReadElements {
  #byRef = new Map<string, Pick<SnapshotNode, "role" | "name">>();

  /** Takes the elements of a snapshot that the agent gets. */
  remember(nodes: readonly SnapshotNode[]): void {
    const isFull = this.#byRef.size + nodes.length > MAX_READ_ELEMENTS;
    if (isFull) this.#byRef.clear();
    for (const { ref, role, name } of nodes) this.#byRef.set(ref, { role, name });
  }

  get(targetRef: string): Pick<SnapshotNode, "role" | "name"> | undefined {
    return this.#byRef.get(targetRef);
  }

  /** Forgets them all, because the page is another one now. */
  clear(): void {
    this.#byRef.clear();
  }
}

/** The element with this `ref`, if the page still shows it as the agent last read it. */
export function findReadElement(snapshot: PageSnapshot, targetRef: string, read: ReadElements): SnapshotNode {
  const known = read.get(targetRef);
  const [element, ...others] = snapshot.nodes.filter(({ ref }) => ref === targetRef);
  if (known === undefined || element === undefined || others.length > 0) throw elementNotFound();
  if (element.role !== known.role || element.name !== known.name) throw elementChanged();
  return element;
}

/** The element that a person allowed a step on. Throws `element_not_found` when the agent hasn't read it. */
export function requireReadElement(targetRef: string, read: ReadElements): Pick<SnapshotNode, "role" | "name"> {
  const known = read.get(targetRef);
  if (known === undefined) throw elementNotFound();
  return known;
}
