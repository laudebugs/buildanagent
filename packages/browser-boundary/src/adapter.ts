/**
 * The contract between an agent's app and one browser window. A shell, such as an Electron app or a Chrome extension,
 * implements it, and everything above it works the same with any shell. This file holds types and one list: no shell
 * library, browser global or Node module.
 */

/** A browser profile: `public` holds no sign-ins, and `auth` holds the user's. */
export type BrowserPartition = "public" | "auth";

/**
 * The obstacles a shell may name, each one a step that a person may have to take. They stand in the order in which the
 * broker lists them and hands them over: a sign-in first, because it often changes the rest of the page, and a payment
 * last. A sign-in stands before a human check, because the check is often a part of the form.
 */
export const OBSTACLE_KINDS = ["login", "oauth", "mfa", "captcha", "payment"] as const;

/**
 * What is in the way on a page: a sign-in (`login`), a second code (`mfa`), a payment (`payment`), a check that the
 * visitor is human (`captcha`), or a sign-in through another company (`oauth`).
 *
 * A page is a `payment` when it asks for payment details, and also when one click on it places an order that costs
 * money, for example with a saved card. Only a person acts there, so a shell that misses such a page lets an agent buy.
 */
export type ObstacleKind = (typeof OBSTACLE_KINDS)[number];

/** Something on a page that a person must do. A page that only refuses, such as a plain 403, has no obstacle. */
export interface Obstacle {
  readonly kind: ObstacleKind;
  /** An address where the person can do it in their own browser, when the shell's window can't. */
  readonly externalUrl?: string;
}

/** The page to open, for `navigate()`. */
export interface NavigateTarget {
  readonly partition: BrowserPartition;
  /** The full address. */
  readonly url: string;
  /** Stops the load when it aborts. Without it, the call for a page that never loads may never settle. */
  readonly signal?: AbortSignal;
}

/** The page that `navigate()` ended on. */
export interface NavigateResult {
  /** The address after every redirect. */
  readonly finalUrl: string;
  /** The HTTP status of that page. */
  readonly status: number;
  /** Everything that a person must do there, as in a `PageSnapshot`. */
  readonly obstacles: readonly Obstacle[];
}

/** How to show the drawer, the pane where the user sees a site in the `auth` profile. */
export interface DrawerState {
  readonly visible: boolean;
  /** The address to open in the drawer. Left out, the drawer keeps its page. */
  readonly url?: string;
  /** Whether the drawer shows the page's address to the user. */
  readonly showLocationBar?: boolean;
  /** Stops the call when it aborts, such as while `url` still loads. */
  readonly signal?: AbortSignal;
}

/**
 * How a profile came to show an address:
 *
 * - `loaded`: the page was loaded anew, so no field holds what a person typed before.
 * - `brought_back`: the browser brought back a page that the profile had left, or loaded a page again and kept what its
 *   fields held. It can do either when the person goes back, goes forward or reloads.
 * - `address_changed`: the same page stays, and only its address is another one.
 */
export type PageChange = "loaded" | "brought_back" | "address_changed";

/** The address of a page that a profile now shows, as the browser itself reports it and never the page. */
export interface VerifiedOrigin {
  /** The full address. */
  readonly url: string;
  /** The host of `url`, as `new URL(url).host` gives it: with a port only when it isn't the scheme's own. */
  readonly host: string;
  readonly isHttps: boolean;
  /** The profile that shows it. */
  readonly partition: BrowserPartition;
  /**
   * How the profile came to show it. When the shell can't tell whether a page was loaded anew or brought back, it is
   * `brought_back`. A shell must always be able to tell whether the page itself stayed.
   */
  readonly change: PageChange;
}

/** What to read, for `snapshotAccessibility()`. */
export interface SnapshotOptions {
  readonly partition: BrowserPartition;
  /**
   * The most elements to return, counted from the page's first. Left out, the shell returns them all. With 0, it
   * returns none. The snapshot names the page's address and its obstacles whatever the limit is.
   */
  readonly maxNodes?: number;
  /** Stops the snapshot when it aborts. */
  readonly signal?: AbortSignal;
}

