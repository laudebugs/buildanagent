// The playground panel (book plan BK25, layout A). It reads the build's playground
// manifest and adds a "Try it" button to each listing whose example can run in the browser, and shows the header's
// Playground button when the page has one. Either button opens a panel docked beside the chapter: it shows the
// listing's code, its pin and, for a listing in tabs, every tab, and runs a runnable tab's example in the sandboxed
// frame of src/playground/host.ts against the scripted model. A tab whose SDK runs only in Node shows its code, its
// recorded run and the command that runs it locally, and no Run button.
//
// The panel is resizable from a divider that a pointer drags and the arrow keys move; the width the reader chose is
// kept in localStorage. Without JavaScript, or when the manifest cannot load, the page shows no playground at all.

import { ICON_PATHS } from "../components/icons.js";
import { type PlaygroundRun, runInFrame } from "../playground/host.js";
import {
  availabilityOf,
  clampWidth,
  dividerRange,
  docks,
  isManifest,
  KEY_STEP,
  localCommand,
  NOTE_KEY,
  type PanelManifest,
  readStored,
  storedWidth,
  WIDTH_KEY,
  writeStored,
} from "../playground/panel-state.js";
import { nextTabIndex, selectTab } from "./tab-keys.js";

const MANIFEST_URL = "/playground/manifest.json";

/** The page's localStorage, or undefined where reading it throws. */
function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** An element with its class and text, the one way this script builds markup: never from HTML strings. */
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG = "http://www.w3.org/2000/svg";

/** A small stroke icon, hidden from screen readers, which read the button's text. */
function icon(path: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "playground-icon");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const shape = document.createElementNS(SVG, "path");
  shape.setAttribute("d", path);
  svg.append(shape);
  return svg;
}

/** A listing figure the build marked with its file and harness. */
interface Listing {
  readonly figure: HTMLElement;
  readonly file: string;
  readonly harness: string;
}

function listingOf(figure: HTMLElement): Listing | undefined {
  const file = figure.dataset.playgroundFile;
  const harness = figure.dataset.playgroundHarness;
  return file && harness ? { figure, file, harness } : undefined;
}

/** The marked listings inside `root`, in page order. */
function listingsIn(root: ParentNode): Listing[] {
  return [...root.querySelectorAll<HTMLElement>("figure[data-playground-file]")]
    .map(listingOf)
    .filter((found): found is Listing => found !== undefined);
}

/** The listings shown together with `listing`: every tab of its tab block, or the listing alone. */
function groupOf(listing: Listing): Listing[] {
  const tabs = listing.figure.closest<HTMLElement>(".tabs");
  return tabs === null ? [listing] : listingsIn(tabs);
}

/** A listing's name in the panel: its tab's heading, or its caption's number and title. */
function nameOf(listing: Listing): string {
  const panel = listing.figure.closest<HTMLElement>(".tabs__panel");
  const heading = panel?.querySelector(".tabs__heading")?.textContent?.trim();
  if (heading) return heading;
  const caption = listing.figure.querySelector(".listing__caption");
  const number = caption?.querySelector(".listing__number")?.textContent?.trim() ?? "";
  const title = caption?.querySelector(".listing__title")?.textContent?.trim() ?? "";
  return [number, title].filter(Boolean).join(" ") || listing.file;
}

const textOf = (root: Element, selector: string) => root.querySelector(selector)?.textContent?.trim() ?? "";

/** A copy of part of the page, with its ids removed so the page keeps each id once. */
function withoutIds<T extends Element>(copy: T): T {
  for (const node of copy.querySelectorAll("[id]")) node.removeAttribute("id");
  return copy;
}

/** The listing's code panel, copied without ids or links, so the copy repeats nothing the page already names. */
function codeOf(listing: Listing, label: string): HTMLElement {
  const original = listing.figure.querySelector<HTMLElement>("pre.listing__code");
  const copy = (original?.cloneNode(true) as HTMLElement | undefined) ?? element("pre", "listing__code");
  for (const marker of copy.querySelectorAll("a.annotation-marker")) marker.remove();
  withoutIds(copy);
  copy.setAttribute("aria-label", `Code of ${label}`);
  copy.tabIndex = 0;
  return copy;
}

