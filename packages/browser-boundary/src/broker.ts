/**
 * The broker: the part between an agent and a browser shell. It opens only listed sites, gives the agent nothing of any
 * other page, and removes known secrets from what the agent reads. It checks each address before a page opens, after
 * its redirects, whenever the shell reports a new one, and again on the snapshot itself. It fills in a password without
 * showing it, and only on the password's own site. In the signed-in profile, it clicks and types only where a person
 * has allowed it. When a person takes a page over, it keeps the agent out of that profile until the handoff has ended.
 */
import { type HandoffDetails, parseHostPattern } from "@buildanagent/agent-safety";
import { scrubString } from "@buildanagent/agent-safety/secrets";
import { answerUntilAborted } from "./abort.js";
import {
  ActionAllowances,
  type ActionApproval,
  type ActionWithdrawal,
  type NamedElement,
  requireExactAction,
  requireSessionOfApproval,
  requireSites,
  type StartedStep,
  type UnallowedStep,
} from "./action-allowances.js";
import type {
  ActionRefused,
  BlindTextFill,
  BrowserPartition,
  BrowserShellAdapter,
  DrawerState,
  ElementTarget,
  HandoffState,
  NavigateResult,
  NavigateTarget,
  Obstacle,
  ObstacleKind,
  PageChange,
  PageScroll,
  PageSnapshot,
  ScrollDone,
  SessionReadySignal,
  SnapshotNode,
  SnapshotOptions,
  VerifiedOrigin,
} from "./adapter.js";
import { BrowserBoundaryError, isBrowserBoundaryError } from "./errors.js";
import {
  chooseObstacle,
  describeHandoff,
  type EndedHandoff,
  type Handoff,
  type HandoffOutcome,
  type HandoffTarget,
  type Handover,
  invalidHandoff,
  isSignIn,
  type LoginCookie,
  loginCookieNameOf,
  type NumberedObstacle,
  parseLoginCookies,
  readWaitingHandoffs,
  type WaitingHandoff,
} from "./handoff.js";
import {
  type AgentSnapshotOptions,
  approvalRequired,
  type ClickAction,
  type ClickResult,
  effectsOf,
  elementNotFound,
  errorOfRefusal,
  findWantedElement,
  MAX_READ_ELEMENTS,
  namedElementOf,
  PERSON_STEPS,
  passwordFieldRefused,
  personRequired,
  ReadElements,
  readScroll,
  requireSessionOfAction,
  requireText,
  type ScrollAction,
  type ScrollResult,
  type TextAction,
  type TextResult,
} from "./page-actions.js";
import { type AgentView, PageViews, type PageViewsOptions, stricterOf } from "./page-view.js";
import { cleanedError, readSecrets, redactNavigateResult, redactSnapshot, withoutFieldContents } from "./redactor.js";
import { readSite, readStoredPassword, type SecretStore } from "./secret-store.js";
import {
  readClickAnswer,
  readLoginSignal,
  readNavigateResult,
  readScrollAnswer,
  readSnapshot,
  readTextAnswer,
} from "./shell-answers.js";
import type { ShownElement } from "./shown-element.js";
import {
  type BlockedAddress,
  type BrowserSites,
  explainHiddenPage,
  explainRefusal,
  hasUserInfo,
  isHttpsOrigin,
  isListed,
  isOnOwnComputer,
  judgeAddress,
  mayBeStep,
  type ParsedSites,
  parseAddress,
  parseSites,
} from "./sites.js";

/** What `createBrowserBroker()` needs. */
export interface BrowserBrokerOptions {
  readonly shell: BrowserShellAdapter;
  /** The sites that each profile may open. */
  readonly sites: BrowserSites;
  /**
   * The passwords, keys and other secrets the app knows now, as plain texts. The broker asks before every snapshot,
   * before it opens a step or reads the names of cookies, and after `navigate()` has opened a page, so a new secret
   * counts at once. It also asks before a question to a person, for the name of the element in it. An empty text is
   * ignored. When the function throws, returns anything but a list of texts or takes longer than `secretsTimeoutMs`,
   * the agent reads nothing of the page: a snapshot fails, no step opens, no cookie is named, `navigate()` returns a
   * `WithheldPage`, and an action without a yes fails with `snapshot_not_cleaned`.
   */
  readonly secrets: () => readonly string[] | Promise<readonly string[]>;
  /**
   * How long `secrets` may take, as a whole number of milliseconds from 1 to 2147483647. The default is 5000. Raise it
   * when your password store asks the person first, for example for a fingerprint.
   */
  readonly secretsTimeoutMs?: number;
  /** The passwords that `fillPassword()` may type. Left out, it fills none. */
  readonly passwords?: SecretStore;
  /**
   * How long one fill may wait for the password store, both answers together, as a whole number of milliseconds from 1
   * to 2147483647. The default is 60000, so that a person has time for a fingerprint. The time starts with the first
   * question, so a wait for an earlier fill doesn't count, and neither does a look at the page. Afterwards no password
   * is typed, and an answer that still comes counts for nothing.
   */
  readonly passwordsTimeoutMs?: number;
  /**
   * How long the shell may take for each step of a fill, an action or a handoff, as a whole number of milliseconds from
   * 1 to 2147483647. The default is 30000. After that, the shell's signal tells it to stop, and the call fails with
   * `shell_failed`. `checkHandoff()` answers `unknown` instead. Two reads fail no call: the one of the cookies before a
   * handoff, and the one of the page while a handoff is restored.
   *
   * The steps of a fill are the two looks at the page and the typing. After a look, nothing was typed. After the
   * typing, the password may have reached the page all the same, or may reach it later. The next fill then starts.
   *
   * The steps of a click, a text or a scroll are a look at the page and the action itself, and the same holds for them.
   *
   * The steps of a handoff are a look at the page, the names of its cookies, and each change of what the window tells
   * the person.
   */
  readonly shellStepTimeoutMs?: number;
  /**
   * For each site, the name of the one cookie that means "signed in", such as `{ "shop.example": "sid" }`. The sites
   * are written as in `sites`, and the most specific one that covers a page counts, so `shop.example` comes before
   * `*.shop.example`. Choose a cookie that no visitor gets before signing in, and that the host of the sign-in page
   * gets too. For a site without an entry, `checkHandoff()` can't confirm a sign-in.
   */
  readonly loginCookies?: Readonly<Record<string, string>>;
  /**
   * True when the window has shown no page yet, in either profile, at the moment you make the broker. An app says so
   * when it opens a new window at each start and restores no history. Pages that come back then keep their fields,
   * unless a person had them in a handoff.
   *
   * The default is false, because the window can hold pages from before, with text that a person typed. A page that
   * comes back then shows no field contents until it loads anew. If you pass true for a window that did show pages, the
   * agent can read what a person typed there.
   */
  readonly startsWithEmptyWindow?: boolean;
}

/** The password to fill in, and the field for it. */
export interface PasswordFill {
  /** Always `auth`. A password never goes into the `public` profile. */
  readonly partition: "auth";
  /** The `ref` of a password field, from a snapshot. */
  readonly targetRef: string;
  /** The name of the password in the app's `SecretStore`, such as `shop`. */
  readonly handle: string;
  /** Stops the call when it aborts. Nobody then knows whether the password reached the page. */
  readonly signal?: AbortSignal;
}

/** An obstacle as the agent reads it. */
export interface AgentObstacle extends Obstacle {
  /**
   * The number to give `openStep()`, which opens `externalUrl` in the person's own browser. The step keeps it while the
   * page stays. It is left out when there is nothing to open: no address, one that isn't `https`, one with a user name
   * or a password in it, or a page that has moved on.
   */
  readonly stepNumber?: number;
}

/** The result of `navigate()` as the agent reads it: without the known secrets, and with a number for each step. */
export interface AgentNavigateResult extends NavigateResult {
  /** Everything that a person must do there, in the order of `OBSTACLE_KINDS`. */
  readonly obstacles: readonly AgentObstacle[];
}

/** A page as the agent reads it: without the known secrets, and with a number for each step. */
export interface AgentPageSnapshot extends PageSnapshot {
  /** Everything that a person must do on the page now, in the order of `OBSTACLE_KINDS`. */
  readonly obstacles: readonly AgentObstacle[];
  /** True when the page has more than 10,000 elements. The agent can then act only on the first 10,000. */
  readonly isPartlyRemembered?: true;
}

/**
 * What `navigate()` returns when the page opened and the app's secrets can't be read. It names no address, status or
 * obstacles, because the broker can't clean them.
 */
export interface WithheldPage {
  readonly isWithheld: true;
}

/** Stops a call when it aborts. The call then rejects with the signal's own reason. */
interface CallOptions {
  readonly signal?: AbortSignal;
}

/**
 * A browser window as an agent may use it. Every rejection is a `BrowserBoundaryError`, except after an aborted signal,
 * whose reason comes back as it is. Text from any page, one that answered 403 included, is untrusted: a page can hold
 * sentences meant to steer the model.
 */