/** One element of a page. */
export interface SnapshotNode {
  /**
   * The shell's name for this element, which a fill, an upload or an action passes back as `targetRef`. It is unique in
   * its snapshot and holds until the profile loads a page again, the same address included, and after that names
   * nothing. For an element in a frame, it also ends when that frame, or one around it, loads again. Another snapshot
   * leaves it valid. A `ref` from the `public` profile names nothing in `auth`.
   */
  readonly ref: string;
  /** The element's accessibility role, such as `button` or `textbox`. */
  readonly role: string;
  /** The element's accessible name, such as the text of a button or the label of a field. */
  readonly name: string;
  /**
   * What a field holds now. It stands only here, and never in the `name` of this element or another, because the broker
   * hides what a person typed by leaving `value` out. For a tick box, a radio button or a switch, it is `true` or
   * `false`, or `mixed` for a tick box that is neither. For a list, it is the chosen text.
   *
   * Each choice of a list follows the list as an element of its own, with the role `option` and the choice's text as
   * its name. For a list of the browser's own, such as a `<select>`, that holds also while the list is closed. A list
   * that the page builds itself often has no choices before it opens. An `option` has no `value`, so it doesn't say
   * whether it is chosen.
   */
  readonly value?: string;
  /**
   * True for a password field, so that the app can drop its `value`. A field that was one since the page loaded stays
   * marked, also when a button such as "Show password" has turned it into an ordinary field. When the page puts a new
   * field in its place instead, the shell can't tell that the old one held a password. Left out for every other
   * element.
   */
  readonly isPassword?: boolean;
  /**
   * The sites of the frames that the element is in, outermost first, so the last is the site of its own frame. Left out
   * for an element of the page itself. Each site is the origin that the browser itself uses for the frame, written as
   * `https://shop.example`, whatever the frame's address says. The text `null` stands for a frame without a site, such
   * as one sandboxed without `allow-same-origin`, and for a frame whose site the shell can't tell.
   */
  readonly frames?: readonly string[];
}

/**
 * A page as a list of its elements. The shell passes on what the page holds, secrets included, and marks password
 * fields. The broker removes the secrets, so a model reads only the broker's copy.
 */
export interface PageSnapshot {
  /** The address the profile shows. */
  readonly url: string;
  /**
   * True when the browser gives the page no site of its own, whatever its address says, and when the shell can't tell.
   * A server can sandbox a whole page, often one that holds a file from a user. Left out for every other page.
   */
  readonly isWithoutSite?: boolean;
  /**
   * True when the shown page failed to load, for example because the network was down. `url` is then the address that
   * failed, and the page has no elements and no obstacles. Left out for every other page.
   */
  readonly hasLoadFailed?: boolean;
  /** The elements, in the page's order. */
  readonly nodes: readonly SnapshotNode[];
  /** True when the page has more elements than `nodes` holds. */
  readonly isTruncated: boolean;
  /**
   * Everything that a person must do on the page as it is now, such as a login box that opened after the page loaded.
   * Empty when nothing is in the way. A shell may list them in any order, because the broker sorts them by kind. When
   * two of a kind open different addresses, such as the sign-ins through two companies, both stand here.
   */
  readonly obstacles: readonly Obstacle[];
}

/** Whether it is the person's turn on the page that a profile shows, for `setHandoffState()`. */
export interface HandoffState {
  readonly partition: BrowserPartition;
  /** The site where the person takes over, as an `https` origin such as `https://shop.example`. */
  readonly site: string;
  /**
   * What the person must do there. Left out, their turn is over. Its `externalUrl` is the real address, which can hold
   * a secret, so a shell shows it to the person and writes it to no log.
   */
  readonly obstacle?: Obstacle;
  /** Stops the call when it aborts. The shell may then show the handoff all the same. */
  readonly signal?: AbortSignal;
}

/** A password to type, or another text that the agent never sees. */
export interface BlindTextFill {
  readonly partition: "auth";
  /** The `ref` of a password field, from a snapshot of the page. */
  readonly targetRef: string;
  /**
   * The site the text belongs to, as an `https` origin such as `https://shop.example`. For a field in a frame, it is
   * the site of the field's own frame.
   */
  readonly site: string;
  /**
   * For a field in a frame, the sites of the page and of every frame around the field's own, outermost first. Empty for
   * a field of the page itself.
   */
  readonly sitesAround: readonly string[];
  /** The text itself. */
  readonly text: string;
  /** Stops the call when it aborts. Nobody then knows whether the text reached the page. */
  readonly signal?: AbortSignal;
}

