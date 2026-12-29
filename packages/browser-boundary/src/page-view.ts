/**
 * What the agent may read of the pages that a profile shows. After a handoff, a page can hold what a person typed. A
 * browser can bring such a page back later, with the text still in its fields. So this file remembers each page's
 * restriction by its address, and gives it back to the page.
 */
import type { PageChange } from "./adapter.js";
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

/** Who is using the profile when its page changes. */
export interface ProfileUse {
  /** Whether a person works on the page now. */
  readonly isHandedOver: boolean;
}

/**
 * How many addresses are remembered for the shown page, and how many for the pages before it. A page can rewrite its
 * own address without end.
 */
export const MAX_REMEMBERED_ADDRESSES = 10_000;

/** A load, as the shell reported it. */
interface Load {
  /** Its place among all loads of the profile, from 1. */
  readonly number: number;
  /** The address that it loaded. */
  readonly address: string | undefined;
}

/** The view of the page that one profile shows, and of the pages it showed before. */
export class PageViews {
  /** A page that was open before the broker was made can hold what a person typed. */
  #current: AgentView = "withoutFields";
  /**
   * Every address of the shown page. Each page that a person saw during a handoff counts too, because the ending
   * decides about all of them. With `undefined` in it, the page has more addresses than these, and nobody knows them.
   */
  #addresses = new Set<string | undefined>([undefined]);
  /** Counts the pages that the shell reported as loaded anew. */
  #loadCount = 0;
  /** The load that brought the shown page, or `undefined` when none did or a person may have typed there since. */
  #shownLoad: Load | undefined;
  /**
   * By address, the strictest view that a page there had when the profile left it. The entry `undefined` holds for each
   * address without an entry.
   */
  readonly #whenLeft = new Map<string | undefined, AgentView>();
  /** One entry for each look that runs, with the strictest view since it began. */
  readonly #looks = new Set<{ strictest: AgentView }>();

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
  note(url: unknown, change: PageChange | undefined, { isHandedOver }: ProfileUse): void {
    const isSamePage = change === "address_changed";
    if (!isSamePage && !isHandedOver) this.#leave();
    this.#addAddress(url);
    if (isSamePage) return;
    if (change === "loaded") this.#loadCount += 1;
    this.#shownLoad = change === "loaded" ? { number: this.#loadCount, address: keyOf(url) } : undefined;
    // Only the ending of a handoff may loosen the view of what the person saw.
    if (!isHandedOver) this.#set(this.#viewOfNewPage(url, change));
  }

  /** Sets the view after a handoff, for each page that the person saw. */
  endHandoff(view: AgentView): void {
    this.#shownLoad = undefined;
    this.#set(view);
  }

  /** Hides what fields hold, unless the view is stricter already. */
  hideFields(): void {
    this.#shownLoad = undefined;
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
    if (!stop.aborted && this.#wasLoadedSince(loadCountBefore, finalUrlOf?.(result))) this.#set("whole");
    return result;
  }

  /**
   * Whether a call that ends now has loaded the shown page. The shell reports the call's own load before the call ends,
   * so a load that is the only one since the call began is the call's. Of several, it is the one of `finalUrl`.
   */
  #wasLoadedSince(loadCountBefore: number, finalUrl: string | undefined): boolean {
    const load = this.#shownLoad;
    if (load === undefined || load.number <= loadCountBefore) return false;
    if (finalUrl !== undefined && load.address === keyOf(finalUrl)) return true;
    const isOnlyLoad = this.#loadCount === loadCountBefore + 1;
    return isOnlyLoad && (finalUrl === undefined || this.isShownAt(finalUrl));
  }

  /** Whether the shown page has this address, or had it before it changed its address without a load. */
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

  /** The view of a page that the shell reports while nobody has taken over. */
  #viewOfNewPage(url: unknown, change: PageChange | undefined): AgentView {
    // After a cancel, only a call of the agent's opens the profile again, once it has ended.
    if (change === "loaded") return this.#current === "none" ? "none" : "whole";
    const before = this.#viewWhenLeft(url);
    // Without a readable answer, the page can be the present one or an old one, so the stricter view counts.
    return change === "brought_back" ? before : stricterOf(before, this.#current);
  }

  #viewWhenLeft(url: unknown): AgentView {
    // An unknown address can belong to a page from before the broker was made, or to one that was forgotten here.
    const ofUnknown = stricterOf(this.#whenLeft.get(undefined) ?? "withoutFields", "withoutFields");
    return this.#whenLeft.get(keyOf(url)) ?? ofUnknown;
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

  /** Remembers the view of the page that the profile leaves. */
  #leave(): void {
    for (const address of this.#addresses) {
      // The history can hold several pages with one address, and nobody can tell which one comes back.
      this.#whenLeft.set(address, stricterOf(this.#whenLeft.get(address) ?? "whole", this.#current));
    }
    this.#addresses.clear();
    this.#forgetExtraAddresses();
  }

  /**
   * Forgets addresses above the limit, those with the loosest view first. No page gets easier to read by that: an
   * unknown address hides its fields, and once a closed one is forgotten, every unknown address is closed.
   */
  #forgetExtraAddresses(): void {
    for (const view of VIEWS) {
      for (const [address, viewWhenLeft] of this.#whenLeft) {
        if (this.#whenLeft.size <= MAX_REMEMBERED_ADDRESSES) return;
        if (address === undefined || viewWhenLeft !== view) continue;
        this.#whenLeft.delete(address);
        if (view === "none") this.#whenLeft.set(undefined, "none");
      }
    }
  }

  #set(view: AgentView): void {
    this.#current = view;
    for (const look of this.#looks) look.strictest = stricterOf(look.strictest, view);
  }
}
