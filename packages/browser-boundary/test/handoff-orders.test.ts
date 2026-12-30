// What the agent reads after many orders of what an agent, a person and a restart can do, each made from a fixed seed.
// The test has a window of its own, with a history as a browser keeps it. It writes down what the README promises for
// each page, at most and at least, and knows nothing of how the broker remembers pages.
import assert from "node:assert/strict";
import {
  type BrowserBroker,
  type BrowserShellAdapter,
  createBrowserBroker,
  isBrowserBoundaryError,
  type PageChange,
  type VerifiedOrigin,
  type WaitingHandoff,
} from "@buildanagent/browser-boundary";
import { test } from "vitest";

const HOST = "shop.example";
const SHOP = `https://${HOST}`;
const PATHS = ["/cart", "/pay", "/sign-in", "/orders", "/help", "/menu"] as const;
const OBSTACLE = { kind: "oauth", externalUrl: "https://accounts.example/" } as const;
const SEED_COUNT = 400;
const STEP_COUNT = 14;
/** A few seconds are enough. A busy machine can take many times as long. */
const TIMEOUT_MS = 60_000;

/** What the agent reads of a page, from least to most. */
const READS = ["nothing", "text", "all"] as const;
type Read = (typeof READS)[number];
const isMore = (one: Read, other: Read) => READS.indexOf(one) > READS.indexOf(other);
const lesser = (one: Read, other: Read): Read => (isMore(one, other) ? other : one);

/** What the README promises for one page, under the addresses that this broker has seen it have. */
interface Promised {
  readonly paths: Set<string>;
  /** The most that the agent may read of it. */
  most: Read;
  /** The least that `most` has ever been. The broker may keep to that for each page that shares an address. */
  leastEver: Read;
  /** Whether a person saw it during the handoff that runs now. */
  isSeen: boolean;
}

/** A page as the browser keeps it. A new broker doesn't know which addresses it had, so it can have several promises. */
type LoadedPage = Map<string, Promised>;

/** One entry of the browser's history. A page that changes its address without a load has several. */
interface HistoryEntry {
  readonly path: string;
  readonly page: LoadedPage;
}

type Ending = "cancelled" | "confirmed" | "not_asked";

/** Numbers from 0 to below 1, always the same ones for a seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Lets everything end that a call left running, such as a second message to the window. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** One window with its agent and its person, and the promises for its pages. */
class Scene {
  /** What has happened so far, for the message when a check fails. */
  readonly story: string[] = [];
  readonly #random: () => number;
  #broker: BrowserBroker;
  #report: (origin: VerifiedOrigin) => void = () => {};
  #history: HistoryEntry[] = [];
  #index = -1;
  /** Each promise since the broker was made. */
  #promises: Promised[] = [];
  /** The least that the agent must be able to read of the shown page. */
  #least: Read = "all";
  /** Whether the shown page came back, and didn't load anew. */
  #hasComeBack = false;
  /** After a cancel, only a page that the agent opens itself makes the profile readable again. */
  #isClosed = false;
  /** The page that was open when the broker was made, until the broker has seen its address. */
  #pageFromBefore: LoadedPage | undefined;
  /** Whether every page that comes back may be closed, because the broker can't tell which one was cancelled. */
  #mayCloseAll = false;
  #mayShowFieldsWhenBack: boolean;
  #waiting: WaitingHandoff | undefined;
  #handoffCount = 0;
  /** What happens in the window during the next call of the agent's: before its page loads, and after. */
  #beforeLoad: (() => void) | undefined;
  #afterLoad: (() => void) | undefined;

  constructor(seed: number, startsWithEmptyWindow: boolean) {
    this.#random = randomFrom(seed);
    this.#mayShowFieldsWhenBack = startsWithEmptyWindow;
    this.#broker = this.#newBroker(startsWithEmptyWindow);
  }

