// The playground panel (book plan BK25, layout A). It reads the build's playground
// manifest and adds a "Try it" button to each listing whose example can run in the browser, and shows the header's
// Playground button when the page has one. Either button opens a panel docked beside the chapter: it shows the
// listing's code, its pin and, for a listing in tabs, every tab, and runs a runnable tab's example in the sandboxed
// frame of src/playground/host.ts against the model the reader picks (playground-model.ts). A tab whose SDK runs only in Node shows its code, its
// recorded run and the command that runs it locally, and no Run button.
//
// The panel's header and a second row under it stay in view while the code and the results scroll. The header holds the
// title, the listing picker and the buttons that hide the chapter, fold the panel and close it. The row holds the SDK
// tabs, each a mark and a short name, and the model picker, which one tab at a time offers or replaces with a line.
//
// The panel is resizable from a divider that a pointer drags and the arrow keys move; the width the reader chose is
// kept in localStorage. Without JavaScript, or when the manifest cannot load, the page shows no playground at all.

import { ICON_PATHS } from "../components/icons.js";
import { parseLines } from "../playground/editor/region.js";
import {
  availabilityOf,
  clampWidth,
  closesSheet,
  dividerRange,
  docks,
  editorFiles,
  isManifest,
  isPhone,
  KEY_STEP,
  localCommand,
  NOTE_KEY,
  type PanelManifest,
  readStored,
  sheetDrag,
  sheets,
  staysStretched,
  storedWidth,
  WIDTH_KEY,
  writeStored,
} from "../playground/panel-state.js";
import { NODE_MARK, sdkMark } from "../playground/sdk-marks.js";
import { element, icon, renderRun } from "./playground-dom.js";
import { addEditorTab, releaseDetachedEditors } from "./playground-editor-tab.js";
import {
  type ExerciseRequest,
  enhanceTrays,
  exerciseButtonsIn,
  exerciseCard,
  showExerciseButton,
} from "./playground-exercises.js";
import { type CardTarget, ListingCards } from "./playground-listing-card.js";
import { type ListingChoice, ListingPicker } from "./playground-listing-picker.js";
import { controllerFor, LOCAL_HARNESSES, type ModelController, runListing } from "./playground-model.js";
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

/** Listings shown together in the panel: never empty, so the group's first listing always exists. */
type Group = readonly [Listing, ...Listing[]];

/** The listings shown together with `listing`: every tab of its tab block, or the listing alone. */
function groupOf(listing: Listing): Group {
  const tabs = tabsOf(listing);
  const [head, ...rest] = tabs === null ? [] : listingsIn(tabs);
  return head === undefined ? [listing] : [head, ...rest];
}

/** The tab block `listing` sits in, or null for a listing alone: what decides the listing's group. */
function tabsOf(listing: Listing): HTMLElement | null {
  return listing.figure.closest<HTMLElement>(".tabs");
}

/** A listing's name in the panel: its tab's heading, or its caption's number and title. */
function nameOf(listing: Listing): string {
  const panel = listing.figure.closest<HTMLElement>(".tabs__panel");
  const heading = panel?.querySelector(".tabs__heading")?.textContent?.trim();
  if (heading) return heading;
  const caption = listing.figure.querySelector(".listing__caption");
  const number = caption?.querySelector(".listing__number")?.textContent?.trim() ?? "";
  return [number, titleOf(listing.figure)].filter(Boolean).join(" ") || listing.file;
}

const textOf = (root: Element, selector: string) => root.querySelector(selector)?.textContent?.trim() ?? "";

/** Whether the manifest holds an example for `listing`. */
const hasExample = (manifest: PanelManifest, listing: Pick<Listing, "file">) =>
  manifest.examples[listing.file] !== undefined;

/** Whether `listing`'s tab runs on the reader's local model: a runnable listing of any harness the playground bundles. */
function usesLocalModel(
  manifest: PanelManifest,
  listing: Pick<Listing, "file" | "harness">,
  models: ModelController,
): boolean {
  return hasExample(manifest, listing) && models.offersLocal && LOCAL_HARNESSES.has(listing.harness);
}

