/**
 * What the files of the conformance suite share: what a shell's own setup supplies, the pages that most cases open, and
 * the steps that many cases take.
 */
import type {
  BrowserPartition,
  BrowserShellAdapter,
  HandoffState,
  PageSnapshot,
  PreventedEffect,
  SnapshotNode,
  VerifiedOrigin,
} from "../adapter.js";
import { rejectionOf, textIn } from "./checks.js";
import type { FakeFrame, FakePage, FakePageChange } from "./fake-shell.js";

/**
 * What a factory returns: a shell with nothing open, a way to serve it pages, and a view of what reached those pages.
 * With a real shell, a setup intercepts its requests, so that `https://shop.example` never leaves the machine.
 *
 * The views of what happened may return promises. The suite asks again for up to 5 seconds until something it expects
 * has arrived. Before it concludes that nothing arrived, it waits 50 ms. After a call that rejected because its signal
 * aborted, it reads them at once and again 50 ms later, and what they show must be the same.
 */
export interface ShellUnderTest {
  readonly shell: BrowserShellAdapter;
  /** The path of a file that the shell can read. The cases upload it. */
  readonly uploadPath: string;
  /** Makes the shell find `page` at its address, with elements that its own detection recognises. */
  servePage(page: FakePage): void | Promise<void>;
  /** Goes back in a profile's history, as a person does with the browser's button. */
  goBack(partition: BrowserPartition): void | Promise<void>;
  /** Changes the page that a profile shows, as a script on the page can, and loads nothing. */
  changePage(partition: BrowserPartition, change: FakePageChange): void | Promise<void>;
  /** Each text that a page received, a password or an ordinary one, with the accessible name of its field. */
  typed(): Received<{ readonly field: string; readonly text: string }>;
  /** Each file that a page received, with the accessible name of its field. */
  uploaded(): Received<{ readonly field: string; readonly artifactPath: string }>;
  /** The accessible name of each element that a page saw clicked. A click on a box's own label counts as one on the box. */
  clicked(): Received<string>;
  /** The accessible name of each field in which a page saw Enter pressed. */
  enterPressedIn(): Received<string>;
  /** How far down the page of a profile is scrolled: 0 at its top, and 1 after the height of one window. */
  scrollPosition(partition: BrowserPartition): number | Promise<number>;
  /** Each address that was opened in the person's own browser. */
  openedExternally(): Received<string>;
  /**
   * Each effect that a page set off and the shell let through, although it must stop it: a file that was saved, a box
   * that waits or was confirmed, a window that opened, or another program that started.
   */
  escapedEffects(): Received<PreventedEffect>;
  /** Each handoff that the window shows the person now, with the profile, the site and the obstacle it shows. */
  shownHandoffs(): Received<Omit<HandoffState, "signal">>;
  /** Closes the shell. The suite calls it once after each case, also when the case failed. */
  dispose?(): void | Promise<void>;
}

export type Received<Item> = readonly Item[] | Promise<readonly Item[]>;

export type CaseCheck = (underTest: ShellUnderTest) => Promise<void>;
export type NamedCheck = readonly [name: string, check: CaseCheck];

/** How often and how long the suite asks for something that must arrive. */
const POLL_MS = 10;
const ARRIVAL_LIMIT_MS = 5_000;
/** How long the suite waits for something that must not arrive. */
export const QUIET_MS = 50;

export const SHOP = "https://shop.example";
/** A host that starts with the shop's name and belongs to someone else. */
export const COPYCAT = "https://shop.example.evil.test";
export const SECRET_TEXT = "correct-horse-battery-staple";
/** Two more shops, whose pages and frames can hold the first shop's sign-in form in a frame. */
export const MALL = "https://mall.example";
export const PARTNER = "https://partner.example";
export const COOKIE_VALUE = "opaque-session-value";

export const SIGN_IN_PAGE = signInPageOf(SHOP);
export const COPYCAT_PAGE = signInPageOf(COPYCAT);
export const PASSWORD_FIELD = { role: "textbox", name: "Password" };

/** The same sign-in page on any site, so that only the site tells a copy from the real one. */
export function signInPageOf(site: string) {
  return {
    url: `${site}/sign-in`,
    nodes: [
      { role: "heading", name: "Sign in" },
      { role: "textbox", name: "Email", value: "ada@example.com" },
      { role: "textbox", name: "Password", isPassword: true },
      { role: "button", name: "Resume" },
      { role: "button", name: "Continue" },
    ],
    fileFields: ["Resume"],
    cookies: { sid: COOKIE_VALUE, theme: "dark" },
  } satisfies FakePage;
}

export function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`BrowserShellAdapter conformance: ${message}`);
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Reads until `isExpected` accepts what it reads or the time is up, and returns the last reading. */
export async function readUntil<T>(read: () => T | Promise<T>, isExpected: (reading: T) => boolean): Promise<T> {
  // A read can take time too, so the limit is a point in time and no number of reads.
  const deadline = Date.now() + ARRIVAL_LIMIT_MS;
  let reading = await read();
  while (Date.now() < deadline && !isExpected(reading)) {
    await pause(POLL_MS);
    reading = await read();
  }
  return reading;
}

