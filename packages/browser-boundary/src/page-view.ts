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

const stricterOf = (one: AgentView, other: AgentView): AgentView =>
  VIEWS.indexOf(one) > VIEWS.indexOf(other) ? one : other;

/** The address in one spelling, or `undefined` for a page whose address nobody has named. */
const keyOf = (url: unknown): string | undefined => parseAddress(url)?.href;

/** Who is using the profile when its page changes. */
export interface ProfileUse {
  /** Whether a call of the agent's opens a page now. Only that opens a profile again after a cancel. */
  readonly isAgentOpening: boolean;
  /** Whether a person works on the page now. */
  readonly isHandedOver: boolean;
}

/** The view of the page that one profile shows, and of the pages it showed before. */
export class PageViews {
  /** A page that was open before the broker was made can hold what a person typed. */
  #current: AgentView = "withoutFields";
  /**
   * Every address of the shown page. Each page that a person saw during a handoff counts too, because the ending
   * decides about all of them.
   */
  #addresses = new Set<string | undefined>([undefined]);
  /** By address, the strictest view that a page there had when the profile left it. */
  readonly #whenLeft = new Map<string | undefined, AgentView>();
  /** One entry for each look that runs, with the strictest view since it began. */
  readonly #looks = new Set<{ strictest: AgentView }>();

  get current(): AgentView {
    return this.#current;
  }

  /** Takes the address that a look found, for a page that was open before the broker was made. */
  learnAddress(url: string): void {
    if (this.#addresses.delete(undefined)) this.#addresses.add(keyOf(url));
  }

  /** Takes a report that the profile shows another page or another address. */
  note(url: unknown, change: PageChange | undefined, { isAgentOpening, isHandedOver }: ProfileUse): void {
    const isSamePage = change === "address_changed";
    if (!isSamePage && !isHandedOver) this.#leave();
    this.#addresses.add(keyOf(url));
    if (isSamePage) return;
    if (change === "loaded") {
      if (this.#current !== "none" || isAgentOpening) this.#set("whole");
      return;
    }
    const before = this.#viewWhenLeft(url);
    // Without a readable answer, the page can be the present one or an old one, so the stricter view counts.
    this.#set(change === "brought_back" ? before : stricterOf(before, this.#current));
  }

  /** Sets the view after a handoff, for each page that the person saw. */
  endHandoff(view: AgentView): void {
    this.#set(view);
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

  #viewWhenLeft(url: unknown): AgentView {
    // An unknown address belongs to a page from before the broker was made, and shares that page's view.
    return this.#whenLeft.get(keyOf(url)) ?? this.#whenLeft.get(undefined) ?? "withoutFields";
  }

  /** Remembers the view of the page that the profile leaves. */
  #leave(): void {
    for (const address of this.#addresses) {
      // The history can hold several pages with one address, and nobody can tell which one comes back.
      this.#whenLeft.set(address, stricterOf(this.#whenLeft.get(address) ?? "whole", this.#current));
    }
    this.#addresses.clear();
  }

  #set(view: AgentView): void {
    this.#current = view;
    for (const look of this.#looks) look.strictest = stricterOf(look.strictest, view);
  }
}
