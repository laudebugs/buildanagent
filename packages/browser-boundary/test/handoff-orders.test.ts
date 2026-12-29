// What the agent reads after many orders of what an agent, a person and a restart can do. Each order is made from a
// fixed seed. The test keeps its own list of the pages in the window, and what the README promises for each of them. It
// knows nothing of how the broker remembers them.
import assert from "node:assert/strict";
import {
  type BrowserBroker,
  type BrowserShellAdapter,
  createBrowserBroker,
  isBrowserBoundaryError,
  type WaitingHandoff,
} from "@buildanagent/browser-boundary";
import { type FakeShell, fakeShell } from "@buildanagent/browser-boundary/testing";
import { test } from "vitest";

const SHOP = "https://shop.example";
const PATHS = ["/cart", "/pay", "/sign-in", "/orders", "/help", "/menu"] as const;
const ORDER_COUNT = 400;
const STEP_COUNT = 14;
/** A second is enough on an idle machine. A busy one can take many times as long. */
const TIMEOUT_MS = 60_000;

/** What the agent reads of a page, from least to most. */
const READS = ["nothing", "text", "all"] as const;
type Read = (typeof READS)[number];
const isMore = (one: Read, other: Read) => READS.indexOf(one) > READS.indexOf(other);

/** A page in the window's history, with the most that the agent may read of it. */
interface HistoryPage {
  readonly path: string;
  mostRead: Read;
  /** Whether a person saw it during the handoff that runs now. */
  isSeen: boolean;
}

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

function newWindow(): FakeShell {
  const pages = PATHS.map((path) => ({
    url: SHOP + path,
    nodes: [{ role: "textbox", name: "Card number", value: "4111" }],
    obstacle: { kind: "oauth", externalUrl: "https://accounts.example/" } as const,
    ...(path === "/menu" ? { changesAddressTo: `${SHOP}/menu/1` } : {}),
  }));
  return fakeShell({ pages });
}

/** One window with its agent and its person, and the promise for each page. */
class Scene {
  /** What has happened so far, for the message when a check fails. */
  readonly story: string[] = [];
  readonly #random: () => number;
  readonly #window = newWindow();
  readonly #startsWithEmptyWindow: boolean;
  #broker: BrowserBroker;
  /** The pages that the window has left, the latest last. */
  readonly #left: HistoryPage[] = [];
  #shown: HistoryPage | undefined;
  /** After a cancel, only a page that the agent opens itself makes the profile readable again. */
  #isClosed = false;
  #wasEverCancelled = false;
  #waiting: WaitingHandoff | undefined;
  #handoffCount = 0;
  /** What happens in the window while the next call of the agent's runs. */
  #meanwhile: (() => Promise<void>) | undefined;

  constructor(seed: number, startsWithEmptyWindow: boolean) {
    this.#random = randomFrom(seed);
    this.#startsWithEmptyWindow = startsWithEmptyWindow;
    this.#broker = this.#newBroker(startsWithEmptyWindow);
  }

  /** Opens the first page. Unless the window started empty, the broker is made only after that. */
  async start(): Promise<void> {
    await this.#personLoads();
    if (this.#startsWithEmptyWindow) return;
    await this.#restart();
  }

  async step(): Promise<void> {
    const steps = this.#waiting === undefined ? this.#stepsWhenFree() : this.#stepsInHandoff();
    await this.#pick(steps)();
    await settle();
    // A look tells the broker the page's address, so some orders have to go on without one.
    if (this.#waiting === undefined && this.#random() < 0.5) await this.check();
  }

  /** Ends a handoff that still waits, and goes back through the whole history. */
  async finish(): Promise<void> {
    if (this.#waiting !== undefined) await this.#endHandoff("confirmed");
    await this.check();
    while (this.#left.length > 0) {
      await this.#goBack();
      await this.check();
    }
  }

  async check(): Promise<Read> {
    const read = await this.#read();
    const page = this.#page;
    const story = () => `${this.story.join(", ")}: the agent read ${read} of ${page.path}, and may ${page.mostRead}`;
    assert.ok(!isMore(read, page.mostRead), story());
    if (!this.#wasEverCancelled) assert.notEqual(read, "nothing", story());
    return read;
  }

  #stepsWhenFree() {
    return [
      () => this.#agentOpens(),
      () => this.#agentOpens(),
      () => this.#agentOpensAndPageGoesBack(),
      () => this.#personLoads(),
      () => this.#goBack(),
      () => this.#goBack(),
      () => this.#handOver(),
      () => this.#handOver(),
      () => this.#handOverInVain(),
      () => this.#restart(),
    ];
  }

  #stepsInHandoff() {
    return [
      () => this.#personLoads(),
      () => this.#personLoads(),
      () => this.#goBack(),
      () => this.#endHandoff("cancelled"),
      () => this.#endHandoff("cancelled"),
      () => this.#endHandoff("confirmed"),
      () => this.#endHandoff("confirmed"),
      () => this.#endHandoff("not_asked"),
      () => this.#restart(),
    ];
  }

  get #page(): HistoryPage {
    assert.ok(this.#shown);
    return this.#shown;
  }

  #pick<T>(choices: readonly T[]): T {
    const choice = choices[Math.floor(this.#random() * choices.length)];
    assert.ok(choice !== undefined);
    return choice;
  }

  #newBroker(startsWithEmptyWindow: boolean): BrowserBroker {
    const window = this.#window;
    const happenMeanwhile = async () => {
      const meanwhile = this.#meanwhile;
      this.#meanwhile = undefined;
      await meanwhile?.();
    };
    const shell: BrowserShellAdapter = {
      kind: "fake",
      navigate: async (target) => {
        const result = await window.navigate(target);
        await happenMeanwhile();
        return result;
      },
      setDrawerState: async (state) => {
        await window.setDrawerState(state);
        await happenMeanwhile();
      },
      setHandoffState: async (state) => {
        if (state.obstacle !== undefined) await happenMeanwhile();
        return window.setHandoffState(state);
      },
      onVerifiedOriginChanged: (listener) => window.onVerifiedOriginChanged(listener),
      snapshotAccessibility: (options) => window.snapshotAccessibility(options),
      blindInsertText: (fill) => window.blindInsertText(fill),
      blindUploadApprovedFile: (upload) => window.blindUploadApprovedFile(upload),
      readSessionReadySignal: (host, options) => window.readSessionReadySignal(host, options),
      openExternal: (url, options) => window.openExternal(url, options),
    };
    const sites = { public: [], auth: ["shop.example"] };
    return createBrowserBroker({ shell, sites, secrets: () => [], startsWithEmptyWindow });
  }

  async #read(): Promise<Read> {
    try {
      const { nodes } = await this.#broker.snapshotAccessibility({ partition: "auth" });
      return nodes.some(({ value }) => value !== undefined) ? "all" : "text";
    } catch (error) {
      if (isBrowserBoundaryError(error) && error.code === "handoff_cancelled") return "nothing";
      throw error;
    }
  }

  /** Puts a page that has loaded anew on top of the history. */
  #push(path: string, mostRead: Read): void {
    if (this.#shown !== undefined) this.#left.push(this.#shown);
    this.#shown = { path, mostRead, isSeen: this.#waiting !== undefined };
  }

  async #personLoads(): Promise<void> {
    const path = this.#pick(PATHS);
    this.story.push(`the person loads ${path}`);
    this.#push(path, this.#isClosed ? "nothing" : "all");
    await this.#window.navigate({ partition: "auth", url: SHOP + path });
    await settle();
  }

