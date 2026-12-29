/**
 * A browser shell with no browser, for tests: it serves scripted pages and records what it did. It keeps the whole
 * contract, so code that works with it relies on nothing a real shell lacks.
 */
import type {
  ApprovedUpload,
  BlindTextFill,
  BrowserPartition,
  BrowserShellAdapter,
  DrawerState,
  HandoffState,
  NavigateResult,
  NavigateTarget,
  Obstacle,
  PageChange,
  PageSnapshot,
  SessionReadySignal,
  SnapshotNode,
  SnapshotOptions,
  VerifiedOrigin,
} from "../adapter.js";
import { isHttpsOrigin } from "../sites.js";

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
  /**
   * True for a page that its server sends with `Content-Security-Policy: sandbox` without `allow-same-origin`. A
   * browser gives it no site, whatever its address says.
   */
  readonly isSandboxed?: boolean;
  /** The frames on the page, in order. The fake lists their elements after the page's own. */
  readonly frames?: readonly FakeFrame[];
  /** What is in the way as soon as the page has loaded. */
  readonly obstacle?: Obstacle;
  /** What gets in the way once the page is open, so only a snapshot reports it. */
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
   * When the page moves. Left out, it moves as soon as it is open. When true, it stays until a fill or an upload into
   * it has begun, so that the move falls between the shell's check and its typing.
   */
  readonly movesDuringFill?: boolean;
  /** True for a page that never finishes loading. */
  readonly neverLoads?: boolean;
}

/** A frame inside a page or inside another frame, with elements of its own. */
export interface FakeFrame extends Pick<FakePage, "url" | "nodes" | "fileFields" | "maxLengths" | "frames"> {
  /**
   * True for a frame that is sandboxed without `allow-same-origin`, as `<iframe sandbox>` does it. A browser gives it
   * no site, whatever its address says, and none to the frames inside it.
   */
  readonly isSandboxed?: boolean;
  /** What the frame moves to by itself once a fill or an upload into the page has begun. Everything around it stays. */
  readonly movesDuringFillTo?: FakeFrame;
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
  /**
   * Each text that was typed and stayed whole, with the accessible name of its field. The next snapshot holds it as the
   * field's value.
   */
  readonly typed: readonly { readonly field: string; readonly text: string }[];
  /** Each file that was uploaded, with the accessible name of its field. */
  readonly uploaded: readonly { readonly field: string; readonly artifactPath: string }[];
  /** Each address that was opened in the person's own browser. */
  readonly openedExternally: readonly string[];
  /** The last state given to `setDrawerState()` without its signal, or `undefined` before the first. */
  readonly drawer: Omit<DrawerState, "signal"> | undefined;
  /** Each handoff that the window shows now: at most one for each profile. */
  readonly shownHandoffs: readonly Omit<HandoffState, "signal">[];
}

/** A page as one profile shows it, with the refs its elements got when it opened. */
interface OpenPage {
  /** A page that changes its address replaces it with a copy that has the new one. */
  page: FakePage;
  readonly document: OpenDocument;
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
  /** A fill replaces it with a copy that holds the text. */
  node: SnapshotNode;
}

/** The elements of a document and of every frame below it. */
const elementsOf = ({ elements, frames }: OpenDocument): readonly OpenElement[] => [
  ...elements,
  ...frames.flatMap(elementsOf),
];

/** The addresses of frames whose content comes from the page around them, so a browser gives them its site. */
const ADDRESSES_WITHOUT_SITE: readonly string[] = ["about:blank", "about:srcdoc"];

/** The site that a browser gives a document at `url`, inside a frame of `around` or on its own. */
function siteOf(url: string, isSandboxed: boolean, around: OpenDocument | undefined): string {
  if (isSandboxed) return "null";
  if (around !== undefined && ADDRESSES_WITHOUT_SITE.includes(url)) return around.site;
  return new URL(url).origin;
}

/** As many redirects as Chromium follows before it gives up. A page may move by itself as often. */
const MAX_REDIRECTS = 20;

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

  async navigate({ partition, url, signal }: NavigateTarget): Promise<NavigateResult> {
    signal?.throwIfAborted();
    const scripted = this.pageAfterRedirects(url);
    if (scripted.neverLoads) return abortOf(signal);
    const { page } = this.openWithMoves(partition, scripted);
    return {
      finalUrl: page.url,
      status: page.status ?? 200,
      ...(page.obstacle === undefined ? {} : { obstacle: page.obstacle }),
    };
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
    const obstacle = page.obstacleAfterLoad ?? page.obstacle;
    return {
      url: page.url,
      ...(document.site === "null" ? { isWithoutSite: true } : {}),
      nodes: nodes.slice(0, maxNodes),
      isTruncated: maxNodes !== undefined && nodes.length > maxNodes,
      ...(obstacle === undefined ? {} : { obstacle }),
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
    while (last.movesTo !== undefined && !last.movesDuringFill) {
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
    const open: OpenPage = { page, document: this.openDocument(page) };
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
    const { url, nodes = [], fileFields = [], maxLengths = {}, frames = [] } = script;
    const isSandboxed = script.isSandboxed === true || around?.isSandboxed === true;
    const site = siteOf(url, isSandboxed, around);
    const frameSites = around === undefined ? [] : [...around.frameSites, site];
    const elements = nodes.map((node) => ({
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
      const { movesDuringFillTo } = frame.script as FakeFrame;
      if (movesDuringFillTo !== undefined) return this.openDocument(movesDuringFillTo, document);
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

  /**
   * The element that a fill or an upload names, on the page as it is after any move that the call sets off. Throws when
   * the profile, a site or the ref is wrong.
   */
  private elementFor(target: Omit<BlindTextFill, "text" | "signal">): OpenElement {
    const { partition, targetRef, site, sitesAround } = target;
    // The type allows only `auth`, but a caller in plain JavaScript can pass anything.
    if (partition !== "auth") throw new Error("the shell types and uploads only in the auth profile");
    const { movesTo, movesDuringFill } = this.currentPage(partition).page;
    if (movesTo !== undefined && movesDuringFill) this.openWithMoves(partition, this.pageAfterRedirects(movesTo));
    const { page, document } = this.currentPage(partition);
    this.moveFrames(document);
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
 * Makes a shell that opens the pages a test scripts, and records each text it typed, each file it uploaded and
 * each address it opened outside. It rejects for an address that no page is scripted for.
 */
export function fakeShell(options: FakeShellOptions = {}): FakeShell {
  return new ScriptedShell(options);
}