export interface BrowserBroker {
  /**
   * Opens a page of a listed site. It rejects with `egress_host_blocked` when the site isn't listed or a redirect left
   * the list, and with `page_refused` when the page answered 403 and named no obstacle. It never tries again. The known
   * secrets are removed from the addresses in the result. When the app's secrets can't be read, the page opens all the
   * same, and the result is a `WithheldPage`.
   */
  readonly navigate: (target: NavigateTarget) => Promise<AgentNavigateResult | WithheldPage>;
  /** Shows or hides the drawer, and opens an address in it when the `auth` list names its site. */
  readonly setDrawerState: (state: DrawerState) => Promise<void>;
  /**
   * Reads the page that a profile shows, without the known secrets and without what password fields hold. It rejects
   * with `egress_host_blocked` while the profile shows a page off its list, and works again once a listed site is back.
   *
   * The broker remembers the role and the name of each element for this session, so that its agent can act on them. It
   * forgets them once a page loads in the profile, a person takes the profile over, or `withdrawActions()` ends the
   * session. It never stores them, so after a restart the agent must read the page again. It remembers up to 10,000
   * elements for each session, and up to 20 sessions for each profile. What was read longest ago is forgotten first. Of
   * a longer snapshot, only the first 10,000 count, and `isPartlyRemembered` says so.
   */
  readonly snapshotAccessibility: (options: AgentSnapshotOptions) => Promise<AgentPageSnapshot>;
  /**
   * Types a stored password into a password field, and returns nothing about it. The form must belong to the exact site
   * of the password, or the call rejects with `secret_host_mismatch` and the password is never read. For a form in a
   * frame, the site of that frame counts, and the page and every frame around the form must be on the `auth` list.
   *
   * The broker compares the sites again right before it types. Calls that come at once run one after the other, and one
   * that is stopped holds up none of the others. A shell that takes longer than `shellStepTimeoutMs` to look at the
   * page or to type fails the call with `shell_failed`. The message says whether nothing was typed or nobody knows.
   * When a page changes the password as it is typed, the call fails with `shell_failed` too, and the field is empty
   * then. Once the password was read, the broker removes it from everything the agent reads, for as long as this broker
   * lives.
   */
  readonly fillPassword: (fill: PasswordFill) => Promise<void>;
  /**
   * Clicks an element that the agent has read, once. A click also ticks a box, and chooses an `option` of a list. The
   * result says whether another page shows now, whether one failed to load, and what the browser stopped.
   *
   * Nothing is clicked, and the call rejects, in these cases:
   *
   * - `egress_host_blocked`: the page, the element's frame or a frame around it isn't on the profile's list.
   * - `person_required`: the page asks for a payment, a second code, a human check or a sign-in through another
   *   company. Only a person acts there, also when they have allowed the site.
   * - `element_not_found`: the element is gone, or this session hasn't read it since the page loaded or a person had it.
   *   What another session has read doesn't count.
   * - `element_changed`: it has another role or name than this session had read when the agent asked for the
   *   click, or the session has read another one since. The same holds for the state of a tick box, a radio button or a
   *   switch, because a click would then do the opposite of what the agent wants. So after a click on such a box, the
   *   agent must look again before the next one.
   * - `approval_required`: in the `auth` profile, a person hasn't allowed this session to act on the page's site, or on
   *   the site of a frame that the element is in. The error names them in `sites`, and the element in `element`. In
   *   `public`, no yes is needed.
   * - `element_not_usable`: the element is disabled or covered, or it is such a box and the agent wasn't shown its state.
   *   Until a page loads anew, its snapshots show no states in three cases: after a handoff, when the browser brings the
   *   page back, and when it was open before the broker was made. `startsWithEmptyWindow` ends the last two, except for
   *   a page that a person had in a handoff.
   *
   * `shell_failed` means that nobody knows whether the click was done, unless the message says that nothing was. With
   * `snapshot_not_cleaned`, the shell gave no readable page before the click, or the app's secrets can't be read for
   * the question to a person. Nothing was done then. A click can open a page of any site. If that site isn't listed, it
   * has got the request, and the agent reads nothing of the page. Fills, texts, clicks and scrolls in one profile run
   * one after another.
   */
  readonly click: (action: ClickAction) => Promise<ClickResult>;
  /**
   * Puts an ordinary text into a field in place of what it holds, and presses Enter if asked. It rejects as `click()`
   * does, and a yes for a site covers both. For a password field, it always rejects with `password_field_refused`. When
   * the page answers the text with a change that forbids Enter, such as a payment form, the call resolves, the text
   * stays, and `enterRefused` says why Enter wasn't pressed.
   */
  readonly typeText: (action: TextAction) => Promise<TextResult>;
  /**
   * Scrolls the page by the height of the window, or until an element can be seen. Scrolling only looks at the page, so
   * it needs no yes, works on a payment page, and goes to a disabled element and to one in a frame off the list too. It
   * rejects with `egress_host_blocked` for an element in a frame without a site of its own, such as a sandboxed one,
   * and in `auth` also for one in a frame without `https`. The agent can still scroll there by the window.
   */
  readonly scroll: (action: ScrollAction) => Promise<ScrollResult>;
  /**
   * Records that a person allowed a session to act on sites in the `auth` profile, with clicks and texts. Pass the
   * `sites` of the `approval_required` error. With `only`, the yes holds for that one step on the element that the person
   * saw, so pass the error's `element` too. It answers the newest `approval_required` error of this session for that
   * element. The step uses it up, unless the browser says that nothing happened. A page that loads ends it too.
   *
   * Call it only when a person has said yes. The broker can't tell whether anybody was asked, so an app that calls it
   * by itself lets the agent act on every listed site.
   *
   * The broker stores nothing. After a restart, call it again for each yes that a person gave for the same session. It
   * throws `invalid_approval` when an entry is broken. For `only`, it throws `element_not_found` when this session
   * hasn't read the element, or the broker remembers no question about it. The questions of a session end when the page
   * loads anew, with `withdrawActions()` and with the program. The broker remembers the newest 100 of all sessions. It
   * throws `element_changed` when this session has read another role, name or state there since the question, also when
   * only a hidden secret in it is another. Each time, the agent must read the page, and the person must be asked again.
   */
  readonly allowActions: (approval: ActionApproval) => void;
  /**
   * Takes back a session's yes for `sites`, or for all of them. A click or a text that a shell has already got goes on.
   * Either way, a yes to a question from before counts no more. Call it without `sites` when a session is over. The
   * broker then also forgets what the session has read.
   */
  readonly withdrawActions: (withdrawal: ActionWithdrawal) => void;
  /**
   * Reads the names of the cookies that a site on the `auth` list would get. `host` is a host such as `shop.example`,
   * with its port when the list names one, as in `shop.example:8443`. The known secrets are removed from the names,
   * because a site chooses them. When the app's secrets can't be read, the call fails as a snapshot does.
   */
  readonly readSessionReadySignal: (host: string, options?: CallOptions) => Promise<SessionReadySignal>;
  /**
   * Opens an `https` page of a site on either list in the person's own browser. A listed address on the person's own
   * computer, such as `http://localhost:3000`, opens over `http` too. An address with a user name or a password in it
   * never opens. The broker checks only this address, and can't see where the person's browser goes from there.
   */
  readonly openExternal: (url: string, options?: CallOptions) => Promise<void>;
  /**
   * Opens a step that the page asks for, such as a sign-in at another company, in the person's own browser.
   * `stepNumber` stands in one of the `obstacles` of a result or a snapshot. The real address opens, also when the
   * agent read it without a secret. It rejects with `step_gone` once the page has moved on, loaded again or no longer
   * asks for the step, and for any number that never belonged to a step.
   *
   * The broker reads the page once more right before it opens the address. If the page can't be read, or the app's
   * secrets can't, nothing opens. The page can still change in the moment between that look and the opening.
   */
  readonly openStep: (stepNumber: number, options?: CallOptions) => Promise<void>;
  /**
   * Hands the page of a profile to a person, because it asks for something that only a person can do. The window tells
   * the person, and the profile is locked: every other call that uses it fails with `profile_handed_over`, and so does
   * each one that still runs. The other profile stays free. Your tool returns the `details` as its pause.
   *
   * A handoff is about one obstacle, which `details` names, and the window shows only that one. When the page has more,
   * hand them over one after the other. Name one in `obstacle`, or leave the choice to the order of `OBSTACLE_KINDS`.
   *
   * It rejects with `handoff_not_possible` in these cases:
   *
   * - The page has no obstacle, or not the one that you named.
   * - The page has no `https`, or no site of its own.
   * - The name of its site holds a known secret.
   * - The address that it asks to open has a `*` for a host.
   * - The page changes meanwhile.
   *
   * In `public`, only a `captcha` is handed over, and anything else fails with `auth_partition_required`. After a
   * rejection, nothing is locked. If the profile was locked before the rejection, the agent reads the page without what
   * its fields hold.
   *
   * The details go into a signed request and into logs. So they leave out an address that holds a known secret, and
   * one of more than 2,048 characters. Only the window gets it then.
   */
  readonly handOver: (target: HandoffTarget) => Promise<Handover>;
  /**
   * Finds out what a person did after they said "finished". Pass it to your agent as `checkHandoff`. It looks at the
   * page and tells the agent nothing about it.
   *
   * A sign-in, a second code and a sign-in through another company are `confirmed` when the page asks for none of them
   * any more, and the site's cookie from `loginCookies` is there and wasn't before. They are `not_done` while the page
   * asks for one of them or for a `captcha`, and when it asks for neither and the cookie is missing. They are `unknown`
   * when the cookie was there before, or when nobody can tell. A `captcha` is `confirmed` once the page no longer asks
   * for one.
   *
   * The answer is only about the obstacle that was handed over. So a sign-in is `confirmed` also while the page asks for
   * a payment, and a `captcha` also while it asks for a sign-in. The next snapshot names what is left.
   *
   * When the profile shows another listed site by then, a new cookie still confirms a sign-in, unless that page asks
   * for a sign-in step or a `captcha`. Everything else is `unknown` there. A payment is always `unknown`, because only
   * the shop can confirm it. So is everything that the broker can't see, such as a page off the list, a shell that
   * fails or takes too long, or a handoff that no longer waits.
   */
  readonly checkHandoff: (request: { readonly id: string }, options?: CallOptions) => Promise<HandoffOutcome>;
  /**
   * Opens the profile to the agent again. Pass it to your agent as `onHandoffEnd`. The ending of a handoff that no
   * longer waits changes nothing.
   *
   * After `cancelled`, the agent can't read the page or act on it. It can open another page or the same address again,
   * and the profile opens only if that call loaded the page that the window shows when it ends. A click never opens it,
   * also when it leads to another page. If the browser goes back to a page that nobody had closed, the agent can read
   * that one too. After every other ending, the agent can read the page and act on it. No snapshot of a page from the
   * handoff holds what a field holds, until the shell reports that a page has loaded anew. `not_asked` leaves a page
   * closed that an earlier person left unfinished.
   *
   * When the browser brings back a page that the profile had left, the agent can read the least that it could any time
   * the profile left that page, under each address that the page had. It reads no field contents unless the broker was
   * made with `startsWithEmptyWindow`. A cancelled page is closed again then, also when the agent had opened its
   * address anew. A new address without a load changes nothing.
   */
  readonly onHandoffEnd: (end: EndedHandoff) => Promise<void>;
  /**
   * Locks the profiles again after a restart, and shows the handoffs in the window. Pass each handoff that still waits.
   * If the details hold no address, the broker looks at the page once. If the page asks for a step of the same kind on
   * the same site, the window gets the address that it names now, unless it names several. The broker can't tell whether
   * that is the step that was handed over. It opens no page, so bring the page back first.
   *
   * It rejects with `invalid_handoff`, and locks nothing, when an entry is broken or a profile would get two handoffs.
   * When the shell fails, it rejects with `shell_failed`, and the profiles stay locked.
   */
  readonly restoreHandoffs: (handoffs: readonly WaitingHandoff[], options?: CallOptions) => Promise<void>;
  /**
   * Ends a handoff that nobody will answer, for example because its session was given up, or because the tool failed
   * after it had handed over. It counts as cancelled. An id that no longer waits changes nothing.
   */
  readonly releaseHandoff: (handoffId: string) => Promise<void>;
  /**
   * Stops listening to the shell, and ends every running call and every later one with `broker_closed`. Nothing reaches
   * the agent afterwards. The shell stays open. Only `onHandoffEnd()` and `releaseHandoff()` still work, so that the
   * window can stop asking the person.
   */
  readonly close: () => void;
}

