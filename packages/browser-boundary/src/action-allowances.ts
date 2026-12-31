/**
 * What people have allowed the agent to do in the `auth` profile. A yes belongs to one session and names exact sites. It
 * holds for the whole session or for one exact step. A step's yes is used up by that step, and ends when the page loads
 * anew.
 */

import { BrowserBoundaryError } from "./errors.js";
import type { ShownElement } from "./shown-element.js";
import { isHttpsOrigin } from "./sites.js";

/** What a step does, and with which element. */
export type ActionStep =
  | {
      readonly action: "click";
      /** The element's `ref`, from a snapshot. */
      readonly targetRef: string;
    }
  | {
      readonly action: "typeText";
      /** The field's `ref`, from a snapshot. */
      readonly targetRef: string;
      readonly text: string;
      /** Whether Enter is pressed afterwards. The default is false. */
      readonly pressEnter?: boolean;
    };

/** One click or one text, with the element as the person saw it. */
export type ExactAction = ActionStep & {
  /** The `element` of the `approval_required` error, which the question showed. */
  readonly element: ShownElement;
};

/** A person's yes, for `allowActions()`. */
export interface ActionApproval {
  /** The session whose agent may act. It counts for no other. */
  readonly sessionId: string;
  /**
   * The exact sites, such as `https://shop.example`, as `approval_required` names them. A yes for one doesn't cover its
   * subdomains.
   */
  readonly sites: readonly string[];
  /** Limits the yes to this step, once. Left out, the yes holds for every click and text of the session on the sites. */
  readonly only?: ExactAction;
}

/** What to take back, for `withdrawActions()`. */
export interface ActionWithdrawal {
  readonly sessionId: string;
  /**
   * The sites that need a new yes. Left out, all of the session's do, and the session must also read a page again
   * before it acts there.
   */
  readonly sites?: readonly string[];
}

/** The element that a step uses, as the page names it. It can hold a secret, so it never leaves the broker. */
export interface NamedElement {
  readonly role: string;
  readonly name: string;
  /** The state of a tick box, a radio button or a switch. Left out for every other element. */
  readonly state?: string | undefined;
}

/** Whether two readings of an element show the same role, name and state. */
export const isSameElement = (one: NamedElement, other: NamedElement): boolean =>
  one.role === other.role && one.name === other.name && one.state === other.state;

const invalidApproval = (problem: string) =>
  new BrowserBoundaryError("invalid_approval", `The approval can't be used: ${problem}.`);

/** Throws `invalid_approval` unless the session has an id. */
export function requireSessionOfApproval(sessionId: unknown): void {
  if (typeof sessionId !== "string" || sessionId === "") throw invalidApproval("sessionId must be a text");
}

/** Throws `invalid_approval` unless the list names at least one exact `https` site. */
export function requireSites(sites: unknown): void {
  const isUsable = Array.isArray(sites) && sites.length > 0 && Array.from(sites).every(isHttpsOrigin);
  if (!isUsable) throw invalidApproval('sites must list exact https sites such as "https://shop.example"');
}

function isShownElement(value: unknown): boolean {
  const { role, name, state } = (value ?? {}) as Partial<Record<string, unknown>>;
  const isStateUsable = state === undefined || typeof state === "string";
  return typeof role === "string" && typeof name === "string" && isStateUsable;
}

/** Throws `invalid_approval` unless this is a click or a text on an element that a person saw. */
export function requireExactAction(value: unknown): void {
  const { action, targetRef, element, text, pressEnter } = (value ?? {}) as Partial<Record<string, unknown>>;
  const isClick = action === "click";
  const isText =
    action === "typeText" && typeof text === "string" && (pressEnter === undefined || typeof pressEnter === "boolean");
  if (typeof targetRef !== "string" || !(isClick || isText)) {
    throw invalidApproval("only must be one click or one text, with the targetRef of its element");
  }
  if (!isShownElement(element)) throw invalidApproval("only must hold the element that the person saw");
}

/** One text for each step, so that two are equal only if every part of them is. */
function keyOf(step: ActionStep, { role, name, state }: NamedElement): string {
  const details = step.action === "click" ? [] : [step.text, step.pressEnter === true];
  return JSON.stringify([step.action, step.targetRef, role, name, state ?? null, ...details]);
}

const questionKey = (sessionId: string, targetRef: string): string => JSON.stringify([sessionId, targetRef]);

/** A yes for one step. */
interface AllowedStep {
  readonly sessionId: string;
  readonly sites: readonly string[];
  readonly key: string;
  /** Whether the step runs now, so that no second one can start with the same yes. */
  isRunning: boolean;
}

/** One step that an agent wants to take now. */
export interface WantedStep {
  readonly sessionId: string;
  /** Every site that must have a yes: the page's own, and those of the frames that the element is in. */
  readonly sites: readonly string[];
  readonly step: ActionStep;
  readonly element: NamedElement;
}

/** What a person was asked about one element. */
interface Question {
  /** The element as the page names it. */
  readonly element: NamedElement;
  /** The same as the question shows it. Unset until that is known, and no yes counts before. */
  shown?: ShownElement;
}

/** How many questions are remembered, for all sessions together. An agent can ask without end. */
const MAX_QUESTIONS = 100;