/** A file to upload that the user approved. It carries no hash, because the app has already checked the file. */
export interface ApprovedUpload {
  readonly partition: "auth";
  /** The `ref` of the file field, from a snapshot of the page. */
  readonly targetRef: string;
  /**
   * The site the user approved, as an `https` origin such as `https://jobs.example`. For a field in a frame, it is the
   * site of the field's own frame.
   */
  readonly site: string;
  /** The sites around the field's own frame, as in a `BlindTextFill`. */
  readonly sitesAround: readonly string[];
  /** The path of the private copy to upload. The app has already compared its fingerprint with the approved one. */
  readonly artifactPath: string;
  /** Stops the call when it aborts. Nobody then knows whether the file reached the page. */
  readonly signal?: AbortSignal;
}

/** An element to act on, with what must still be true of it at that moment. */
export interface ElementTarget {
  readonly partition: BrowserPartition;
  /** The element's `ref`, from a snapshot of the page. */
  readonly targetRef: string;
  /**
   * The role and the name that the element had when the agent read it. Nothing else of the element is compared, so an
   * element that the page uses for another row of a list by now, with the same role and name, passes.
   */
  readonly expected: Pick<SnapshotNode, "role" | "name">;
  /**
   * The site of the element's own frame, as an origin such as `https://shop.example`. In the `public` profile, it can
   * be an `http` one.
   */
  readonly site: string;
  /**
   * For an element in a frame, the sites of the page and of every frame around the element's own, outermost first.
   * Empty for an element of the page itself.
   */
  readonly sitesAround: readonly string[];
  /**
   * The obstacles that stop the action. The shell compares them with every obstacle that the page has now, and not only
   * with those of its last snapshot.
   */
  readonly refuseAt: readonly ObstacleKind[];
  /** Stops the call when it aborts. Nobody then knows whether the action was done. */
  readonly signal?: AbortSignal;
}

/** An element to click. */
export interface ElementClick extends ElementTarget {
  /**
   * For a tick box, a radio button or a switch, the `value` that it had when the agent read it. The shell doesn't click
   * when it has another one now, because the click would then do the opposite of what the agent wants. Left out, the
   * shell doesn't compare the value.
   */
  readonly expectedValue?: string;
}

/** A text to put into a field. It is no secret, and the agent wrote it. */
export interface TextEntry extends ElementTarget {
  /** What the field holds afterwards, in place of what it held. An empty text clears it. */
  readonly text: string;
  /** Whether to press Enter in the field afterwards, which sends many searches and forms. */
  readonly pressEnter: boolean;
}

/** Scrolls the page itself by the height of the window. */
export interface WindowScroll {
  readonly partition: BrowserPartition;
  /** The site of the page, as an origin such as `https://shop.example`. */
  readonly site: string;
  readonly direction: "up" | "down";
  /** Stops the call when it aborts. */
  readonly signal?: AbortSignal;
}

/** How to scroll: by one window, or until an element can be seen. */
export type PageScroll = WindowScroll | ElementTarget;

/**
 * Why a shell neither clicked, typed nor scrolled as asked:
 *
 * - `element_gone`: the page holds no element with this `ref` now.
 * - `element_changed`: the element has another role or name than expected, or a tick box has another state. Before
 *   Enter, it also means that the field holds another text than the shell put in.
 * - `site_changed`: the page, or a frame around the element, has another site than expected, or none.
 * - `obstacle`: the page has an obstacle that stops the action.
 * - `not_usable`: a person could not do this with the element, for example because it is disabled, because another
 *   element covers it, or because it takes no text. A password field takes no ordinary text either.
 */
export const ACTION_REFUSALS = ["element_gone", "element_changed", "site_changed", "obstacle", "not_usable"] as const;

/** One of `ACTION_REFUSALS`. */
export type ActionRefusal = (typeof ACTION_REFUSALS)[number];