/** An address that a profile showed. Each report is a new object, so two of them differ although their texts match. */
interface ShownAddress {
  readonly url: unknown;
  /** Set when the profile may not show the address. */
  readonly blocked: BlockedAddress | undefined;
}

/** Something that the shown page asks for and that opens in the person's own browser. Each has its own address. */
interface Step {
  readonly number: number;
  /** The real address, which can hold a secret. */
  readonly url: string;
}

/** What the window shows about a handoff. Without an obstacle, the person's turn is over. */
type WindowState = Omit<HandoffState, "signal">;

/** What one look at a page found. Nothing in it is cleaned. */
interface Look {
  readonly snapshot: PageSnapshot;
  /** What the agent may read of the snapshot. It can be of any page that the profile showed during the look. */
  readonly view: AgentView;
  /** Set when the profile showed an address during the look that it may not show. */
  readonly blocked: BlockedAddress | undefined;
  /** Whether the shell reported another page or another address during the look. */
  readonly hasMoved: boolean;
  /** What the page asks for, or nothing after a move, because nobody then knows which of the pages asks for it. */
  readonly found: readonly NumberedObstacle[];
}

/** What the broker knows about one profile. */
interface Profile {
  /**
   * The address it shows, or `undefined` while nobody has named one. It stays until the shell names another, also while
   * a page loads, because the old page is still on screen then.
   */
  showing: ShownAddress | undefined;
  /** The last address it showed that it may not show. */
  lastBlocked: ShownAddress | undefined;
  /** The steps that the shown page asks for. */
  steps: readonly Step[];
  /** The number of the newest look that settled `steps` for the shown page, so an older one can't. */
  newestLook: number;
  /** The handoff that a person works on. The agent is locked out of the profile meanwhile. */
  handoff: Handoff | undefined;
  /** Aborts when a person takes the profile over, and is then replaced. */
  takeover: AbortController;
  /** What the agent may read of the shown page, and of the ones before it that can come back. */
  readonly views: PageViews;
  /** The newest state that the window was given, or `undefined` before the first. */
  windowState: WindowState | undefined;
  /** What each session's agent has read of the shown page, so that it acts on nothing else. */
  readonly readElements: ReadElements;
  /** How many pages the shell has reported, without new addresses of the same page. */
  pageCount: number;
  /** Settles once every fill and every action so far has ended or was stopped. It never rejects. */
  earlierTurns: Promise<void>;
}

const newProfile = (options: PageViewsOptions): Profile => ({
  showing: undefined,
  lastBlocked: undefined,
  steps: [],
  newestLook: 0,
  handoff: undefined,
  takeover: new AbortController(),
  views: new PageViews(options),
  windowState: undefined,
  readElements: new ReadElements(),
  pageCount: 0,
  earlierTurns: Promise.resolve(),
});

const refused = (reason: string) => new BrowserBoundaryError("egress_host_blocked", reason);

const notCleaned = (message: string, cause: unknown) =>
  new BrowserBoundaryError("snapshot_not_cleaned", message, { cause });

/** A step that needs nobody's yes. */
const WITHOUT_QUESTION: StartedStep = { end: () => {} };

/** Throws unless a shell may scroll to an element on these sites. The contract asks for more than the lists do. */
function requireScrollable(sites: readonly string[], partition: BrowserPartition): void {
  if (sites.every((site) => site !== "null" && (partition === "public" || isHttpsOrigin(site)))) return;
  throw refused(
    "This element is in a frame that has no site of its own or no https, so you can't scroll to it. Nothing was done. " +
      "Scroll by the window instead.",
  );
}

/** Throws the error of a look before an action, and says that nothing was done yet. */
function rethrowAsNothingDone(error: unknown): never {
  if (!isBrowserBoundaryError(error) || !["shell_failed", "snapshot_not_cleaned"].includes(error.code)) throw error;
  const message = "The browser couldn't show the page before the action. Nothing was done. Take a new snapshot.";
  throw new BrowserBoundaryError(error.code, message, { cause: error.cause });
}

const storeFailed = (cause: unknown) =>
  new BrowserBoundaryError("secret_store_failed", "The password store gave no usable answer, so nothing was typed.", {
    cause,
  });

const passwordNotFound = () =>
  new BrowserBoundaryError("secret_not_found", "No password is stored under this handle, so nothing was typed.");

const otherSite = () =>
  new BrowserBoundaryError(
    "secret_host_mismatch",
    "This form belongs to another site than the password, so nothing was typed.",
  );

const DEFAULT_SECRETS_TIMEOUT_MS = 5_000;
const DEFAULT_PASSWORDS_TIMEOUT_MS = 60_000;
const DEFAULT_SHELL_STEP_TIMEOUT_MS = 30_000;
/** `setTimeout()` can't wait longer than this. It would fire at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

function checkTimeout(
  option: "secretsTimeoutMs" | "passwordsTimeoutMs" | "shellStepTimeoutMs",
  timeoutMs: number,
): void {
  if (Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= MAX_TIMEOUT_MS) return;
  const problem = `${option} must be a whole number from 1 to ${MAX_TIMEOUT_MS}`;
  throw new BrowserBoundaryError("invalid_timeout", problem);
}

type Work<T> = (signal: AbortSignal) => Promise<T>;

/** One time limit for several pieces of work, one after the other. The time between them doesn't count. */
class SharedTimeLimit {
  readonly #limitMs: number;
  #leftMs: number;

  constructor(limitMs: number) {
    this.#limitMs = limitMs;
    this.#leftMs = limitMs;
  }

  /** Runs `work` with a signal that aborts once no time is left or `stop` has aborted, whichever comes first. */
  async run<T>(stop: AbortSignal, work: Work<T>): Promise<T> {
    const limit = new AbortController();
    const giveUp = () => limit.abort(new Error(`no answer within ${this.#limitMs} ms`));
    const startedAt = performance.now();
    const timer = setTimeout(giveUp, this.#leftMs);
    try {
      return await work(AbortSignal.any([stop, limit.signal]));
    } finally {
      clearTimeout(timer);
      this.#leftMs -= performance.now() - startedAt;
    }
  }
}

/** Runs one piece of work with a signal that aborts once `limitMs` have passed or `stop` has aborted. */
const withTimeLimit = <T>(limitMs: number, stop: AbortSignal, work: Work<T>): Promise<T> =>
  new SharedTimeLimit(limitMs).run(stop, work);

const CLOSED = "This browser is closed to the agent.";
const NOBODY_KNOWS_WHETHER_TYPED = "Nobody knows whether the password reached the page.";
const NOBODY_KNOWS_WHETHER_ACTED = "Nobody knows whether the action was done.";
const NOBODY_KNOWS_WHETHER_LOADED = "Nobody knows whether the page opened.";
const NOBODY_KNOWS_WHETHER_OPENED_OUTSIDE = "Nobody knows whether the address opened in the person's own browser.";

/** An error for a call that can't go on, with what may have happened by then. */
const endedEarly = (code: "broker_closed" | "profile_handed_over", why: string, outcome: string | undefined) =>
  new BrowserBoundaryError(code, outcome === undefined ? why : `${why} ${outcome}`);

const handedOver = (partition: BrowserPartition, outcome?: string) => {
  const why = `A person is working in the ${partition} profile now, so you can't use it until they are done.`;
  return endedEarly("profile_handed_over", why, outcome);
};

/** The same error for the app when nobody knows which secrets to remove from what the shell said. */
const withoutCause = ({ code, message }: BrowserBoundaryError) => {
  const cause = new Error("The shell's error is left out, because the app's secrets can't be read.");
  return new BrowserBoundaryError(code, message, { cause });
};

/** Whether a sign-in can need this step. */
const isPartOfSignIn = ({ kind }: Obstacle): boolean => kind === "captcha" || isSignIn(kind);

/** What `#run()` needs to know about one call. */
interface RunOptions {
  readonly signal: AbortSignal | undefined;
  /** The profile that the call uses. Left out, a handoff doesn't stop it. */
  readonly partition?: BrowserPartition | undefined;
  /** What may have happened when the call ends early, as a sentence for the model. */
  readonly outcome?: () => string | undefined;
}

/** One action on an element, for `#useElement()`. */
interface ElementUse<Done> {
  readonly sessionId: string;
  readonly partition: BrowserPartition;
  readonly targetRef: string;
  readonly signal: AbortSignal | undefined;
  /** Whether a box must have the state that the agent read. */
  readonly comparesState: boolean;
  /** The obstacles that stop it. */
  readonly refuseAt: readonly ObstacleKind[];
  /**
   * Starts the step if a person has allowed it, and throws when nobody may allow it. `sites` are those of the page and
   * of the frames that the element is in, outermost first. A step that has started must be told its end.
   */
  readonly permit: (element: SnapshotNode, sites: readonly string[]) => StartedStep;
  readonly act: (target: ElementTarget, element: NamedElement) => Promise<unknown>;
  readonly readAnswer: (answer: unknown) => Done | ActionRefused;
}

/** The sites of the page and of the frames that an element is in, outermost first. */
const sitesOf = ({ url, isWithoutSite }: PageSnapshot, { frames = [] }: Pick<SnapshotNode, "frames"> = {}) => [
  isWithoutSite === true ? "null" : new URL(url).origin,
  ...frames,
];

/**
 * The answer with the number of each step. `found` lists the same obstacles in the same order, before they were cleaned,
 * or nothing when no step may open.
 */
function withStepNumbers<Answer extends NavigateResult | PageSnapshot>(
  answer: Answer,
  found: readonly NumberedObstacle[],
) {
  const obstacles = answer.obstacles.map((obstacle, index): AgentObstacle => {
    const stepNumber = found[index]?.stepNumber;
    return stepNumber === undefined ? obstacle : { ...obstacle, stepNumber };
  });
  return { ...answer, obstacles };
}

class ListedSitesBroker implements BrowserBroker {
  readonly #shell: BrowserShellAdapter;
  readonly #sites: ParsedSites;
  readonly #secrets: BrowserBrokerOptions["secrets"];
  readonly #secretsTimeoutMs: number;
  readonly #passwords: SecretStore | undefined;
  readonly #passwordsTimeoutMs: number;
  readonly #shellStepTimeoutMs: number;
  readonly #loginCookies: readonly LoginCookie[];
  /**
   * Every password that the store returned in time, also when it was not typed. A page can show one at any time later.
   */
  readonly #knownPasswords = new Set<string>();
  readonly #profiles: Readonly<Record<BrowserPartition, Profile>>;
  readonly #stopListening: () => void;
  /** Aborts when the broker is closed. */
  readonly #closing = new AbortController();
  readonly #allowances = new ActionAllowances();
  /** The snapshots that still run. What one finds isn't remembered when its session was ended meanwhile. */
  readonly #runningSnapshots = new Set<{ readonly sessionId: string; isSessionEnded: boolean }>();
  /** Counts the looks at a page, in the order they began. A result of `navigate()` is a look too. */
  #lookCount = 0;
  /** Counts the steps of both profiles, so no number is used twice. */
  #stepCount = 0;