  /** Opens the first page. Unless the window started empty, the broker is made only after that. */
  async start(): Promise<void> {
    this.#personLoads();
    if (!this.#mayShowFieldsWhenBack) await this.#restart();
  }

  async step(): Promise<void> {
    await this.#pick(this.#waiting === undefined ? this.#stepsWhenFree() : this.#stepsInHandoff())();
    await settle();
    // A look tells the broker the page's address, so some orders have to go on without one.
    if (this.#waiting === undefined && this.#random() < 0.5) await this.check();
  }

  /** Ends a handoff that still waits, and then shows every page that the history still holds. */
  async finish(): Promise<void> {
    if (this.#waiting !== undefined) await this.#endHandoff("confirmed");
    await this.check();
    // A jump can reach the first address of a page without passing its later ones.
    for (let jump = 0; jump < this.#history.length; jump += 1) {
      this.#jump();
      await this.check();
    }
    while (this.#index > 0) {
      this.#go(-1);
      await this.check();
    }
  }

  async check(): Promise<void> {
    const read = await this.#read();
    const { most } = this.#promised;
    const story = `${this.story.join(", ")}: the agent read ${read} of ${this.#shown.path}`;
    assert.ok(!isMore(read, most), `${story}, and may read ${most} at most`);
    assert.ok(!isMore(this.#least, read), `${story}, and must be able to read ${this.#least}`);
  }

  #stepsWhenFree(): readonly (() => unknown)[] {
    return [
      () => this.#agentOpens(),
      () => this.#agentOpens(),
      () => this.#agentOpens(this.#windowStep()),
      () => this.#agentOpens(undefined, this.#windowStep()),
      this.#windowStep(),
      this.#windowStep(),
      () => this.#jump(),
      () => this.#handOver(),
      () => this.#handOver(),
      () => this.#handOverInVain(),
      () => this.#restart(),
    ];
  }

  #stepsInHandoff(): readonly (() => unknown)[] {
    return [
      this.#windowStep(),
      this.#windowStep(),
      () => this.#endHandoff("cancelled"),
      () => this.#endHandoff("cancelled"),
      () => this.#endHandoff("confirmed"),
      () => this.#endHandoff("not_asked"),
      () => this.#restart(),
    ];
  }

  /** Something that a person or the page itself does. */
  #windowStep(): () => void {
    return this.#pick([
      () => this.#personLoads(),
      () => this.#changeAddress(),
      () => this.#changeAddress(),
      () => this.#go(-1),
      () => this.#go(1),
      () => this.#jump(),
      () => this.#reloadWithFields(),
    ]);
  }

