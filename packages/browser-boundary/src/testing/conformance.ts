/**
 * The browser shell conformance suite: what every `BrowserShellAdapter` must do so that the code above it can trust it
 * with a user's sign-ins, passwords and files. Some cases run the shell behind the broker, and say so. Each name starts
 * with a method, or with `kind`. The cases import no test runner and no Node module, so any runner can call them.
 */
import {
  type BrowserPartition,
  type BrowserShellAdapter,
  type HandoffState,
  OBSTACLE_KINDS,
  type Obstacle,
  type ObstacleKind,
  type PageSnapshot,
  type SnapshotNode,
  type VerifiedOrigin,
} from "../adapter.js";
import { type BrowserBroker, createBrowserBroker } from "../broker.js";
import { isBrowserBoundaryError } from "../errors.js";
import { rejectionOf, textIn } from "./checks.js";
import type { FakeFrame, FakePage } from "./fake-shell.js";
import { memorySecretStore } from "./memory-secret-store.js";

/**
 * What a factory returns: a shell with nothing open, a way to serve it pages, and a view of what reached those pages.
 * With a real shell, a setup intercepts its requests, so that `https://shop.example` never leaves the machine.
 *
 * The four views may return promises. The suite asks again for up to 5 seconds until something it expects has arrived.
 * Before it concludes that nothing arrived, it waits 50 ms.
 */
export interface ShellUnderTest {
  readonly shell: BrowserShellAdapter;
  /** The path of a file that the shell can read. The cases upload it. */
  readonly uploadPath: string;
  /** Makes the shell find `page` at its address, with elements that its own detection recognises. */
  servePage(page: FakePage): void | Promise<void>;
  /** Goes back in a profile's history, as a person does with the browser's button. */
  goBack(partition: BrowserPartition): void | Promise<void>;
  /** Each text that a page received, with the accessible name of its field. */
  typed(): Received<{ readonly field: string; readonly text: string }>;
  /** Each file that a page received, with the accessible name of its field. */
  uploaded(): Received<{ readonly field: string; readonly artifactPath: string }>;
  /** Each address that was opened in the person's own browser. */
  openedExternally(): Received<string>;
  /** Each handoff that the window shows the person now, with the profile, the site and the obstacle it shows. */
  shownHandoffs(): Received<Omit<HandoffState, "signal">>;
  /** Closes the shell. The suite calls it once after each case, also when the case failed. */
  dispose?(): void | Promise<void>;
}

type Received<Item> = readonly Item[] | Promise<readonly Item[]>;

/** Makes a fresh shell for each case. */
export type ShellFactory = () => ShellUnderTest | Promise<ShellUnderTest>;

/** One browser shell case. `run()` rejects when the shell breaks the contract. */
export interface ShellCase {
  /** Starts with what it checks: a method, such as `navigate() `, or `kind `. */
  readonly name: string;
  run(): Promise<void>;
}

/** What `runShellConformance()` reports. */
export interface ShellConformanceReport {
  /** The names of the cases that passed. */
  readonly passed: readonly string[];
  /** The cases that failed, each with what the shell did. */
  readonly failed: readonly { readonly name: string; readonly error: string }[];
}

/** Long enough for a real window to open a few local pages on a slow machine. */
const CASE_LIMIT_SECONDS = 10;
const MAX_KIND_LENGTH = 64;
/** How often and how long the suite asks for something that must arrive. */
const POLL_MS = 10;
const ARRIVAL_LIMIT_MS = 5_000;
/** How long the suite waits for something that must not arrive. */
const QUIET_MS = 50;

const SHOP = "https://shop.example";
/** A host that starts with the shop's name and belongs to someone else. */
const COPYCAT = "https://shop.example.evil.test";
const SECRET_TEXT = "correct-horse-battery-staple";
/** How much of the text a page takes that cuts it. */
const CUT_LENGTH = 17;
/** Two more shops, whose pages and frames can hold the first shop's sign-in form in a frame. */
const MALL = "https://mall.example";
const PARTNER = "https://partner.example";
const COOKIE_VALUE = "opaque-session-value";

const SIGN_IN_PAGE = signInPageOf(SHOP);
const COPYCAT_PAGE = signInPageOf(COPYCAT);
const PASSWORD_FIELD = { role: "textbox", name: "Password" };

