/**
 * What the agent may read of the pages that a profile shows. After a handoff, a page can hold what a person typed, and
 * a browser can bring such a page back later, with the text still in its fields. The rule:
 *
 * 1. Each page has a view of its own. A page that loads anew starts whole, or closed (`none`) while the profile is
 *    closed.
 * 2. After a cancel, the profile is closed: each page that loads starts closed, until a call with which the agent opens
 *    an address ends on a page that this call loaded, or a person finishes a later handoff. A click is no such call.
 * 3. A handoff changes the view of the pages that it showed, and of no other page. A cancel closes them, and a finish
 *    shows them without fields. A handoff that nobody was asked about hides fields and leaves a closed page closed.
 * 4. A page that comes back has the strictest view that any page at its address had when the profile left it. It is
 *    never looser than the view for pages that nobody knows: those from before the broker was made, and those that are
 *    forgotten here.
 * 5. A page has all its addresses again when it comes back, so what happens to it then holds at each of them.
 */
import type { PageChange } from "./adapter.js";
import type { EndedHandoff } from "./handoff.js";
import { type PageAddresses, PagesWithSeveralAddresses } from "./page-addresses.js";
import { parseAddress } from "./sites.js";

/** All of a page, everything but what its fields hold, or nothing. */
export type AgentView = "whole" | "withoutFields" | "none";

/** From the loosest to the strictest. */
const VIEWS: readonly AgentView[] = ["whole", "withoutFields", "none"];

/** The stricter of two views. */
export const stricterOf = (one: AgentView, other: AgentView): AgentView =>
  VIEWS.indexOf(one) > VIEWS.indexOf(other) ? one : other;

/** The address in one spelling, or `undefined` for a page whose address nobody has named. */
const keyOf = (url: unknown): string | undefined => parseAddress(url)?.href;

/** The view of a page after an ending, for a page that the handoff showed. */
function viewAfter(ending: EndedHandoff["ending"], view: AgentView): AgentView {
  if (ending === "cancelled") return "none";
  return ending === "not_asked" ? stricterOf(view, "withoutFields") : "withoutFields";
}

/**
 * How many addresses are remembered for the shown page, for the pages that a handoff showed, for the pages before, and
 * for the pages with several addresses. A page can rewrite its own address without end.
 */
export const MAX_REMEMBERED_ADDRESSES = 10_000;

/** A load, as the shell reported it. */
interface Load {
  /** Its place among all loads of the profile, from 1. */
  readonly number: number;
  /** The address that it loaded. */
  readonly address: string | undefined;
}

/** By address, the strictest view that a page there had. The entry `undefined` holds for addresses nobody knows. */
type ViewsByAddress = Map<string | undefined, AgentView>;

/**
 * Adds a view for the pages of a running handoff. Above the limit, it forgets the oldest addresses and not those with
 * the loosest view, as `#remember()` does, because the ending can still change every view here.
 */
function restrict(views: ViewsByAddress, address: string | undefined, view: AgentView): void {
  const strictest = stricterOf(views.get(address) ?? "whole", view);
  // The newest address goes last, so that it is forgotten last.
  views.delete(address);
  views.set(address, strictest);
  for (const [oldest, forgotten] of views) {
    if (views.size <= MAX_REMEMBERED_ADDRESSES) return;
    if (oldest === undefined) continue;
    views.delete(oldest);
    views.set(undefined, stricterOf(views.get(undefined) ?? "whole", forgotten));
  }
}

/** What `createBrowserBroker()` knows about the window. */
export interface PageViewsOptions {
  /** Whether the window showed no page before the broker was made, so that no unknown page can come back. */
  readonly startsWithEmptyWindow: boolean;
}

/** The view of the page that one profile shows, and of the pages it showed before. */
export class PageViews {
  #current: AgentView;
  /** The loosest view of any page that comes back. Pages that nobody knows have it. */
  #loosestWhenBack: AgentView;
  /** By address, each view of a page that was stricter than `#loosestWhenBack` when the profile left it. */
  readonly #whenLeft = new Map<string, AgentView>();
  /** Whether a person has cancelled, and neither the agent nor a person has opened the profile since. */
  #isClosed = false;
  /** During a handoff, the pages that the profile left since it began. Its ending decides about them too. */
  #leftInHandoff: ViewsByAddress | undefined;
  /**
   * Every address that the shown page has had since it came. With `undefined` in it, the page has more than these, and
   * nobody knows them.
   */
  #addresses = new Set<string | undefined>([undefined]);
  /** The remembered pages that the shown one may be, when it came back. */
  #candidates: readonly PageAddresses[] = [];
  /** Whether something has restricted the shown page since it came. */
  #isRestrictedSinceItCame = false;
  readonly #pagesWithSeveral = new PagesWithSeveralAddresses(MAX_REMEMBERED_ADDRESSES);
  /** Counts the pages that the shell reported as loaded anew. */
  #loadCount = 0;
  /** The load that brought the shown page, or `undefined` when none did or a person may have typed there since. */
  #shownLoad: Load | undefined;
  /** One entry for each look that runs, with the strictest view since it began. */
  readonly #looks = new Set<{ strictest: AgentView }>();