  get #shown(): HistoryEntry {
    const entry = this.#history[this.#index];
    assert.ok(entry);
    return entry;
  }

  get #promised(): Promised {
    const { path, page } = this.#shown;
    const promised = page.get(path);
    assert.ok(promised);
    return promised;
  }

  #pick<T>(choices: readonly T[]): T {
    const choice = choices[Math.floor(this.#random() * choices.length)];
    assert.ok(choice !== undefined);
    return choice;
  }

  #newPromise(path: string, most: Read): Promised {
    const promised = { paths: new Set([path]), most, leastEver: most, isSeen: this.#waiting !== undefined };
    this.#promises.push(promised);
    return promised;
  }

  #setMost(promised: Promised, most: Read): void {
    promised.most = most;
    promised.leastEver = lesser(promised.leastEver, most);
  }

  #newBroker(startsWithEmptyWindow: boolean): BrowserBroker {
    const notUsed = () => Promise.reject(new Error("no order needs this method"));
    const openPage = (url: string) => {
      this.#beforeLoad?.();
      this.#load(new URL(url).pathname);
      this.#afterLoad?.();
    };
    const shell: BrowserShellAdapter = {
      kind: "history",
      navigate: async ({ url }) => {
        openPage(url);
        return { finalUrl: url, status: 200, obstacles: [OBSTACLE] };
      },
      setDrawerState: async ({ url }) => {
        if (url !== undefined) openPage(url);
      },
      setHandoffState: async ({ obstacle }) => {
        if (obstacle !== undefined) this.#afterLoad?.();
      },
      onVerifiedOriginChanged: (listener) => {
        this.#report = listener;
        return () => {
          if (this.#report === listener) this.#report = () => {};
        };
      },
      snapshotAccessibility: async () => {
        const { path, page } = this.#shown;
        // Once the page has changed its address, a look no longer shows the one before.
        if (page === this.#pageFromBefore && page.get(path)?.paths.size === 1) this.#pageFromBefore = undefined;
        return {
          url: SHOP + path,
          nodes: [{ ref: "e1", role: "textbox", name: "Card number", value: "4111" }],
          isTruncated: false,
          obstacles: [OBSTACLE],
        };
      },
      readSessionReadySignal: async () => ({ cookieNames: [] }),
      blindInsertText: notUsed,
      blindUploadApprovedFile: notUsed,
      clickElement: notUsed,
      enterText: notUsed,
      scrollPage: notUsed,
      openExternal: notUsed,
    };
    const sites = { public: [], auth: [HOST] };
    return createBrowserBroker({ shell, sites, secrets: () => [], startsWithEmptyWindow });
  }

  async #read(): Promise<Read> {
    try {
      const { nodes } = await this.#broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" });
      return nodes.some(({ value }) => value !== undefined) ? "all" : "text";
    } catch (error) {
      if (isBrowserBoundaryError(error) && error.code === "handoff_cancelled") return "nothing";
      throw error;
    }
  }

  #tell(change: PageChange): void {
    if (change !== "address_changed") this.#hasComeBack = change === "brought_back";
    const url = SHOP + this.#shown.path;
    this.#report({ url, host: HOST, isHttps: true, partition: "auth", change });
  }

  /** Puts an entry after the shown one. The entries that followed are gone, as in a browser. */
  #push(entry: HistoryEntry): void {
    this.#history = [...this.#history.slice(0, this.#index + 1), entry];
    this.#index += 1;
  }

  #load(path: string): void {
    const promised = this.#newPromise(path, this.#isClosed ? "nothing" : "all");
    this.#push({ path, page: new Map([[path, promised]]) });
    this.#least = promised.most;
    this.#tell("loaded");
  }

  #personLoads(): void {
    const path = this.#pick(PATHS);
    this.story.push(`${path} loads`);
    this.#load(path);
  }

  /** The page changes its address without a load, mostly to one that no other page has. */
  #changeAddress(): void {
    const { page } = this.#shown;
    const path = this.#random() < 0.8 ? `${this.#shown.path}/2` : this.#pick(PATHS);
    if (path === this.#shown.path) return;
    this.story.push(`the page changes its address to ${path}`);
    const promised = this.#promised;
    this.#push({ path, page });
    this.#keepPromiseAt(path, promised);
    this.#tell("address_changed");
  }

  /** The shown page has this address too now, and the broker hears of it. */
  #keepPromiseAt(path: string, promised: Promised): void {
    this.#shown.page.set(path, promised);
    promised.paths.add(path);
  }

  /** Goes that many entries forward, or back when the number is below 0. */
  #go(count: number): void {
    const { page } = this.#shown;
    const promised = this.#promised;
    if (count === 0 || this.#history[this.#index + count] === undefined) return;
    this.#index += count;
    const { path } = this.#shown;
    this.story.push(`${count < 0 ? "back" : "forward"} to ${path}`);
    if (this.#shown.page === page) {
      this.#keepPromiseAt(path, promised);
      this.#tell("address_changed");
    } else {
      this.#comeBack();
    }
  }

  #jump(): void {
    this.#go(Math.floor(this.#random() * this.#history.length) - this.#index);
  }

  /** The page loads again, and the browser puts what was typed back into its fields. */
  #reloadWithFields(): void {
    this.story.push("the page reloads with its fields");
    this.#comeBack();
  }

  #comeBack(): void {
    if (this.#waiting !== undefined) this.#promised.isSeen = true;
    this.#least = this.#leastWhenBack();
    this.#tell("brought_back");
  }

  /** The broker can't tell pages apart that share an address, so the strictest promise of them all is enough. */
  #leastWhenBack(): Read {
    if (this.#mayCloseAll) return "nothing";
    const related = new Set([this.#promised]);
    for (const one of related) {
      for (const other of this.#promises) if ([...one.paths].some((path) => other.paths.has(path))) related.add(other);
    }
    const least = [...related].map(({ leastEver }) => leastEver).reduce(lesser);
    return this.#mayShowFieldsWhenBack ? least : lesser(least, "text");
  }

  /** The agent opens a page with `navigate()` or in the drawer, while something else can happen in the window. */
  async #agentOpens(beforeLoad?: () => void, afterLoad?: () => void): Promise<void> {
    const url = SHOP + this.#pick(PATHS);
    const isDrawer = this.#random() < 0.5;
    this.story.push(`the agent opens ${new URL(url).pathname}${isDrawer ? " in the drawer" : ""} [`);
    const promisesBefore = this.#promises.length;
    this.#beforeLoad = beforeLoad;
    let ownPage: LoadedPage | undefined;
    this.#afterLoad = () => {
      ownPage = this.#shown.page;
      afterLoad?.();
    };
    if (isDrawer) await this.#broker.setDrawerState({ visible: true, url });
    else await this.#broker.navigate({ partition: "auth", url });
    this.#beforeLoad = undefined;
    this.#afterLoad = undefined;
    this.story.push("]");
    this.#endCall(isDrawer, new URL(url).pathname, ownPage, promisesBefore);
  }

  /** After a cancel, a call opens the profile only when the window shows the page that it loaded. */
  #endCall(isDrawer: boolean, path: string, ownPage: LoadedPage | undefined, promisesBefore: number): void {
    if (!this.#isClosed) return;
    const loaded = this.#promises.slice(promisesBefore);
    // The drawer names no address, so it can't tell its own page from another one that loads meanwhile.
    if (isDrawer && loaded.length > 1) return;
    // A page that loads at the address of the call can't be told from the call's own, and is as new.
    const [firstPath] = this.#promised.paths;
    const isOwn = this.#shown.page === ownPage || (loaded.includes(this.#promised) && firstPath === path);
    // A page that comes back can hold what a person typed, also when the call loaded it before.
    if (!isOwn || this.#hasComeBack) return;
    this.#isClosed = false;
    this.#setMost(this.#promised, "all");
    this.#least = "all";
  }

  #beginHandoff(waiting: WaitingHandoff): void {
    this.#waiting = waiting;
    for (const promised of this.#promises) promised.isSeen = false;
    this.#promised.isSeen = true;
  }

  async #handOver(): Promise<void> {
    this.story.push("the agent hands over");
    this.#handoffCount += 1;
    const handoffId = `h${this.#handoffCount}`;
    const { details } = await this.#broker.handOver({ partition: "auth", handoffId });
    this.#beginHandoff({ handoffId, details });
  }

  /** The window fails to show the handoff, and the person moves on by then. */
  async #handOverInVain(): Promise<void> {
    this.story.push("a handoff fails [");
    const happen = this.#windowStep();
    this.#afterLoad = () => {
      this.#beginHandoff({ handoffId: "in vain", details: { site: SHOP, obstacle: "oauth", partition: "auth" } });
      happen();
      throw new Error("the window hangs");
    };
    await assert.rejects(this.#broker.handOver({ partition: "auth", handoffId: "in vain" }));
    this.#afterLoad = undefined;
    this.story.push("]");
    this.#endPromises("not_asked");
  }

  async #endHandoff(ending: Ending): Promise<void> {
    assert.ok(this.#waiting);
    this.story.push(`the handoff ends ${ending}`);
    await this.#broker.onHandoffEnd({ handoffId: this.#waiting.handoffId, ending });
    this.#endPromises(ending);
    // The agent often hands the page over again at once when the person has stopped.
    if (ending === "cancelled" && this.#random() < 0.4) await this.#handOver();
  }

  /** What the README promises after an ending, for each page that the person saw. */
  #endPromises(ending: Ending): void {
    this.#waiting = undefined;
    if (ending !== "not_asked") this.#isClosed = ending === "cancelled";
    const after = (read: Read): Read => {
      if (ending === "cancelled") return "nothing";
      return ending === "confirmed" ? "text" : lesser(read, "text");
    };
    this.#least = after(this.#least);
    for (const promised of this.#promises) {
      if (!promised.isSeen) continue;
      promised.isSeen = false;
      this.#setMost(promised, after(promised.most));
      // The page from before can come back at any address, so the broker can take each page for it.
      if (promised.leastEver === "nothing" && this.#pageFromBefore !== undefined) this.#mayCloseAll = true;
    }
  }

  /** A new broker takes over the window. It gets the handoff that still waits, sometimes without the address. */
  async #restart(): Promise<void> {
    this.story.push("a restart");
    this.#broker.close();
    this.#broker = this.#newBroker(false);
    this.#isClosed = false;
    this.#mayCloseAll = false;
    this.#mayShowFieldsWhenBack = false;
    this.#pageFromBefore = this.#shown.page;
    // The README says that a new broker knows of no cancel, shows no field contents, and doesn't know which addresses
    // belong to one page.
    this.#promises = [];
    for (const page of new Set(this.#history.map((entry) => entry.page))) {
      for (const path of page.keys()) page.set(path, this.#newPromise(path, "text"));
    }
    this.#least = "text";
    if (this.#waiting === undefined) return;
    const { handoffId, details } = this.#waiting;
    const { externalUrl: _externalUrl, ...detailsWithoutAddress } = details;
    const waiting = { handoffId, details: this.#random() < 0.5 ? details : detailsWithoutAddress };
    this.#beginHandoff(waiting);
    await this.#broker.restoreHandoffs([waiting]);
  }
}

test.each([
  ["had pages before", false],
  ["started empty", true],
])(
  "the agent reads what is promised, no more and no less, in a window that %s",
  async (_what, startsWithEmptyWindow) => {
    for (let seed = 1; seed <= SEED_COUNT; seed += 1) {
      const scene = new Scene(seed, startsWithEmptyWindow);
      await scene.start();
      for (let count = 0; count < STEP_COUNT; count += 1) await scene.step();
      await scene.finish();
    }
  },
  TIMEOUT_MS,
);
