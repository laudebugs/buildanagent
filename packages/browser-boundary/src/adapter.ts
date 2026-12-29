/**
 * The contract between an agent's app and one browser window. A shell, such as an Electron app or a Chrome extension,
 * implements it, and everything above it works the same with any shell. This file holds types and one list: no shell
 * library, browser global or Node module.
 */

/** A browser profile: `public` holds no sign-ins, and `auth` holds the user's. */
export type BrowserPartition = "public" | "auth";

/** The obstacles a shell may name, each one a step that only a person can take. */
export const OBSTACLE_KINDS = ["login", "mfa", "payment", "captcha", "oauth"] as const;

/**
 * What is in the way on a page: a sign-in (`login`), a second code (`mfa`), a payment (`payment`), a check that the
 * visitor is human (`captcha`), or a sign-in through another company (`oauth`).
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
  /** What a person must do there. Left out when nothing on the list is in the way. */
  readonly obstacle?: Obstacle;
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
   * returns none. The snapshot names the page's address and its obstacle whatever the limit is.
   */
  readonly maxNodes?: number;
  /** Stops the snapshot when it aborts. */
  readonly signal?: AbortSignal;
}

/** One element of a page. */
export interface SnapshotNode {
  /**
   * The shell's name for this element, which a fill or an upload passes back as `targetRef`. It is unique in its
   * snapshot and holds until the profile loads a page again, the same address included, and after that names nothing.
   * For an element in a frame, it also ends when that frame, or one around it, loads again. Another snapshot leaves it
   * valid. A `ref` from the `public` profile names nothing in `auth`.
   */
  readonly ref: string;
  /** The element's accessibility role, such as `button` or `textbox`. */
  readonly role: string;
  /** The element's accessible name, such as the text of a button or the label of a field. */
  readonly name: string;
  /**
   * What a field holds now. It stands only here, and never in the `name` of this element or another, because the broker
   * hides what a person typed by leaving `value` out.
   */
  readonly value?: string;
  /** True for a password field, so that the app can drop its `value`. Left out for every other element. */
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
  /** The elements, in the page's order. */
  readonly nodes: readonly SnapshotNode[];
  /** True when the page has more elements than `nodes` holds. */
  readonly isTruncated: boolean;
  /** What a person must do on the page as it is now, such as a login box that opened after the page loaded. */
  readonly obstacle?: Obstacle;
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
 * runs, the call rejects, and the shell may already have done what was asked.
 */
export interface BrowserShellAdapter {
  // The methods are properties with a function type, because the compiler then refuses a shell that takes only one of
  // the two profiles. In a method's own notation it would accept one.

  /** A short name for the shell, such as `electron`: 1 to 64 characters. */
  readonly kind: string;

  /**
   * Opens a page in one profile, and resolves once it has loaded. It loads the page anew each time, also when the
   * profile shows that address already or only the fragment differs. Nothing that a person typed there stays.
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
   * it has typed and sent any events. When they differ, it empties the field and rejects. It keeps the comparison to itself: the rejection
   * holds no part of the text, not even its length.
   */
  readonly blindInsertText: (fill: BlindTextFill) => Promise<void>;

  /**
   * Gives a file to a file field. It gives nothing and rejects under the same conditions as `blindInsertText()`, except
   * that `targetRef` must name a file field.
   */
  readonly blindUploadApprovedFile: (upload: ApprovedUpload) => Promise<void>;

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
