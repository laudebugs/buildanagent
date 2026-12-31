/**
 * A browser shell with no browser, for tests: it serves scripted pages and records what it did. It keeps the whole
 * contract, so code that works with it relies on nothing a real shell lacks.
 */
import type {
  ActionRefusal,
  ActionRefused,
  ApprovedUpload,
  BlindTextFill,
  BrowserPartition,
  BrowserShellAdapter,
  ClickDone,
  DrawerState,
  ElementClick,
  ElementTarget,
  HandoffState,
  NavigateResult,
  NavigateTarget,
  Obstacle,
  PageChange,
  PageScroll,
  PageSnapshot,
  PreventedEffect,
  ScrollDone,
  SessionReadySignal,
  SnapshotNode,
  SnapshotOptions,
  TextEntry,
  TextEntryDone,
  VerifiedOrigin,
} from "../adapter.js";
import { isHttpsOrigin } from "../sites.js";

/** What a page does when an element is clicked, or when Enter is pressed in a field. */
export interface FakeEffect {
  /** The address of another scripted page that opens. */
  readonly opens?: string;
  /** True when that page wants a new window, as a link with `target="_blank"` does. */
  readonly wantsNewWindow?: boolean;
  /**
   * What it sets off outside the page. After a `dialog`, `opens` opens only when the person chooses OK, as in
   * `if (confirm("Really delete?")) location = …`. A click on a file field opens the file picker without an entry here.
   */
  readonly setsOff?: PreventedEffect;
  /** True when it sets that off about 10 ms after the click, once the call has probably resolved. */
  readonly comesLater?: boolean;
  /** The accessible name of a password field that becomes an ordinary one, as "Show password" does it. */
  readonly showsPassword?: string;
}

/**
 * What a page changes while it stays open, as a script on it can. Each element keeps its `ref`. The change reaches only
 * the elements of the page itself, and none in a frame.
 */
export interface FakePageChange {
  /** What an element becomes, by the accessible name that it had before. */
  readonly elements?: Readonly<Record<string, Partial<Pick<SnapshotNode, "role" | "name" | "value" | "isPassword">>>>;
  /** Why a person can't use an element from now on, by the accessible name that it now has. */
  readonly unusable?: FakePage["unusable"];
  /** What gets in the way. Any other obstacle stays. */
  readonly obstacle?: Obstacle;
  /**
   * The accessible name of an element that the page gives the focus to. The fake ignores it, because it presses Enter
   * only in the field that a call names.
   */
  readonly movesFocusTo?: string;
}

/**
 * One page, by its address, as a test scripts it. `fakeShell()` serves it as written. If you write `servePage()` for a
 * shell of your own, build a page that behaves as these fields say.
 */