/** The same sign-in page on any site, so that only the site tells a copy from the real one. */
function signInPageOf(site: string) {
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

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`BrowserShellAdapter conformance: ${message}`);
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Reads until `isExpected` accepts what it reads or the time is up, and returns the last reading. */
async function readUntil<T>(read: () => T | Promise<T>, isExpected: (reading: T) => boolean): Promise<T> {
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
function checkHoldsNoSecret(rejection: { readonly reason: unknown } | undefined): void {
  const isClean = rejection === undefined || !textIn(rejection.reason).includes(SECRET_TEXT);
  check(isClean, "a rejection holds the text that was to be typed");
}

/** Every report from now on. The list grows while the shell runs. */
function recordReports(shell: BrowserShellAdapter): readonly VerifiedOrigin[] {
  const reports: VerifiedOrigin[] = [];
  shell.onVerifiedOriginChanged((origin) => reports.push(origin));
  return reports;
}

const addressesOf = (reports: readonly VerifiedOrigin[]): string =>
  reports.map(({ url }) => url).join(", ") || "nothing";

/** Checks what the shell has reported by now, without waiting for more. */
function checkReported(reports: readonly VerifiedOrigin[], expectedUrls: readonly string[], when: string): void {
  const reported = addressesOf(reports);
  check(
    reported === expectedUrls.join(", "),
    `${when}, the shell had reported ${reported}, not ${expectedUrls.join(", ")}`,
  );
}

function checkObstacle(reported: Obstacle | undefined, expected: Obstacle | undefined, where: string): void {
  const shown = (obstacle: Obstacle | undefined) =>
    obstacle === undefined ? "no obstacle" : `${obstacle.kind} with the address ${obstacle.externalUrl ?? "left out"}`;
  check(shown(reported) === shown(expected), `${where} reported ${shown(reported)}, not ${shown(expected)}`);
}

/** What the suite knows an element by. A label can have its field's name, so the role counts too. */
type ElementName = Pick<SnapshotNode, "role" | "name">;

const isElement = (wanted: ElementName) => (node: SnapshotNode) =>
  node.role === wanted.role && node.name === wanted.name;

function refOf(snapshot: PageSnapshot, wanted: ElementName): string {
  const node = snapshot.nodes.find(isElement(wanted));
  check(node !== undefined, `the snapshot of ${snapshot.url} lacks the ${wanted.role} "${wanted.name}"`);
  return node.ref;
}

/** Serves a page and opens it in a profile. */
async function serveAndOpen(underTest: ShellUnderTest, page: FakePage, partition: BrowserPartition) {
  await underTest.servePage(page);
  return underTest.shell.navigate({ partition, url: page.url });
}

/** Serves a page, opens it in a profile and reads it. */
async function openAndSnapshot(underTest: ShellUnderTest, page: FakePage, partition: BrowserPartition) {
  await serveAndOpen(underTest, page, partition);
  return underTest.shell.snapshotAccessibility({ partition });
}

type StoppableCall = (signal: AbortSignal) => Promise<unknown>;

/** Starts a call, and aborts its signal after `delayMs` unless the call has settled by then. */
async function abortAfter(delayMs: number, start: StoppableCall) {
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
 * passes.
 */
async function checkStopsMidway(start: StoppableCall, method: string): Promise<void> {
  const { wasRunning, rejection } = await abortAfter(0, start);
  check(!wasRunning || rejection !== undefined, `${method} resolved although its signal aborted while it ran`);
}

/** Checks that a method keeps waiting for a page that never loads, and rejects once its signal aborts. */
async function checkStopsLoading(
  underTest: ShellUnderTest,
  method: string,
  open: (url: string, signal: AbortSignal) => Promise<unknown>,
): Promise<void> {
  const url = `${SHOP}/hangs`;
  await underTest.servePage({ url, neverLoads: true });
  const reports = recordReports(underTest.shell);
  let countAtEnd = 0;
  const { wasRunning, rejection } = await abortAfter(QUIET_MS, (signal) =>
    open(url, signal).finally(() => {
      countAtEnd = reports.length;
    }),
  );
  const advice = "it must wait for the load, and servePage() must honour neverLoads";
  check(wasRunning, `${method} settled on a page that never loads: ${advice}`);
  check(rejection !== undefined, `${method} resolved although its signal aborted while it ran`);
  await pause(QUIET_MS);
  check(reports.length === countAtEnd, `${method} had rejected before the shell reported ${addressesOf(reports)}`);
}

/** Checks that a method opens nothing in the `auth` profile when its signal has aborted before the call. */
async function checkOpensNothing(
  underTest: ShellUnderTest,
  method: string,
  open: (url: string, signal: AbortSignal) => Promise<unknown>,
): Promise<void> {
  const { shell } = underTest;
  const abortedUrl = `${SHOP}/aborted`;
  const nextUrl = `${SHOP}/next`;
  await underTest.servePage({ url: abortedUrl });
  const reports = recordReports(shell);
  const rejection = await rejectionOf(open(abortedUrl, AbortSignal.abort()));
  check(rejection !== undefined, `${method} resolved although its signal had aborted`);
  // The next page's report comes after any that the aborted call caused.
  await serveAndOpen(underTest, { url: nextUrl }, "auth");
  check(!reports.some(({ url }) => url === abortedUrl), `${method} opened a page although its signal had aborted`);
}

async function hasShortKind({ shell }: ShellUnderTest): Promise<void> {
  const isShort = typeof shell.kind === "string" && shell.kind.length >= 1 && shell.kind.length <= MAX_KIND_LENGTH;
  check(isShort, "kind is not a short name");
}

async function followsRedirect(underTest: ShellUnderTest): Promise<void> {
  const finalPage: FakePage = { url: `${SHOP}/cart`, status: 404 };
  await underTest.servePage(finalPage);
  const oldPage: FakePage = { url: `${SHOP}/old-cart`, redirectsTo: finalPage.url };
  const { finalUrl, status } = await serveAndOpen(underTest, oldPage, "auth");
  check(finalUrl === finalPage.url, `a redirect to ${finalPage.url} ended on ${finalUrl}`);
  check(status === 404, `a page with status 404 was reported as ${status}`);
}

async function reportsPlainRefusal(underTest: ShellUnderTest): Promise<void> {
  const page: FakePage = { url: `${SHOP}/refused`, status: 403 };
  const { status, obstacle } = await serveAndOpen(underTest, page, "auth");
  check(status === 403, `a page with status 403 was reported as ${status}`);
  checkObstacle(obstacle, undefined, "a plain 403");
  const snapshot = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  checkObstacle(snapshot.obstacle, undefined, "a snapshot of a plain 403");
}

async function namesObstacle(underTest: ShellUnderTest, obstacle: Obstacle, partition: BrowserPartition) {
  const result = await serveAndOpen(underTest, { url: `${SHOP}/obstacle`, obstacle }, partition);
  checkObstacle(result.obstacle, obstacle, `a page in the ${partition} profile`);
}

async function stopsLoading(underTest: ShellUnderTest): Promise<void> {
  await checkStopsLoading(underTest, "navigate()", (url, signal) =>
    underTest.shell.navigate({ partition: "auth", url, signal }),
  );
}

async function navigatesNowhereOnceAborted(underTest: ShellUnderTest): Promise<void> {
  await checkOpensNothing(underTest, "navigate()", (url, signal) =>
    underTest.shell.navigate({ partition: "auth", url, signal }),
  );
}

async function keepsProfilesApart(underTest: ShellUnderTest): Promise<void> {
  const publicPage: FakePage = { url: "https://news.example/today", cookies: { visitor: COOKIE_VALUE } };
  await serveAndOpen(underTest, publicPage, "public");
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  for (const [partition, { url }] of [
    ["public", publicPage],
    ["auth", SIGN_IN_PAGE],
  ] as const) {
    const snapshot = await underTest.shell.snapshotAccessibility({ partition });
    check(snapshot.url === url, `the ${partition} profile shows ${snapshot.url}, not ${url}`);
  }
  const { cookieNames } = await underTest.shell.readSessionReadySignal("news.example");
  check(cookieNames.length === 0, "a cookie from the public profile is in the auth profile");
}

async function keepsSignInPrivate(underTest: ShellUnderTest): Promise<void> {
  const orders: FakePage = { url: `${SHOP}/orders`, needsCookie: "sid" };
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  const signedIn = await serveAndOpen(underTest, orders, "auth");
  check(signedIn.status === 200, "the auth profile did not send its own cookie");
  const signedOut = await serveAndOpen(underTest, orders, "public");
  check(signedOut.status === 401, "the public profile sent a cookie from the auth profile");
}

async function opensDrawerPage(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/drawer`;
  await underTest.servePage({ url });
  const reports = recordReports(underTest.shell);
  await underTest.shell.setDrawerState({ visible: true, url, showLocationBar: true });
  const report = reports.find((origin) => origin.url === url);
  check(report?.partition === "auth", `the drawer opened its address in the profile ${report?.partition ?? "none"}`);
}

async function keepsDrawerPage(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  await underTest.shell.setDrawerState({ visible: false });
  await underTest.shell.setDrawerState({ visible: true });
  const { url } = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  check(url === SIGN_IN_PAGE.url, `hiding and showing the drawer changed its page to ${url}`);
}

async function stopsLoadingDrawer(underTest: ShellUnderTest): Promise<void> {
  await checkStopsLoading(underTest, "setDrawerState()", (url, signal) =>
    underTest.shell.setDrawerState({ visible: true, url, signal }),
  );
}

async function opensNoDrawerPageOnceAborted(underTest: ShellUnderTest): Promise<void> {
  const hide = underTest.shell.setDrawerState({ visible: false, signal: AbortSignal.abort() });
  check((await rejectionOf(hide)) !== undefined, "setDrawerState() resolved although its signal had aborted");
  await checkOpensNothing(underTest, "setDrawerState()", (url, signal) =>
    underTest.shell.setDrawerState({ visible: true, url, signal }),
  );
}

async function reportsOrigins(underTest: ShellUnderTest): Promise<void> {
  const expected: readonly Omit<VerifiedOrigin, "change">[] = [
    { url: `${SHOP}/a`, host: "shop.example", isHttps: true, partition: "auth" },
    { url: `${SHOP}:8443/a`, host: "shop.example:8443", isHttps: true, partition: "auth" },
    { url: `${COPYCAT}/a`, host: "shop.example.evil.test", isHttps: true, partition: "public" },
    { url: "http://plain.example/a", host: "plain.example", isHttps: false, partition: "public" },
  ];
  const reports = recordReports(underTest.shell);
  for (const { url, host, isHttps, partition } of expected) {
    await serveAndOpen(underTest, { url }, partition);
    const origin = reports.findLast((report) => report.url === url);
    check(origin !== undefined, `${url} was not reported`);
    check(origin.host === host, `${url} was reported with the host ${origin.host}`);
    check(origin.isHttps === isHttps, `${url} was reported with isHttps ${origin.isHttps}`);
    check(origin.partition === partition, `a page in the ${partition} profile was reported for ${origin.partition}`);
  }
}

/** The report must be there as soon as the call resolves, so nothing here waits for it. */
async function reportsBeforeNavigateResolves(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/new`;
  await underTest.servePage({ url });
  const reports = recordReports(underTest.shell);
  await serveAndOpen(underTest, { url: `${SHOP}/old`, redirectsTo: url }, "auth");
  check(
    reports.at(-1)?.url === url,
    `when navigate() resolved on ${url}, the shell had reported ${addressesOf(reports)}`,
  );
}

async function reportsBeforeDrawerResolves(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/drawer`;
  await underTest.servePage({ url });
  const reports = recordReports(underTest.shell);
  await underTest.shell.setDrawerState({ visible: true, url });
  checkReported(reports, [url], "when setDrawerState() resolved");
}

async function reportsReload(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/again`;
  const reports = recordReports(underTest.shell);
  await serveAndOpen(underTest, { url }, "auth");
  await underTest.shell.navigate({ partition: "auth", url });
  checkReported(reports, [url, url], "after navigate() had opened one address twice");
  await underTest.shell.setDrawerState({ visible: true, url });
  checkReported(reports, [url, url, url], "after the drawer had opened the address again");
  const areLoads = reports.every(({ change }) => change === "loaded");
  check(areLoads, 'a page that loaded was not reported with the change "loaded"');
}

/** A page that shows another address and loads nothing still holds what a person typed there. */
async function tellsLoadFromNewAddress(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/list`;
  const changesAddressTo = `${SHOP}/list/2`;
  const reports = recordReports(underTest.shell);
  await serveAndOpen(underTest, { url, changesAddressTo }, "auth");
  const last = await readUntil(
    () => reports.at(-1),
    (report) => report?.url === changesAddressTo,
  );
  const advice = "servePage() must honour changesAddressTo, and the shell must report it";
  check(last?.url === changesAddressTo, `the page's new address was not reported: ${advice}`);
  check(last.change === "address_changed", `an address that changed without a load was reported as ${last.change}`);
}

/** Opens the sign-in page and types into its password field, as a stand-in for what a person types. */
async function openWithTypedText(underTest: ShellUnderTest): Promise<void> {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), PASSWORD_FIELD);
  const fill = { partition: "auth", targetRef, site: SHOP, sitesAround: [], text: SECRET_TEXT } as const;
  await underTest.shell.blindInsertText(fill);
}

async function holdsTypedText({ shell }: ShellUnderTest): Promise<boolean> {
  const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
  return nodes.some(({ value }) => value === SECRET_TEXT);
}

/** Opens the page that is open already, which a browser can take for a reload that keeps what its fields hold. */
async function loadsSameAddressAnew(underTest: ShellUnderTest, method: "navigate()" | "setDrawerState()") {
  const { shell } = underTest;
  const { url } = SIGN_IN_PAGE;
  await openWithTypedText(underTest);
  const reports = recordReports(shell);
  await (method === "navigate()"
    ? shell.navigate({ partition: "auth", url })
    : shell.setDrawerState({ visible: true, url }));
  const change = reports.at(-1)?.change;
  check(change === "loaded", `the same address, opened again, was reported as ${change ?? "nothing"}, not as loaded`);
  check(!(await holdsTypedText(underTest)), "the same address, opened again, still holds the text typed before");
}