/** A yes for one step, as the app gives it, and how the session has read the element by now. */
interface StepApproval {
  readonly sessionId: string;
  readonly sites: readonly string[];
  readonly only: ExactAction;
  readonly read: NamedElement;
}

const questionGone = () =>
  new BrowserBoundaryError(
    "element_not_found",
    "The broker remembers no question about this element, so the yes doesn't count. Let the agent try the action " +
      "again, and ask the person anew.",
  );

const elementChangedSinceQuestion = () =>
  new BrowserBoundaryError(
    "element_changed",
    "The element has changed since the person was asked, so their yes doesn't count. Ask again.",
  );

/** Tells the end of a step that was allowed. A yes for this step alone counts again unless something may have happened. */
export type EndStep = (mayHaveHappened: boolean) => void;

/** A step that a person must allow first. */
export interface UnallowedStep {
  readonly sitesWithoutYes: readonly string[];
  /** What the person is asked. The broker already remembers it, so that a page load in the meantime ends it. */
  readonly question: Question;
}

/** Whether a step may start: how to tell its end, or what to ask a person. */
export type StartedStep = { readonly end: EndStep } | UnallowedStep;

/** The yeses of every session that uses one broker. */
export class ActionAllowances {
  readonly #sitesOfSession = new Map<string, Set<string>>();
  #steps: readonly AllowedStep[] = [];
  /** By session and then by the element's `ref`. The newest question comes last. */
  readonly #questions = new Map<string, Question & { readonly sessionId: string }>();

  /** Records a yes for every step of the session on these sites. */
  allowSites(sessionId: string, sites: readonly string[]): void {
    const allowed = this.#sitesOfSession.get(sessionId) ?? new Set();
    for (const site of sites) allowed.add(site);
    this.#sitesOfSession.set(sessionId, allowed);
  }

  /** Remembers what a person is asked about an element. It replaces the session's question before about the same one. */
  #noteQuestion({ sessionId, step: { targetRef }, element }: WantedStep): Question {
    const question = { sessionId, element };
    const key = questionKey(sessionId, targetRef);
    this.#questions.delete(key);
    this.#questions.set(key, question);
    const [oldest] = this.#questions.keys();
    if (this.#questions.size > MAX_QUESTIONS && oldest !== undefined) this.#questions.delete(oldest);
    return question;
  }

  /**
   * Records a yes for one step. Throws `element_not_found` when no question about the element is remembered, and
   * `element_changed` when the question was about another element than the one that the session has read by now.
   */
  allowStep({ sessionId, sites, only, read }: StepApproval): void {
    const question = this.#questions.get(questionKey(sessionId, only.targetRef));
    if (question?.shown === undefined) throw questionGone();
    // The real elements count, because a person can't see that a hidden secret has changed.
    const isUnchanged = isSameElement(only.element, question.shown) && isSameElement(question.element, read);
    if (!isUnchanged) throw elementChangedSinceQuestion();
    this.#steps = [...this.#steps, { sessionId, sites: [...sites], key: keyOf(only, read), isRunning: false }];
  }

  /**
   * Takes back a session's yes for these sites, or for all of them. A step's yes ends when any of its sites does. Each
   * open question of the session ends too.
   */
  withdraw(sessionId: string, sites?: readonly string[]): void {
    const isWithdrawn = (site: string) => sites === undefined || sites.includes(site);
    const allowed = [...(this.#sitesOfSession.get(sessionId) ?? [])].filter((site) => !isWithdrawn(site));
    if (allowed.length === 0) this.#sitesOfSession.delete(sessionId);
    else this.#sitesOfSession.set(sessionId, new Set(allowed));
    this.#steps = this.#steps.filter((step) => step.sessionId !== sessionId || !step.sites.some(isWithdrawn));
    for (const [key, question] of this.#questions) if (question.sessionId === sessionId) this.#questions.delete(key);
  }

  /** Ends the yes of every step and every question, because the elements that they name are gone. */
  forgetSteps(): void {
    this.#steps = [];
    this.#questions.clear();
  }

  /**
   * Starts a step if every site has a yes. A yes for this step alone is used only when the session's don't cover the
   * sites. It is dropped at the step's end, if something may have happened. Without a yes, a question about the element
   * is remembered.
   */
  tryStart(wanted: WantedStep): StartedStep {
    const { sessionId, sites, step, element } = wanted;
    const allowed = this.#sitesOfSession.get(sessionId);
    const sitesWithoutYes = [...new Set(sites)].filter((site) => allowed?.has(site) !== true);
    if (sitesWithoutYes.length === 0) return { end: () => {} };
    const key = keyOf(step, element);
    const match = this.#steps.find(
      (candidate) =>
        !candidate.isRunning &&
        candidate.sessionId === sessionId &&
        candidate.key === key &&
        sitesWithoutYes.every((site) => candidate.sites.includes(site)),
    );
    if (match === undefined) return { sitesWithoutYes, question: this.#noteQuestion(wanted) };
    match.isRunning = true;
    const end = (mayHaveHappened: boolean) => {
      match.isRunning = false;
      // A yes that ended meanwhile is no longer on the list, so it can't come back.
      if (mayHaveHappened) this.#steps = this.#steps.filter((other) => other !== match);
    };
    return { end };
  }
}