  constructor({
    shell,
    sites,
    secrets,
    secretsTimeoutMs = DEFAULT_SECRETS_TIMEOUT_MS,
    passwords,
    passwordsTimeoutMs = DEFAULT_PASSWORDS_TIMEOUT_MS,
    shellStepTimeoutMs = DEFAULT_SHELL_STEP_TIMEOUT_MS,
    loginCookies = {},
    startsWithEmptyWindow = false,
  }: BrowserBrokerOptions) {
    checkTimeout("secretsTimeoutMs", secretsTimeoutMs);
    checkTimeout("passwordsTimeoutMs", passwordsTimeoutMs);
    checkTimeout("shellStepTimeoutMs", shellStepTimeoutMs);
    // A text such as "false" from the environment would count as true, and show what a person typed.
    if (typeof startsWithEmptyWindow !== "boolean") {
      throw new BrowserBoundaryError("invalid_option", "startsWithEmptyWindow must be true or false");
    }
    this.#secretsTimeoutMs = secretsTimeoutMs;
    this.#passwords = passwords;
    this.#passwordsTimeoutMs = passwordsTimeoutMs;
    this.#shellStepTimeoutMs = shellStepTimeoutMs;
    const views: PageViewsOptions = { startsWithEmptyWindow };
    this.#profiles = { public: newProfile(views), auth: newProfile(views) };
    this.#shell = shell;
    this.#sites = parseSites(sites);
    this.#secrets = secrets;
    this.#loginCookies = parseLoginCookies(loginCookies);
    this.#stopListening = shell.onVerifiedOriginChanged((report) => this.#noteReport(report));
  }

  // Each method is a property, so an app can pass one on without its broker.

  readonly navigate = async ({ partition, url, signal }: NavigateTarget): Promise<AgentNavigateResult | WithheldPage> =>
    this.#run({ signal, partition, outcome: () => NOBODY_KNOWS_WHETHER_LOADED }, async (stop) => {
      const profile = this.#profileOf(partition);
      const address = this.#requireListed(url, partition);
      const showingBefore = profile.showing;
      const look = this.#beginLook();
      const load = async () =>
        readNavigateResult(await this.#shell.navigate({ partition, url: address.href, signal: stop }));
      const result = await profile.views.whileOpening(
        stop,
        () => this.#callShell(stop, load),
        ({ finalUrl }) => finalUrl,
      );
      // A report that came during the load is newer than the result, because a page can move on by itself.
      if (profile.showing === showingBefore) this.#show(partition, result.finalUrl);
      const shown = profile.showing;
      const { blocked } = judgeAddress(result.finalUrl, partition, this.#sites);
      if (blocked === undefined && result.status === 403 && result.obstacles.length === 0) {
        const message = "The page answered with status 403, which refuses access. Opening it again won't help.";
        throw new BrowserBoundaryError("page_refused", message);
      }
      // Without the secrets, nothing that the page chose may reach the agent, not even the name of its host.
      const secrets = await this.#readSecrets(stop).catch(() => undefined);
      this.#requireReadable(blocked, partition, secrets);
      if (secrets === undefined) return { isWithheld: true };
      const cleaned = redactNavigateResult(result, this.#withPasswords(secrets));
      const isStillShown = profile.showing === shown && shown?.url === result.finalUrl;
      if (!isStillShown) return cleaned;
      return withStepNumbers(cleaned, this.#settleSteps(profile, look, result.obstacles));
    });

  readonly setDrawerState = async ({ visible, url, showLocationBar, signal }: DrawerState): Promise<void> =>
    this.#run(
      { signal, partition: "auth", outcome: () => (url === undefined ? undefined : NOBODY_KNOWS_WHETHER_LOADED) },
      async (stop) => {
        const address = url === undefined ? undefined : this.#requireListed(url, "auth");
        const { auth } = this.#profiles;
        const showingBefore = auth.showing;
        const state: DrawerState = {
          visible,
          ...(address === undefined ? {} : { url: address.href }),
          ...(showLocationBar === undefined ? {} : { showLocationBar }),
          signal: stop,
        };
        const change = () => this.#callShell(stop, () => this.#shell.setDrawerState(state));
        await (address === undefined ? change() : auth.views.whileOpening(stop, change));
        // A shell that breaks the contract reports the new page late or never. Its obstacles are its own all the same,
        // and what any look so far saw can be the old page.
        const isUnreported = address !== undefined && auth.showing === showingBefore;
        if (isUnreported) this.#forgetSteps(auth);
      },
    );

  // The agent gets a snapshot only if the profile may show every address it showed from before the read until after it.
  readonly snapshotAccessibility = async ({
    sessionId,
    partition,
    maxNodes,
    signal,
  }: AgentSnapshotOptions): Promise<AgentPageSnapshot> => {
    requireSessionOfAction({ sessionId });
    const running = { sessionId, isSessionEnded: false };
    this.#runningSnapshots.add(running);
    return this.#run({ signal, partition }, async (stop) => {
      const profile = this.#profileOf(partition);
      this.#requireNotLeft(profile.views.current);
      const secrets = await this.#readSecrets(stop);
      this.#requireReadable(profile.showing?.blocked, partition, secrets);
      const request = { partition, ...(maxNodes === undefined ? {} : { maxNodes }) };
      const { snapshot, view, blocked, found, hasMoved } = await this.#look(request, stop);
      this.#requireReadable(blocked, partition, secrets);
      this.#requireNotLeft(view);
      const readable = view === "withoutFields" ? withoutFieldContents(snapshot) : snapshot;
      const shown = redactSnapshot(readable, this.#withPasswords(secrets));
      const isWanted = !stop.aborted && !running.isSessionEnded;
      // After a move, nobody knows which page the elements belong to.
      if (isWanted && hasMoved) profile.readElements.noteLost(sessionId, snapshot.nodes);
      if (isWanted && !hasMoved) profile.readElements.remember(sessionId, snapshot.nodes, shown.nodes);
      const isPartlyRemembered = snapshot.nodes.length > MAX_READ_ELEMENTS;
      return { ...withStepNumbers(shown, found), ...(isPartlyRemembered ? { isPartlyRemembered } : {}) };
    }).finally(() => this.#runningSnapshots.delete(running));
  };

  readonly fillPassword = async ({ partition, targetRef, handle, signal }: PasswordFill): Promise<void> => {
    let isTyping = false;
    return this.#run(
      { signal, partition: "auth", outcome: () => (isTyping ? NOBODY_KNOWS_WHETHER_TYPED : undefined) },
      async (stop) => {
        // The type allows only `auth`, but a model's own words can reach this call.
        if (partition !== "auth") {
          const message = "A password goes only into the auth profile, so nothing was typed.";
          throw new BrowserBoundaryError("auth_partition_required", message);
        }
        this.#requireNotLeft(this.#profiles.auth.views.current);
        await this.#inTurn(this.#profiles.auth, stop, async () => {
          const storeLimit = new SharedTimeLimit(this.#passwordsTimeoutMs);
          const site = await storeLimit.run(stop, (storeSignal) => this.#siteOfPassword(handle, storeSignal));
          await this.#requireFormInTime(targetRef, site, stop);
          const password = await storeLimit.run(stop, (storeSignal) =>
            this.#readAndRememberPassword(handle, site, storeSignal),
          );
          // The store can take long, so the page can be another one by now. Nothing may wait from here until the shell
          // types.
          const sitesAround = await this.#requireFormInTime(targetRef, site, stop);
          isTyping = true;
          await this.#type({ partition, targetRef, site, sitesAround, text: password }, stop);
        });
      },
    );
  };