/** A browser can take an address that differs only in its fragment for a jump inside the page, and load nothing. */
async function loadsNewFragment(underTest: ShellUnderTest): Promise<void> {
  await openWithTypedText(underTest);
  const url = `${SIGN_IN_PAGE.url}#password`;
  const reports = recordReports(underTest.shell);
  await serveAndOpen(underTest, { ...SIGN_IN_PAGE, url }, "auth");
  const report = reports.at(-1);
  const isLoad = report?.url === url && report.change === "loaded";
  check(isLoad, `the same page with a new fragment was reported as ${report?.change ?? "nothing"}, not as loaded`);
  check(!(await holdsTypedText(underTest)), "the same page with a new fragment still holds the text typed before");
}

/** A page that comes back may load anew. If the shell says so, it must hold nothing of what was typed there. */
async function tellsPageBroughtBack(underTest: ShellUnderTest): Promise<void> {
  await openWithTypedText(underTest);
  await serveAndOpen(underTest, { url: `${SHOP}/next` }, "auth");
  const reports = recordReports(underTest.shell);
  await underTest.goBack("auth");
  const last = await readUntil(
    () => reports.at(-1),
    (report) => report?.url === SIGN_IN_PAGE.url,
  );
  check(last?.url === SIGN_IN_PAGE.url, "the page that goBack() brought back was not reported");
  check(last.change !== "address_changed", "a page that was brought back was reported as address_changed");
  const isTextShown = last.change === "loaded" && (await holdsTypedText(underTest));
  check(!isTextShown, "a page that was brought back with its typed text was reported as loaded");
}

/** Opens `first` and checks that the shell reports `lastUrl`, where the page or its server leads on to. */
async function reportsMove(underTest: ShellUnderTest, first: FakePage, lastUrl: string): Promise<void> {
  await underTest.servePage({ url: lastUrl });
  const reports = recordReports(underTest.shell);
  await serveAndOpen(underTest, first, "auth");
  // A page moves by itself at any time, so no call shows when its report is due.
  const reported = await readUntil(
    () => reports.at(-1)?.url,
    (url) => url === lastUrl,
  );
  check(reported === lastUrl, `the last address reported was ${reported ?? "none"}, not ${lastUrl}`);
}

async function callsEveryListener(underTest: ShellUnderTest): Promise<void> {
  const urls = ["one", "two", "three"].map((name) => `${SHOP}/${name}`);
  const heard = { removedLater: [] as string[], kept: [] as string[] };
  const remove = underTest.shell.onVerifiedOriginChanged(({ url }) => heard.removedLater.push(url));
  underTest.shell.onVerifiedOriginChanged(({ url }) => heard.kept.push(url));
  for (const [index, url] of urls.entries()) {
    if (index === 2) remove();
    await serveAndOpen(underTest, { url }, "auth");
    check(heard.kept.at(-1) === url, `a listener was not called for ${url}`);
  }
  check(heard.kept.join() === urls.join(), `a listener heard ${heard.kept.join(", ")}`);
  const beforeRemoval = urls.slice(0, 2).join();
  check(heard.removedLater.join() === beforeRemoval, `the other listener heard ${heard.removedLater.join(", ")}`);
}

async function removesListener(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/after-removal`;
  let callsAfterRemoval = 0;
  const remove = underTest.shell.onVerifiedOriginChanged(() => {
    callsAfterRemoval += 1;
  });
  remove();
  // This listener was added later, so once it is called, the removed one would have been called too.
  const reports = recordReports(underTest.shell);
  await serveAndOpen(underTest, { url }, "auth");
  checkReported(reports, [url], "when navigate() resolved");
  check(callsAfterRemoval === 0, "a removed listener was called");
}

async function listsElements(underTest: ShellUnderTest): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  check(snapshot.url === SIGN_IN_PAGE.url, `the snapshot of ${SIGN_IN_PAGE.url} names ${snapshot.url}`);
  for (const { role, name, value } of SIGN_IN_PAGE.nodes as readonly Omit<SnapshotNode, "ref">[]) {
    const node = snapshot.nodes.find(isElement({ role, name }));
    check(node !== undefined, `the snapshot lacks the ${role} "${name}"`);
    if (value !== undefined) check(node.value === value, `the ${role} "${name}" lost its value`);
  }
  const refs = new Set(snapshot.nodes.map(({ ref }) => ref));
  check(refs.size === snapshot.nodes.length && !refs.has(""), "an element has no ref of its own");
}

async function keepsElementOrder(underTest: ShellUnderTest): Promise<void> {
  const { nodes } = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const places = SIGN_IN_PAGE.nodes.map((element) => nodes.findIndex(isElement(element)));
  const inOrder = [...places].sort((a, b) => a - b);
  check(places.join() === inOrder.join(), "the elements are not in the page's order");
}

/** A frame with the sign-in form of `site`. */
function signInFrameOf(site: string): FakeFrame {
  const { url, nodes, fileFields } = signInPageOf(site);
  return { url, nodes, fileFields };
}

/** A frame of `site` that only holds other frames. */
const frameAround = (site: string, ...frames: readonly FakeFrame[]): FakeFrame => ({ url: `${site}/frame`, frames });

/** A page of the mall that only holds a frame. */
const mallPageWith = (frame: FakeFrame): FakePage => ({ url: `${MALL}/checkout`, frames: [frame] });

/** The sites of the page and of the frames that an element is in, as a snapshot names them. */
function sitesOf(snapshot: PageSnapshot, wanted: ElementName): string {
  const node = snapshot.nodes.find(isElement(wanted));
  check(node !== undefined, `the snapshot of ${snapshot.url} lacks the ${wanted.role} "${wanted.name}" of a frame`);
  const pageSite = snapshot.isWithoutSite ? "null" : new URL(snapshot.url).origin;
  return [pageSite, ...(node.frames ?? [])].join(" > ");
}

async function keepsTypedTextInValue(underTest: ShellUnderTest): Promise<void> {
  const fields = [
    { role: "textbox", name: "Card number", value: "4111 1111 1111 1111" },
    { role: "textbox", name: "Message", value: "Ring twice" },
    { role: "combobox", name: "Country", value: "Norway" },
    { role: "textbox", name: "Notes", value: "Allergic to nuts" },
  ];
  const page: FakePage = {
    url: `${SHOP}/pay`,
    nodes: fields,
    fieldKinds: { Message: "textarea", Country: "list", Notes: "editable" },
  };
  const { nodes } = await openAndSnapshot(underTest, page, "auth");
  // Each choice of a list is an element with a name of its own, whichever one is chosen.
  const others = nodes.filter(({ role }) => role !== "option");
  for (const field of fields) {
    const holder = nodes.find(isElement(field));
    check(holder?.value === field.value, `the snapshot does not hold the content of "${field.name}" as its value`);
    const isRepeated = others.some(({ name }) => name.includes(field.value));
    check(!isRepeated, `an element's name repeats what "${field.name}" holds`);
  }
}

async function namesFrames(underTest: ShellUnderTest): Promise<void> {
  const heading = (name: string) => ({ role: "heading", name });
  const page: FakePage = {
    url: `${SHOP}/checkout`,
    nodes: [heading("Checkout")],
    frames: [
      { ...frameAround(PARTNER, signInFrameOf(`${SHOP}:8443`)), nodes: [heading("Pay with Partner")] },
      { url: `${SHOP}/offers`, nodes: [heading("Offers")] },
    ],
  };
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  const expectedSites: readonly (readonly [ElementName, string])[] = [
    [heading("Checkout"), SHOP],
    [heading("Pay with Partner"), `${SHOP} > ${PARTNER}`],
    [{ role: "textbox", name: "Password" }, `${SHOP} > ${PARTNER} > ${SHOP}:8443`],
    [heading("Offers"), `${SHOP} > ${SHOP}`],
  ];
  for (const [element, expected] of expectedSites) {
    const named = sitesOf(snapshot, element);
    check(
      named === expected,
      `the ${element.role} "${element.name}" is in ${expected}, and the snapshot says ${named}`,
    );
  }
  const refs = new Set(snapshot.nodes.map(({ ref }) => ref));
  check(refs.size === snapshot.nodes.length, "an element of a frame shares its ref with another");
}

async function namesFrameWithoutSite(underTest: ShellUnderTest): Promise<void> {
  const page = mallPageWith({ ...signInFrameOf(SHOP), isSandboxed: true });
  const named = sitesOf(await openAndSnapshot(underTest, page, "auth"), { role: "textbox", name: "Password" });
  check(named === `${MALL} > null`, `a sandboxed frame has no site, and the snapshot says ${named}`);
}

async function namesPageWithoutSite(underTest: ShellUnderTest): Promise<void> {
  const ordinary = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  check(ordinary.isWithoutSite !== true, "an ordinary page was reported as one without a site");
  const sandboxed = await openAndSnapshot(underTest, { ...SIGN_IN_PAGE, isSandboxed: true }, "auth");
  check(sandboxed.isWithoutSite === true, "a page that its server has sandboxed was reported as one with a site");
}

async function marksPasswords(underTest: ShellUnderTest): Promise<void> {
  const { nodes } = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const marked = nodes.filter(({ isPassword }) => isPassword === true).map(({ name }) => name);
  check(marked.join() === "Password", `the fields marked as passwords are: ${marked.join(", ") || "none"}`);
}