/**
 * What an action set off outside the page, and the shell stopped:
 *
 * - `download`: a file to save, also when a link seemed to open a page.
 * - `dialog`: anything that the browser itself shows over the page and that waits for an answer. That is a box such as
 *   "Really delete?", but also a question for a permission, the print window, a passkey or the browser's own payment
 *   sheet.
 * - `file_picker`: a window to choose a file.
 * - `other_app`: another program, such as for a `mailto:` address.
 * - `new_window`: a new window that has no address, so that nothing can open in place of the shown page.
 */
export const PREVENTED_EFFECTS = ["download", "dialog", "file_picker", "other_app", "new_window"] as const;

/** One of `PREVENTED_EFFECTS`. */
export type PreventedEffect = (typeof PREVENTED_EFFECTS)[number];

/**
 * The answer of a shell that has clicked nothing, typed nothing and pressed no key. The page may have scrolled, and the
 * pointer may have moved over it, because a shell must bring an element into view to see whether something covers it.
 */
export interface ActionRefused {
  readonly isDone: false;
  /** When several reasons hold, any of them. */
  readonly reason: ActionRefusal;
}

/** What the answers of a shell that has clicked or typed share. */
export interface ActionDone {
  readonly isDone: true;
  /** What the shell stopped while the action ran. Left out when it stopped nothing. */
  readonly prevented?: readonly PreventedEffect[];
  /**
   * True when the action started to load a page, and that load failed, for example because the network was down. The
   * site may have got the request all the same, so an order can have been sent. Left out when no load failed.
   */
  readonly hasLoadFailed?: boolean;
}

/** The answer of a shell that has clicked. */
export interface ClickDone extends ActionDone {}

/** The answer of a shell that has put a text into a field. */
export interface TextEntryDone extends ActionDone {
  /**
   * Whether the field held exactly the text once the page had answered it. It is false when the page cut the text or
   * wrote it another way, as many do with a phone number. The field then keeps what the page made of it, and the shell
   * doesn't press Enter.
   */
  readonly holdsText: boolean;
  /**
   * Why the shell didn't press Enter although it was asked to. The text is in the field, but something changed before
   * Enter, for example because the page answered the text with a payment form. When only the text has changed,
   * the reason is `element_changed`, so that the agent looks again first. Left out when the shell pressed Enter, and
   * when it wasn't asked to.
   */
  readonly enterRefused?: ActionRefusal;
}

/** The answer of a shell that has scrolled. */
export interface ScrollDone {
  readonly isDone: true;
  /** False when nothing moved, for example because the page was at its end. */
  readonly hasMoved: boolean;
}

/** What a shell can say about a sign-in. The app knows which cookie name means that the user is signed in. */
export interface SessionReadySignal {
  /**
   * The names of the cookies that the `auth` profile would send to the host, and never a value. `HttpOnly` cookies
   * count, and so does one that a parent domain set for its subdomains, such as `example.com` for `shop.example.com`.
   */
  readonly cookieNames: readonly string[];
}

/**
 * One browser window, as the app drives it. A shell implements every method and offers both profiles. A rejection from
 * any method means that the call failed. No part of it, whether message, stack, cause or another property, holds the
 * `text` of a `BlindTextFill`.
 *
 * A call whose `signal` has aborted before it starts does nothing and rejects. When the signal aborts while the call
 * runs, the call rejects, and the shell may already have done what was asked. After a call has rejected, the shell
 * starts nothing more for it, and nothing that it sent before is still on its way to the page. A person may work on the
 * page by then.
 *
 * At all times, the shell stops the effects in `PREVENTED_EFFECTS`, also when a page sets one off long after an action.
 * It answers a dialog box at once, with Cancel when the box offers it. The one exception is an effect that a person sets
 * off, for example while a handoff shows them the page.
 */
export interface BrowserShellAdapter {
  // The methods are properties with a function type, because the compiler then refuses a shell that takes only one of
  // the two profiles. In a method's own notation it would accept one.

  /** A short name for the shell, such as `electron`: 1 to 64 characters. */
  readonly kind: string;