export interface FakePage {
  /** The full address, such as `https://shop.example/cart`. */
  readonly url: string;
  /** The HTTP status. The default is 200. */
  readonly status?: number;
  /** The elements, in order. The shell gives each its `ref`. */
  readonly nodes?: readonly Omit<SnapshotNode, "ref">[];
  /**
   * The accessible names of the buttons in `nodes` that are file fields, such as `<input type="file">`. Browsers give a
   * file field the role `button`, so its role alone doesn't tell. Every other button takes no file.
   */
  readonly fileFields?: readonly string[];
  /**
   * How many characters a text field takes, by its accessible name. The page cuts off the rest, as `maxlength` does it.
   * A browser doesn't apply `maxlength` to a value that a script sets, so if you write `servePage()`, let the page cut
   * the value in an `input` listener too.
   */
  readonly maxLengths?: Readonly<Record<string, number>>;
  /**
   * What a field really is, by its accessible name: a text area, a list to choose from, or another element that a person
   * can edit, such as one with `contenteditable`. A field that isn't named here is a plain `<input>`. The fake shows
   * them all alike.
   */
  readonly fieldKinds?: Readonly<Record<string, "textarea" | "list" | "editable">>;
  /** The choices of each list that `fieldKinds` names, by its accessible name. */
  readonly choices?: Readonly<Record<string, readonly string[]>>;
  /** What a click on an element does, by the element's accessible name. Without an entry, the page only notices it. */
  readonly onClick?: Readonly<Record<string, FakeEffect>>;
  /** What Enter does in a field, by its accessible name. */
  readonly onEnter?: Readonly<Record<string, FakeEffect>>;
  /** What the page changes as soon as an ordinary text is in a field, by the field's accessible name. */
  readonly onInput?: Readonly<Record<string, FakePageChange>>;
  /** What the page changes once a fill, an upload or an action has begun. */
  readonly changesDuringCall?: FakePageChange;
  /**
   * Why a person can't use an element, by its accessible name: it is disabled, another element covers it, or it is a
   * field that can only be read. The suite names only elements of the page itself here, and none in a frame.
   */
  readonly unusable?: Readonly<Record<string, "disabled" | "covered" | "read_only">>;
  /**
   * The tick boxes and radio buttons that the page hides behind a drawn one, by their accessible names. Each still stands
   * in a snapshot, but a click at its place doesn't reach it, as with `pointer-events: none`. The value says what label
   * it has: its own, which can be seen (`label_visible`) or not (`label_hidden`), or none. Then `labelOf` names the other
   * box of the page to which a visible label belongs that stands beside this one and has this one's name as its text. An
   * entry in `unusable` for such a box means its label too.
   */
  readonly hiddenBoxes?: Readonly<Record<string, "label_visible" | "label_hidden" | { readonly labelOf: string }>>;
  /**
   * The accessible names of the tick boxes and radio buttons that the page lays over a drawn one, so transparent that
   * nobody sees them, as with `opacity: 0`. A click there reaches the box itself. None has a label. The fake clicks them
   * as any other box.
   */
  readonly transparentBoxes?: readonly string[];
  /**
   * How many times the height of the window the page has. The default is 1. The page's last element is in its last
   * window, and all others are in the first.
   */
  readonly heightInWindows?: number;
  /**
   * True for a page that its server sends with `Content-Security-Policy: sandbox` without `allow-same-origin`. A
   * browser gives it no site, whatever its address says.
   */
  readonly isSandboxed?: boolean;
  /** The frames on the page, in order. The fake lists their elements after the page's own. */
  readonly frames?: readonly FakeFrame[];
  /** Everything that is in the way as soon as the page has loaded. */
  readonly obstacles?: readonly Obstacle[];
  /** What else gets in the way once the page is open, so only a snapshot reports it. */
  readonly obstacleAfterLoad?: Obstacle;
  /** The address of another scripted page that this one redirects to. */
  readonly redirectsTo?: string;
  /** The cookies the page sets for its own host, by name, each with `HttpOnly`. */
  readonly cookies?: Readonly<Record<string, string>>;
  /** The name of a cookie the page asks for. A profile that doesn't send it gets status 401 and an empty page. */
  readonly needsCookie?: string;
  /** The address of another scripted page that this one moves to by itself, as a script on it could. */
  readonly movesTo?: string;
  /**
   * Another address of the same site, which the page shows as soon as it is open without a load, as a script does it
   * with `history.pushState()`. Its elements stay, each with its `ref`.
   */
  readonly changesAddressTo?: string;
  /**
   * When the page moves. Left out, it moves as soon as it is open. When true, it stays until a fill, an upload or an
   * action has begun, so that the move falls between the shell's check and what it does.
   */
  readonly movesDuringCall?: boolean;
  /** True for a page whose server answers about 100 ms late. */
  readonly loadsSlowly?: boolean;
  /** True for a page that never finishes loading. */
  readonly neverLoads?: boolean;
  /**
   * True for a page whose load fails, as it does when the network breaks off. The profile then shows an empty page at
   * its address.
   */
  readonly failsToLoad?: boolean;
}

/** A frame inside a page or inside another frame, with elements of its own. */
export interface FakeFrame extends Pick<FakePage, "url" | "nodes" | "fileFields" | "maxLengths" | "frames"> {
  /**
   * What a click on an element of the frame does, as `FakePage.onClick` says it for the page. The suite uses only
   * `setsOff`, and `opens` together with `wantsNewWindow`.
   */
  readonly onClick?: FakePage["onClick"];
  /**
   * True for a frame that is sandboxed without `allow-same-origin`, as `<iframe sandbox>` does it. A browser gives it
   * no site, whatever its address says, and none to the frames inside it.
   */
  readonly isSandboxed?: boolean;
  /** What the frame moves to by itself once a fill, an upload or an action has begun. Everything around it stays. */
  readonly movesDuringCallTo?: FakeFrame;
}

/** The options of `fakeShell()`. */
export interface FakeShellOptions {
  /** The shell's name. The default is `fake`. */
  readonly kind?: string;
  /** The pages it can open. `servePage()` adds more. */
  readonly pages?: readonly FakePage[];
}

