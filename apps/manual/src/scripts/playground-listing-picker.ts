// The playground header's listing picker (book plan BK25): a button that shows the open listing in two lines, its
// number above its name, and a list of the chapter's runnable listings in the same two lines. It is a listbox
// popover like the model picker's: Enter, Space or an arrow key opens it on the open listing, the arrow keys, Home and
// End move through it, Enter or a click chooses, and Escape closes it and returns to the button. A chapter with one
// runnable listing shows the two lines with nothing to open.
import { element } from "./playground-dom.js";

/** One listing the picker offers: its number, such as "Listing 4.5", and its name. */
export interface ListingChoice {
  readonly number: string;
  readonly name: string;
}

let pickers = 0;

export class ListingPicker {
  readonly root = element("div", "playground-listings");
  readonly #toggle = element("button", "playground-listings__toggle");
  readonly #list = element("div", "playground-listings__list");
  readonly #lines = element("span", "playground-listings__lines");
  readonly #choose: (index: number) => void;
  #options: HTMLButtonElement[] = [];
  #selected = 0;

  constructor(choose: (index: number) => void) {
    this.#choose = choose;
    const id = `playground-listings-${++pickers}`;
    this.#toggle.type = "button";
    this.#toggle.setAttribute("aria-haspopup", "listbox");
    this.#toggle.setAttribute("aria-expanded", "false");
    this.#toggle.setAttribute("aria-controls", id);
    this.#toggle.append(this.#lines);
    this.#list.id = id;
    this.#list.setAttribute("role", "listbox");
    this.#list.setAttribute("aria-label", "Listings in this chapter");
    this.#list.hidden = true;
    this.root.append(this.#toggle, this.#list);
    this.#toggle.addEventListener("click", () =>
      this.#setOpen(this.#toggle.getAttribute("aria-expanded") !== "true", true),
    );
    this.#toggle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      this.#setOpen(true, true);
    });
    this.#list.addEventListener("keydown", (event) => this.#onKey(event));
    // On the root, so Escape closes the list wherever focus is in the picker; the panel's own Escape closes the panel
    // only when the list is closed.
    this.root.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || this.#list.hidden) return;
      event.stopPropagation();
      this.#setOpen(false, true);
    });
    // Tab out of the list closes it, so a list the keyboard left never stays open over the panel.
    this.root.addEventListener("focusout", (event) => {
      const next = event.relatedTarget;
      if (!this.#list.hidden && next instanceof Node && !this.root.contains(next)) this.#setOpen(false, false);
    });
    // A press outside the picker closes the list without taking focus from what the reader pressed.
    document.addEventListener("pointerdown", (event) => {
      if (!this.#list.hidden && !this.root.contains(event.target as Node)) this.#setOpen(false, false);
    });
  }

  /** Shows `choices` and marks the one at `selected` as the open listing. */
  set(choices: readonly ListingChoice[], selected: number): void {
    this.#selected = selected;
    const current = choices[selected];
    this.#lines.replaceChildren(
      element("span", "playground-listings__number", current?.number ?? ""),
      element("span", "playground-listings__name", current?.name ?? ""),
    );
    const single = choices.length < 2;
    this.root.dataset.single = String(single);
    this.#toggle.disabled = single;
    this.#setOpen(false, false);
    this.#options = choices.map((choice, i) => {
      const option = element("button", "playground-listings__option");
      option.type = "button";
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(i === selected));
      option.tabIndex = -1;
      option.append(
        element("span", "playground-listings__number", choice.number),
        element("span", "playground-listings__name", choice.name),
      );
      option.addEventListener("click", () => {
        this.#setOpen(false, true);
        if (i !== this.#selected) this.#choose(i);
      });
      return option;
    });
    this.#list.replaceChildren(...this.#options);
  }

  #setOpen(open: boolean, focus: boolean): void {
    this.#list.hidden = !open;
    this.#toggle.setAttribute("aria-expanded", String(open));
    if (!focus) return;
    if (open) this.#options[this.#selected]?.focus();
    else this.#toggle.focus();
  }

  #onKey(event: KeyboardEvent): void {
    const at = this.#options.indexOf(document.activeElement as HTMLButtonElement);
    const last = this.#options.length - 1;
    const next: Record<string, number> = {
      ArrowDown: Math.min(at + 1, last),
      ArrowUp: Math.max(at - 1, 0),
      Home: 0,
      End: last,
    };
    const target = next[event.key];
    if (target === undefined) return;
    event.preventDefault();
    this.#options[target]?.focus();
  }
}