/** A listing's title as its caption reads, without the definitions that a glossary term in it carries for hovering. */
function titleOf(figure: HTMLElement): string {
  const title = figure.querySelector(".listing__title")?.cloneNode(true) as HTMLElement | undefined;
  for (const card of title?.querySelectorAll(".glossary-card") ?? []) card.remove();
  return title?.textContent?.trim() ?? "";
}

/** The text of the heading before `node`, looking up through its parents, without a leading section number. */
function headingBefore(node: Element): string | undefined {
  for (let up: Element | null = node; up !== null; up = up.parentElement) {
    for (let sibling = up.previousElementSibling; sibling !== null; sibling = sibling.previousElementSibling) {
      // A tab's own heading names its SDK, not the part of the chapter the tabs belong to.
      if (/^H[2-4]$/.test(sibling.tagName) && !sibling.classList.contains("tabs__heading")) {
        return sibling.textContent?.replace(/^\d+(\.\d+)*\s+/, "").trim() || undefined;
      }
    }
  }
  return undefined;
}

/**
 * How the listing picker names a group of listings: the number of its first listing, or the range of its tabs'
 * numbers, above a name. A group of tabs takes the heading it sits under, because its tabs are named for their SDKs; a
 * listing alone takes its own title.
 */
function choiceOf(group: Group): ListingChoice {
  const [first] = group;
  const numbers = group.map((member) => textOf(member.figure, ".listing__number").replace(/^Listing\s+/, ""));
  const last = numbers.at(-1);
  const range = numbers.length > 1 && last ? `Listings ${numbers[0]}–${last}` : `Listing ${numbers[0]}`;
  const title = titleOf(first.figure);
  const tabs = tabsOf(first);
  const name = tabs !== null ? (headingBefore(tabs) ?? title) : title;
  return { number: numbers[0] ? range : "Listing", name: name || first.file };
}

/** The mark that says an SDK's tab runs only in Node: a hexagon around an N, drawn by us. */
function nodeStrip(): HTMLElement {
  const strip = element("p", "playground__node-strip");
  strip.setAttribute("role", "note");
  const pill = element("span", "playground__node-pill");
  pill.append(icon(NODE_MARK), element("span", undefined, "Node only"));
  strip.append(
    pill,
    element("span", undefined, "Read-only: this SDK starts a process, so it cannot run in the browser."),
  );
  return strip;
}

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