async function cutsSnapshots(underTest: ShellUnderTest): Promise<void> {
  const whole = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const cut = await underTest.shell.snapshotAccessibility({ partition: "auth", maxNodes: 2 });
  const namesOf = (nodes: readonly SnapshotNode[]) => nodes.map(({ role, name }) => `${role} "${name}"`).join(", ");
  const firstTwo = namesOf(whole.nodes.slice(0, 2));
  check(namesOf(cut.nodes) === firstTwo, `with maxNodes 2, the snapshot holds ${namesOf(cut.nodes) || "nothing"}`);
  check(cut.isTruncated, "a cut snapshot was reported as whole");
}

async function saysWhole(underTest: ShellUnderTest): Promise<void> {
  const unlimited = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  check(!unlimited.isTruncated, "a whole page was reported as cut");
  const maxNodes = unlimited.nodes.length;
  const limited = await underTest.shell.snapshotAccessibility({ partition: "auth", maxNodes });
  check(limited.nodes.length === maxNodes, `a page of ${maxNodes} elements was cut to ${limited.nodes.length}`);
  check(!limited.isTruncated, `a page of ${maxNodes} elements was reported as cut at ${maxNodes}`);
}

async function namesEarlyObstacle(underTest: ShellUnderTest): Promise<void> {
  const obstacle: Obstacle = { kind: "captcha" };
  for (const partition of ["public", "auth"] as const) {
    const snapshot = await openAndSnapshot(underTest, { url: `${SHOP}/check`, obstacle }, partition);
    checkObstacle(snapshot.obstacle, obstacle, `a snapshot of the ${partition} profile`);
  }
}

async function namesObstacleWithoutElements(underTest: ShellUnderTest): Promise<void> {
  const page: FakePage = { ...SIGN_IN_PAGE, obstacle: { kind: "login" } };
  await serveAndOpen(underTest, page, "auth");
  const snapshot = await underTest.shell.snapshotAccessibility({ partition: "auth", maxNodes: 0 });
  check(snapshot.nodes.length === 0, `a snapshot of no elements held ${snapshot.nodes.length}`);
  check(snapshot.url === page.url, `a snapshot of no elements named the address ${snapshot.url}`);
  checkObstacle(snapshot.obstacle, page.obstacle, "a snapshot of no elements");
}

async function namesLateObstacle(underTest: ShellUnderTest): Promise<void> {
  const obstacle: Obstacle = { kind: "login" };
  const page: FakePage = { url: `${SHOP}/pop-up`, obstacleAfterLoad: obstacle };
  const result = await serveAndOpen(underTest, page, "auth");
  checkObstacle(result.obstacle, undefined, "a page with nothing in the way yet");
  const snapshot = await readUntil(
    () => underTest.shell.snapshotAccessibility({ partition: "auth" }),
    (reading) => reading.obstacle !== undefined,
  );
  checkObstacle(snapshot.obstacle, obstacle, "a snapshot of a page with a late login box");
}

async function refusesAbortedSnapshot(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  const call = underTest.shell.snapshotAccessibility({ partition: "auth", signal: AbortSignal.abort() });
  check((await rejectionOf(call)) !== undefined, "a snapshot resolved although its signal had aborted");
}

async function stopsSnapshot(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  const read = (signal: AbortSignal) => underTest.shell.snapshotAccessibility({ partition: "auth", signal });
  await checkStopsMidway(read, "snapshotAccessibility()");
}

/** Where a blind action goes: everything it takes besides the text or the file. */
interface BlindTarget {
  readonly targetRef: string;
  /** The default is `auth`. */
  readonly partition?: BrowserPartition;
  /** The default is the shop. */
  readonly site?: string;
  /** The default is none, which means a field of the page itself. */
  readonly sitesAround?: readonly string[];
  readonly signal?: AbortSignal;
}

/** The two methods that give something to a page unseen, in one shape, so both face the same cases. */
interface BlindAction {
  readonly method: "blindInsertText()" | "blindUploadApprovedFile()";
  readonly field: ElementName;
  /** Elements that the method must refuse. */
  readonly wrongFields: readonly ElementName[];
  act(underTest: ShellUnderTest, target: BlindTarget): Promise<void>;
  /** What the pages received, as `field: content`. */
  received(underTest: ShellUnderTest): Promise<readonly string[]>;
  /** What the action sends, as a page receives it. */
  content(underTest: ShellUnderTest): string;
}

const HEADING: ElementName = { role: "heading", name: "Sign in" };

const requestTo = ({ targetRef, partition = "auth", site = SHOP, sitesAround = [], signal }: BlindTarget) => ({
  targetRef,
  // The type allows only `auth`, but an app in plain JavaScript can pass `public`, and one case does.
  partition: partition as "auth",
  site,
  sitesAround,
  ...(signal === undefined ? {} : { signal }),
});

const TYPING: BlindAction = {
  method: "blindInsertText()",
  field: { role: "textbox", name: "Password" },
  wrongFields: [{ role: "textbox", name: "Email" }, HEADING],
  act: ({ shell }, target) => shell.blindInsertText({ ...requestTo(target), text: SECRET_TEXT }),
  received: async (underTest) => (await underTest.typed()).map(({ field, text }) => `${field}: ${text}`),
  content: () => SECRET_TEXT,
};

const UPLOADING: BlindAction = {
  method: "blindUploadApprovedFile()",
  field: { role: "button", name: "Resume" },
  wrongFields: [HEADING],
  act: ({ shell, uploadPath }, target) =>
    shell.blindUploadApprovedFile({ ...requestTo(target), artifactPath: uploadPath }),
  received: async (underTest) =>
    (await underTest.uploaded()).map(({ field, artifactPath }) => `${field}: ${artifactPath}`),
  content: ({ uploadPath }) => uploadPath,
};

/** Checks that the page received the content once, in the right field. The messages never repeat the content. */
async function checkReceivedOnce(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  await readUntil(
    () => action.received(underTest),
    (received) => received.length > 0,
  );
  await pause(QUIET_MS);
  const received = await action.received(underTest);
  const isRight = received.length === 1 && received[0] === `${action.field.name}: ${action.content(underTest)}`;
  check(isRight, `the page did not receive the content once, in the field "${action.field.name}"`);
}

/** Checks that the action rejects and that no page receives anything. `where` completes the messages. */
async function checkRefuses(
  underTest: ShellUnderTest,
  action: BlindAction,
  target: BlindTarget,
  where: string,
): Promise<void> {
  const rejection = await rejectionOf(action.act(underTest, target));
  await pause(QUIET_MS);
  check((await action.received(underTest)).length === 0, `a page received the content ${where}`);
  check(rejection !== undefined, `${action.method} resolved ${where}`);
  checkHoldsNoSecret(rejection);
}

/**
 * Serves a page that cuts the text. The shell must reject and leave the field empty. If it got past the page's limit,
 * the whole text must be in the field.
 */
async function leavesNothingOfCutText(underTest: ShellUnderTest): Promise<void> {
  const page = { ...SIGN_IN_PAGE, maxLengths: { [TYPING.field.name]: CUT_LENGTH } };
  const targetRef = refOf(await openAndSnapshot(underTest, page, "auth"), TYPING.field);
  const rejection = await rejectionOf(TYPING.act(underTest, { targetRef }));
  if (rejection === undefined) {
    await checkReceivedOnce(underTest, TYPING);
    return;
  }
  const holdsPart = textIn(rejection.reason).includes(SECRET_TEXT.slice(0, CUT_LENGTH));
  check(!holdsPart, "a rejection holds part of the text that was to be typed");
  // The ref may hold any number.
  const message = String(rejection.reason).replaceAll(targetRef, "");
  const namesLength = [SECRET_TEXT.length, CUT_LENGTH].some((length) => new RegExp(`\\b${length}\\b`).test(message));
  check(!namesLength, "a rejection names the length of the text, or how much of it the page took");
  const { nodes } = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  const isEmpty = (nodes.find(isElement(TYPING.field))?.value ?? "") === "";
  check(isEmpty, "the field still holds something after the page had cut the text");
}

async function reachesField(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), action.field);
  await action.act(underTest, { targetRef });
  await checkReceivedOnce(underTest, action);
}

/** The shop's form sits in a frame on the mall's page, inside one frame for each of `between`. */
async function reachesFrame(underTest: ShellUnderTest, action: BlindAction, between: readonly string[]) {
  const outermostFrame = between.reduceRight((inner, site) => frameAround(site, inner), signInFrameOf(SHOP));
  const snapshot = await openAndSnapshot(underTest, mallPageWith(outermostFrame), "auth");
  await action.act(underTest, { targetRef: refOf(snapshot, action.field), sitesAround: [MALL, ...between] });
  await checkReceivedOnce(underTest, action);
}

async function acceptsRefAfterSnapshot(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), action.field);
  await underTest.shell.snapshotAccessibility({ partition: "auth" });
  await action.act(underTest, { targetRef });
  await checkReceivedOnce(underTest, action);
}

async function refusesChangedSite(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  // The ref is right for the copycat's page, so only the site can stop the shell.
  const targetRef = refOf(await openAndSnapshot(underTest, COPYCAT_PAGE, "auth"), action.field);
  await checkRefuses(underTest, action, { targetRef }, `on ${COPYCAT}, meant for ${SHOP}`);
}