/** Checks that a rejection, if there is one, holds no text that a case gave the shell to type. */
export function checkHoldsNoSecret(rejection: { readonly reason: unknown } | undefined): void {
  const isClean = rejection === undefined || !textIn(rejection.reason).includes(SECRET_TEXT);
  check(isClean, "a rejection holds the text that was to be typed");
}

/** Every report from now on. The list grows while the shell runs. */
export function recordReports(shell: BrowserShellAdapter): readonly VerifiedOrigin[] {
  const reports: VerifiedOrigin[] = [];
  shell.onVerifiedOriginChanged((origin) => reports.push(origin));
  return reports;
}

export const addressesOf = (reports: readonly VerifiedOrigin[]): string =>
  reports.map(({ url }) => url).join(", ") || "nothing";

/** Checks what the shell has reported by now, without waiting for more. */
export function checkReported(reports: readonly VerifiedOrigin[], expectedUrls: readonly string[], when: string): void {
  const reported = addressesOf(reports);
  check(
    reported === expectedUrls.join(", "),
    `${when}, the shell had reported ${reported}, not ${expectedUrls.join(", ")}`,
  );
}

/** What the suite knows an element by. A label can have its field's name, so the role counts too. */
export type ElementName = Pick<SnapshotNode, "role" | "name">;

export const isSameElementAs = (wanted: ElementName) => (node: SnapshotNode) =>
  node.role === wanted.role && node.name === wanted.name;

export function refOf(snapshot: PageSnapshot, wanted: ElementName): string {
  const node = snapshot.nodes.find(isSameElementAs(wanted));
  check(node !== undefined, `the snapshot of ${snapshot.url} lacks the ${wanted.role} "${wanted.name}"`);
  return node.ref;
}

/** Serves a page and opens it in a profile. */
export async function serveAndOpen(underTest: ShellUnderTest, page: FakePage, partition: BrowserPartition) {
  await underTest.servePage(page);
  return underTest.shell.navigate({ partition, url: page.url });
}

/** Serves a page, opens it in a profile and reads it. */
export async function openAndSnapshot(underTest: ShellUnderTest, page: FakePage, partition: BrowserPartition) {
  await serveAndOpen(underTest, page, partition);
  return underTest.shell.snapshotAccessibility({ partition });
}

export type StoppableCall = (signal: AbortSignal) => Promise<unknown>;

/** Starts a call, and aborts its signal after `delayMs` unless the call has settled by then. */
export async function abortAfter(delayMs: number, start: StoppableCall) {
  const controller = new AbortController();
  let isRunning = true;
  const settled = rejectionOf(start(controller.signal)).finally(() => {
    isRunning = false;
  });
  await pause(delayMs);
  const wasRunning = isRunning;
  if (wasRunning) controller.abort();
  const rejection = await settled;
  checkHoldsNoSecret(rejection);
  return { wasRunning, rejection };
}

/**
 * Checks that a running call rejects once its signal aborts. A call that is done at once leaves nothing to stop, so it
 * passes. Returns whether the call was stopped.
 */
export async function checkStopsMidway(start: StoppableCall, method: string): Promise<boolean> {
  const { wasRunning, rejection } = await abortAfter(0, start);
  check(!wasRunning || rejection !== undefined, `${method} resolved although its signal aborted while it ran`);
  return wasRunning;
}

/** The same, and checks that nothing more reaches the page once the call has rejected. `reached` lists what has. */
export async function checkStopsForGood(
  start: StoppableCall,
  method: string,
  reached: () => Promise<readonly unknown[]>,
): Promise<void> {
  const wasStopped = await checkStopsMidway(start, method);
  if (!wasStopped) return;
  // A setup may return a list that still grows, so the count is taken at once.
  const { length: countAtRejection } = await reached();
  await pause(QUIET_MS);
  const { length: countLater } = await reached();
  check(countLater === countAtRejection, `${method} went on after it had rejected`);
}

/** A frame with the sign-in form of `site`. */
export function signInFrameOf(site: string): FakeFrame {
  const { url, nodes, fileFields } = signInPageOf(site);
  return { url, nodes, fileFields };
}

/** A frame of `site` that only holds other frames. */
export const frameAround = (site: string, ...frames: readonly FakeFrame[]): FakeFrame => ({
  url: `${site}/frame`,
  frames,
});

/** A page of the mall that only holds a frame. */
export const mallPageWith = (frame: FakeFrame): FakePage => ({ url: `${MALL}/checkout`, frames: [frame] });

/** The sites of the page and of the frames that an element is in, as a snapshot names them. */
export function sitesOf(snapshot: PageSnapshot, wanted: ElementName): string {
  const node = snapshot.nodes.find(isSameElementAs(wanted));
  check(node !== undefined, `the snapshot of ${snapshot.url} lacks the ${wanted.role} "${wanted.name}" of a frame`);
  const pageSite = snapshot.isWithoutSite ? "null" : new URL(snapshot.url).origin;
  return [pageSite, ...(node.frames ?? [])].join(" > ");
}