  /**
   * Opens a page in one profile, and resolves once it has loaded. It loads the page anew each time, also when the
   * profile shows that address already or only the fragment differs. Nothing that a person typed there stays.
   *
   * When the load fails, it rejects. The profile then shows an empty page at the address that failed, and the next
   * snapshot says so with `hasLoadFailed`.
   */
  readonly navigate: (target: NavigateTarget) => Promise<NavigateResult>;

  /**
   * Shows or hides the drawer, and opens `url` in it when the state names one. With a `url`, it resolves once the page
   * has loaded.
   */
  readonly setDrawerState: (state: DrawerState) => Promise<void>;

  /**
   * Calls `listener` for each page that a profile loads, also when it loads the same address again, and for each change
   * of the address without a load, whoever caused it: a call, a redirect, the user or the page itself. `change` tells
   * them apart, and the broker decides by it what the agent may read after a handoff. A wrong `loaded` shows the agent
   * what a person typed. Returns a function that removes the listener.
   *
   * The shell reports each load and each change as soon as it happens. After a late report, the broker can take a page
   * where a person has typed since for a new one.
   *
   * A frame that loads inside a page is no load of the page, so the shell doesn't report it.
   *
   * The report of a load or a change that a call caused comes before the call resolves or rejects. The broker relies on
   * that: a report that comes later makes it take the page for a new one.
   *
   * A load that fails counts as a load of the address that failed, because the page before it is gone. A load that the
   * signal stopped doesn't, and neither does one that turns out to be a file to save.
   *
   * A page can change its own history without a load. The shell reports that when the address changes, a new fragment
   * included, and reports nothing when the address stays the same.
   */
  readonly onVerifiedOriginChanged: (listener: (origin: VerifiedOrigin) => void) => () => void;

  /**
   * Tells the person that it is their turn on the page that a profile shows, and keeps telling them until a state
   * without an `obstacle` ends it. Each profile has at most one handoff, and a new state replaces the one before. The
   * page stays as it is: this method loads nothing. It resolves once the window shows the change.
   *
   * A call can come while an earlier one for the same profile still runs. The shell applies the states in the order
   * of the calls, so the last one stays. Each call resolves or rejects, also one that a later call has replaced. The
   * same state can come twice.
   */
  readonly setHandoffState: (state: HandoffState) => Promise<void>;

  /**
   * Reads the page that a profile shows. The shell reports a page through `onVerifiedOriginChanged()` before it returns
   * a snapshot of it. The broker relies on that: until the report, it treats the page as the one before.
   */
  readonly snapshotAccessibility: (options: SnapshotOptions) => Promise<PageSnapshot>;

  /**
   * Types a text into a password field of the page that the `auth` profile shows. The shell types nothing and rejects
   * unless all of these hold at the moment it types:
   *
   * - `partition` is `auth`;
   * - `site` and each of `sitesAround` are `https` origins;
   * - `targetRef` names a password field that the page still holds;
   * - the page and the frames that the field is in have exactly the sites that `sitesAround` and then `site` name, in
   *   that order. The site of each is the origin that the browser itself uses for the document, and never the one in
   *   its address. A page or a frame without a site, or with one that the shell can't tell, matches nothing.
   *
   * A shell that sets the field's value itself then sends the field an `input` and a `change` event, because the page
   * doesn't notice the new value otherwise.
   *
   * A page can change a text as it is typed, for example cut it off. So the shell compares the field with `text` once
   * it has typed and sent any events. When they differ, it empties the field and rejects. It keeps the comparison to
   * itself: the rejection holds no part of the text, not even its length.
   */
  readonly blindInsertText: (fill: BlindTextFill) => Promise<void>;

  /**
   * Gives a file to a file field. It gives nothing and rejects under the same conditions as `blindInsertText()`, except
   * that `targetRef` must name a file field.
   */
  readonly blindUploadApprovedFile: (upload: ApprovedUpload) => Promise<void>;

