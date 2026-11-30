// The card that stands in for a listing while the docked playground shows it. The playground has the code, so the
// chapter keeps one card with the listing's number, title and file instead of a second copy beside it. "Show here"
// swaps the card for the listing, and the listing's caption then offers "Hide it" to swap back. The playground stays
// open either way. Closing it, or leaving the layout that docks it beside the chapter, brings every listing back.

import { element } from "./playground-dom.js";

/** What the card says about a listing, or about a tab block of listings shown together. */
export interface CardText {
  /** The caption's number, such as "Listing 16.1". */
  readonly number: string;
  /** The listing's title, or its file for a listing without one; for a tab block, the heading the block sits under. */
  readonly title: string;
  /** A line under the title: the file and its lines, or the names of the tabs. */
  readonly meta: string;
}

/** The listings the card stands in for: one figure, or every figure of a tab block, with the text the card shows. */
export interface CardTarget {
  readonly figures: readonly [HTMLElement, ...HTMLElement[]];
  readonly text: CardText;
}

interface Entry {
  readonly anchor: HTMLElement;
  readonly card: HTMLElement;
  readonly hide: readonly HTMLButtonElement[];
}

/** The element that holds a listing's whole group: its tab block, or the figure alone. */
const anchorOf = (figure: HTMLElement): HTMLElement => figure.closest<HTMLElement>(".tabs") ?? figure;

export class ListingCards {
  #current: Entry | undefined;
  #last: { readonly target: CardTarget | undefined; readonly hidden: boolean } = { target: undefined, hidden: false };
  /** The anchors the reader asked to see in the chapter, until the playground closes. */
  readonly #peeked = new Set<HTMLElement>();
  readonly #entries = new Map<HTMLElement, Entry>();

  /**
   * When `hidden` is true, shows the card for `target` and the listings of every other group; otherwise shows every
   * listing. Calling it again with the same arguments changes nothing.
   */
  sync(target: CardTarget | undefined, hidden: boolean): void {
    this.#last = { target, hidden };
    const wanted = hidden && target !== undefined ? this.#entryFor(target) : undefined;
    if (this.#current !== undefined && this.#current !== wanted) this.#restore(this.#current);
    this.#current = wanted;
    if (wanted === undefined) return;
    if (this.#peeked.has(wanted.anchor)) this.#restore(wanted, true);
    else this.#conceal(wanted);
  }

  /** Brings every listing back and forgets which ones the reader asked to see. */
  reset(): void {
    this.#peeked.clear();
    this.sync(undefined, false);
  }

  /**
   * Scrolls to the card that stands in for `target` and returns true, or returns false when `target` is not inside a
   * concealed listing. The page calls it for a link to a listing, such as a "Listing 16.1" reference.
   */
  reveal(target: Element): boolean {
    if (!this.conceals(target)) return false;
    this.#current?.card.scrollIntoView({ block: "center" });
    return true;
  }

  /** Whether the card now stands in for `node`, a listing or something inside one: it is on the page, `node` is not. */
  conceals(node: Element): boolean {
    const entry = this.#current;
    return entry !== undefined && entry.card.isConnected && entry.anchor.contains(node);
  }

  #entryFor(target: CardTarget): Entry {
    const anchor = anchorOf(target.figures[0]);
    const known = this.#entries.get(anchor);
    if (known !== undefined) return known;
    const { number, title, meta } = target.text;
    const card = element("aside", "playground-card");
    card.setAttribute("aria-label", `${number}, open in the playground`);
    const show = element("button", "control playground-card__show");
    show.type = "button";
    show.textContent = "Show here";
    show.setAttribute("aria-label", `Show here: ${number}`);
    card.append(
      element("p", "playground-card__status", `${number} · open in the playground`),
      element("p", "playground-card__title", title),
      element("p", "playground-card__meta", meta),
      show,
    );
    const hide = target.figures.map((figure) => {
      const button = element("button", "control playground-card__hide", "Hide it");
      button.type = "button";
      button.setAttribute("aria-label", `Hide it: ${number}, open in the playground`);
      button.hidden = true;
      figure.querySelector(".listing__caption")?.append(button);
      return button;
    });
    const entry: Entry = { anchor, card, hide };
    show.addEventListener("click", () => {
      this.#peeked.add(anchor);
      this.#resync();
      for (const button of hide) {
        if (button.offsetParent !== null) {
          button.focus();
          break;
        }
      }
    });
    for (const button of hide) {
      button.addEventListener("click", () => {
        this.#peeked.delete(anchor);
        this.#resync();
        show.focus();
      });
    }
    this.#entries.set(anchor, entry);
    return entry;
  }

  #resync(): void {
    this.sync(this.#last.target, this.#last.hidden);
  }

  /** Hides the listings and puts the card in their place. */
  #conceal(entry: Entry): void {
    entry.anchor.dataset.playgroundHidden = "";
    for (const button of entry.hide) button.hidden = true;
    if (!entry.card.isConnected) entry.anchor.before(entry.card);
  }

  /** Shows the listings again, with "Hide it" in their captions when the reader chose to see them beside the card. */
  #restore(entry: Entry, withHide = false): void {
    delete entry.anchor.dataset.playgroundHidden;
    entry.card.remove();
    for (const button of entry.hide) button.hidden = !withHide;
  }
}