  async #goBack(): Promise<void> {
    const page = this.#left.pop();
    if (page === undefined) return;
    this.story.push(`back to ${page.path}`);
    this.#shown = page;
    if (this.#waiting !== undefined) page.isSeen = true;
    this.#window.goBack("auth");
  }

  /** The agent opens a page with `navigate()` or in the drawer. */
  async #open(path: string): Promise<void> {
    const url = SHOP + path;
    if (this.#random() < 0.5) await this.#broker.navigate({ partition: "auth", url });
    else await this.#broker.setDrawerState({ visible: true, url });
    await settle();
  }

  async #agentOpens(): Promise<void> {
    const path = this.#pick(PATHS);
    this.story.push(`the agent opens ${path}`);
    this.#push(path, "all");
    this.#isClosed = false;
    await this.#open(path);
    if (this.#random() < 0.3) assert.equal(await this.check(), "all", this.story.join(", "));
  }

  async #agentOpensAndPageGoesBack(): Promise<void> {
    const path = this.#pick(PATHS);
    this.story.push(`the agent opens ${path} and meanwhile`);
    this.#push(path, "nothing");
    this.#meanwhile = () => this.#goBack();
    await this.#open(path);
  }

  #beginHandoff(waiting: WaitingHandoff): void {
    this.#waiting = waiting;
    for (const page of this.#left) page.isSeen = false;
    this.#page.isSeen = true;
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
    this.story.push("a handoff fails and meanwhile");
    this.#meanwhile = async () => {
      this.#beginHandoff({ handoffId: "in vain", details: { site: SHOP, obstacle: "oauth", partition: "auth" } });
      await this.#pick([() => this.#goBack(), () => this.#personLoads(), async () => {}])();
      throw new Error("the window hangs");
    };
    await assert.rejects(this.#broker.handOver({ partition: "auth", handoffId: "in vain" }));
    this.#endPromise("not_asked");
  }

  async #endHandoff(ending: "cancelled" | "confirmed" | "not_asked"): Promise<void> {
    assert.ok(this.#waiting);
    this.story.push(`the handoff ends ${ending}`);
    await this.#broker.onHandoffEnd({ handoffId: this.#waiting.handoffId, ending });
    this.#endPromise(ending);
    // The agent often hands the page over again at once when the person has stopped.
    if (ending === "cancelled" && this.#random() < 0.4) await this.#handOver();
  }

  /** What the README promises after an ending, for each page that the person saw. */
  #endPromise(ending: "cancelled" | "confirmed" | "not_asked"): void {
    this.#waiting = undefined;
    if (ending === "cancelled") this.#wasEverCancelled = true;
    if (ending !== "not_asked") this.#isClosed = ending === "cancelled";
    for (const page of [...this.#left, this.#page]) {
      if (!page.isSeen) continue;
      page.isSeen = false;
      if (ending === "cancelled") page.mostRead = "nothing";
      else if (ending === "confirmed" || page.mostRead === "all") page.mostRead = "text";
    }
  }

  /** A new broker takes over the window. It gets the handoff that still waits, sometimes without the address. */
  async #restart(): Promise<void> {
    this.story.push("a restart");
    this.#broker.close();
    this.#broker = this.#newBroker(false);
    this.#isClosed = false;
    // The README says that a new broker knows of no cancel, and shows no field contents.
    for (const page of [...this.#left, this.#page]) page.mostRead = "text";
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
  "the agent never reads more than promised, in a window that %s",
  async (_what, startsWithEmptyWindow) => {
    for (let seed = 1; seed <= ORDER_COUNT; seed += 1) {
      const scene = new Scene(seed, startsWithEmptyWindow);
      await scene.start();
      for (let count = 0; count < STEP_COUNT; count += 1) await scene.step();
      await scene.finish();
    }
  },
  TIMEOUT_MS,
);