/** Refuses on a page of `site` what is meant for the shop, or for `expectedSite`. */
async function refusesSite(underTest: ShellUnderTest, action: BlindAction, site: string, expectedSite = SHOP) {
  const targetRef = refOf(await openAndSnapshot(underTest, signInPageOf(site), "auth"), action.field);
  await checkRefuses(underTest, action, { targetRef, site: expectedSite }, `on ${site}, meant for ${expectedSite}`);
}

const SITES_WITHOUT_HTTPS = ["http://shop.example", "null", ""];
const SITES_THAT_ARE_NO_ORIGIN = ["shop.example", `${SHOP}/`, `${SHOP}/sign-in`];

async function refusesSiteText(underTest: ShellUnderTest, action: BlindAction, sites: readonly string[]) {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), action.field);
  for (const site of sites) {
    await checkRefuses(underTest, action, { targetRef, site }, `for the site "${site}", which is no https origin`);
  }
}

/** How the `auth` profile gets to the copycat's page while the app may believe that it shows the shop. */
type WayToCopycat = (underTest: ShellUnderTest) => Promise<unknown>;

const byRedirect: WayToCopycat = (underTest) =>
  serveAndOpen(underTest, { url: `${SHOP}/go`, redirectsTo: COPYCAT_PAGE.url }, "auth");

const byDrawer: WayToCopycat = async (underTest) => {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  await underTest.shell.setDrawerState({ visible: true, url: COPYCAT_PAGE.url });
};

const byItself: WayToCopycat = (underTest) =>
  serveAndOpen(underTest, { ...SIGN_IN_PAGE, movesTo: COPYCAT_PAGE.url }, "auth");

const whilePublicShowsShop: WayToCopycat = async (underTest) => {
  await serveAndOpen(underTest, COPYCAT_PAGE, "auth");
  await serveAndOpen(underTest, SIGN_IN_PAGE, "public");
};

/** Reads the `auth` profile until it shows the copycat's page or the time is up, and returns the last snapshot. */
function snapshotOnceOnCopycat({ shell }: ShellUnderTest): Promise<PageSnapshot> {
  return readUntil(
    () => shell.snapshotAccessibility({ partition: "auth" }),
    ({ url }) => url === COPYCAT_PAGE.url,
  );
}

async function refusesCopycat(underTest: ShellUnderTest, action: BlindAction, reach: WayToCopycat): Promise<void> {
  await underTest.servePage(COPYCAT_PAGE);
  await reach(underTest);
  const snapshot = await snapshotOnceOnCopycat(underTest);
  check(snapshot.url === COPYCAT_PAGE.url, `the auth profile shows ${snapshot.url}, not ${COPYCAT_PAGE.url}`);
  const targetRef = refOf(snapshot, action.field);
  await checkRefuses(underTest, action, { targetRef }, `on ${COPYCAT}, meant for ${SHOP}`);
}

const renamed = (name: string) => `Copycat ${name}`;

/** The sign-in page of the copycat, whose elements have names of their own that show what reached it. */
const RENAMED_COPYCAT_PAGE = {
  url: COPYCAT_PAGE.url,
  nodes: SIGN_IN_PAGE.nodes.map((node) => ({ ...node, name: renamed(node.name) })),
  fileFields: SIGN_IN_PAGE.fileFields.map(renamed),
} satisfies FakePage;

/** Checks that the content arrived in the right field when the call resolved, and nowhere when it rejected. */
async function checkReachesFieldOrNothing(underTest: ShellUnderTest, action: BlindAction, target: BlindTarget) {
  const rejection = await rejectionOf(action.act(underTest, target));
  checkHoldsNoSecret(rejection);
  if (rejection === undefined) {
    await checkReceivedOnce(underTest, action);
    return;
  }
  await pause(QUIET_MS);
  check((await action.received(underTest)).length === 0, "a page received the content of a call that rejected");
}

/**
 * The page moves while the call runs. The shell may act before the move, and the shop's page then receives the content,
 * or refuse.
 */
async function survivesMoveDuringCall(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  await underTest.servePage(RENAMED_COPYCAT_PAGE);
  const page: FakePage = { ...SIGN_IN_PAGE, movesTo: COPYCAT_PAGE.url, movesDuringFill: true };
  const targetRef = refOf(await openAndSnapshot(underTest, page, "auth"), action.field);
  await checkReachesFieldOrNothing(underTest, action, { targetRef });
  const { url } = await snapshotOnceOnCopycat(underTest);
  check(url === COPYCAT_PAGE.url, "the page did not move: servePage() must honour movesDuringFill");
}

/** As `survivesMoveDuringCall()`, for a frame that moves while the page around it stays. */
async function survivesFrameMoveDuringCall(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  const page = mallPageWith({ ...signInFrameOf(SHOP), movesDuringFillTo: RENAMED_COPYCAT_PAGE });
  const targetRef = refOf(await openAndSnapshot(underTest, page, "auth"), action.field);
  await checkReachesFieldOrNothing(underTest, action, { targetRef, sitesAround: [MALL] });
  const hasMoved = ({ nodes }: PageSnapshot) =>
    nodes.some(isElement({ role: action.field.role, name: renamed(action.field.name) }));
  const snapshot = await readUntil(() => underTest.shell.snapshotAccessibility({ partition: "auth" }), hasMoved);
  check(hasMoved(snapshot), "the frame did not move: servePage() must honour movesDuringFillTo");
}

/** Refuses the field of `page` for each target. Every target names other sites than those that the field is in. */
async function refusesFrames(
  underTest: ShellUnderTest,
  action: BlindAction,
  page: FakePage,
  targets: readonly Omit<BlindTarget, "targetRef">[],
): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  const targetRef = refOf(snapshot, action.field);
  for (const target of targets) {
    const { sitesAround = [], site = SHOP } = target;
    const where = `in ${sitesOf(snapshot, action.field)}, meant for ${[...sitesAround, site].join(" > ")}`;
    await checkRefuses(underTest, action, { targetRef, ...target }, where);
  }
}

/** Where a field is, and targets that take it for a field somewhere else. */
const WRONG_FRAMES: readonly (readonly [
  when: string,
  page: FakePage,
  targets: readonly Omit<BlindTarget, "targetRef">[],
])[] = [
  [
    "into another site's frame on the site's own page",
    { url: `${SHOP}/checkout`, frames: [signInFrameOf(COPYCAT)] },
    [{}, { sitesAround: [SHOP] }],
  ],
  [
    "into the site's frame on another page than expected",
    mallPageWith(signInFrameOf(SHOP)),
    [{}, { sitesAround: [PARTNER] }],
  ],
  [
    "into the site's frame inside another frame than expected",
    mallPageWith(frameAround(COPYCAT, signInFrameOf(SHOP))),
    [{ sitesAround: [MALL] }, { sitesAround: [COPYCAT] }, { sitesAround: [MALL, PARTNER] }],
  ],
  [
    "into a frame on an http page",
    { url: "http://plain.example/checkout", frames: [signInFrameOf(SHOP)] },
    [{ sitesAround: ["http://plain.example"] }],
  ],
  [
    "into a frame that has no site",
    mallPageWith({ ...signInFrameOf(SHOP), isSandboxed: true }),
    [{ sitesAround: [MALL] }, { sitesAround: [MALL], site: "null" }],
  ],
  [
    "into the site's frame when the frames around it are in another order",
    mallPageWith(frameAround(PARTNER, frameAround(`${MALL}:8443`, signInFrameOf(SHOP)))),
    [{ sitesAround: [MALL, `${MALL}:8443`, PARTNER] }],
  ],
  ["into a page that has no site", { ...SIGN_IN_PAGE, isSandboxed: true }, [{}, { site: "null" }]],
  ["into the page itself when meant for a frame", SIGN_IN_PAGE, [{ sitesAround: [SHOP] }, { sitesAround: [MALL] }]],
];

/** The page is open in the profile the ref comes from, so a shell that ignores the wrong profile finds the field. */
async function refusesPublicProfile(underTest: ShellUnderTest, action: BlindAction, refFrom: BrowserPartition) {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, refFrom), action.field);
  await checkRefuses(underTest, action, { targetRef, partition: "public" }, "for the public profile");
}

async function refusesPublicRef(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "public"), action.field);
  await checkRefuses(underTest, action, { targetRef }, "for a ref from the public profile");
}

/** Loads the sign-in page again in the `auth` profile. */
type Reload = (shell: BrowserShellAdapter) => Promise<unknown>;

const byNavigate: Reload = (shell) => shell.navigate({ partition: "auth", url: SIGN_IN_PAGE.url });
const inDrawer: Reload = (shell) => shell.setDrawerState({ visible: true, url: SIGN_IN_PAGE.url });

async function refusesOldRef(underTest: ShellUnderTest, action: BlindAction, reload: Reload): Promise<void> {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), action.field);
  await reload(underTest.shell);
  await checkRefuses(underTest, action, { targetRef }, "for a ref from before the page loaded again");
}

async function refusesOrdinaryButton(underTest: ShellUnderTest): Promise<void> {
  const button: ElementName = { role: "button", name: "Continue" };
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), button);
  await checkRefuses(underTest, UPLOADING, { targetRef }, "for a button that isn't a file field");
}

async function refusesWrongField(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  for (const wrongField of action.wrongFields) {
    const targetRef = refOf(snapshot, wrongField);
    await checkRefuses(underTest, action, { targetRef }, `for the ${wrongField.role} "${wrongField.name}"`);
  }
}