/** One tab's content: a runnable example's code, pin and Run button, or a Node-only example's code, run and command. */
function tabContent(listing: Listing, manifest: PanelManifest, label: string, models: ModelController): HTMLElement {
  const content = element("div", "playground__tab-content");
  const entry = manifest.examples[listing.file];
  // A runnable tab shows the pin its bundle was built from, which the build checked against the caption's.
  const pin = entry?.pin ?? textOf(listing.figure, ".listing__pin");
  const meta = element("p", "playground__meta");
  meta.append(element("span", "playground__path", listing.file), element("span", "playground__pin", pin));
  const code = codeOf(listing, label);
  content.append(meta);
  // Every runnable tab uses the picker when the build ships a local model. A build without one says which model the tab
  // runs on, rather than offer a choice the reader cannot use.
  const local = usesLocalModel(manifest, listing, models);
  if (local) content.append(models.statusLine());
  else if (entry !== undefined) {
    content.append(element("p", "playground__model", "Model: the scripted model. This build ships no browser model."));
  }
  content.append(code);
  const files = editorFiles(manifest, listing.file, listing.harness);
  const lines = parseLines(listing.figure.dataset.playgroundLines);
  if (entry !== undefined && files !== undefined && lines !== undefined) {
    addEditorTab({
      content,
      code,
      file: listing.file,
      lines,
      label,
      bundle: entry.bundle,
      frame: manifest.frame,
      files,
      harness: listing.harness,
      models,
    });
    return content;
  }
  if (entry !== undefined) {
    addPlainRun(content, entry.bundle, manifest, listing.harness, models, local);
    return content;
  }
  const nodeOnly = availabilityOf(manifest, listing.file, listing.harness) === "node-only";
  content.append(
    nodeOnly
      ? nodeStrip()
      : element(
          "p",
          "playground__note",
          "This example is not in the playground yet. Its recorded run and the command that runs it on your machine follow.",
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

/** The Run button of a runnable example the editor cannot open: it runs the whole file as the book ships it. */
function addPlainRun(
  content: HTMLElement,
  bundle: string,
  manifest: PanelManifest,
  harness: string,
  models: ModelController,
  local: boolean,
): void {
  const note = element(
    "p",
    "playground__note",
    `Run starts the whole example file, with ${local ? "the model chosen above" : "the scripted model"}.`,
  );
  const run = element("button", "control playground__run");
  run.type = "button";
  run.append(icon(ICON_PATHS.play), element("span", undefined, "Run"));
  const results = element("div", "playground__results");
  results.setAttribute("aria-live", "polite");
  // A run marks Run aria-disabled rather than disabled, so it keeps focus: the setup dialog returns focus to it.
  run.addEventListener("click", async () => {
    if (run.getAttribute("aria-disabled") === "true") return;
    run.setAttribute("aria-disabled", "true");
    try {
      results.replaceChildren(element("p", "playground__status", "Running…"));
      const outcome = await runListing(bundle, {
        frameUrl: manifest.frame,
        container: content,
        harness,
        models,
        opener: run,
      });
      if (typeof outcome === "string") results.replaceChildren(element("p", "playground__status", outcome));
      else renderRun(results, outcome);
    } finally {
      run.removeAttribute("aria-disabled");
    }
  });
  content.append(note, run, results);
}

/**
 * The content of the playground opened from an exercise: the example's path and pin, the model line, and the editor on
 * the whole file, so an exercise can ask for a check or a script that no listing shows. The file has no listing on the
 * page to copy its code from, so the editor's own loading line stands in until it loads.
 */
function exerciseContent(request: ExerciseRequest, manifest: PanelManifest, models: ModelController): HTMLElement {
  const content = element("div", "playground__tab-content");
  const entry = manifest.examples[request.file];
  const meta = element("p", "playground__meta");
  meta.append(element("span", "playground__path", request.file), element("span", "playground__pin", entry?.pin ?? ""));
  content.append(meta);
  if (entry === undefined) return content;
  const local = usesLocalModel(manifest, request, models);
  if (local) content.append(models.statusLine());
  else
    content.append(element("p", "playground__model", "Model: the scripted model. This build ships no browser model."));
  const code = element("pre", "playground__loading", "Loading the example…");
  content.append(code);
  const files = editorFiles(manifest, request.file, request.harness);
  if (files === undefined) {
    code.remove();
    addPlainRun(content, entry.bundle, manifest, request.harness, models, local);
    return content;
  }
  addEditorTab({
    content,
    code,
    file: request.file,
    lines: { first: 1, last: Number.MAX_SAFE_INTEGER },
    label: request.name,
    bundle: entry.bundle,
    frame: manifest.frame,
    files,
    harness: request.harness,
    models,
    wholeFile: true,
  });
  return content;
}

/** The panel and its divider, built once and reused for every listing the reader opens. */
class Panel {
  readonly root = element("aside", "playground");
  readonly manifest: PanelManifest;
  /** The page's model choice, shared by every tab. */
  readonly models: ModelController;
  readonly #divider = element("div", "playground__divider");
  readonly #inner = element("div", "playground__inner");
  readonly #title = element("h2", "playground__title", "Playground");
  readonly #listings: ListingPicker;
  readonly #controls = element("div", "playground__controls");
  readonly #sdkGroup = element("div", "playground__controls-group playground__controls-group--sdk");
  readonly #tabs = element("div", "playground__tabs");
  readonly #modelGroup = element("div", "playground__controls-group playground__controls-group--model");
  readonly #picker: HTMLElement;
  readonly #modelFixed = element("p", "playground__model-fixed", "Scripted model");
  readonly #body = element("div", "playground__body");
  readonly #widen = element("button", "control playground__widen");
  readonly #fold = element("button", "control playground__fold");
  readonly #unfold = element("button", "control playground__unfold");
  readonly #openers = new Set<HTMLElement>();
  /** Every group of the page's listings that has a runnable one, in page order: what the listing picker offers. */
  #groups: Group[] = [];
  readonly #handle = element("div", "playground__handle");
  readonly #scrim = element("div", "playground-scrim");
  /** The group the panel shows now, or undefined while it is closed. */
  #shown: Group | undefined;
  readonly #cards = new ListingCards();
  readonly #targets = new WeakMap<HTMLElement, CardTarget>();
  #opener: HTMLElement | null = null;
  #width: number;

  constructor(manifest: PanelManifest) {
    this.manifest = manifest;
    this.models = controllerFor(manifest, {
      storage: storage(),
      search: location.search,
      host: this.root,
      events: window,
      phone: isPhone(screen, window.matchMedia("(pointer: coarse)").matches),
    });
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
    this.#widen.setAttribute("aria-label", "Hide the chapter");
    this.#widen.append(icon(ICON_PATHS.widen), element("span", "playground__widen-text", "Hide the chapter"));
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

    this.#listings = new ListingPicker((index) => {
      const group = this.#groups[index];
      if (group !== undefined) this.#choose(group);
    });
    const head = element("div", "playground__head");
    head.append(this.#title, this.#listings.root, this.#widen, this.#fold, close);

    // The row under the header: the SDK tabs, and the model the next Run uses. Each group has a small heading that says
    // what its control does, so a reader who has not met the playground knows what to choose.
    const sdkLabel = element("p", "playground__controls-label", "Choose an SDK");
    sdkLabel.id = "playground-sdk-label";
    this.#sdkGroup.append(sdkLabel, this.#tabs);
    const modelLabel = element("p", "playground__controls-label", "Model to run");
    modelLabel.id = "playground-model-label";
    this.#picker = this.models.picker();
    this.#modelFixed.hidden = true;
    this.#modelGroup.setAttribute("role", "group");
    this.#modelGroup.setAttribute("aria-labelledby", modelLabel.id);
    this.#modelGroup.append(modelLabel, this.#picker, this.#modelFixed);
    this.#controls.append(this.#sdkGroup, this.#modelGroup);

    this.#inner.append(head, this.#controls, this.#body);
    const rail = element("div", "playground__rail");
    rail.append(this.#unfold);
    // The sheet's handle sits above the header, and its scrim behind the sheet: both show only in a narrow window.
    this.#handle.setAttribute("aria-hidden", "true");
    this.#handle.append(element("span", "playground__grip"));
    this.#scrim.setAttribute("aria-hidden", "true");
    this.#scrim.hidden = true;
    this.root.append(this.#handle, this.#divider, rail, this.#inner);
    document.body.append(this.#scrim, this.root);

    close.addEventListener("click", () => this.close());
    this.#widen.addEventListener("click", () => this.#toggleWide());
    this.#fold.addEventListener("click", () => this.#setFolded(true));
    this.#unfold.addEventListener("click", () => this.#setFolded(false));
    this.root.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      // A tab's tip that shows, by hover or by focus, takes Escape before the panel does, wherever focus is.
      const tipped = this.#tabs.querySelector<HTMLElement>(
        '.playground__tab:is(:hover, :focus-visible):not([data-tip="off"])',
      );
      if (tipped !== null) tipped.dataset.tip = "off";
      else this.close();
    });
    this.#divider.addEventListener("keydown", (event) => this.#onDividerKey(event));
    this.#divider.addEventListener("pointerdown", (event) => this.#drag(event));
    this.#handle.addEventListener("pointerdown", (event) => this.#swipe(event));
    this.#scrim.addEventListener("click", () => this.close());
    window.addEventListener("resize", () => this.#apply());
  }

  /** The page's groups of listings with a runnable one, which the listing picker offers. */
  setGroups(groups: Group[]): void {
    this.#groups = groups;
  }

  /** A button that opens the panel: it names the panel it controls and says whether that panel is open from it. */
  register(opener: HTMLElement): void {
    opener.setAttribute("aria-controls", "playground");
    opener.setAttribute("aria-expanded", "false");
    this.#openers.add(opener);
  }

  /** Records the button that opened the panel and marks it, and no other opener, as expanded. */
  #markOpener(opener: HTMLElement): void {
    this.#opener = opener;
    for (const each of this.#openers) each.setAttribute("aria-expanded", String(each === opener));
  }

  /** Opens the panel on `listing`, with every tab of its group, the listing's own tab selected. */
  open(listing: Listing, opener: HTMLElement): void {
    this.#markOpener(opener);
    const group = groupOf(listing);
    // The group holds its own copies of the listings, so the opened one is found by its figure.
    this.#show(
      group,
      group.find((member) => member.figure === listing.figure),
    );
    this.root.hidden = false;
    document.documentElement.dataset.playgroundOpen = "";
    this.#setFolded(false, false);
    this.#title.focus();
  }

  /**
   * Opens the panel on an exercise's file: the exercise's card above the editor on the whole file. The listing picker
   * and the SDK tabs give way, because the panel shows one file; the card's "Back to the exercise" goes back to the
   * exercise and returns focus to the button that opened the panel.
   */
  openExercise(request: ExerciseRequest, opener: HTMLElement): void {
    this.#markOpener(opener);
    this.#listings.root.hidden = true;
    this.#sdkGroup.hidden = true;
    this.#tabs.replaceChildren();
    this.#tabs.removeAttribute("role");
    this.#tabs.removeAttribute("aria-labelledby");
    const card = exerciseCard(request, () => this.#backTo(request, opener));
    const content = exerciseContent(request, this.manifest, this.models);
    this.#body.replaceChildren(card.root, content);
    releaseDetachedEditors();
    // The card's Reset file is the editor's Reset, shown in the card: it presses that button and follows its state.
    const reset = content.querySelector<HTMLButtonElement>(".playground__reset");
    if (reset !== null) {
      card.reset.disabled = reset.disabled;
      new MutationObserver(() => {
        card.reset.disabled = reset.disabled;
      }).observe(reset, { attributes: true, attributeFilter: ["disabled"] });
      card.reset.addEventListener("click", () => reset.click());
    }
    this.#syncModel(request);
    this.root.hidden = false;
    document.documentElement.dataset.playgroundOpen = "";
    this.#setFolded(false, false);
    this.#title.focus();
  }

  /**
   * Takes the reader back to the exercise. Beside the chapter, that scrolls to the exercise and focuses its button.
   * Over it, the panel covers the exercise, so the panel closes, and closing returns focus to the same button.
   */
  #backTo(request: ExerciseRequest, opener: HTMLElement): void {
    const root = document.documentElement;
    const covers = root.dataset.playgroundDocked === "false" || root.dataset.playgroundWide !== undefined;
    if (covers) {
      this.close();
    } else {
      opener.focus();
    }
    request.item.scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }

  /**
   * Shows the group the listing picker chose. Its Try it button becomes the panel's opener, so Close returns focus to
   * the listing the reader was working on, not to the one the panel first opened on.
   */
  #choose(group: Group): void {
    const opener = [...this.#openers].find((each) => group.some((member) => member.figure.contains(each)));
    if (opener !== undefined) {
      this.#markOpener(opener);
    }
    this.#show(group, undefined);
  }

  /**
   * Shows `group` with the tab of `open` open, or its first tab: the listing picker's name, the SDK tabs and the tabs'
   * content.
   */
  #show(group: Group, open: Listing | undefined): void {
    const [first] = group;
    this.#listings.root.hidden = false;
    const at = this.#groups.findIndex((each) => each[0].figure === first.figure);
    this.#listings.set(this.#groups.map(choiceOf), Math.max(0, at));
    this.#tabs.replaceChildren();
    this.#body.replaceChildren();
    releaseDetachedEditors();
    this.#tabs.removeAttribute("role");
    this.#tabs.removeAttribute("aria-labelledby");
    if (group.length > 1) this.#renderTabs(group, open);
    else {
      this.#body.append(tabContent(first, this.manifest, nameOf(first), this.models));
      this.#syncModel(first);
    }
    this.#sdkGroup.hidden = group.length < 2;
    this.#shown = group;
    this.#syncCards();
  }

  /**
   * While the panel sits beside the chapter and shows a listing, the chapter holds a card in place of that listing. A
   * folded, widened or covering panel leaves the listing in place, because the reader cannot see it in the panel then.
   */
  #syncCards(): void {
    const root = document.documentElement;
    const beside =
      !this.root.hidden &&
      root.dataset.playgroundFolded === undefined &&
      root.dataset.playgroundWide === undefined &&
      docks(window.innerWidth);
    const group = this.#shown;
    // Keyed by the group's first figure, which the page keeps, not by the group, which open() builds afresh.
    let target = group === undefined ? undefined : this.#targets.get(group[0].figure);
    if (group !== undefined && target === undefined) {
      target = cardTarget(group);
      this.#targets.set(group[0].figure, target);
    }
    this.#cards.sync(target, beside);
  }

  /** Scrolls to the card that stands in for `target` when a card does. The browser cannot scroll to a hidden listing. */
  reveal(target: Element): boolean {
    return this.#cards.reveal(target);
  }

  /** Whether the chapter's card now stands in for `figure`, so the listing is not on the page to see. */
  conceals(figure: Element): boolean {
    return this.#cards.conceals(figure);
  }

  /**
   * Says what the model picker does for the open tab: it chooses the model of a tab that can use one, gives way to a
   * line that names the scripted model for a runnable tab that cannot, and leaves the row for a tab that does not run.
   */
  #syncModel(listing: Pick<Listing, "file" | "harness"> | undefined): void {
    const runnable = listing !== undefined && hasExample(this.manifest, listing);
    const local = listing !== undefined && usesLocalModel(this.manifest, listing, this.models);
    this.#modelGroup.hidden = !runnable;
    this.#picker.hidden = !local;
    this.#modelFixed.hidden = local;
  }

  close(): void {
    this.#shown = undefined;
    this.#cards.reset();
    this.root.hidden = true;
    delete this.root.dataset.stretched;
    delete document.documentElement.dataset.playgroundOpen;
    delete document.documentElement.dataset.playgroundWide;
    delete document.documentElement.dataset.playgroundFolded;
    this.#setWideLabel(false);
    for (const each of this.#openers) each.setAttribute("aria-expanded", "false");
    this.#apply();
    this.#opener?.focus();
  }

  /**
   * The tabs pattern the chapter's own tabs follow (tab-keys.ts): arrow keys move, and selection follows focus. The
   * tabs that run come first, in the chapter's order, and one line sets the tabs that cannot run apart after them.
   */
  #renderTabs(group: Group, open: Listing | undefined): void {
    const runs = (listing: Listing) => availabilityOf(this.manifest, listing.file, listing.harness) === "runnable";
    const ordered = [...group.filter(runs), ...group.filter((listing) => !runs(listing))];
    const selected = Math.max(0, open === undefined ? 0 : ordered.indexOf(open));
    this.#tabs.setAttribute("role", "tablist");
    this.#tabs.setAttribute("aria-labelledby", "playground-sdk-label");
    const tabs: HTMLElement[] = [];
    const panels: HTMLElement[] = [];
    const choose = (index: number, focus: boolean) => {
      selectTab(tabs, panels, index, focus);
      this.#syncModel(ordered[index]);
    };
    ordered.forEach((listing, i) => {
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
      const name = nameOf(listing);
      const mark = sdkMark(listing.harness, name);
      // A line sets the SDKs that cannot run in the browser apart from the ones that can.
      const previous = ordered[i - 1];
      if (availability !== "runnable" && previous !== undefined && runs(previous)) {
        tab.classList.add("playground__tab--apart");
      }
      tab.append(icon(mark.path, "playground__mark"), element("span", "playground__tab-name", mark.short));
      // The tab's name is the SDK's full name; its version, or why it does not run, is in a tip that shows on hover and
      // on keyboard focus and that Escape dismisses until the pointer or focus leaves.
      const tip = element("span", "playground__tab-tip");
      tip.id = `playground-tip-${i}`;
      tip.setAttribute("role", "tooltip");
      tip.append(element("span", undefined, name), element("span", "playground__tab-pin", status[availability]));
      tab.setAttribute("aria-label", name);
      tab.setAttribute("aria-describedby", tip.id);
      tab.append(tip);
      const panel = tabContent(listing, this.manifest, name, this.models);
      panel.id = `playground-panel-${i}`;
      panel.dataset.availability = availability;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      this.#body.append(panel);
      tab.addEventListener("click", () => choose(i, false));
      tab.addEventListener("keydown", (event) => {
        const next = nextTabIndex(event.key, i, tabs.length);
        if (next === undefined) return;
        event.preventDefault();
        choose(next, true);
      });
      for (const leave of ["pointerleave", "blur"]) tab.addEventListener(leave, () => delete tab.dataset.tip);
      this.#tabs.append(tab);
      tabs.push(tab);
      panels.push(panel);
    });
    choose(selected, false);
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
    const text = wide ? "Show the chapter" : "Hide the chapter";
    const label = this.#widen.querySelector("span");
    if (label) label.textContent = text;
    // A narrow panel hides the words and keeps the icon, so the name is set apart from them. The name itself says
    // the state, so the button is not also a pressed toggle, which would read the state twice.
    this.#widen.setAttribute("aria-label", text);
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
    root.dataset.playgroundSheet = sheets(viewport) ? "true" : "false";
    this.#scrim.hidden = this.root.hidden || !sheets(viewport);
    // A sheet has no rail to unfold from, so a panel folded at a wider window opens again as the window narrows.
    if (sheets(viewport) && root.dataset.playgroundFolded !== undefined) {
      this.#setFolded(false, false);
      return;
    }
    const range = dividerRange(viewport);
    this.#divider.setAttribute("aria-valuemin", String(range.min));
    this.#divider.setAttribute("aria-valuemax", String(range.max));
    this.#divider.setAttribute("aria-valuenow", String(Math.round((width / viewport) * 100)));
    this.#divider.setAttribute("aria-valuetext", `Playground ${width} pixels wide`);
    const open = !this.root.hidden;
    const folded = root.dataset.playgroundFolded !== undefined;
    const covers = open && !folded && (root.dataset.playgroundWide !== undefined || !docks(viewport));
    for (const child of document.body.children) {
      // The scrim is the sheet's own: it must take the tap that closes the sheet, so it stays out of the inert page.
      if (child !== this.root && child !== this.#scrim) (child as HTMLElement).inert = covers;
    }
    this.#syncCards();
  }

  /**
   * The handle's drag stretches the sheet to 95% of the window when pulled up, and shrinks it back when pulled down.
   * A drag down from the resting height closes the sheet: the sheet follows the finger, and letting go closes it when
   * it was dragged far enough or flicked fast enough (closesSheet), and otherwise settles back. Escape and Close also close it,
   * so the swipe is never the only way.
   */
  #swipe(event: PointerEvent): void {
    if (event.button !== 0) return;
    const sheet = this.root;
    const startY = event.clientY;
    const startAt = event.timeStamp;
    const stretched = sheet.dataset.stretched !== undefined;
    this.#handle.setPointerCapture(event.pointerId);
    sheet.dataset.dragging = "";
    // Only the finger that started the drag moves it, and only while the window still shows a sheet.
    const move = (moving: PointerEvent) => {
      if (moving.pointerId !== event.pointerId) return;
      const { height, drag } = sheetDrag(stretched, moving.clientY - startY, window.innerHeight);
      sheet.style.setProperty("--sheet-height", `${height}px`);
      sheet.style.setProperty("--sheet-drag", `${drag}px`);
    };
    const end = (ending: PointerEvent) => {
      if (ending.pointerId !== event.pointerId) return;
      this.#handle.removeEventListener("pointermove", move);
      this.#handle.removeEventListener("pointerup", end);
      this.#handle.removeEventListener("pointercancel", end);
      this.#handle.removeEventListener("lostpointercapture", end);
      delete sheet.dataset.dragging;
      const { height, drag: distance } = sheetDrag(stretched, ending.clientY - startY, window.innerHeight);
      sheet.style.removeProperty("--sheet-drag");
      sheet.style.removeProperty("--sheet-height");
      // A cancelled drag settles the sheet back to where it began.
      const keep = ending.type === "pointerup" ? staysStretched(height, window.innerHeight) : stretched;
      if (keep) sheet.dataset.stretched = "";
      else delete sheet.dataset.stretched;
      if (
        ending.type === "pointerup" &&
        sheets(window.innerWidth) &&
        closesSheet(distance, ending.timeStamp - startAt)
      ) {
        this.close();
      }
    };
    this.#handle.addEventListener("pointermove", move);
    this.#handle.addEventListener("pointerup", end);
    this.#handle.addEventListener("pointercancel", end);
    // Losing the pointer capture ends the drag as a cancel and settles the sheet. It happens when the window stops
    // showing the sheet mid-drag: the handle hides and no pointerup arrives.
    this.#handle.addEventListener("lostpointercapture", end);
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

/** What the chapter's card says about `group`: the picker's number and name for it, then its file or its tabs' names. */
function cardTarget(group: Group): CardTarget {
  const [first, ...rest] = group;
  const caption = first.figure.querySelector(".listing__caption") ?? first.figure;
  const path = textOf(caption, ".listing__path") || first.file;
  const meta =
    rest.length === 0
      ? [path, textOf(caption, ".listing__lines")].filter(Boolean).join(" · ")
      : `${group.length} SDKs: ${group.map(nameOf).join(", ")}`;
  const { number, name } = choiceOf(group);
  return { figures: [first.figure, ...rest.map((listing) => listing.figure)], text: { number, title: name, meta } };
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
    "The Try it button in a listing's caption runs that listing's example in your browser, in a playground beside the chapter. The Playground button at the top, or Try it in the toolbar at the foot of a phone's screen, opens it on this chapter's first runnable listing. Each recorded run stays beside its listing. To run code you change, the playground first downloads esbuild, a compiler, once: about 3 MB.",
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
  const exercises = exerciseButtonsIn(document);
  // The tray needs only JavaScript, not the playground's manifest.
  enhanceTrays(document, storage());
  if (listings.length === 0 && exercises.length === 0) return;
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
  const runnable = listings.filter((listing) => hasExample(manifest, listing));
  const first = runnable[0];
  // A chapter whose exercises name a runnable file has a panel for them even when none of its own listings run.
  const opensExercise = exercises.some((entry) => hasExample(manifest, entry));
  if (first === undefined && !opensExercise) {
    for (const entry of exercises) showExerciseButton(entry, manifest, () => undefined);
    return;
  }
  const panel = new Panel(manifest);
  // The listing picker offers each tab block once, and each listing outside one, in page order.
  const seen = new Set<Element>();
  const groups: Group[] = [];
  for (const listing of runnable) {
    const key = tabsOf(listing) ?? listing.figure;
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push(groupOf(listing));
  }
  panel.setGroups(groups);
  for (const listing of runnable) {
    listing.figure.querySelector(".listing__caption")?.append(tryButton(listing, panel));
  }
  // Whether the reader can see `figure`, or sees the selected tab of the card that stands in for its tab block: a closed
  // tab's listing is never the one the header's button opens.
  const onPage = (figure: HTMLElement) =>
    figure.offsetParent !== null ||
    (panel.conceals(figure) && figure.closest<HTMLElement>(".tabs__panel")?.hidden !== true);
  // The header's Playground button and, on a phone, the toolbar's Try it button.
  const openers =
    first === undefined ? [] : [...document.querySelectorAll<HTMLButtonElement>("[data-playground-button]")];
  for (const opener of openers) {
    opener.hidden = false;
    panel.register(opener);
    // The first runnable listing the reader can see, so a closed tab's listing is never the one that opens.
    opener.addEventListener("click", () => {
      const listing = runnable.find((each) => onPage(each.figure)) ?? first;
      if (listing !== undefined) panel.open(listing, opener);
    });
  }
  for (const entry of exercises) {
    showExerciseButton(entry, manifest, (request, opener) => panel.openExercise(request, opener));
    if (hasExample(manifest, entry)) panel.register(entry.button);
  }
  if (first !== undefined) addNote(first);
  // A link into this page to a listing the playground shows scrolls to the listing's card, which stands where the
  // listing was. The browser still follows the link, so the address and history update. Clicks that open the link
  // elsewhere, download it or were already handled by another script are left alone, as in tabs.ts.
  const toCard = (hash: string): boolean => {
    let id: string;
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch {
      // A malformed escape in a link is not a target.
      return false;
    }
    const target = id === "" ? null : document.getElementById(id);
    return target !== null && panel.reveal(target);
  };
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href*='#']") : null;
    if (!link || link.hasAttribute("download") || (link.target !== "" && link.target !== "_self")) return;
    if (link.pathname === window.location.pathname && link.origin === window.location.origin) toCard(link.hash);
  });
  // Going back or forward to a listing's address, with the panel docked on it, finds the card too.
  window.addEventListener("hashchange", () => toCard(window.location.hash));
}

void start();