  readonly click = async (action: ClickAction): Promise<ClickResult> => {
    requireSessionOfAction(action);
    const { sessionId, partition, targetRef, signal } = action;
    const { hasNewPage, done } = await this.#useElement({
      sessionId,
      partition,
      targetRef,
      signal,
      comparesState: true,
      refuseAt: PERSON_STEPS,
      permit: (element, sites) => {
        this.#requireAllListed(sites, partition);
        const step = { action: "click", targetRef } as const;
        return partition === "public"
          ? WITHOUT_QUESTION
          : this.#allowances.tryStart({ sessionId, sites, step, element: namedElementOf(element) });
      },
      act: (target, { state }) =>
        this.#shell.clickElement(state === undefined ? target : { ...target, expectedValue: state }),
      readAnswer: readClickAnswer,
    });
    return { hasNewPage, ...effectsOf(done) };
  };

  readonly typeText = async (action: TextAction): Promise<TextResult> => {
    requireSessionOfAction(action);
    requireText(action);
    const { sessionId, partition, targetRef, text, pressEnter = false, signal } = action;
    const { hasNewPage, done } = await this.#useElement({
      sessionId,
      partition,
      targetRef,
      signal,
      comparesState: false,
      refuseAt: PERSON_STEPS,
      permit: (element, sites) => {
        this.#requireAllListed(sites, partition);
        if (element.isPassword === true) throw passwordFieldRefused();
        const step = { action: "typeText", targetRef, text, pressEnter } as const;
        return partition === "public"
          ? WITHOUT_QUESTION
          : this.#allowances.tryStart({ sessionId, sites, step, element: namedElementOf(element) });
      },
      act: (target) => this.#shell.enterText({ ...target, text, pressEnter }),
      readAnswer: readTextAnswer,
    });
    const { holdsText, enterRefused } = done;
    return { hasNewPage, holdsText, ...effectsOf(done), ...(enterRefused === undefined ? {} : { enterRefused }) };
  };

  readonly scroll = async (action: ScrollAction): Promise<ScrollResult> => {
    requireSessionOfAction(action);
    const { sessionId, partition, signal } = action;
    const where = readScroll(action);
    const act = (scroll: PageScroll) => this.#shell.scrollPage(scroll);
    if ("direction" in where) {
      return this.#act(partition, signal, async (stop, begin) => {
        const [site = "null"] = sitesOf(await this.#lookBeforeAction(partition, stop, 0));
        begin();
        const { direction } = where;
        const done = await this.#shellAction(
          stop,
          (actionSignal) => act({ partition, site, direction, signal: actionSignal }),
          readScrollAnswer,
        );
        if (!done.isDone) throw errorOfRefusal(done.reason, partition);
        return { hasMoved: done.hasMoved };
      });
    }
    const { done } = await this.#useElement<ScrollDone>({
      sessionId,
      partition,
      targetRef: where.targetRef,
      signal,
      comparesState: false,
      refuseAt: [],
      permit: (_element, sites) => {
        requireScrollable(sites, partition);
        return WITHOUT_QUESTION;
      },
      act,
      readAnswer: readScrollAnswer,
    });
    return { hasMoved: done.hasMoved };
  };

  readonly allowActions = ({ sessionId, sites, only }: ActionApproval): void => {
    this.#closing.signal.throwIfAborted();
    requireSessionOfApproval(sessionId);
    requireSites(sites);
    if (only === undefined) {
      this.#allowances.allowSites(sessionId, sites);
      return;
    }
    requireExactAction(only);
    const read = this.#profiles.auth.readElements.require(sessionId, only.targetRef);
    this.#allowances.allowStep({ sessionId, sites, only, read });
  };

  readonly withdrawActions = ({ sessionId, sites }: ActionWithdrawal): void => {
    requireSessionOfApproval(sessionId);
    if (sites !== undefined) requireSites(sites);
    this.#allowances.withdraw(sessionId, sites);
    if (sites !== undefined) return;
    for (const { readElements } of Object.values(this.#profiles)) readElements.forgetSession(sessionId);
    for (const running of this.#runningSnapshots) if (running.sessionId === sessionId) running.isSessionEnded = true;
  };

  readonly readSessionReadySignal = async (host: string, { signal }: CallOptions = {}): Promise<SessionReadySignal> =>
    this.#run({ signal, partition: "auth" }, async (stop) => {
      const site = parseHostPattern(host);
      if (site === undefined || site.withSubdomains) throw refused("This is not the name of one host.");
      const { port } = this.#requireListed(`https://${host}/`, "auth");
      const secrets = await this.#readSecrets(stop);
      const canonicalHost = port === "" ? site.host : `${site.host}:${port}`;
      const answer: unknown = await this.#callShell(stop, () =>
        this.#shell.readSessionReadySignal(canonicalHost, { signal: stop }),
      );
      try {
        const { cookieNames } = readLoginSignal(answer);
        // A site chooses the names of its cookies, so one can repeat a password or another secret that it was given.
        const known = this.#withPasswords(secrets);
        return { cookieNames: cookieNames.map((name) => scrubString(name, known)) };
      } catch (cause) {
        const message = "The browser's answer is not a plain list of cookie names, so it is held back.";
        throw new BrowserBoundaryError("invalid_login_signal", message, { cause });
      }
    });

  readonly openExternal = async (url: string, { signal }: CallOptions = {}): Promise<void> =>
    this.#run({ signal, outcome: () => NOBODY_KNOWS_WHETHER_OPENED_OUTSIDE }, async (stop) => {
      const address = this.#requireAllowedOutside(url);
      await this.#callShell(stop, () => this.#shell.openExternal(address.href, { signal: stop }));
    });

  readonly openStep = async (stepNumber: number, { signal }: CallOptions = {}): Promise<void> => {
    let isOpening = false;
    return this.#run(
      {
        signal,
        partition: this.#partitionOfStep(stepNumber),
        outcome: () => (isOpening ? NOBODY_KNOWS_WHETHER_OPENED_OUTSIDE : undefined),
      },
      async (stop) => {
        const { partition, url } = this.#stepOf(stepNumber);
        this.#requireNotLeft(this.#profiles[partition].views.current);
        // The secrets come first, because a store can take long and the look must be as fresh as possible.
        const secrets = await this.#readSecrets(stop);
        // The shell can put the address into its own error.
        const secretsInAddress = scrubString(url, secrets) === url ? [] : secrets;
        const { view } = await this.#look({ partition, maxNodes: 0 }, stop, secretsInAddress);
        this.#requireNotLeft(view);
        // The look settled whether the page still asks for the step. Nothing may wait from here until the shell opens
        // it.
        this.#stepOf(stepNumber);
        isOpening = true;
        const open = () => this.#shell.openExternal(new URL(url).href, { signal: stop });
        await this.#callShell(stop, open, secretsInAddress);
      },
    );
  };

  readonly handOver = async ({ partition, obstacle: wanted, handoffId, signal }: HandoffTarget): Promise<Handover> => {
    let handoff: Handoff | undefined;
    try {
      // `#lock()` ends every call that names its profile, and this one must survive its own lock. So it names none, and
      // `#requireFreeForHandoff()` checks instead.
      return await this.#run({ signal }, async (stop) => {
        const profile = this.#profileOf(partition);
        this.#requireFreeForHandoff(partition, handoffId);
        const secrets = await this.#readSecrets(stop);
        this.#requireReadable(profile.showing?.blocked, partition, secrets);
        const shown = profile.showing;
        const { snapshot, blocked, found } = await this.#lookInTime(partition, stop);
        this.#requireReadable(blocked, partition, secrets);
        this.#requireStillShown(profile, shown);
        const chosen = chooseObstacle(found, partition, wanted);
        const { details, obstacle } = describeHandoff(snapshot, chosen, partition, this.#withPasswords(secrets));
        const hadLoginCookie = isSignIn(obstacle.kind)
          ? await this.#hasLoginCookie(details.site, stop).catch(() => undefined)
          : undefined;
        stop.throwIfAborted();
        this.#requireStillShown(profile, shown);
        // Another call can have handed the profile over by now. Nothing may wait from here until the profile is locked.
        this.#requireFreeForHandoff(partition, handoffId);
        const handover: Handover = { details, ...(hadLoginCookie === undefined ? {} : { hadLoginCookie }) };
        handoff = { ...handover, handoffId, obstacle };
        this.#lock(profile, handoff);
        await this.#showHandoff(details, obstacle, stop, secrets);
        return handover;
      });
    } catch (error) {
      if (handoff !== undefined) this.#undoHandoff(handoff);
      throw error;
    }
  };

  readonly checkHandoff = async (
    { id }: { readonly id: string },
    { signal }: CallOptions = {},
  ): Promise<HandoffOutcome> =>
    this.#run({ signal }, async (stop) => {
      const handoff = this.#profileOfHandoff(id)?.handoff;
      if (handoff === undefined) return "unknown";
      try {
        return await this.#outcomeOf(handoff, stop);
      } catch {
        // Whatever failed, nobody can tell what the person did.
        return "unknown";
      }
    });

  readonly onHandoffEnd = async ({ handoffId, ending }: EndedHandoff): Promise<void> => {
    const profile = this.#profileOfHandoff(handoffId);
    if (profile?.handoff === undefined) return;
    const { details } = profile.handoff;
    this.#unlock(profile, ending);
    await this.#hideHandoff(details);
  };

  readonly releaseHandoff = async (handoffId: string): Promise<void> =>
    this.onHandoffEnd({ handoffId, ending: "cancelled" });

  readonly restoreHandoffs = async (waiting: readonly WaitingHandoff[], { signal }: CallOptions = {}): Promise<void> =>
    this.#run({ signal }, async (stop) => {
      const handoffs = readWaitingHandoffs(waiting);
      this.#requireDistinct(handoffs);
      // Nothing may wait from the call until every profile is locked.
      for (const handoff of handoffs) this.#lock(this.#profiles[handoff.details.partition], handoff);
      await Promise.all(handoffs.map((handoff) => this.#showRestored(handoff, stop)));
    });

  readonly close = (): void => {
    if (this.#closing.signal.aborted) return;
    this.#stopListening();
    this.#closing.abort(new BrowserBoundaryError("broker_closed", CLOSED));
  };

  /**
   * Runs one call. It rejects as soon as the call's signal aborts, the broker closes or a person takes over the profile
   * that the call uses, even when the shell goes on. Whatever comes later never reaches the agent. `work` passes `stop`
   * to the shell.
   */
  async #run<T>(
    { signal, partition, outcome = () => undefined }: RunOptions,
    work: (stop: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const closing = this.#closing.signal;
    closing.throwIfAborted();
    signal?.throwIfAborted();
    if (partition !== undefined) this.#requireUnlocked(partition);
    const takeover = partition === undefined ? undefined : this.#profileOf(partition).takeover.signal;
    const stop = AbortSignal.any([closing, signal, takeover].filter((source) => source !== undefined));
    const reasonToEnd = () => {
      if (closing.aborted) return endedEarly("broker_closed", CLOSED, outcome());
      if (partition !== undefined && takeover?.aborted === true) return handedOver(partition, outcome());
      return stop.reason;
    };
    return new Promise<T>((resolve, reject) => {
      const end = () => reject(reasonToEnd());
      stop.addEventListener("abort", end, { once: true });
      work(stop)
        .then(resolve, reject)
        .finally(() => stop.removeEventListener("abort", end));
    });
  }

  /**
   * Calls the shell. When it fails, the agent reads a fixed sentence and the app finds the error in `cause`. That error
   * can repeat a password that was typed, or one of `secrets`, and is cleaned when there is any.
   */
  async #callShell<T>(stop: AbortSignal, call: () => Promise<T>, secrets: readonly string[] = []): Promise<T> {
    stop.throwIfAborted();
    try {
      return await call();
    } catch (error) {
      const message =
        "The browser failed, and it may have done part of what was asked. Read the page before you go on.";
      throw new BrowserBoundaryError("shell_failed", message, { cause: this.#causeFor(error, secrets) });
    }
  }

  /** The error to give the app as a cause. Once there is anything to keep from the agent, it is a cleaned copy. */
  #causeFor(error: unknown, secrets: readonly string[] = []): unknown {
    const known = this.#withPasswords(secrets);
    return known.length === 0 ? error : cleanedError(error, known);
  }

  /** Everything to keep from the agent now. A fill can have added a password since the app gave its secrets. */
  #withPasswords(secrets: readonly string[]): readonly string[] {
    return [...secrets, ...this.#knownPasswords];
  }

  /**
   * Runs a fill or an action in a profile once every earlier one there has ended or was stopped. One that is stopped
   * while it waits still waits here, so that no later one overtakes the one that runs. Its caller doesn't, because
   * `#run()` has rejected.
   */
  async #inTurn<T>(profile: Profile, stop: AbortSignal, turn: () => Promise<T>): Promise<T> {
    const { earlierTurns } = profile;
    const ended = Promise.withResolvers<void>();
    const end = () => ended.resolve();
    profile.earlierTurns = earlierTurns.then(() => ended.promise);
    stop.addEventListener("abort", end, { once: true });
    try {
      await earlierTurns;
      return await turn();
    } finally {
      stop.removeEventListener("abort", end);
      end();
    }
  }

  /** Asks the store about a handle, and throws `secret_not_found` when it knows none. */
  async #askStore<T>(
    handle: string,
    storeSignal: AbortSignal,
    ask: (store: SecretStore, signal: AbortSignal) => Promise<T | undefined>,
    read: (answer: unknown) => T | undefined,
  ): Promise<T> {
    const store = this.#passwords;
    // A model's own words can reach this call, so the handle can be anything.
    if (store === undefined || typeof handle !== "string") throw passwordNotFound();
    let answer: T | undefined;
    try {
      answer = read(await answerUntilAborted((signal) => ask(store, signal), storeSignal));
    } catch (cause) {
      throw storeFailed(this.#causeFor(cause));
    }
    if (answer === undefined) throw passwordNotFound();
    return answer;
  }

  /**
   * Runs one step of a fill, an action or a handoff until `shellStepTimeoutMs` have passed. Then the agent reads
   * `outcome`.
   */
  async #shellStep<T>(stop: AbortSignal, step: Work<T>, outcome?: string): Promise<T> {
    try {
      return await withTimeLimit(this.#shellStepTimeoutMs, stop, (signal) => answerUntilAborted(step, signal));
    } catch (error) {
      if (isBrowserBoundaryError(error)) throw error;
      const message = ["The browser gave no answer in time.", outcome, "Read the page before you go on."]
        .filter((sentence) => sentence !== undefined)
        .join(" ");
      throw new BrowserBoundaryError("shell_failed", message, { cause: error });
    }
  }

  #type(fill: Omit<BlindTextFill, "signal">, stop: AbortSignal): Promise<void> {
    const type = (signal: AbortSignal) =>
      this.#callShell(signal, () => this.#shell.blindInsertText({ ...fill, signal }));
    return this.#shellStep(stop, type, NOBODY_KNOWS_WHETHER_TYPED);
  }

  #requireFormInTime(targetRef: string, site: string, stop: AbortSignal): Promise<readonly string[]> {
    return this.#shellStep(stop, (signal) => this.#requireFormOf(targetRef, site, signal), "Nothing was typed.");
  }

  #siteOfPassword(handle: string, storeSignal: AbortSignal): Promise<string> {
    return this.#askStore(handle, storeSignal, (store, signal) => store.siteOf(handle, { signal }), readSite);
  }

  /** The password behind a handle, if it still belongs to `site`. The broker removes it from every later answer. */
  async #readAndRememberPassword(handle: string, site: string, storeSignal: AbortSignal): Promise<string> {
    const ask = (store: SecretStore, signal: AbortSignal) => store.readPassword(handle, { signal });
    const stored = await this.#askStore(handle, storeSignal, ask, readStoredPassword);
    this.#knownPasswords.add(stored.password);
    if (stored.site !== site) throw otherSite();
    return stored.password;
  }

  /**
   * Looks at the page, and throws unless the password field is there, its form belongs to `site`, and the `auth` list
   * names every site around the form. Returns those sites, outermost first: the page's own and those of the frames.
   */
  async #requireFormOf(targetRef: string, site: string, stop: AbortSignal): Promise<readonly string[]> {
    this.#requireReadable(this.#profiles.auth.showing?.blocked, "auth", undefined);
    const { snapshot, view, blocked } = await this.#look({ partition: "auth" }, stop);
    this.#requireReadable(blocked, "auth", undefined);
    this.#requireNotLeft(view);
    const [field, ...others] = snapshot.nodes.filter(({ ref }) => ref === targetRef);
    if (field?.isPassword !== true || others.length > 0) {
      const message = "The page has no password field with this ref now, so nothing was typed. Take a new snapshot.";
      throw new BrowserBoundaryError("password_field_not_found", message);
    }
    const pageOrigin = new URL(snapshot.url).origin;
    // The two come from the shell by different ways, and differ only while the page moves.
    const { showing } = this.#profiles.auth;
    if (showing !== undefined && parseAddress(showing.url)?.origin !== pageOrigin) throw otherSite();
    const sites = [snapshot.isWithoutSite === true ? "null" : pageOrigin, ...(field.frames ?? [])];
    const sitesAround = sites.slice(0, -1);
    if (sites.at(-1) !== site) throw otherSite();
    const areAllListed = sitesAround.every((around) => judgeAddress(around, "auth", this.#sites).blocked === undefined);
    if (!areAllListed) {
      throw refused("This form is in a frame, and a site around it is not on the list for the auth profile.");
    }
    return sitesAround;
  }

  /** Runs an action in its turn. Once it has called `begin`, a call that ends early says that nobody knows. */
  #act<T>(
    partition: BrowserPartition,
    signal: AbortSignal | undefined,
    turn: (stop: AbortSignal, begin: () => void) => Promise<T>,
  ): Promise<T> {
    let isActing = false;
    const begin = () => {
      isActing = true;
    };
    const outcome = () => (isActing ? NOBODY_KNOWS_WHETHER_ACTED : undefined);
    return this.#run({ signal, partition, outcome }, async (stop) => {
      const profile = this.#profileOf(partition);
      this.#requireNotLeft(profile.views.current);
      return this.#inTurn(profile, stop, () => turn(stop, begin));
    });
  }

  /**
   * Does one thing with an element, after every check. It returns the shell's answer, and whether another page came
   * meanwhile.
   */
  #useElement<Done extends { readonly isDone: true }>({
    sessionId,
    partition,
    targetRef,
    signal,
    comparesState,
    refuseAt,
    permit,
    act,
    readAnswer,
  }: ElementUse<Done>): Promise<{ readonly hasNewPage: boolean; readonly done: Done }> {
    // Read at once, because the session can read the page again while this action waits.
    const profile = this.#profileOf(partition);
    const asked = profile.readElements.get(sessionId, targetRef);
    const { pageCount } = profile;
    return this.#act(partition, signal, async (stop, begin) => {
      const snapshot = await this.#lookBeforeAction(partition, stop);
      const obstacle = snapshot.obstacles.find(({ kind }) => refuseAt.includes(kind));
      if (obstacle !== undefined) throw personRequired(partition, obstacle.kind);
      const current = profile.readElements.require(sessionId, targetRef, snapshot.nodes);
      // A careless shell can give an element of a new page the ref that the agent read on the page before.
      if (profile.pageCount !== pageCount) throw elementNotFound();
      const { element, shown } = findWantedElement(snapshot, { targetRef, asked, current, comparesState });
      const { role, name } = element;
      const sites = sitesOf(snapshot, element);
      // Nothing may wait from here until the shell acts.
      const started = permit(element, sites);
      if ("question" in started) throw await this.#askPerson(started, shown, stop);
      let mayHaveHappened = true;
      begin();
      const target = {
        partition,
        targetRef,
        expected: { role, name },
        site: sites.at(-1) ?? "null",
        sitesAround: sites.slice(0, -1),
        refuseAt,
      };
      try {
        const done = await this.#shellAction(
          stop,
          (actionSignal) => act({ ...target, signal: actionSignal }, namedElementOf(element)),
          readAnswer,
        );
        mayHaveHappened = done.isDone;
        if (!done.isDone) throw errorOfRefusal(done.reason, partition);
        return { hasNewPage: profile.pageCount !== pageCount, done };
      } finally {
        started.end(mayHaveHappened);
      }
    });
  }

  /** Looks at the page for an action, and throws unless the agent may use it. */
  async #lookBeforeAction(partition: BrowserPartition, stop: AbortSignal, maxNodes?: number): Promise<PageSnapshot> {
    const profile = this.#profiles[partition];
    this.#requireReadable(profile.showing?.blocked, partition, undefined);
    const request = { partition, ...(maxNodes === undefined ? {} : { maxNodes }) };
    const look = (signal: AbortSignal) => this.#look(request, signal).catch(rethrowAsNothingDone);
    const { snapshot, view, blocked } = await this.#shellStep(stop, look, "Nothing was done.");
    this.#requireReadable(blocked, partition, undefined);
    this.#requireNotLeft(view);
    if (snapshot.isWithoutSite === true) throw refused("This page has no site of its own, so you can't act on it.");
    return snapshot;
  }

  /** Lets the shell act, and reads its answer. An answer that can't be read leaves open what happened. */
  #shellAction<Answer>(
    stop: AbortSignal,
    act: Work<unknown>,
    readAnswer: (answer: unknown) => Answer,
  ): Promise<Answer> {
    const actAndRead = (signal: AbortSignal) => this.#callShell(signal, async () => readAnswer(await act(signal)));
    return this.#shellStep(stop, actAndRead, NOBODY_KNOWS_WHETHER_ACTED);
  }

  /** Throws `egress_host_blocked` unless the profile's list names every one of these sites. */
  #requireAllListed(sites: readonly string[], partition: BrowserPartition): void {
    if (sites.every((site) => judgeAddress(site, partition, this.#sites).blocked === undefined)) return;
    throw refused(
      `This element is in a frame, and a site of it is not on the list for the ${partition} profile. Nothing was done.`,
    );
  }

  /**
   * The error with the question to a person. It shows the element as the agent read it, also without every secret that
   * became known since.
   */
  async #askPerson(
    { question, sitesWithoutYes }: UnallowedStep,
    { role, name, state }: NamedElement,
    stop: AbortSignal,
  ): Promise<BrowserBoundaryError> {
    const secrets = await this.#readSecrets(stop).catch(({ cause }: BrowserBoundaryError) => {
      const message =
        "The app's secrets can't be read, so a person can't be asked about this action. Nothing was done.";
      throw notCleaned(message, cause);
    });
    const clean = (text: string) => scrubString(text, this.#withPasswords(secrets));
    const shown: ShownElement = {
      role: clean(role),
      name: clean(name),
      ...(state === undefined ? {} : { state: clean(state) }),
    };
    question.shown = shown;
    return approvalRequired(sitesWithoutYes, shown);
  }

  #profileOf(partition: BrowserPartition): Profile {
    // The type allows two names, but a model's own words can reach this call.
    if (partition !== "public" && partition !== "auth") throw refused("The profile must be public or auth.");
    return this.#profiles[partition];
  }

  /** Throws `profile_handed_over` while a person works in the profile. */
  #requireUnlocked(partition: BrowserPartition): void {
    if (this.#profileOf(partition).handoff !== undefined) throw handedOver(partition);
  }

  /** Throws while a person works in the profile, and for an id that is missing or already waits. */
  #requireFreeForHandoff(partition: BrowserPartition, handoffId: unknown): void {
    this.#requireUnlocked(partition);
    if (typeof handoffId !== "string" || handoffId === "") throw invalidHandoff("a handoff needs an id of its own");
    if (this.#profileOfHandoff(handoffId) !== undefined) throw invalidHandoff("a handoff with this id waits already");
  }

  /** Throws `handoff_cancelled` for a page that a person left unfinished. */
  #requireNotLeft(view: AgentView): void {
    if (view !== "none") return;
    const message =
      "A person took this page over and stopped before they were done, so you can't read it or act on it. You can " +
      "open another page, open this one again, or hand it over again. If opening it again doesn't help, open another " +
      "page first, and then this one.";
    throw new BrowserBoundaryError("handoff_cancelled", message);
  }

  /** Locks the agent out of a profile, and ends every call that uses it. */
  #lock(profile: Profile, handoff: Handoff): void {
    profile.handoff = handoff;
    profile.views.beginHandoff();
    // The person can change what the elements stand for, so the agent must look again afterwards.
    profile.readElements.clear();
    const { takeover } = profile;
    profile.takeover = new AbortController();
    takeover.abort();
  }

  /** Lets the agent use a profile again, as far as its handoff's ending allows. Every ending comes through here. */
  #unlock(profile: Profile, ending: EndedHandoff["ending"]): void {
    profile.handoff = undefined;
    profile.views.endHandoff(ending);
  }

  /** Takes back a handoff that `handOver()` could not finish, unless it has ended or been replaced by now. */
  #undoHandoff(handoff: Handoff): void {
    const profile = this.#profiles[handoff.details.partition];
    if (profile.handoff !== handoff) return;
    // The window can show the handoff all the same, so the person may have typed something by now. Nobody waits for the
    // shell here, because it may be the one that hangs.
    this.#unlock(profile, "not_asked");
    this.#hideHandoff(handoff.details).catch(() => undefined);
  }

  /** The profile that is locked for a handoff, while it waits. */
  #profileOfHandoff(handoffId: string): Profile | undefined {
    return Object.values(this.#profiles).find(
      ({ handoff }) => handoff !== undefined && handoff.handoffId === handoffId,
    );
  }

  /** Throws `invalid_handoff` unless each handoff has its own id and profile. One that waits may come again. */
  #requireDistinct(handoffs: readonly Handoff[]): void {
    const waiting = Object.values(this.#profiles).flatMap(({ handoff }) => handoff ?? []);
    const isSame = (one: Handoff, other: Handoff) =>
      one.handoffId === other.handoffId && one.details.partition === other.details.partition;
    const waitingAfter = [...waiting.filter((old) => !handoffs.some((handoff) => isSame(old, handoff))), ...handoffs];
    const hasDistinct = (values: readonly string[]) => new Set(values).size === values.length;
    if (
      hasDistinct(waitingAfter.map(({ handoffId }) => handoffId)) &&
      hasDistinct(waitingAfter.map(({ details }) => details.partition))
    )
      return;
    throw invalidHandoff("each waiting handoff needs an id and a profile of its own");
  }

  /** Throws `handoff_not_possible` once the profile shows another page than `shown`. */
  #requireStillShown(profile: Profile, shown: ShownAddress | undefined): void {
    if (profile.showing === shown) return;
    const message = "The page changed before it was handed over. Take a snapshot to see whether it still asks.";
    throw new BrowserBoundaryError("handoff_not_possible", message);
  }

  /** Tells the person in the window that it is their turn. */
  async #showHandoff(
    { partition, site }: HandoffDetails,
    obstacle: Obstacle,
    stop: AbortSignal,
    secrets: readonly string[],
  ): Promise<void> {
    await this.#setWindowState({ partition, site, obstacle }, stop, secrets);
  }

  /** Tells the person in the window that their turn is over. Only the time limit stops this, not even `close()`. */
  async #hideHandoff({ partition, site }: HandoffDetails): Promise<void> {
    const { signal: neverStops } = new AbortController();
    try {
      await this.#setWindowState({ partition, site }, neverStops);
    } catch (error) {
      if (!isBrowserBoundaryError(error)) throw error;
      // The shell can repeat the address that it showed.
      const secrets = await this.#readSecrets(neverStops).catch(() => undefined);
      if (secrets === undefined) throw withoutCause(error);
      throw new BrowserBoundaryError(error.code, error.message, { cause: this.#causeFor(error.cause, secrets) });
    }
  }

  async #setWindowState(state: WindowState, stop: AbortSignal, secrets?: readonly string[]): Promise<void> {
    this.#profiles[state.partition].windowState = state;
    await this.#shellStep(stop, (signal) => {
      const answer = this.#callShell(signal, () => this.#shell.setHandoffState({ ...state, signal }), secrets);
      const correct = () => this.#correctWindow(state);
      answer.then(correct, correct);
      return answer;
    });
  }

  /**
   * Gives the window its newest state once more, when it has only now answered for `older`. A window that is slow can
   * apply the two in the wrong order, or show a handoff that the broker has given up.
   */
  async #correctWindow(older: WindowState): Promise<void> {
    const profile = this.#profiles[older.partition];
    const { windowState } = profile;
    if (windowState === undefined || windowState === older) return;
    // Until the window has the newest state, it can ask a person to type although the agent uses the page.
    const hideTyped = () => {
      if (older.obstacle !== undefined && profile.handoff === undefined) profile.views.hideFields();
    };
    hideTyped();
    const { signal: neverStops } = new AbortController();
    await this.#setWindowState(windowState, neverStops).catch(() => undefined);
    hideTyped();
  }

  /** Looks at a page for its address and its obstacles. */
  #lookInTime(partition: BrowserPartition, stop: AbortSignal): Promise<Look> {
    return this.#shellStep(stop, (signal) => this.#look({ partition, maxNodes: 0 }, signal));
  }

  /** Shows a handoff again after a restart, unless it has ended by then. */
  async #showRestored(handoff: Handoff, stop: AbortSignal): Promise<void> {
    const { details, obstacle } = handoff;
    if (obstacle.externalUrl !== undefined) return this.#showHandoff(details, obstacle, stop, []);
    const secrets = await this.#readSecrets(stop).catch(() => undefined);
    const obstacleToShow = await this.#withAddressOfPage(handoff, stop);
    if (this.#profiles[details.partition].handoff !== handoff) return;
    try {
      await this.#showHandoff(details, obstacleToShow, stop, secrets ?? []);
    } catch (error) {
      if (secrets !== undefined || !isBrowserBoundaryError(error)) throw error;
      // The shell can repeat the address in its error.
      throw withoutCause(error);
    }
  }

  /**
   * The obstacle of a handoff, with the address that its page names now if the page asks for a step of the same kind.
   * That can be another step, because the details say only that they hold no address. With several steps of the kind, it
   * leaves the address out.
   */
  async #withAddressOfPage({ details, obstacle }: Handoff, stop: AbortSignal): Promise<Obstacle> {
    // The person can do without the address, so a page that can't be read only leaves it out.
    const page = await this.#pageNow(details.partition, stop).catch(() => undefined);
    const sameKind = page?.origin === details.site ? page.obstacles.filter(({ kind }) => kind === obstacle.kind) : [];
    const externalUrl = sameKind.length === 1 ? sameKind[0]?.externalUrl : undefined;
    if (externalUrl === undefined || !mayBeStep(externalUrl)) return obstacle;
    return { ...obstacle, externalUrl: new URL(externalUrl).href };
  }

  /**
   * The site that a profile shows now, and what its page asks for. Throws when the profile may not show the page, or it
   * moves meanwhile.
   */
  async #pageNow(
    partition: BrowserPartition,
    stop: AbortSignal,
  ): Promise<{ readonly origin: string; readonly obstacles: readonly Obstacle[] }> {
    const profile = this.#profiles[partition];
    const shown = profile.showing;
    this.#requireReadable(shown?.blocked, partition, undefined);
    const { snapshot, blocked } = await this.#lookInTime(partition, stop);
    this.#requireReadable(blocked, partition, undefined);
    if (profile.showing !== shown) throw new Error("the page moved while the broker looked at it");
    const origin = snapshot.isWithoutSite === true ? "null" : new URL(snapshot.url).origin;
    return { origin, obstacles: snapshot.obstacles };
  }

  /**
   * What came of a handoff that the person calls finished. Only its own obstacle counts, so another one that is still
   * there changes nothing, except that a human check can be a part of a sign-in.
   */
  async #outcomeOf({ details, obstacle, hadLoginCookie }: Handoff, stop: AbortSignal): Promise<HandoffOutcome> {
    if (obstacle.kind === "payment") return "unknown";
    const page = await this.#pageNow(details.partition, stop);
    const isOnSite = page.origin === details.site;
    if (obstacle.kind === "captcha") {
      if (!isOnSite) return "unknown";
      return page.obstacles.some(({ kind }) => kind === "captcha") ? "not_done" : "confirmed";
    }
    // Some sites set their cookie before the last step, so it proves nothing while a page still asks. What another site
    // asks for can also have nothing to do with this handoff.
    if (page.obstacles.some(isPartOfSignIn)) return isOnSite ? "not_done" : "unknown";
    const isThere = await this.#hasLoginCookie(details.site, stop);
    if (isThere === undefined) return "unknown";
    // On another site, the person can be signed in with a cookie that this site doesn't get.
    if (!isThere) return isOnSite ? "not_done" : "unknown";
    // Left out, nobody could tell before the handoff, so the cookie can be an old one.
    return hadLoginCookie === false ? "confirmed" : "unknown";
  }

  /**
   * Whether the cookie that means "signed in" is there, or `undefined` when the app named none for the site. It
   * compares the names as the shell gives them, because a cleaned one could match the wrong name.
   */
  async #hasLoginCookie(site: string, stop: AbortSignal): Promise<boolean | undefined> {
    const cookieName = loginCookieNameOf(site, this.#loginCookies);
    if (cookieName === undefined) return undefined;
    const { host } = new URL(site);
    const answer: unknown = await this.#shellStep(stop, (signal) =>
      this.#callShell(signal, () => this.#shell.readSessionReadySignal(host, { signal })),
    );
    return readLoginSignal(answer).cookieNames.includes(cookieName);
  }

  /** Reads an address that the agent asked for, and throws `egress_host_blocked` when the profile may not show it. */
  #requireListed(address: unknown, partition: BrowserPartition): URL {
    const verdict = judgeAddress(address, partition, this.#sites);
    if (verdict.blocked !== undefined) throw refused(explainRefusal(verdict.blocked, partition));
    return verdict.url;
  }

  /** Throws `egress_host_blocked` for a page that a profile showed and may not show. */
  #requireReadable(
    blocked: BlockedAddress | undefined,
    partition: BrowserPartition,
    secrets: readonly string[] | undefined,
  ): void {
    if (blocked === undefined) return;
    const known = secrets === undefined ? undefined : this.#withPasswords(secrets);
    throw refused(explainHiddenPage(blocked, partition, known));
  }

  #requireAllowedOutside(address: string): URL {
    const url = parseAddress(address);
    const isHttps = url?.protocol === "https:";
    if (url === undefined || !(isHttps || isOnOwnComputer(url))) {
      throw refused("Only https addresses, and http ones on this computer, open in the person's own browser.");
    }
    if (hasUserInfo(url)) {
      // The sentence repeats nothing of the address, because its user name can be a real one.
      throw refused(
        "An address with a user name or a password in it never opens in the person's own browser. Leave both out.",
      );
    }
    const isOnEitherList = isListed(url, this.#sites.public) || isListed(url, this.#sites.auth);
    if (!isOnEitherList) {
      throw refused(`${url.host} is on neither list of sites. Open a step of a page with openStep() and its number.`);
    }
    return url;
  }

  /**
   * The step with this number, if a page asks for it now. A model's own words can reach this call, so any value can.
   */
  #stepOf(stepNumber: unknown): { readonly partition: BrowserPartition; readonly url: string } {
    const partition = this.#partitionOfStep(stepNumber);
    const step =
      partition === undefined
        ? undefined
        : this.#profiles[partition].steps.find((shown) => shown.number === stepNumber);
    if (partition !== undefined && step !== undefined) return { partition, url: step.url };
    const wasGivenOut =
      Number.isInteger(stepNumber) && Number(stepNumber) >= 1 && Number(stepNumber) <= this.#stepCount;
    throw new BrowserBoundaryError(
      "step_gone",
      wasGivenOut
        ? "This step is no longer on the page. Take a snapshot to see what the page asks for now."
        : "No step has this number. Take a snapshot, and pass the stepNumber of one of its obstacles.",
    );
  }

  /** The profile whose page asks for the step with this number now. */
  #partitionOfStep(stepNumber: unknown): BrowserPartition | undefined {
    return (["public", "auth"] as const).find((partition) =>
      this.#profiles[partition].steps.some((step) => step.number === stepNumber),
    );
  }

  /** Reads the page that a profile shows, and settles its steps. */
  async #look(
    request: Omit<SnapshotOptions, "signal">,
    stop: AbortSignal,
    secrets: readonly string[] = [],
  ): Promise<Look> {
    const { partition } = request;
    const profile = this.#profiles[partition];
    const { showing: showingBefore, lastBlocked: lastBlockedBefore } = profile;
    const look = this.#beginLook();
    const read = () => this.#shell.snapshotAccessibility({ ...request, signal: stop });
    const { result: answer, strictest }: { result: unknown; strictest: AgentView } = await profile.views.during(() =>
      this.#callShell(stop, read, secrets),
    );
    const snapshot = this.#readSnapshot(answer);
    const { blocked } = judgeAddress(snapshot.url, partition, this.#sites);
    const hasMoved = profile.showing !== showingBefore;
    if (hasMoved || stop.aborted) {
      const blockedMeanwhile = profile.lastBlocked === lastBlockedBefore ? undefined : profile.lastBlocked?.blocked;
      const view = stricterOf(strictest, profile.views.viewAt(snapshot.url));
      return { snapshot, view, blocked: blockedMeanwhile ?? blocked, found: [], hasMoved };
    }
    profile.views.learnAddress(snapshot.url);
    const view = stricterOf(strictest, profile.views.viewAt(snapshot.url));
    // The shell never reported a page that is blocked here, so the steps of the page before it counted until now.
    const obstacles = blocked === undefined ? snapshot.obstacles : [];
    return { snapshot, view, blocked, found: this.#settleSteps(profile, look, obstacles), hasMoved };
  }

  #beginLook(): number {
    this.#lookCount += 1;
    return this.#lookCount;
  }

  /**
   * Takes the steps that a look found on the shown page, unless a newer look has settled them. It returns the obstacles
   * in their order, each with the number of its step, or without one when it names nothing that may open. A step that is
   * still there keeps its number, and two obstacles with the same address share one. An older look gets a number too when
   * the newer one found the same address.
   */
  #settleSteps(profile: Profile, look: number, obstacles: readonly Obstacle[]): readonly NumberedObstacle[] {
    if (look >= profile.newestLook) {
      profile.newestLook = look;
      const urls = new Set(obstacles.map(({ externalUrl }) => externalUrl).filter((url) => url !== undefined));
      profile.steps = [...urls].filter(mayBeStep).map((url) => this.#shownOrNewStep(url, profile.steps));
    }
    const { steps } = profile;
    return obstacles.map((obstacle) => {
      const step = steps.find(({ url }) => url === obstacle.externalUrl);
      return { obstacle, stepNumber: step?.number };
    });
  }

  /** Ends the steps of the shown page. A look that has begun by now brings none back. */
  #forgetSteps(profile: Profile): void {
    this.#settleSteps(profile, this.#beginLook(), []);
  }

  #shownOrNewStep(url: string, shown: readonly Step[]): Step {
    const known = shown.find((step) => step.url === url);
    if (known !== undefined) return known;
    this.#stepCount += 1;
    return { number: this.#stepCount, url };
  }

  #show(partition: BrowserPartition, url: unknown): void {
    const profile = this.#profiles[partition];
    const { blocked } = judgeAddress(url, partition, this.#sites);
    profile.showing = { url, blocked };
    if (blocked !== undefined) profile.lastBlocked = profile.showing;
    // A new address ends the steps, whichever look found them.
    profile.steps = [];
    // A look at the page before this one says nothing about this one's steps.
    profile.newestLook = 0;
  }

  /**
   * Takes a report from the shell. It never throws, because that would fail inside the shell. A report that can't be
   * read counts as a page off the list, in both profiles when it doesn't say which one changed.
   */
  #noteReport(report: unknown): void {
    const { partition, url, change } = (report ?? {}) as Partial<VerifiedOrigin>;
    if (partition === "public" || partition === "auth") {
      this.#noteChange(partition, url, change);
      return;
    }
    this.#noteChange("public", undefined, undefined);
    this.#noteChange("auth", undefined, undefined);
  }

  #noteChange(partition: BrowserPartition, url: unknown, change: PageChange | undefined): void {
    const profile = this.#profiles[partition];
    profile.views.note(url, change);
    this.#show(partition, url);
    if (change === "address_changed") return;
    profile.pageCount += 1;
    profile.readElements.clear();
    if (partition === "auth") this.#allowances.forgetSteps();
  }

  async #readSecrets(stop: AbortSignal): Promise<readonly string[]> {
    try {
      const readAppSecrets = this.#secrets;
      return await withTimeLimit(this.#secretsTimeoutMs, stop, async (signal) =>
        readSecrets(await answerUntilAborted(() => readAppSecrets(), signal)),
      );
    } catch (cause) {
      const message =
        "The app's secrets can't be read, so you can't read a page, hand it over, open a step or see names of cookies.";
      throw notCleaned(message, cause);
    }
  }

  #readSnapshot(answer: unknown): PageSnapshot {
    try {
      return readSnapshot(answer);
    } catch (cause) {
      throw notCleaned("The browser's answer is not a readable page, so nothing of it is shown.", cause);
    }
  }
}

/**
 * Puts a broker between an agent and a browser shell. Give the agent the broker, and never the shell. It throws
 * `invalid_sites` at once when a site isn't a host in the syntax of `BrowserSites`, and `invalid_timeout` when
 * `secretsTimeoutMs`, `passwordsTimeoutMs` or `shellStepTimeoutMs` is out of its range. A broken entry of
 * `loginCookies` throws `invalid_login_cookies`, and a `startsWithEmptyWindow` that is neither true nor false throws
 * `invalid_option`.
 *
 * Make only one broker for each window. A second one doesn't know which pages the first one handed over, and would read
 * them while a person works there.
 *
 * The broker checks which sites open, and that a person's yes was recorded before the agent acts in the `auth` profile.
 * It can't tell whether your app has really asked a person. Your app's permission rules must allow each call as well.
 */
export function createBrowserBroker(options: BrowserBrokerOptions): BrowserBroker {
  return new ListedSitesBroker(options);
}