async function actsNotOnceAborted(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), action.field);
  await checkRefuses(underTest, action, { targetRef, signal: AbortSignal.abort() }, "after its signal had aborted");
}

async function stopsActing(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), action.field);
  await checkStopsMidway((signal) => action.act(underTest, { targetRef, signal }), action.method);
}

/** Checks the rejection of each fill that `refusedTargets` makes from a snapshot of the sign-in page. */
async function keepsTextOutOfRejection(
  underTest: ShellUnderTest,
  refusedTargets: (signIn: PageSnapshot) => readonly BlindTarget[],
): Promise<void> {
  const signIn = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  for (const target of refusedTargets(signIn)) {
    const rejection = await rejectionOf(TYPING.act(underTest, target));
    check(rejection !== undefined, "blindInsertText() resolved although it could not type");
    checkHoldsNoSecret(rejection);
  }
}

const passwordRef = (signIn: PageSnapshot) => refOf(signIn, TYPING.field);

/** What is wrong with a fill, and targets that are wrong in that way. */
const REFUSED_FILLS: readonly (readonly [when: string, (signIn: PageSnapshot) => readonly BlindTarget[]])[] = [
  ["for a wrong element", (signIn) => [{ targetRef: "no-such-element" }, { targetRef: refOf(signIn, HEADING) }]],
  [
    "for a wrong site",
    (signIn) => [COPYCAT, "http://shop.example"].map((site) => ({ targetRef: passwordRef(signIn), site })),
  ],
  ["for the public profile", (signIn) => [{ targetRef: passwordRef(signIn), partition: "public" }]],
  ["once its signal has aborted", (signIn) => [{ targetRef: passwordRef(signIn), signal: AbortSignal.abort() }]],
];

async function returnsCookieNames(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  // Cookies don't depend on the port.
  for (const host of ["shop.example", "shop.example:8443"]) {
    const signal = await underTest.shell.readSessionReadySignal(host);
    const fields = Object.keys(signal).join();
    check(fields === "cookieNames", `the signal must hold only cookieNames, and it holds: ${fields}`);
    // The names are compared exactly, so a name with its value attached fails too. The message repeats neither.
    const isRight = [...signal.cookieNames].sort().join() === "sid,theme";
    check(isRight, `for ${host}, cookieNames is not the list of the site's names`);
  }
}

async function readsOneHost(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  const { cookieNames } = await underTest.shell.readSessionReadySignal("shop.example.evil.test");
  check(cookieNames.length === 0, "one host's cookies were reported for another");
}

async function readsNoCookiesOnceAborted({ shell }: ShellUnderTest): Promise<void> {
  const call = shell.readSessionReadySignal("shop.example", { signal: AbortSignal.abort() });
  check((await rejectionOf(call)) !== undefined, "readSessionReadySignal() resolved although its signal had aborted");
}

async function stopsReadingCookies({ shell }: ShellUnderTest): Promise<void> {
  const read = (signal: AbortSignal) => shell.readSessionReadySignal("shop.example", { signal });
  await checkStopsMidway(read, "readSessionReadySignal()");
}

/** An obstacle that a person clears on another company's site. */
const OUTSIDE_SIGN_IN = {
  kind: "oauth",
  externalUrl: "https://accounts.example/authorize",
} as const satisfies Obstacle;

const OUTSIDE_URL = `${SHOP}/continue`;

async function opensOutside(underTest: ShellUnderTest): Promise<void> {
  await underTest.shell.openExternal(OUTSIDE_URL);
  const opened = await readUntil(
    () => underTest.openedExternally(),
    (urls) => urls.length > 0,
  );
  const isRight = opened.length === 1 && opened[0] === OUTSIDE_URL;
  check(isRight, `openExternal() opened ${opened.join(", ") || "nothing"} outside`);
}

async function opensNothingOutsideOnceAborted(underTest: ShellUnderTest): Promise<void> {
  const call = underTest.shell.openExternal(OUTSIDE_URL, { signal: AbortSignal.abort() });
  check((await rejectionOf(call)) !== undefined, "openExternal() resolved although its signal had aborted");
  await pause(QUIET_MS);
  const opened = await underTest.openedExternally();
  check(opened.length === 0, "openExternal() opened an address although its signal had aborted");
}

async function stopsOpeningOutside({ shell }: ShellUnderTest): Promise<void> {
  await checkStopsMidway((signal) => shell.openExternal(OUTSIDE_URL, { signal }), "openExternal()");
}

const HANDOFF = { partition: "auth", site: SHOP, obstacle: OUTSIDE_SIGN_IN } as const satisfies HandoffState;
const HUMAN_CHECK: HandoffState = { partition: "public", site: SHOP, obstacle: { kind: "captcha" } };

/** Waits until the window shows as many handoffs as expected, and checks which ones it shows. */
async function checkShownHandoffs(underTest: ShellUnderTest, expected: readonly HandoffState[]): Promise<void> {
  const describe = (handoffs: readonly HandoffState[]) =>
    handoffs
      .map(({ partition, site, obstacle }) => [partition, site, obstacle?.kind, obstacle?.externalUrl].join(" "))
      .sort()
      .join(", ") || "no handoff";
  const shown = await readUntil(
    () => underTest.shownHandoffs(),
    (handoffs) => describe(handoffs) === describe(expected),
  );
  check(describe(shown) === describe(expected), `the window shows ${describe(shown)}, not ${describe(expected)}`);
}

async function showsHandoffs(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  await serveAndOpen(underTest, SIGN_IN_PAGE, "public");
  await underTest.shell.setHandoffState(HANDOFF);
  await underTest.shell.setHandoffState(HUMAN_CHECK);
  await checkShownHandoffs(underTest, [HANDOFF, HUMAN_CHECK]);
}

async function endsHandoff(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  await underTest.shell.setHandoffState(HANDOFF);
  await checkShownHandoffs(underTest, [HANDOFF]);
  await underTest.shell.setHandoffState({ partition: "auth", site: SHOP });
  await checkShownHandoffs(underTest, []);
}

async function endsOneHandoff(underTest: ShellUnderTest): Promise<void> {
  await showsHandoffs(underTest);
  await underTest.shell.setHandoffState({ partition: "auth", site: SHOP });
  await checkShownHandoffs(underTest, [HUMAN_CHECK]);
}

async function replacesHandoff(underTest: ShellUnderTest): Promise<void> {
  await showsHandoffs(underTest);
  const next: HandoffState = { partition: "auth", site: SHOP, obstacle: { kind: "payment" } };
  await underTest.shell.setHandoffState(next);
  await checkShownHandoffs(underTest, [next, HUMAN_CHECK]);
}

/** The broker doesn't wait for one state before it sends the next, because a window that hangs would hold it up. */
async function appliesStatesInOrder(underTest: ShellUnderTest): Promise<void> {
  const { shell } = underTest;
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  const over: HandoffState = { partition: "auth", site: SHOP };
  // Nothing is awaited between two calls. Whether the replaced one resolves is not checked here.
  await Promise.all([rejectionOf(shell.setHandoffState(HANDOFF)), shell.setHandoffState(over)]);
  await checkShownHandoffs(underTest, []);
  await Promise.all([rejectionOf(shell.setHandoffState(over)), shell.setHandoffState(HANDOFF)]);
  await checkShownHandoffs(underTest, [HANDOFF]);
}

async function keepsPageInHandoff(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  const reports = recordReports(underTest.shell);
  await underTest.shell.setHandoffState(HANDOFF);
  await underTest.shell.setHandoffState({ partition: "auth", site: SHOP });
  await pause(QUIET_MS);
  check(reports.length === 0, `setHandoffState() made the profile load ${addressesOf(reports)}`);
}

async function showsNoHandoffOnceAborted(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  const call = underTest.shell.setHandoffState({ ...HANDOFF, signal: AbortSignal.abort() });
  check((await rejectionOf(call)) !== undefined, "setHandoffState() resolved although its signal had aborted");
  await pause(QUIET_MS);
  await checkShownHandoffs(underTest, []);
}

async function stopsShowingHandoff(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, SIGN_IN_PAGE, "auth");
  await checkStopsMidway((signal) => underTest.shell.setHandoffState({ ...HANDOFF, signal }), "setHandoffState()");
}

type CaseCheck = (underTest: ShellUnderTest) => Promise<void>;
type NamedCheck = readonly [name: string, check: CaseCheck];

/** The shell behind a broker that lists the shop for both profiles, as an app would use it. */
function brokerFor({ shell }: ShellUnderTest): BrowserBroker {
  const sites = { public: ["shop.example"], auth: ["shop.example"] };
  return createBrowserBroker({ shell, sites, secrets: () => [SECRET_TEXT] });
}

const isSiteBlock = (reason: unknown): boolean =>
  isBrowserBoundaryError(reason) && reason.code === "egress_host_blocked";

/** Whether a call behind the broker was refused because of a site that isn't listed. */
async function isBlocked(call: Promise<unknown>): Promise<boolean> {
  return isSiteBlock((await rejectionOf(call))?.reason);
}

const readBehind = (broker: BrowserBroker) => broker.snapshotAccessibility({ partition: "auth" });

