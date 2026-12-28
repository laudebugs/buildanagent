/**
 * A browser shell with no browser, for tests: it serves scripted pages and records what it was asked to do. It keeps
 * the whole contract, so code that works with it relies on nothing a real shell lacks.
 */
import type {
  ApprovedUpload,
  BlindTextFill,
  BrowserPartition,
  BrowserShellAdapter,
  DrawerState,
  NavigateResult,
  NavigateTarget,
  Obstacle,
  PageSnapshot,
  SessionReadySignal,
  SnapshotNode,
  SnapshotOptions,
  VerifiedOrigin,
} from "../adapter.js";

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
  /** What is in the way as soon as the page has loaded. */
  readonly obstacle?: Obstacle;
  /** What gets in the way once the page is open, so only a snapshot reports it. */
  readonly obstacleAfterLoad?: Obstacle;
  /** The address of another scripted page that this one redirects to. */
  readonly redirectsTo?: string;
  /** The cookies the page sets, by name, each with `HttpOnly`. */
  readonly cookies?: Readonly<Record<string, string>>;
  /** True for a page that never finishes loading. */
  readonly neverLoads?: boolean;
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
  /** Each text that was typed, with the accessible name of its field. */
  readonly typed: readonly { readonly field: string; readonly text: string }[];
  /** Each file that was uploaded, with the accessible name of its field. */
  readonly uploaded: readonly { readonly field: string; readonly artifactPath: string }[];
  /** Each address that was opened in the person's own browser. */
  readonly openedExternally: readonly string[];
  /** The last state given to `setDrawerState()`, or `undefined` before the first. */
  readonly drawer: DrawerState | undefined;
}

/** A page as one profile shows it, with the refs its elements got when it opened. */
interface OpenPage {
  readonly page: FakePage;
  readonly nodes: readonly SnapshotNode[];
}

/** As many redirects as Chromium follows before it gives up. */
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
  drawer: DrawerState | undefined;
  private readonly pages = new Map<string, FakePage>();
  private readonly openPages = new Map<BrowserPartition, OpenPage>();
  /** The cookie names that each host has set in the `auth` profile. */
  private readonly authCookies = new Map<string, Set<string>>();
  private readonly listeners = new Set<(origin: VerifiedOrigin) => void>();
  private lastRef = 0;

  constructor({ kind = "fake", pages = [] }: FakeShellOptions) {
    this.kind = kind;
    for (const page of pages) this.servePage(page);
  }

  servePage(page: FakePage): void {
    this.pages.set(page.url, page);
  }

  async navigate({ partition, url, signal }: NavigateTarget): Promise<NavigateResult> {
    signal?.throwIfAborted();
    const page = this.pageAfterRedirects(url);
    if (page.neverLoads) return abortOf(signal);
    this.show(partition, page);
    return {
      finalUrl: page.url,
      status: page.status ?? 200,
      ...(page.obstacle === undefined ? {} : { obstacle: page.obstacle }),
    };
  }

  async setDrawerState(state: DrawerState): Promise<void> {
    if (state.url !== undefined) await this.navigate({ partition: "auth", url: state.url });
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

  async snapshotAccessibility({ partition, maxNodes, signal }: SnapshotOptions): Promise<PageSnapshot> {
    signal?.throwIfAborted();
    const { page, nodes } = this.currentPage(partition);
    const obstacle = page.obstacleAfterLoad ?? page.obstacle;
    return {
      url: page.url,
      nodes: nodes.slice(0, maxNodes),
      isTruncated: maxNodes !== undefined && nodes.length > maxNodes,
      ...(obstacle === undefined ? {} : { obstacle }),
    };
  }

  async blindInsertText({ partition, targetRef, site, text }: BlindTextFill): Promise<void> {
    const field = this.fieldFor(partition, targetRef, site);
    this.typed.push({ field, text });
  }

  async blindUploadApprovedFile({ partition, targetRef, site, artifactPath }: ApprovedUpload): Promise<void> {
    const field = this.fieldFor(partition, targetRef, site);
    this.uploaded.push({ field, artifactPath });
  }

  async readSessionReadySignal(host: string): Promise<SessionReadySignal> {
    return { cookieNames: [...(this.authCookies.get(host) ?? [])] };
  }

  async openExternal(url: string): Promise<void> {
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

  /** Puts the page in the profile, stores its cookies there and reports the new address. */
  private show(partition: BrowserPartition, page: FakePage): void {
    const nodes = (page.nodes ?? []).map((node) => ({ ref: this.nextRef(), ...node }));
    this.openPages.set(partition, { page, nodes });
    const { host, protocol } = new URL(page.url);
    if (partition === "auth") {
      const names = this.authCookies.get(host) ?? new Set();
      for (const name of Object.keys(page.cookies ?? {})) names.add(name);
      this.authCookies.set(host, names);
    }
    const origin: VerifiedOrigin = { url: page.url, host, isHttps: protocol === "https:", partition };
    for (const listener of [...this.listeners]) listener(origin);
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

  /** The accessible name of the field a fill or an upload may use now. Throws when the profile or the site is wrong. */
  private fieldFor(partition: BrowserPartition, targetRef: string, site: string): string {
    // The type allows only `auth`, but a caller in plain JavaScript can pass anything.
    if (partition !== "auth") throw new Error("the shell types and uploads only in the auth profile");
    const { page, nodes } = this.currentPage(partition);
    const currentSite = new URL(page.url).origin;
    if (currentSite !== site) throw new Error(`the page belongs to ${currentSite}, not to ${site}`);
    const node = nodes.find(({ ref }) => ref === targetRef);
    if (node === undefined) throw new Error(`the page has no element ${targetRef}`);
    return node.name;
  }
}

/**
 * Makes a shell that opens the pages a test scripts, and records each text, file and outside address it was given. It
 * rejects for an address that no page is scripted for.
 */
export function fakeShell(options: FakeShellOptions = {}): FakeShell {
  return new ScriptedShell(options);
}