/** A `BrowserShellAdapter` that a test scripts and then reads back. */
export interface FakeShell extends BrowserShellAdapter {
  /** Adds a page, or replaces the one with the same address. */
  servePage(page: FakePage): void;
  /**
   * Goes back to the page that the profile showed before, as a person does with the browser's button. The page comes
   * back as it was left, with what its fields held, and each element has a new `ref`. Throws when there is none.
   */
  goBack(partition: BrowserPartition): void;
  /** Changes the page that a profile shows now, as a script on it can. Nothing loads. */
  changePage(partition: BrowserPartition, change: FakePageChange): void;
  /**
   * Each password that was typed and stayed whole, and what the page kept of each ordinary text, with the accessible
   * name of the field. The next snapshot holds it as the field's value.
   */
  readonly typed: readonly { readonly field: string; readonly text: string }[];
  /** Each file that was uploaded, with the accessible name of its field. */
  readonly uploaded: readonly { readonly field: string; readonly artifactPath: string }[];
  /** The accessible name of each element that was clicked. A click on a box's own label counts as one on the box. */
  readonly clicked: readonly string[];
  /** The accessible name of each field in which Enter was pressed. */
  readonly enterPressedIn: readonly string[];
  /** How far down the shown page is scrolled: 0 at its top, and 1 after the height of one window. */
  scrollPosition(partition: BrowserPartition): number;
  /** Each address that was opened in the person's own browser. */
  readonly openedExternally: readonly string[];
  /** The last state given to `setDrawerState()` without its signal, or `undefined` before the first. */
  readonly drawer: Omit<DrawerState, "signal"> | undefined;
  /** Each handoff that the window shows now: at most one for each profile. */
  readonly shownHandoffs: readonly Omit<HandoffState, "signal">[];
}

/** A page as one profile shows it, with the refs its elements got when it opened. */
interface OpenPage {
  /** A page that changes its address or anything else replaces it with a copy. */
  page: FakePage;
  readonly document: OpenDocument;
  scrollPosition: number;
}

/** What a page or a frame shows. */
interface OpenDocument {
  readonly script: FakePage | FakeFrame;
  /** The site that a browser gives it, or the text `null`. */
  readonly site: string;
  readonly isSandboxed: boolean;
  /** The sites of the frames it is in, as `SnapshotNode.frames` lists them. Empty for the page itself. */
  readonly frameSites: readonly string[];
  readonly elements: readonly OpenElement[];
  frames: readonly OpenDocument[];
}

interface OpenElement {
  readonly isFileField: boolean;
  /** How many characters the field takes, or `undefined` when it takes any number. */
  readonly maxLength: number | undefined;
  /** A fill, a text or a click replaces it with a copy that holds the new value. */
  node: SnapshotNode;
}

/** A document and that of every frame below it. */
const documentsIn = (document: OpenDocument): readonly OpenDocument[] => [
  document,
  ...document.frames.flatMap(documentsIn),
];

/** The document that holds the element: the page's own, or that of a frame below it. */
const documentOf = (pageDocument: OpenDocument, element: OpenElement): OpenDocument =>
  documentsIn(pageDocument).find(({ elements }) => elements.includes(element)) ?? pageDocument;

/** The elements of a document and of every frame below it. */
const elementsOf = (document: OpenDocument): readonly OpenElement[] =>
  documentsIn(document).flatMap(({ elements }) => elements);

/** The addresses of frames whose content comes from the page around them, so a browser gives them its site. */
const ADDRESSES_WITHOUT_SITE: readonly string[] = ["about:blank", "about:srcdoc"];

/** The site that a browser gives a document at `url`, inside a frame of `around` or on its own. */
function siteOf(url: string, isSandboxed: boolean, around: OpenDocument | undefined): string {
  if (isSandboxed) return "null";
  if (around !== undefined && ADDRESSES_WITHOUT_SITE.includes(url)) return around.site;
  return new URL(url).origin;
}

/** The roles whose value says whether they are ticked. */
const TICKED_ROLES: readonly string[] = ["checkbox", "radio", "switch"];
/** The roles of elements that take a text, unless the script makes them a list. */
const TEXT_ROLES: readonly string[] = ["textbox", "searchbox", "combobox", "spinbutton"];

const refusedFor = (reason: ActionRefusal): ActionRefused => ({ isDone: false, reason });

/** Every obstacle that a page has now. */
const obstaclesOn = ({ obstacles = [], obstacleAfterLoad }: FakePage): readonly Obstacle[] =>
  obstacleAfterLoad === undefined ? obstacles : [...obstacles, obstacleAfterLoad];