/**
 * The recorded run beside a listing, as a static list of all its events, or undefined when it has none. The panel
 * shows it whole, without the page's step controls, which stay with the run beside the listing.
 */
function replayOf(listing: Listing): HTMLElement | undefined {
  const replay = listing.figure.closest(".listing-replay")?.querySelector(".replay__events");
  if (!replay) return undefined;
  const copy = withoutIds(replay.cloneNode(true) as HTMLElement);
  for (const node of copy.querySelectorAll<HTMLElement>("[data-future], [hidden]")) {
    node.removeAttribute("data-future");
    node.hidden = false;
  }
  return copy;
}

/** What a run reported, as a list a screen reader reads in order: every check says "held" or "failed" in words. */
function renderRun(target: HTMLElement, run: PlaygroundRun): void {
  target.replaceChildren();
  const held = run.checks.filter((check) => check.ok).length;
  const failed = run.checks.length - held;
  const summary =
    run.status === "done"
      ? `Finished: ${held} ${held === 1 ? "check" : "checks"} held${failed ? `, ${failed} failed and caught` : ""}.`
      : run.status === "timeout"
        ? "Stopped: the example did not finish in time."
        : `Stopped with an error: ${run.error ?? "unknown"}`;
  target.append(element("p", `playground__status playground__status--${run.status}`, summary));
  if (run.checks.length > 0) {
    const list = element("ol", "playground__checks");
    for (const check of run.checks) {
      const item = element("li", check.ok ? "playground__check" : "playground__check playground__check--failed");
      item.append(element("span", "playground__verdict", check.ok ? "Held" : "Failed"), ` ${check.message}`);
      list.append(item);
    }
    target.append(list);
  }
  if (run.logs.length > 0) {
    const details = element("details", "playground__logs");
    details.append(element("summary", undefined, `Console (${run.logs.length} lines)`));
    const pre = element("pre", "playground__log");
    pre.textContent = run.logs.map((log) => (log.level === "log" ? log.text : `${log.level}: ${log.text}`)).join("\n");
    details.append(pre);
    target.append(details);
  }
}

/** One tab's content: a runnable example's code, pin and Run button, or a Node-only example's code, run and command. */
function tabContent(listing: Listing, manifest: PanelManifest, label: string): HTMLElement {
  const content = element("div", "playground__tab-content");
  const entry = manifest.examples[listing.file];
  // A runnable tab shows the pin its bundle was built from, which the build checked against the caption's.
  const pin = entry?.pin ?? textOf(listing.figure, ".listing__pin");
  const meta = element("p", "playground__meta");
  meta.append(element("span", "playground__path", listing.file), element("span", "playground__pin", pin));
  content.append(meta, codeOf(listing, label));
  if (entry !== undefined) {
    const note = element("p", "playground__note", "Run starts the whole example file, with the scripted model.");
    const run = element("button", "control playground__run");
    run.type = "button";
    run.append(icon(ICON_PATHS.play), element("span", undefined, "Run"));
    const results = element("div", "playground__results");
    results.setAttribute("aria-live", "polite");
    run.addEventListener("click", async () => {
      run.disabled = true;
      results.replaceChildren(element("p", "playground__status", "Running…"));
      const outcome = await runInFrame(entry.bundle, { frameUrl: manifest.frame, container: content });
      renderRun(results, outcome);
      run.disabled = false;
    });
    content.append(note, run, results);
    return content;
  }
  const nodeOnly = availabilityOf(manifest, listing.file, listing.harness) === "node-only";
  content.append(
    element(
      "p",
      "playground__note",
      nodeOnly
        ? "This SDK runs only in Node, so the browser cannot run it. Its recorded run and the command that runs it on your machine follow."
        : "This example is not in the playground yet. Its recorded run and the command that runs it on your machine follow.",
    ),
  );
  const replay = replayOf(listing);
  if (replay) {
    const box = element("div", "playground__replay");
    box.append(element("p", "playground__label", "Recorded run"), replay);
    content.append(box);
  }
  const command = localCommand(listing.harness);
  const row = element("p", "playground__command");
  const copy = element("button", "control", "Copy command");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(command);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select the command to copy it";
    }
  });
  row.append(element("code", undefined, command), copy);
  content.append(row);
  return content;
}