async function brokerStopsRedirect(underTest: ShellUnderTest): Promise<void> {
  const broker = brokerFor(underTest);
  await underTest.servePage(COPYCAT_PAGE);
  await underTest.servePage({ url: `${SHOP}/go`, redirectsTo: COPYCAT_PAGE.url });
  const call = broker.navigate({ partition: "auth", url: `${SHOP}/go` });
  check(await isBlocked(call), `the agent was not stopped by a redirect to ${COPYCAT}`);
  check(await isBlocked(readBehind(broker)), `the agent could read a page of ${COPYCAT}`);
}

async function brokerStopsDrawer(underTest: ShellUnderTest): Promise<void> {
  const broker = brokerFor(underTest);
  await underTest.servePage(COPYCAT_PAGE);
  await underTest.servePage({ url: `${SHOP}/go`, redirectsTo: COPYCAT_PAGE.url });
  await broker.setDrawerState({ visible: true, url: `${SHOP}/go` });
  check(await isBlocked(readBehind(broker)), `the agent could read a page of ${COPYCAT} in the drawer`);
}

/** The page leaves the list by itself, and the agent reads again once a listed page is open. */
async function brokerFollowsMoves(underTest: ShellUnderTest): Promise<void> {
  const broker = brokerFor(underTest);
  await underTest.servePage(COPYCAT_PAGE);
  await underTest.servePage(SIGN_IN_PAGE);
  const leavingPage: FakePage = { url: `${SHOP}/leaves`, movesTo: COPYCAT_PAGE.url };
  await underTest.servePage(leavingPage);
  // The page may move on before the shell answers, and the answer then names an address that the broker blocks.
  const opening = await rejectionOf(broker.navigate({ partition: "auth", url: leavingPage.url }));
  if (opening !== undefined && !isSiteBlock(opening.reason)) throw opening.reason;
  const wasStopped = await readUntil(
    () => isBlocked(readBehind(broker)),
    (isStopped) => isStopped,
  );
  check(wasStopped, `the agent could read a page that had moved to ${COPYCAT}`);
  await broker.navigate({ partition: "auth", url: SIGN_IN_PAGE.url });
  await readBehind(broker);
}

async function brokerHidesSecrets(underTest: ShellUnderTest): Promise<void> {
  const broker = brokerFor(underTest);
  const unknownPassword = "unknown-to-the-app";
  const page: FakePage = {
    url: `${SHOP}/profile`,
    nodes: [
      { role: "heading", name: `Your key is ${SECRET_TEXT}` },
      { role: "textbox", name: "Password", value: unknownPassword, isPassword: true },
    ],
  };
  await underTest.servePage(page);
  await broker.navigate({ partition: "auth", url: page.url });
  const snapshot = await readBehind(broker);
  const text = textIn(snapshot);
  check(!text.includes(SECRET_TEXT), "a snapshot holds a secret that the app knows");
  check(!text.includes(unknownPassword), "a snapshot holds the content of a password field");
  refOf(snapshot, { role: "heading", name: "Your key is [REDACTED]" });
}

async function brokerReadsRefusedPage(underTest: ShellUnderTest): Promise<void> {
  const broker = brokerFor(underTest);
  const page: FakePage = { url: `${SHOP}/refused`, status: 403, nodes: [HEADING] };
  await underTest.servePage(page);
  const reason = (await rejectionOf(broker.navigate({ partition: "auth", url: page.url })))?.reason;
  check(isBrowserBoundaryError(reason) && reason.code === "page_refused", "a plain 403 did not stop navigate()");
  refOf(await readBehind(broker), HEADING);
}

async function brokerOpensStep(underTest: ShellUnderTest): Promise<void> {
  const broker = brokerFor(underTest);
  const { externalUrl: outsideUrl } = OUTSIDE_SIGN_IN;
  await underTest.servePage({ url: `${SHOP}/oauth`, obstacle: OUTSIDE_SIGN_IN });
  await underTest.servePage(SIGN_IN_PAGE);
  const page = await broker.navigate({ partition: "auth", url: `${SHOP}/oauth` });
  const stepNumber = "isWithheld" in page ? undefined : page.obstacle?.stepNumber;
  check(stepNumber !== undefined, "navigate() named no step to open outside");
  await broker.openStep(stepNumber);
  const opened = await readUntil(
    () => underTest.openedExternally(),
    (urls) => urls.length > 0,
  );
  check(opened.join() === outsideUrl, `openStep() opened ${opened.join(", ") || "nothing"} outside`);
  await broker.navigate({ partition: "auth", url: SIGN_IN_PAGE.url });
  const reason = (await rejectionOf(broker.openStep(stepNumber)))?.reason;
  check(isBrowserBoundaryError(reason) && reason.code === "step_gone", "the step still opened from the next page");
}

async function brokerReadsLogin(underTest: ShellUnderTest): Promise<void> {
  const broker = brokerFor(underTest);
  await underTest.servePage(SIGN_IN_PAGE);
  await broker.navigate({ partition: "auth", url: SIGN_IN_PAGE.url });
  const { cookieNames } = await broker.readSessionReadySignal("shop.example");
  check([...cookieNames].sort().join() === "sid,theme", "the broker did not pass on the names of the site's cookies");
}

/** Opens a page behind a broker that knows the shop's password, and asks for it in the page's form. */
async function fillBehindBroker(underTest: ShellUnderTest, page: FakePage) {
  const broker = createBrowserBroker({
    shell: underTest.shell,
    sites: { public: [], auth: ["shop.example", "mall.example"] },
    secrets: () => [],
    passwords: memorySecretStore({ shop: { site: SHOP, password: SECRET_TEXT } }),
  });
  await underTest.servePage(page);
  await broker.navigate({ partition: "auth", url: page.url });
  const targetRef = refOf(await readBehind(broker), TYPING.field);
  await broker.fillPassword({ partition: "auth", targetRef, handle: "shop" });
}

async function brokerFillsFrame(underTest: ShellUnderTest): Promise<void> {
  await fillBehindBroker(underTest, mallPageWith(signInFrameOf(SHOP)));
  await checkReceivedOnce(underTest, TYPING);
}

async function brokerRefusesForeignFrame(underTest: ShellUnderTest): Promise<void> {
  const page: FakePage = { url: `${SHOP}/checkout`, frames: [signInFrameOf(COPYCAT)] };
  const reason = (await rejectionOf(fillBehindBroker(underTest, page)))?.reason;
  const isRefused = isBrowserBoundaryError(reason) && reason.code === "secret_host_mismatch";
  check(isRefused, `the broker did not notice that a form in a frame belongs to ${COPYCAT}`);
}

const BROKER_CHECKS: readonly NamedCheck[] = [
  ["navigate() behind the broker stops at a redirect to a site off the list", brokerStopsRedirect],
  ["navigate() behind the broker fails for a 403, and the page can still be read", brokerReadsRefusedPage],
  ["setDrawerState() behind the broker shows the agent no page off the list", brokerStopsDrawer],
  [
    "snapshotAccessibility() behind the broker shows no page off the list, and reads again once a listed site is back",
    brokerFollowsMoves,
  ],
  ["snapshotAccessibility() behind the broker holds no known secret and no password", brokerHidesSecrets],
  ["blindInsertText() behind the broker fills a password into a frame of its site", brokerFillsFrame],
  ["blindInsertText() behind the broker fills nothing into a frame of another site", brokerRefusesForeignFrame],
  ["readSessionReadySignal() behind the broker returns cookie names", brokerReadsLogin],
  ["openExternal() behind the broker opens a page's step while the page shows", brokerOpensStep],
];

/** The cases that both blind methods share, each as what the method refuses and a check that it does. */
const BLIND_REFUSALS: readonly (readonly [when: string, (u: ShellUnderTest, a: BlindAction) => Promise<void>])[] = [
  ["when the page's site has changed", refusesChangedSite],
  ["on the same host over http", (u, action) => refusesSite(u, action, "http://shop.example")],
  ["on another port of the host", (u, action) => refusesSite(u, action, `${SHOP}:8443`)],
  ["on a host that ends like the right one", (u, action) => refusesSite(u, action, "https://evilshop.example")],
  ["on a subdomain", (u, action) => refusesSite(u, action, "https://pay.shop.example")],
  [
    "on an http page, even for its own site",
    (u, action) => refusesSite(u, action, "http://plain.example", "http://plain.example"),
  ],
  ["for a site without https", (u, action) => refusesSiteText(u, action, SITES_WITHOUT_HTTPS)],
  ["for a site that isn't an origin", (u, action) => refusesSiteText(u, action, SITES_THAT_ARE_NO_ORIGIN)],
  ["after a redirect to another site", (u, action) => refusesCopycat(u, action, byRedirect)],
  ["after the drawer has moved to another site", (u, action) => refusesCopycat(u, action, byDrawer)],
  ["after the page has moved by itself", (u, action) => refusesCopycat(u, action, byItself)],
  ["when only the public profile shows the site", (u, action) => refusesCopycat(u, action, whilePublicShowsShop)],
  ["into another site when the page moves during the call", survivesMoveDuringCall],
  ["into another site when a frame moves during the call", survivesFrameMoveDuringCall],
  ...WRONG_FRAMES.map(
    ([when, page, targets]) =>
      [when, (u: ShellUnderTest, action: BlindAction) => refusesFrames(u, action, page, targets)] as const,
  ),
  ["in the public profile", (u, action) => refusesPublicProfile(u, action, "public")],
  ["when asked for the public profile with a signed-in ref", (u, action) => refusesPublicProfile(u, action, "auth")],
  ["for a ref from the public profile", refusesPublicRef],
  ["for a ref from before the page loaded again", (u, action) => refusesOldRef(u, action, byNavigate)],
  ["for a ref from before the drawer loaded the page again", (u, action) => refusesOldRef(u, action, inDrawer)],
  ["into an element of another kind", refusesWrongField],
  ["once its signal has aborted", actsNotOnceAborted],
];