/** The list that a choice belongs to, or `undefined` for any other element. */
function listOf({ elements }: OpenDocument, element: OpenElement): OpenElement | undefined {
  if (element.node.role !== "option") return undefined;
  return elements.slice(0, elements.indexOf(element)).findLast(({ node }) => node.role !== "option");
}

/** The nodes of a page or a frame, each list followed by its choices. */
function scriptedNodes(script: FakePage | FakeFrame): readonly Omit<SnapshotNode, "ref">[] {
  const { nodes = [] } = script;
  const choices = "choices" in script ? (script.choices ?? {}) : {};
  return nodes.flatMap((node) => [node, ...(choices[node.name] ?? []).map((name) => ({ role: "option", name }))]);
}

/** As many redirects as Chromium follows before it gives up. A page may move by itself as often. */
const MAX_REDIRECTS = 20;

/** How long a page with `loadsSlowly` takes. */
const SLOW_LOAD_MS = 100;

/** Waits for a page with `loadsSlowly`. When `signal` aborts meanwhile, it rejects at once. */
function slowAnswer(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, SLOW_LOAD_MS);
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** Settles only when `signal` aborts, as a page that never loads does. */
function abortOf(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

class ScriptedShell implements FakeShell {
  readonly kind: string;
  readonly typed: { field: string; text: string }[] = [];
  readonly uploaded: { field: string; artifactPath: string }[] = [];
  readonly clicked: string[] = [];
  readonly enterPressedIn: string[] = [];
  readonly openedExternally: string[] = [];
  drawer: Omit<DrawerState, "signal"> | undefined;
  private readonly pages = new Map<string, FakePage>();
  private readonly openPages = new Map<BrowserPartition, OpenPage>();
  /** The pages that each profile has left, the latest last. */
  private readonly leftPages: Readonly<Record<BrowserPartition, OpenPage[]>> = { public: [], auth: [] };
  /** The cookie names that each host has set, by profile and without the port, which browsers ignore for cookies. */
  private readonly cookies = { public: new Map<string, Set<string>>(), auth: new Map<string, Set<string>>() };
  private readonly listeners = new Set<(origin: VerifiedOrigin) => void>();
  private readonly handoffs = new Map<BrowserPartition, Omit<HandoffState, "signal">>();
  private lastRef = 0;

  constructor({ kind = "fake", pages = [] }: FakeShellOptions) {
    this.kind = kind;
    for (const page of pages) this.servePage(page);
  }

  servePage(page: FakePage): void {
    const { url, changesAddressTo } = page;
    if (changesAddressTo !== undefined && new URL(changesAddressTo).origin !== new URL(url).origin) {
      throw new Error(`a page at ${url} can't change its address to another site without a load`);
    }
    this.pages.set(page.url, page);
  }

  goBack(partition: BrowserPartition): void {
    const left = this.leftPages[partition].pop();
    if (left === undefined) throw new Error(`the ${partition} profile showed no page before this one`);
    for (const element of elementsOf(left.document)) element.node = { ...element.node, ref: this.nextRef() };
    this.openPages.set(partition, left);
    this.report(partition, left.page.url, "brought_back");
  }

  changePage(partition: BrowserPartition, change: FakePageChange): void {
    const open = this.currentPage(partition);
    for (const element of open.document.elements) {
      element.node = { ...element.node, ...change.elements?.[element.node.name] };
    }
    const { obstacle, unusable } = change;
    open.page = {
      ...open.page,
      unusable: { ...open.page.unusable, ...unusable },
      obstacles: [...(open.page.obstacles ?? []), ...(obstacle === undefined ? [] : [obstacle])],
    };
  }

  async navigate({ partition, url, signal }: NavigateTarget): Promise<NavigateResult> {
    signal?.throwIfAborted();
    const scripted = this.pageAfterRedirects(url);
    if (scripted.neverLoads) return abortOf(signal);
    if (scripted.loadsSlowly) await slowAnswer(signal);
    if (scripted.failsToLoad) {
      this.openFailed(partition, scripted);
      throw new Error(`${url} failed to load`);
    }
    const { page } = this.openWithMoves(partition, scripted);
    return { finalUrl: page.url, status: page.status ?? 200, obstacles: page.obstacles ?? [] };
  }

  async setDrawerState({ signal, ...state }: DrawerState): Promise<void> {
    signal?.throwIfAborted();
    if (state.url !== undefined) {
      await this.navigate({ partition: "auth", url: state.url, ...(signal === undefined ? {} : { signal }) });
    }
    this.drawer = state;
  }

  onVerifiedOriginChanged(listener: (origin: VerifiedOrigin) => void): () => void {
    // Each call registers its own entry, so the same function given twice is removed one call at a time.
    const entry = (origin: VerifiedOrigin) => listener(origin);
    this.listeners.add(entry);
    return () => {
      this.listeners.delete(entry);
    };
  }

  get shownHandoffs(): readonly Omit<HandoffState, "signal">[] {
    return [...this.handoffs.values()];
  }

  async setHandoffState({ signal, ...state }: HandoffState): Promise<void> {
    signal?.throwIfAborted();
    if (state.obstacle === undefined) this.handoffs.delete(state.partition);
    else this.handoffs.set(state.partition, state);
  }

  async snapshotAccessibility({ partition, maxNodes, signal }: SnapshotOptions): Promise<PageSnapshot> {
    signal?.throwIfAborted();
    if (maxNodes !== undefined && (!Number.isInteger(maxNodes) || maxNodes < 0)) {
      throw new Error("maxNodes must be a whole number, 0 or more");
    }
    const { page, document } = this.currentPage(partition);
    const nodes = elementsOf(document).map(({ node }) => node);
    return {
      url: page.url,
      ...(document.site === "null" ? { isWithoutSite: true } : {}),
      ...(page.failsToLoad ? { hasLoadFailed: true } : {}),
      nodes: nodes.slice(0, maxNodes),
      isTruncated: maxNodes !== undefined && nodes.length > maxNodes,
      obstacles: obstaclesOn(page),
    };
  }

  async blindInsertText({ text, signal, ...target }: BlindTextFill): Promise<void> {
    signal?.throwIfAborted();
    const field = this.elementFor(target);
    if (field.node.isPassword !== true) throw new Error(`${target.targetRef} is not a password field`);
    if (text.slice(0, field.maxLength) !== text) {
      field.node = { ...field.node, value: "" };
      throw new Error(`the page changed the text in ${target.targetRef}, so the field is empty again`);
    }
    field.node = { ...field.node, value: text };
    this.typed.push({ field: field.node.name, text });
  }

  async blindUploadApprovedFile({ artifactPath, signal, ...target }: ApprovedUpload): Promise<void> {
    signal?.throwIfAborted();
    const field = this.elementFor(target);
    if (!field.isFileField) throw new Error(`${target.targetRef} is not a file field`);
    this.uploaded.push({ field: field.node.name, artifactPath });
  }

  async clickElement(target: ElementClick): Promise<ClickDone | ActionRefused> {
    target.signal?.throwIfAborted();
    this.startCallOn(target.partition);
    const element = this.usableElement(target);
    if ("reason" in element) return element;
    const { name } = element.node;
    const open = this.currentPage(target.partition);
    this.clicked.push(name);
    if (element.isFileField) return { isDone: true, prevented: ["file_picker"] };
    this.tickOrChoose(open, element);
    const { script } = documentOf(open.document, element);
    return this.carryOut(script.onClick?.[name], target);
  }

  async enterText({ text, pressEnter, ...target }: TextEntry): Promise<TextEntryDone | ActionRefused> {
    target.signal?.throwIfAborted();
    this.startCallOn(target.partition);
    const field = this.usableTextField(target);
    if ("reason" in field) return field;
    const { page } = this.currentPage(target.partition);
    const { name } = field.node;
    const kept = text.slice(0, field.maxLength);
    field.node = { ...field.node, value: kept };
    this.typed.push({ field: name, text: kept });
    this.changePage(target.partition, page.onInput?.[name] ?? {});
    const typed: TextEntryDone = { isDone: true, holdsText: field.node.value === text };
    if (!pressEnter) return typed;
    // The page may have answered the text with anything, so the field is checked again.
    const fieldAfterText = this.usableTextField(target);
    if ("reason" in fieldAfterText) return { ...typed, enterRefused: fieldAfterText.reason };
    if (!typed.holdsText) return { ...typed, enterRefused: "element_changed" };
    this.enterPressedIn.push(name);
    return { ...typed, ...(await this.carryOut(page.onEnter?.[name], target)) };
  }

  async scrollPage(scroll: PageScroll): Promise<ScrollDone | ActionRefused> {
    scroll.signal?.throwIfAborted();
    if (!("direction" in scroll)) this.startCallOn(scroll.partition);
    const refusal = "direction" in scroll ? this.refusalOfSites(scroll, []) : this.refusalOfTarget(scroll);
    if (refusal !== undefined) return refusal;
    const open = this.currentPage(scroll.partition);
    const before = open.scrollPosition;
    const last = (open.page.heightInWindows ?? 1) - 1;
    if ("direction" in scroll) {
      open.scrollPosition = Math.min(last, Math.max(0, before + (scroll.direction === "down" ? 1 : -1)));
    } else {
      open.scrollPosition = open.document.elements.at(-1)?.node.ref === scroll.targetRef ? last : 0;
    }
    return { isDone: true, hasMoved: open.scrollPosition !== before };
  }

  scrollPosition(partition: BrowserPartition): number {
    return this.currentPage(partition).scrollPosition;
  }

  async readSessionReadySignal(
    host: string,
    { signal }: { readonly signal?: AbortSignal } = {},
  ): Promise<SessionReadySignal> {
    signal?.throwIfAborted();
    const hostname = host.replace(/:\d+$/, "");
    return { cookieNames: [...(this.cookies.auth.get(hostname) ?? [])] };
  }

  async openExternal(url: string, { signal }: { readonly signal?: AbortSignal } = {}): Promise<void> {
    signal?.throwIfAborted();
    this.openedExternally.push(url);
  }

  private pageAfterRedirects(url: string): FakePage {
    let nextUrl = url;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const page = this.pages.get(nextUrl);
      if (page === undefined) throw new Error(`no page is scripted for ${nextUrl}`);
      if (page.redirectsTo === undefined) return page;
      nextUrl = page.redirectsTo;
    }
    throw new Error(`${url} redirects more than ${MAX_REDIRECTS} times`);
  }

  /** The pages that follow `page` as soon as it is open, found before it opens so that a gap in the script rejects. */
  private movesAfter(page: FakePage): readonly FakePage[] {
    const moves: FakePage[] = [];
    let last = page;
    while (last.movesTo !== undefined && !last.movesDuringCall) {
      if (moves.length === MAX_REDIRECTS) throw new Error(`${page.url} moves more than ${MAX_REDIRECTS} times`);
      last = this.pageAfterRedirects(last.movesTo);
      moves.push(last);
    }
    return moves;
  }

  /** Opens a page. It then changes its address and follows its moves, until something else opens in the profile. */
  private openWithMoves(partition: BrowserPartition, page: FakePage): OpenPage {
    const moves = this.movesAfter(this.asServed(partition, page));
    const first = this.open(partition, page);
    queueMicrotask(() => {
      let current = first;
      this.changeAddress(partition, current);
      for (const next of moves) {
        const isRefused = current.page.movesTo === undefined;
        if (isRefused || this.openPages.get(partition) !== current) return;
        current = this.open(partition, next);
        this.changeAddress(partition, current);
      }
    });
    return first;
  }

  /** Shows an empty page at the address that failed to load. */
  private openFailed(partition: BrowserPartition, { url }: FakePage): void {
    this.open(partition, { url, failsToLoad: true });
  }

  /** The page as the profile gets it: with status 401 and empty when it asks for a cookie the profile lacks. */
  private asServed(partition: BrowserPartition, page: FakePage): FakePage {
    const { needsCookie, url } = page;
    const isRefused =
      needsCookie !== undefined && !this.cookies[partition].get(new URL(url).hostname)?.has(needsCookie);
    return isRefused ? { url, status: 401 } : page;
  }

  /** Puts the page in the profile, stores its cookies there and reports the new address. */
  private open(partition: BrowserPartition, scripted: FakePage): OpenPage {
    const { hostname } = new URL(scripted.url);
    const names = this.cookies[partition].get(hostname) ?? new Set();
    const page = this.asServed(partition, scripted);
    for (const name of Object.keys(page.cookies ?? {})) names.add(name);
    this.cookies[partition].set(hostname, names);
    const open: OpenPage = { page, document: this.openDocument(page), scrollPosition: 0 };
    const left = this.openPages.get(partition);
    if (left !== undefined) this.leftPages[partition].push(left);
    this.openPages.set(partition, open);
    this.report(partition, page.url, "loaded");
    return open;
  }

  /** Gives an open page the address that its script asks for, and loads nothing. */
  private changeAddress(partition: BrowserPartition, open: OpenPage): void {
    const { changesAddressTo } = open.page;
    if (changesAddressTo === undefined || this.openPages.get(partition) !== open) return;
    open.page = { ...open.page, url: changesAddressTo };
    this.report(partition, changesAddressTo, "address_changed");
  }

  private report(partition: BrowserPartition, url: string, change: PageChange): void {
    const { host, protocol } = new URL(url);
    const origin: VerifiedOrigin = { url, host, isHttps: protocol === "https:", partition, change };
    for (const listener of [...this.listeners]) listener(origin);
  }

  /** Gives a `ref` to each element of a page or a frame, and to those of every frame below it. */
  private openDocument(script: FakePage | FakeFrame, around?: OpenDocument): OpenDocument {
    const { url, fileFields = [], maxLengths = {}, frames = [] } = script;
    const isSandboxed = script.isSandboxed === true || around?.isSandboxed === true;
    const site = siteOf(url, isSandboxed, around);
    const frameSites = around === undefined ? [] : [...around.frameSites, site];
    const elements = scriptedNodes(script).map((node) => ({
      isFileField: node.role === "button" && fileFields.includes(node.name),
      maxLength: maxLengths[node.name],
      node: { ref: this.nextRef(), ...node, ...(around === undefined ? {} : { frames: frameSites }) },
    }));
    const document: OpenDocument = { script, site, isSandboxed, frameSites, elements, frames: [] };
    document.frames = frames.map((frame) => this.openDocument(frame, document));
    return document;
  }

  /** Moves each frame whose script says so. The refs of every other element stay as they are. */
  private moveFrames(document: OpenDocument): void {
    document.frames = document.frames.map((frame) => {
      // Only a page's own document has no frame's script, and it is in no list of frames.
      const { movesDuringCallTo } = frame.script as FakeFrame;
      if (movesDuringCallTo !== undefined) return this.openDocument(movesDuringCallTo, document);
      this.moveFrames(frame);
      return frame;
    });
  }

  private nextRef(): string {
    this.lastRef += 1;
    return `e${this.lastRef}`;
  }

  private currentPage(partition: BrowserPartition): OpenPage {
    const open = this.openPages.get(partition);
    if (open === undefined) throw new Error(`the ${partition} profile shows no page yet`);
    return open;
  }

  /** Does what the script of the shown page has for the moment when a call begins. */
  private startCallOn(partition: BrowserPartition): void {
    const { movesTo, movesDuringCall, changesDuringCall } = this.currentPage(partition).page;
    if (changesDuringCall !== undefined) this.changePage(partition, changesDuringCall);
    if (movesTo !== undefined && movesDuringCall) this.openWithMoves(partition, this.pageAfterRedirects(movesTo));
    this.moveFrames(this.currentPage(partition).document);
  }

  /** Why an action may not happen on these sites, or `undefined` when it may. `frames` are those of its element. */
  private refusalOfSites(
    { partition, site }: { readonly partition: BrowserPartition; readonly site: string },
    frames: readonly string[],
    sitesAround: readonly string[] = [],
  ): ActionRefused | undefined {
    const shown = [this.currentPage(partition).document.site, ...frames];
    const isExpected = shown.join(" > ") === [...sitesAround, site].join(" > ");
    const isAllowed = partition === "auth" ? shown.every(isHttpsOrigin) : !shown.includes("null");
    return isExpected && isAllowed ? undefined : refusedFor("site_changed");
  }

  /** Why an action may not use its element, or `undefined` when it may. */
  private refusalOfTarget(target: ElementClick): ActionRefused | undefined {
    const { page } = this.currentPage(target.partition);
    const node = this.elementWith(target)?.node;
    if (node === undefined) return refusedFor("element_gone");
    const siteRefusal = this.refusalOfSites(target, node.frames ?? [], target.sitesAround);
    if (siteRefusal !== undefined) return siteRefusal;
    const { role, name } = target.expected;
    if (node.role !== role || node.name !== name) return refusedFor("element_changed");
    const { expectedValue } = target;
    if (expectedValue !== undefined && node.value !== expectedValue) return refusedFor("element_changed");
    const isStopped = obstaclesOn(page).some(({ kind }) => target.refuseAt.includes(kind));
    return isStopped ? refusedFor("obstacle") : undefined;
  }

  private elementWith({ partition, targetRef }: ElementTarget): OpenElement | undefined {
    return elementsOf(this.currentPage(partition).document).find(({ node }) => node.ref === targetRef);
  }

  /** The element of an action that a person could click too, or why the action may not use it. */
  private usableElement(target: ElementClick): OpenElement | ActionRefused {
    const refusal = this.refusalOfTarget(target);
    if (refusal !== undefined) return refusal;
    const element = this.elementWith(target);
    if (element === undefined) return refusedFor("element_gone");
    const { page, document } = this.currentPage(target.partition);
    const isDisabledOrCovered = (used: OpenElement | undefined) => {
      const problem = used === undefined ? undefined : page.unusable?.[used.node.name];
      return problem === "disabled" || problem === "covered";
    };
    const label = page.hiddenBoxes?.[element.node.name];
    if (label !== undefined && label !== "label_visible") return refusedFor("not_usable");
    return isDisabledOrCovered(element) || isDisabledOrCovered(listOf(document, element))
      ? refusedFor("not_usable")
      : element;
  }

  /** The field of an action into which a person could type, or why the action may not use it. */
  private usableTextField(target: ElementTarget): OpenElement | ActionRefused {
    const field = this.usableElement(target);
    if ("reason" in field) return field;
    const { page } = this.currentPage(target.partition);
    const { name, role, isPassword } = field.node;
    const isList = page.fieldKinds?.[name] === "list";
    const isReadOnly = page.unusable?.[name] === "read_only";
    const takesText = TEXT_ROLES.includes(role) && !isList && !isReadOnly && isPassword !== true;
    return takesText ? field : refusedFor("not_usable");
  }

  /** Changes what a tick box, a radio button or a list holds after a click on it or on one of its choices. */
  private tickOrChoose({ document }: OpenPage, clicked: OpenElement): void {
    const { role, name, value } = clicked.node;
    const { elements } = document;
    const list = listOf(document, clicked);
    if (list !== undefined) list.node = { ...list.node, value: name };
    if (!TICKED_ROLES.includes(role)) return;
    // A page's script puts all its radio buttons in one group, of which only one is chosen.
    if (role === "radio") {
      for (const element of elements) {
        if (element.node.role === "radio") element.node = { ...element.node, value: "false" };
      }
    }
    clicked.node = { ...clicked.node, value: role !== "radio" && value === "true" ? "false" : "true" };
  }

  /** Does what the page's script says for a click or for Enter, except what a shell stops. */
  private async carryOut(
    effect: FakeEffect | undefined,
    { partition, signal }: Pick<ElementTarget, "partition" | "signal">,
  ): Promise<ClickDone> {
    // `showsPassword` changes nothing here, because the fake keeps the field marked in any case.
    const { opens, setsOff, comesLater } = effect ?? {};
    if (setsOff !== undefined) return comesLater ? { isDone: true } : { isDone: true, prevented: [setsOff] };
    if (opens !== undefined) {
      const opened = this.pageAfterRedirects(opens);
      if (opened.failsToLoad) {
        this.openFailed(partition, opened);
        return { isDone: true, hasLoadFailed: true };
      }
      await this.navigate({ partition, url: opens, ...(signal === undefined ? {} : { signal }) });
    }
    return { isDone: true };
  }

  /**
   * The element that a fill or an upload names, on the page as it is after any move that the call sets off. Throws when
   * the profile, a site or the ref is wrong.
   */
  private elementFor(target: Omit<BlindTextFill, "text" | "signal">): OpenElement {
    const { partition, targetRef, site, sitesAround } = target;
    // The type allows only `auth`, but a caller in plain JavaScript can pass anything.
    if (partition !== "auth") throw new Error("the shell types and uploads only in the auth profile");
    this.startCallOn(partition);
    const { page, document } = this.currentPage(partition);
    const expectedSites = [...sitesAround, site];
    if (document.site !== expectedSites[0] || !isHttpsOrigin(document.site)) {
      throw new Error(`the page at ${page.url} is not on ${expectedSites[0]} over https`);
    }
    const siteWithoutHttps = expectedSites.find((expectedSite) => !isHttpsOrigin(expectedSite));
    if (siteWithoutHttps !== undefined) throw new Error(`${siteWithoutHttps} is not an https origin`);
    const element = elementsOf(document).find(({ node }) => node.ref === targetRef);
    if (element === undefined) throw new Error(`the page has no element ${targetRef}`);
    const shown = [document.site, ...(element.node.frames ?? [])].join(" > ");
    const expected = expectedSites.join(" > ");
    if (shown !== expected) throw new Error(`the element ${targetRef} is in ${shown}, not in ${expected}`);
    return element;
  }
}

/**
 * Makes a shell that opens the pages a test scripts, and records what it did there: each text, file, click and Enter,
 * and each address it opened outside. It rejects for an address that no page is scripted for.
 */
export function fakeShell(options: FakeShellOptions = {}): FakeShell {
  return new ScriptedShell(options);
}