  /**
   * Clicks an element once, as a person does with the mouse. It brings the element into view first. On an `option`, it
   * chooses that entry of its list, as a person does who opens the list and picks it.
   *
   * The shell doesn't click and answers with a reason unless all of these hold. It checks the first four in one step
   * with the click, so that the page can't change them in between. The one exception is the role and the name, because
   * some browsers work out both only in a step of its own. The shell then works them out by the same rules as for a
   * snapshot, and as late as it can:
   *
   * - `targetRef` names an element that the page still holds, with the `expected` role and name, and with the
   *   `expectedValue` when there is one;
   * - the page and the frames that the element is in have exactly the sites that `sitesAround` and then `site` name, in
   *   that order, by the same rules as for `blindInsertText()`;
   * - in the `auth` profile, each of those sites has `https`;
   * - the element isn't disabled, and neither is the list of an `option`.
   *
   * It checks the last two as late as it can. Another site's frame can hold them, and a browser can't stop such a frame
   * from changing in the moment before the click:
   *
   * - the page has no obstacle from `refuseAt`;
   * - no other element covers this one, so that a person could click there.
   *
   * Many pages draw a tick box or a radio button of their own and hide the real one. A box is hidden when a click at its
   * place doesn't reach it. Then the shell clicks the box's own label, as a person does: one that the browser itself
   * ties to this box, that can be seen, and that nothing else covers. A label of another box doesn't count, whatever its
   * text says. The shell clicks no link or other control inside the label, because that click wouldn't reach the box.
   * Without such a label, it answers `not_usable`. The other conditions hold for the box all the same, and the label
   * must not be covered. A box that nobody can see but that gets the click at its place, such as a transparent one over
   * a drawn one, isn't hidden. The shell clicks it directly.
   *
   * A rejection means that nobody knows whether the click was done. A shell that knows it resolves. A page can act on
   * the press of the button already. So once any event of the click has reached the page, the shell never answers with a
   * reason. When it can't finish the click then, for example because the page changed after the press, it rejects.
   *
   * If the page starts to load another one while it handles the click, the call resolves once that page has loaded. When
   * the load fails, it resolves with `hasLoadFailed`. When the load turns out to be a file to save, it resolves with
   * `download` in `prevented`.
   *
   * A page that wants to open in a new window or tab opens in place of the shown one instead, in the same profile. When
   * the window opens without an address, the shell keeps it from the person, and opens the address there as soon as the
   * page gives it one. If the window has none once the click is handled, the shell closes it and names `new_window` in
   * `prevented`.
   *
   * The answer names what the shell stopped while the click ran.
   */
  readonly clickElement: (target: ElementClick) => Promise<ClickDone | ActionRefused>;

  /**
   * Puts a text into a field in place of what it holds, and tells the page with an `input` and a `change` event. Then it
   * presses Enter when `pressEnter` says so. It types nothing under the same conditions as `clickElement()`. It also
   * types nothing unless a person could type there, nor into a field marked `isPassword`. Loads, new windows and
   * everything that the shell stops are as for `clickElement()`.
   *
   * A page can answer a text by changing anything, so the shell checks every condition again before Enter, and that the
   * field holds exactly `text`. If one fails, it leaves the field as it is, doesn't press Enter, and gives the reason in
   * `enterRefused`. Enter goes to this field only, also when the page has moved the focus to another element.
   *
   * The shell doesn't wait for a page that is slow to answer the text. So Enter can come right before the page shows a
   * payment form or rewrites the text.
   */
  readonly enterText: (entry: TextEntry) => Promise<TextEntryDone | ActionRefused>;

  /**
   * Scrolls the page by the height of the window, or until the element can be seen. For an element, it doesn't scroll
   * under the same conditions as `clickElement()`, but a disabled or covered one is fine. By the height of the window,
   * it doesn't scroll unless the page has exactly the site `site`, and one with `https` in the `auth` profile. It
   * resolves once the page has stopped moving.
   */
  readonly scrollPage: (scroll: PageScroll) => Promise<ScrollDone | ActionRefused>;

  /**
   * Reads which cookies the `auth` profile holds for a host, such as `shop.example`. `host` may carry a port, as
   * `VerifiedOrigin.host` does. Cookies don't depend on it.
   */
  readonly readSessionReadySignal: (
    host: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<SessionReadySignal>;

  /** Opens an address in the person's own browser, outside this shell. */
  readonly openExternal: (url: string, options?: { readonly signal?: AbortSignal }) => Promise<void>;
}