  constructor({ startsWithEmptyWindow }: PageViewsOptions) {
    // A page that was open before the broker was made can hold what a person typed.
    this.#loosestWhenBack = startsWithEmptyWindow ? "whole" : "withoutFields";
    this.#current = this.#loosestWhenBack;
  }

  get current(): AgentView {
    return this.#current;
  }

  /** How many addresses of pages before the shown one are remembered. */
  get rememberedCount(): number {
    return this.#whenLeft.size;
  }

  /** Takes the address that a look found, for a page that was open before the broker was made. */
  learnAddress(url: string): void {
    // Once the page has had another address, the one before it stays unknown.
    const isOnlyUnknown = this.#addresses.size === 1 && this.#addresses.has(undefined);
    if (isOnlyUnknown) this.#addresses = new Set([keyOf(url)]);
  }

  /** Takes a report that the profile shows another page or another address. */
  note(url: unknown, change: PageChange | undefined): void {
    if (change === "address_changed") {
      this.#addAddress(url);
      return;
    }
    const addressesBefore = this.#possibleAddresses();
    this.#leave(addressesBefore);
    this.#addAddress(url);
    this.#candidates = change === "loaded" ? [] : this.#pagesWithSeveral.pagesAt(keyOf(url));
    // Without a readable answer, the page can also be the one before, under a new address.
    if (change !== "loaded" && change !== "brought_back") this.#candidates = [...this.#candidates, addressesBefore];
    if (change === "loaded") this.#loadCount += 1;
    this.#shownLoad = change === "loaded" ? { number: this.#loadCount, address: keyOf(url) } : undefined;
    this.#set(this.#viewOfNewPage(url, change));
  }

  /** A person takes the profile over. A handoff that runs already goes on. */
  beginHandoff(): void {
    this.#leftInHandoff ??= new Map();
  }

  /** Sets the view after a handoff, for each page that it showed. */
  endHandoff(ending: EndedHandoff["ending"]): void {
    if (this.#leftInHandoff === undefined) return;
    const left = this.#leftInHandoff;
    this.#leftInHandoff = undefined;
    for (const [address, view] of left) this.#remember(address, viewAfter(ending, view));
    if (ending !== "not_asked") this.#isClosed = ending === "cancelled";
    this.#shownLoad = undefined;
    this.#isRestrictedSinceItCame = true;
    this.#set(viewAfter(ending, this.#current));
  }

  /** Hides what fields hold, unless the view is stricter already. */
  hideFields(): void {
    this.#shownLoad = undefined;
    this.#isRestrictedSinceItCame = true;
    this.#set(stricterOf(this.#current, "withoutFields"));
  }

  /**
   * Runs a call that opens a page for the agent. After a cancel, it opens the profile again only if the page shown at
   * its end was loaded by this call. A call that was stopped opens nothing. `finalUrlOf` returns the address where the
   * call says that its page is, when it says one.
   */
  async whileOpening<T>(stop: AbortSignal, open: () => Promise<T>, finalUrlOf?: (result: T) => string): Promise<T> {
    const loadCountBefore = this.#loadCount;
    const result = await open();
    if (!stop.aborted && this.#isShownPageFromCall(loadCountBefore, finalUrlOf?.(result))) {
      this.#isClosed = false;
      this.#set("whole");
    }
    return result;
  }

  /**
   * Whether the shown page is the one that a call loaded, asked when the call ends. The shell reports the call's own
   * load before the call ends, so a load that is the only one since the call began is the call's. Of several, it is the
   * one of `finalUrl`.
   */
  #isShownPageFromCall(loadCountBefore: number, finalUrl: string | undefined): boolean {
    const load = this.#shownLoad;
    if (load === undefined || load.number <= loadCountBefore) return false;
    if (finalUrl !== undefined && load.address === keyOf(finalUrl)) return true;
    const isOnlyLoad = this.#loadCount === loadCountBefore + 1;
    return isOnlyLoad && (finalUrl === undefined || this.isShownAt(finalUrl));
  }

  /** Whether the shown page has this address, or has had it since it came. */
  isShownAt(url: string): boolean {
    return this.#addresses.has(keyOf(url));
  }