/** The panel and its divider, built once and reused for every listing the reader opens. */
class Panel {
  readonly root = element("aside", "playground");
  readonly manifest: PanelManifest;
  readonly #divider = element("div", "playground__divider");
  readonly #inner = element("div", "playground__inner");
  readonly #title = element("h2", "playground__title", "Playground");
  readonly #subject = element("p", "playground__subject");
  readonly #tabs = element("div", "playground__tabs");
  readonly #body = element("div", "playground__body");
  readonly #widen = element("button", "control playground__widen");
  readonly #fold = element("button", "control playground__fold");
  readonly #unfold = element("button", "control playground__unfold");
  readonly #openers = new Set<HTMLElement>();
  #opener: HTMLElement | null = null;
  #width: number;

  constructor(manifest: PanelManifest) {
    this.manifest = manifest;
    this.root.id = "playground";
    this.root.setAttribute("aria-labelledby", "playground-title");
    this.root.hidden = true;
    this.#title.id = "playground-title";
    this.#title.tabIndex = -1;
    this.#width = clampWidth(storedWidth(storage()), window.innerWidth);

    this.#divider.setAttribute("role", "separator");
    this.#divider.setAttribute("aria-orientation", "vertical");
    this.#divider.setAttribute("aria-controls", "playground");
    this.#divider.setAttribute("aria-label", "Resize the playground");
    this.#divider.tabIndex = 0;

    this.#widen.type = "button";
    this.#widen.setAttribute("aria-pressed", "false");
    this.#widen.append(icon(ICON_PATHS.widen), element("span", undefined, "Hide the chapter"));
    this.#fold.type = "button";
    this.#fold.setAttribute("aria-label", "Fold the playground to the side");
    this.#fold.append(icon(ICON_PATHS.fold));
    this.#unfold.type = "button";
    this.#unfold.setAttribute("aria-label", "Show the playground");
    this.#unfold.setAttribute("aria-expanded", "false");
    this.#unfold.append(icon(ICON_PATHS.widen));
    const close = element("button", "control playground__close");
    close.type = "button";
    close.setAttribute("aria-label", "Close the playground");
    close.append(icon(ICON_PATHS.close));

    const head = element("div", "playground__head");
    const titles = element("div", "playground__titles");
    titles.append(this.#title, this.#subject);
    head.append(titles, this.#widen, this.#fold, close);
    this.#inner.append(head, this.#tabs, this.#body);
    const rail = element("div", "playground__rail");
    rail.append(this.#unfold);
    this.root.append(this.#divider, rail, this.#inner);
    document.body.append(this.root);

    close.addEventListener("click", () => this.close());
    this.#widen.addEventListener("click", () => this.#toggleWide());
    this.#fold.addEventListener("click", () => this.#setFolded(true));
    this.#unfold.addEventListener("click", () => this.#setFolded(false));
    this.root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.close();
    });
    this.#divider.addEventListener("keydown", (event) => this.#onDividerKey(event));
    this.#divider.addEventListener("pointerdown", (event) => this.#drag(event));
    window.addEventListener("resize", () => this.#apply());
  }

  /** A button that opens the panel: it names the panel it controls and says whether that panel is open from it. */
  register(opener: HTMLElement): void {
    opener.setAttribute("aria-controls", "playground");
    opener.setAttribute("aria-expanded", "false");
    this.#openers.add(opener);
  }

  /** Opens the panel on `listing`, with every tab of its group, the listing's own tab selected. */
  open(listing: Listing, opener: HTMLElement): void {
    this.#opener = opener;
    for (const each of this.#openers) each.setAttribute("aria-expanded", String(each === opener));
    const group = groupOf(listing);
    this.#subject.textContent = group.length > 1 ? nameOf(listing) : `${nameOf(listing)} · ${listing.file}`;
    this.#tabs.replaceChildren();
    this.#body.replaceChildren();
    // The group holds its own copies of the listings, so the opened one is found by its figure.
    const selected = Math.max(
      0,
      group.findIndex((member) => member.figure === listing.figure),
    );
    if (group.length > 1) this.#renderTabs(group, selected);
    else this.#body.append(tabContent(listing, this.manifest, nameOf(listing)));
    this.root.hidden = false;
    document.documentElement.dataset.playgroundOpen = "";
    this.#setFolded(false, false);
    this.#title.focus();
  }

  close(): void {
    this.root.hidden = true;
    delete document.documentElement.dataset.playgroundOpen;
    delete document.documentElement.dataset.playgroundWide;
    delete document.documentElement.dataset.playgroundFolded;
    this.#setWideLabel(false);
    for (const each of this.#openers) each.setAttribute("aria-expanded", "false");
    this.#apply();
    this.#opener?.focus();
  }

  /** The tabs pattern the chapter's own tabs follow (tab-keys.ts): arrow keys move, and selection follows focus. */
  #renderTabs(group: Listing[], selected: number): void {
    this.#tabs.setAttribute("role", "tablist");
    this.#tabs.setAttribute("aria-label", "SDK");
    const tabs: HTMLElement[] = [];
    const panels: HTMLElement[] = [];
    group.forEach((listing, i) => {
      const tab = element("button", "playground__tab");
      tab.type = "button";
      tab.id = `playground-tab-${i}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", `playground-panel-${i}`);
      const availability = availabilityOf(this.manifest, listing.file, listing.harness);
      const status = {
        runnable: this.manifest.examples[listing.file]?.pin ?? "",
        "not-yet": "Not here yet",
        "node-only": "Node only",
      };
      tab.append(
        element("span", undefined, nameOf(listing)),
        element("span", "playground__tab-pin", status[availability]),
      );
      const panel = tabContent(listing, this.manifest, nameOf(listing));
      panel.id = `playground-panel-${i}`;
      panel.dataset.availability = availability;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      this.#body.append(panel);
      tab.addEventListener("click", () => selectTab(tabs, panels, i, false));
      tab.addEventListener("keydown", (event) => {
        const next = nextTabIndex(event.key, i, tabs.length);
        if (next === undefined) return;
        event.preventDefault();
        selectTab(tabs, panels, next, true);
      });
      this.#tabs.append(tab);
      tabs.push(tab);
      panels.push(panel);
    });
    selectTab(tabs, panels, selected, false);
  }

  #toggleWide(): void {
    const wide = document.documentElement.dataset.playgroundWide === undefined;
    this.#setWideLabel(wide);
    if (wide) document.documentElement.dataset.playgroundWide = "";
    else delete document.documentElement.dataset.playgroundWide;
    this.#apply();
  }

  /** Says whether the chapter is hidden, on the button that hides and shows it. */
  #setWideLabel(wide: boolean): void {
    this.#widen.setAttribute("aria-pressed", String(wide));
    const label = this.#widen.querySelector("span");
    if (label) label.textContent = wide ? "Show the chapter" : "Hide the chapter";
  }

  /** Folds the panel to a narrow rail beside the chapter, or brings it back; focus follows the button that remains. */
  #setFolded(folded: boolean, focus = true): void {
    if (folded) document.documentElement.dataset.playgroundFolded = "";
    else delete document.documentElement.dataset.playgroundFolded;
    this.#inner.hidden = folded;
    this.#unfold.setAttribute("aria-expanded", String(!folded));
    this.#apply();
    if (focus) (folded ? this.#unfold : this.#title).focus();
  }

  /** Remembers the width; `store` is false while a drag is under way, so storage is written once, when it ends. */
  #setWidth(width: number, store = true): void {
    this.#width = clampWidth(width, window.innerWidth);
    if (store) writeStored(storage(), WIDTH_KEY, String(this.#width));
    this.#apply();
  }

  /**
   * Puts the width on the page, where the stylesheet reads it, and on the divider for assistive technology. While the
   * open panel covers the page (a narrow window, or the chapter hidden), the rest of the page is inert, so the
   * keyboard and screen readers stay in the panel.
   */
  #apply(): void {
    const viewport = window.innerWidth;
    const width = clampWidth(this.#width, viewport);
    const root = document.documentElement;
    root.style.setProperty("--playground-width", `${width}px`);
    root.dataset.playgroundDocked = docks(viewport) ? "true" : "false";
    const range = dividerRange(viewport);
    this.#divider.setAttribute("aria-valuemin", String(range.min));
    this.#divider.setAttribute("aria-valuemax", String(range.max));
    this.#divider.setAttribute("aria-valuenow", String(Math.round((width / viewport) * 100)));
    this.#divider.setAttribute("aria-valuetext", `Playground ${width} pixels wide`);
    const open = !this.root.hidden;
    const folded = root.dataset.playgroundFolded !== undefined;
    const covers = open && !folded && (root.dataset.playgroundWide !== undefined || !docks(viewport));
    for (const child of document.body.children) {
      if (child !== this.root) (child as HTMLElement).inert = covers;
    }
  }

  /** Arrow keys move the divider: left widens the playground, right narrows it; Home and End go to the limits. */
  #onDividerKey(event: KeyboardEvent): void {
    const widths: Record<string, number> = {
      ArrowLeft: this.#width + KEY_STEP,
      ArrowRight: this.#width - KEY_STEP,
      Home: window.innerWidth,
      End: 0,
    };
    const next = widths[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.#setWidth(next);
  }

  /** The main button of a pointer (a mouse, a pen or a finger) drags the divider; the width is stored when it ends. */
  #drag(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    this.#divider.setPointerCapture(event.pointerId);
    const move = (moving: PointerEvent) => this.#setWidth(window.innerWidth - moving.clientX, false);
    const stop = () => {
      this.#divider.removeEventListener("pointermove", move);
      this.#divider.removeEventListener("pointerup", stop);
      this.#divider.removeEventListener("pointercancel", stop);
      this.#setWidth(this.#width);
    };
    this.#divider.addEventListener("pointermove", move);
    this.#divider.addEventListener("pointerup", stop);
    this.#divider.addEventListener("pointercancel", stop);
  }
}

/** A "Try it" button for a runnable listing's caption; its accessible name starts with the words it shows. */
function tryButton(listing: Listing, panel: Panel): HTMLButtonElement {
  const button = element("button", "control playground-try");
  button.type = "button";
  button.setAttribute("aria-label", `Try it: ${nameOf(listing)}`);
  button.append(icon(ICON_PATHS.play), element("span", undefined, "Try it"));
  panel.register(button);
  button.addEventListener("click", () => panel.open(listing, button));
  return button;
}

/** The note that explains the playground's two ways in, before the first runnable listing, until the reader dismisses it. */
function addNote(first: Listing): void {
  if (readStored(storage(), NOTE_KEY) === "true") return;
  const note = element("aside", "playground-note");
  note.setAttribute("aria-label", "About the playground");
  const text = element(
    "p",
    undefined,
    "Try it, in a listing's caption, runs that listing's example in your browser, in a playground beside the chapter. The Playground button at the top opens it on this chapter's first runnable listing. Each recorded run stays beside its listing.",
  );
  const dismiss = element("button", "control playground-note__dismiss");
  dismiss.type = "button";
  dismiss.setAttribute("aria-label", "Dismiss this note");
  dismiss.append(icon(ICON_PATHS.close));
  dismiss.addEventListener("click", () => {
    writeStored(storage(), NOTE_KEY, "true");
    note.remove();
  });
  note.append(text, dismiss);
  const anchor = first.figure.closest(".tabs, .listing-replay") ?? first.figure;
  anchor.before(note);
}

async function start(): Promise<void> {
  const listings = listingsIn(document);
  if (listings.length === 0) return;
  let manifest: unknown;
  try {
    const response = await fetch(MANIFEST_URL);
    if (!response.ok) return;
    manifest = await response.json();
  } catch {
    // A manifest that cannot load turns the playground off by design: the page then reads as it does without it.
    return;
  }
  if (!isManifest(manifest)) return;
  const runnable = listings.filter((listing) => manifest.examples[listing.file] !== undefined);
  const first = runnable[0];
  if (first === undefined) return;
  const panel = new Panel(manifest);
  for (const listing of runnable) {
    listing.figure.querySelector(".listing__caption")?.append(tryButton(listing, panel));
  }
  const header = document.querySelector<HTMLButtonElement>("[data-playground-button]");
  if (header) {
    header.hidden = false;
    panel.register(header);
    // The first runnable listing the reader can see, so a closed tab's listing is never the one that opens.
    header.addEventListener("click", () =>
      panel.open(runnable.find((listing) => listing.figure.offsetParent !== null) ?? first, header),
    );
  }
  addNote(first);
}

void start();