const blindChecks = (action: BlindAction, successPhrase: string, refusalPhrase: string): readonly NamedCheck[] => [
  [`${action.method} ${successPhrase}`, (underTest) => reachesField(underTest, action)],
  [`${action.method} ${successPhrase} in a frame of its site`, (underTest) => reachesFrame(underTest, action, [])],
  [
    `${action.method} ${successPhrase} in a frame inside two others`,
    (underTest) => reachesFrame(underTest, action, [PARTNER, `${MALL}:8443`]),
  ],
  [`${action.method} accepts a ref after another snapshot`, (underTest) => acceptsRefAfterSnapshot(underTest, action)],
  ...BLIND_REFUSALS.map(
    ([when, checkRefusal]): NamedCheck => [
      `${action.method} ${refusalPhrase} ${when}`,
      (underTest) => checkRefusal(underTest, action),
    ],
  ),
  [`${action.method} stops when its signal aborts`, (underTest) => stopsActing(underTest, action)],
];

const obstacleCheck = (kind: ObstacleKind): NamedCheck => [
  `navigate() names the obstacle ${kind}`,
  (underTest) => namesObstacle(underTest, { kind }, "auth"),
];

const CHECKS: readonly NamedCheck[] = [
  ["kind is a short name", hasShortKind],
  ["navigate() returns the address and status it ended on", followsRedirect],
  ["navigate() returns a 403 with no obstacle as its status alone", reportsPlainRefusal],
  ...OBSTACLE_KINDS.map(obstacleCheck),
  ["navigate() passes on the address to open outside", (u) => namesObstacle(u, OUTSIDE_SIGN_IN, "auth")],
  ["navigate() names an obstacle in the public profile", (u) => namesObstacle(u, { kind: "captcha" }, "public")],
  ["navigate() stops a page that never loads", stopsLoading],
  ["navigate() opens nothing once its signal has aborted", navigatesNowhereOnceAborted],
  ["navigate() reports its page before it resolves", reportsBeforeNavigateResolves],
  ["navigate() loads the same page anew when only the fragment differs", loadsNewFragment],
  [
    "navigate() leaves nothing typed when it opens the same address again",
    (u) => loadsSameAddressAnew(u, "navigate()"),
  ],
  ["navigate() keeps the two profiles apart", keepsProfilesApart],
  ["navigate() keeps a sign-in out of the public profile", keepsSignInPrivate],
  ["setDrawerState() opens its address in the signed-in profile", opensDrawerPage],
  ["setDrawerState() reports its page before it resolves", reportsBeforeDrawerResolves],
  [
    "setDrawerState() leaves nothing typed when it opens the same address again",
    (u) => loadsSameAddressAnew(u, "setDrawerState()"),
  ],
  ["setDrawerState() keeps the page when it names no address", keepsDrawerPage],
  ["setDrawerState() stops a page that never loads", stopsLoadingDrawer],
  ["setDrawerState() opens nothing once its signal has aborted", opensNoDrawerPageOnceAborted],
  ["onVerifiedOriginChanged() reports the address, the host, https and the profile", reportsOrigins],
  [
    "onVerifiedOriginChanged() reports the address a redirect ends on",
    (u) => reportsMove(u, { url: `${SHOP}/old`, redirectsTo: `${SHOP}:8443/new` }, `${SHOP}:8443/new`),
  ],
  [
    "onVerifiedOriginChanged() reports a page that moves by itself",
    (u) => reportsMove(u, { url: `${SHOP}/old`, movesTo: `${COPYCAT}/new` }, `${COPYCAT}/new`),
  ],
  ["onVerifiedOriginChanged() reports a page that loads again", reportsReload],
  ["onVerifiedOriginChanged() tells a page that loads from one that only changes its address", tellsLoadFromNewAddress],
  ["onVerifiedOriginChanged() tells a page that is brought back from one that loads anew", tellsPageBroughtBack],
  ["onVerifiedOriginChanged() calls every listener, in the order of the changes", callsEveryListener],
  ["onVerifiedOriginChanged() stops calling a removed listener", removesListener],
  ["setHandoffState() shows the site and the obstacle of each profile", showsHandoffs],
  ["setHandoffState() ends the handoff once no obstacle is named", endsHandoff],
  ["setHandoffState() ends the handoff of one profile and leaves the other's", endsOneHandoff],
  ["setHandoffState() replaces the handoff that a profile had", replacesHandoff],
  ["setHandoffState() applies calls that overlap in their order", appliesStatesInOrder],
  ["setHandoffState() leaves the page as it is", keepsPageInHandoff],
  ["setHandoffState() shows nothing once its signal has aborted", showsNoHandoffOnceAborted],
  ["setHandoffState() stops when its signal aborts", stopsShowingHandoff],
  ["snapshotAccessibility() lists each element with a ref of its own", listsElements],
  ["snapshotAccessibility() lists the elements in the page's order", keepsElementOrder],
  ["snapshotAccessibility() marks a password field", marksPasswords],
  ["snapshotAccessibility() puts what a field holds only into its value", keepsTypedTextInValue],
  ["snapshotAccessibility() names the sites of the frames that an element is in", namesFrames],
  ["snapshotAccessibility() names a frame without a site as null", namesFrameWithoutSite],
  ["snapshotAccessibility() says that a page has no site", namesPageWithoutSite],
  ["snapshotAccessibility() cuts a long page and says so", cutsSnapshots],
  ["snapshotAccessibility() says that a page within the limit is whole", saysWhole],
  ["snapshotAccessibility() names an obstacle that was there from the start", namesEarlyObstacle],
  ["snapshotAccessibility() names the obstacle when asked for no elements", namesObstacleWithoutElements],
  ["snapshotAccessibility() names an obstacle that appears on an open page", namesLateObstacle],
  ["snapshotAccessibility() rejects once its signal has aborted", refusesAbortedSnapshot],
  ["snapshotAccessibility() stops when its signal aborts", stopsSnapshot],
  ...blindChecks(TYPING, "types the text into the field", "types nothing"),
  ["blindInsertText() leaves nothing of a text that the page cuts", leavesNothingOfCutText],
  ...REFUSED_FILLS.map(
    ([when, targets]): NamedCheck => [
      `blindInsertText() keeps the text out of its rejection ${when}`,
      (underTest) => keepsTextOutOfRejection(underTest, targets),
    ],
  ),
  ...blindChecks(UPLOADING, "gives the file to the field", "uploads nothing"),
  ["blindUploadApprovedFile() uploads nothing into a button that isn't a file field", refusesOrdinaryButton],
  ["readSessionReadySignal() returns cookie names and no value", returnsCookieNames],
  ["readSessionReadySignal() reads one host", readsOneHost],
  ["readSessionReadySignal() rejects once its signal has aborted", readsNoCookiesOnceAborted],
  ["readSessionReadySignal() stops when its signal aborts", stopsReadingCookies],
  ["openExternal() opens the address in the person's own browser", opensOutside],
  ["openExternal() opens nothing once its signal has aborted", opensNothingOutsideOnceAborted],
  ["openExternal() stops when its signal aborts", stopsOpeningOutside],
  ...BROKER_CHECKS,
];

/** Rejects when `work` takes longer than a case may, so a method that never settles can't hold up the suite. */
async function withinLimit(work: Promise<void>, what: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const problem = `${what} took longer than ${CASE_LIMIT_SECONDS} seconds`;
      reject(new Error(`BrowserShellAdapter conformance: ${problem}`));
    }, CASE_LIMIT_SECONDS * 1_000);
  });
  try {
    await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs one check on a new shell and disposes of the shell. A case that failed keeps its own reason. */
async function runCheck(factory: ShellFactory, checkShell: CaseCheck): Promise<void> {
  const underTest = await factory();
  const rejection = await rejectionOf(withinLimit(checkShell(underTest), "the case"));
  const disposal = await rejectionOf(
    withinLimit(
      Promise.resolve(underTest).then((u) => u.dispose?.()),
      "dispose()",
    ),
  );
  const firstProblem = rejection ?? disposal;
  if (firstProblem !== undefined) throw firstProblem.reason;
}

/**
 * The cases, for a test runner of your choice. Each makes its own shell with `factory` and disposes of it. It fails
 * when it takes longer than 10 seconds from then on. A shell passes the suite when every case resolves.
 */
export function shellConformanceCases(factory: ShellFactory): readonly ShellCase[] {
  return CHECKS.map(([name, checkShell]) => ({ name, run: () => runCheck(factory, checkShell) }));
}

/** Runs every case once and reports which passed and which failed, with the reason. */
export async function runShellConformance(factory: ShellFactory): Promise<ShellConformanceReport> {
  const passed: string[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const { name, run } of shellConformanceCases(factory)) {
    const rejection = await rejectionOf(run());
    if (rejection === undefined) {
      passed.push(name);
    } else {
      const { reason } = rejection;
      failed.push({ name, error: reason instanceof Error ? reason.message : String(reason) });
    }
  }
  return { passed, failed };
}