  /**
   * What the agent may read of a snapshot that names `url`. The shell can take one of a page that came back before it
   * reports that page, so the restriction of that address counts too.
   */
  viewAt(url: string): AgentView {
    return this.isShownAt(url) ? this.#current : stricterOf(this.#current, this.#viewWhenLeft(url));
  }

  /** Runs a look at the page, and returns with it the strictest view that the profile had meanwhile. */
  async during<T>(look: () => Promise<T>): Promise<{ readonly result: T; readonly strictest: AgentView }> {
    const entry = { strictest: this.#current };
    this.#looks.add(entry);
    try {
      const result = await look();
      return { result, strictest: entry.strictest };
    } finally {
      this.#looks.delete(entry);
    }
  }

  #viewOfNewPage(url: unknown, change: PageChange | undefined): AgentView {
    const whenLoaded = this.#isClosed ? "none" : "whole";
    if (change === "loaded") return whenLoaded;
    const whenLeft = this.#viewWhenLeft(url);
    if (change === "brought_back") return whenLeft;
    // Without a readable answer, the page can be a new one, the present one or an old one, so the strictest view
    // counts.
    return stricterOf(stricterOf(whenLoaded, whenLeft), this.#current);
  }

  /** The view of a page that comes back. */
  #viewWhenLeft(url: unknown): AgentView {
    const key = keyOf(url);
    const known = key === undefined ? undefined : this.#whenLeft.get(key);
    const left = this.#leftInHandoff;
    const inHandoff = stricterOf(left?.get(key) ?? "whole", left?.get(undefined) ?? "whole");
    return stricterOf(stricterOf(known ?? "whole", this.#loosestWhenBack), inHandoff);
  }

  #addAddress(url: unknown): void {
    const key = keyOf(url);
    // The newest address goes last, so that it is forgotten last.
    this.#addresses.delete(key);
    this.#addresses.add(key);
    for (const address of this.#addresses) {
      if (this.#addresses.size <= MAX_REMEMBERED_ADDRESSES) return;
      if (address === undefined) continue;
      this.#addresses.delete(address);
      this.#addresses.add(undefined);
    }
  }

  /** Every address that the shown page can have had, also before it came back. */
  #possibleAddresses(): PageAddresses {
    return new Set([...this.#candidates.flatMap((page) => [...page]), ...this.#addresses]);
  }

  /**
   * Remembers the view of the page that the profile leaves, for each of `addresses`. During a handoff, only its ending
   * settles that view.
   */
  #leave(addresses: PageAddresses): void {
    // The view of a page that came back can be the one of another page at its address. So it spreads to the page's
    // other addresses only when something has restricted the page since.
    const viewElsewhere = this.#isRestrictedSinceItCame ? this.#current : "whole";
    for (const address of addresses) {
      const view = this.#addresses.has(address) ? this.#current : viewElsewhere;
      if (this.#leftInHandoff === undefined) this.#remember(address, view);
      else restrict(this.#leftInHandoff, address, view);
    }
    this.#isRestrictedSinceItCame = false;
    this.#pagesWithSeveral.keep(this.#candidates, this.#addresses);
    this.#addresses.clear();
  }

  /**
   * Remembers a settled view for when a page at this address comes back. The history can hold several pages with one
   * address. It keeps only views that are stricter than `#loosestWhenBack`, which `restrict()` can't know yet.
   */
  #remember(address: string | undefined, view: AgentView): void {
    if (address === undefined) {
      this.#loosestWhenBack = stricterOf(this.#loosestWhenBack, view);
    } else {
      const strictest = stricterOf(this.#whenLeft.get(address) ?? "whole", view);
      if (stricterOf(strictest, this.#loosestWhenBack) !== this.#loosestWhenBack) {
        this.#whenLeft.set(address, strictest);
      }
    }
    this.#forgetExtraAddresses();
  }

  /**
   * Above the limit, forgets the addresses with the loosest view. No page gets easier to read by that, because their
   * view then holds for every page that comes back.
   */
  #forgetExtraAddresses(): void {
    if (this.#whenLeft.size <= MAX_REMEMBERED_ADDRESSES) return;
    const views = [...this.#whenLeft.values()];
    this.#loosestWhenBack = views.includes("withoutFields") ? "withoutFields" : "none";
    for (const [address, view] of this.#whenLeft) if (view === this.#loosestWhenBack) this.#whenLeft.delete(address);
  }

  #set(view: AgentView): void {
    this.#current = view;
    for (const look of this.#looks) look.strictest = stricterOf(look.strictest, view);
  }
}
