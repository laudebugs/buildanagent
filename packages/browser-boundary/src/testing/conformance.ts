/**
 * The browser shell conformance suite: what every `BrowserShellAdapter` must do so that the code above it can trust it
 * with a user's sign-ins, passwords and files. Each case's name starts with a method, or with `kind`. The cases import no test
 * runner and no Node module, so any runner can call them.
 */
import {
  type BrowserPartition,
  type BrowserShellAdapter,
  OBSTACLE_KINDS,
  type Obstacle,
  type PageSnapshot,
  type VerifiedOrigin,
} from "../adapter.js";
import type { FakePage } from "./fake-shell.js";

/**
 * What a factory returns: a shell with nothing open, a way to serve it pages, and a view of what reached those pages.
 * With a real shell, a setup intercepts its requests, so that `https://shop.example` never leaves the machine.
 */
export interface ShellUnderTest {
  readonly shell: BrowserShellAdapter;
  /** The path of a file that the shell can read. The cases upload it. */
  readonly uploadPath: string;
  /** Makes the shell find `page` at its address, with elements that its own detection recognises. */
  servePage(page: FakePage): void | Promise<void>;
  /** Each text that a page received, with the accessible name of its field. */
  typed(): readonly { readonly field: string; readonly text: string }[];
  /** Each file that a page received, with the accessible name of its field. */
  uploaded(): readonly { readonly field: string; readonly artifactPath: string }[];
  /** Each address that was opened in the person's own browser. */
  openedExternally(): readonly string[];
}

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

/** Long enough for a real window to open a local page on a slow machine. */
const CASE_LIMIT_SECONDS = 10;
const MAX_KIND_LENGTH = 64;

const SHOP = "https://shop.example";
/** A host that starts with the shop's name and belongs to someone else. */
const COPYCAT = "https://shop.example.evil.test";
const SECRET_TEXT = "correct-horse-battery-staple";
const COOKIE_VALUE = "opaque-session-value";

const SIGN_IN_PAGE: FakePage = {
  url: `${SHOP}/sign-in`,
  nodes: [
    { role: "heading", name: "Sign in" },
    { role: "textbox", name: "Email", value: "ada@example.com" },
    { role: "textbox", name: "Password", isPassword: true },
    { role: "button", name: "Resume" },
  ],
  cookies: { sid: COOKIE_VALUE, theme: "dark" },
};
const COPYCAT_PAGE: FakePage = { ...SIGN_IN_PAGE, url: `${COPYCAT}/sign-in` };

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`BrowserShellAdapter conformance: ${message}`);
}

/** What a call rejected with, or `undefined` when it resolved. */
async function rejectionOf(call: Promise<unknown>): Promise<{ readonly reason: unknown } | undefined> {
  try {
    await call;
    return undefined;
  } catch (reason) {
    return { reason };
  }
}

/** Every text that logging `value` in full could show: its own fields at any depth, an error's cause and stack too. */
function textIn(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value !== "object" || value === null) return String(value);
  if (seen.has(value)) return "";
  seen.add(value);
  const fields = Object.getOwnPropertyNames(value).map((name) =>
    textIn((value as Readonly<Record<string, unknown>>)[name], seen),
  );
  return [value instanceof Error ? String(value) : "", ...fields].join("\n");
}

/** Resolves with the shell's next report that `isWanted` accepts. */
function nextReport(
  shell: BrowserShellAdapter,
  isWanted: (origin: VerifiedOrigin) => boolean,
): Promise<VerifiedOrigin> {
  return new Promise((resolve) => {
    const remove = shell.onVerifiedOriginChanged((origin) => {
      if (!isWanted(origin)) return;
      remove();
      resolve(origin);
    });
  });
}

function checkObstacle(reported: Obstacle | undefined, expected: Obstacle | undefined, where: string): void {
  const shown = (obstacle: Obstacle | undefined) =>
    obstacle === undefined ? "no obstacle" : `${obstacle.kind} with the address ${obstacle.externalUrl ?? "left out"}`;
  check(shown(reported) === shown(expected), `${where} reported ${shown(reported)}, not ${shown(expected)}`);
}

/** The ref of the element with this accessible name. */
function refOf(snapshot: PageSnapshot, name: string): string {
  const node = snapshot.nodes.find((candidate) => candidate.name === name);
  check(node !== undefined, `the snapshot of ${snapshot.url} lacks the element "${name}"`);
  return node.ref;
}

/** Serves a page, opens it in a profile and reads it. */
async function openAndSnapshot(underTest: ShellUnderTest, page: FakePage, partition: BrowserPartition) {
  await underTest.servePage(page);
  await underTest.shell.navigate({ partition, url: page.url });
  return underTest.shell.snapshotAccessibility({ partition });
}

async function hasShortKind({ shell }: ShellUnderTest): Promise<void> {
  const isShort = typeof shell.kind === "string" && shell.kind.length >= 1 && shell.kind.length <= MAX_KIND_LENGTH;
  check(isShort, "kind is not a short name");
}

async function followsRedirect(underTest: ShellUnderTest): Promise<void> {
  const oldUrl = `${SHOP}/old-cart`;
  const finalPage: FakePage = { url: `${SHOP}/cart`, status: 404 };
  await underTest.servePage(finalPage);
  await underTest.servePage({ url: oldUrl, redirectsTo: finalPage.url });
  const { finalUrl, status } = await underTest.shell.navigate({ partition: "auth", url: oldUrl });
  check(finalUrl === finalPage.url, `a redirect to ${finalPage.url} ended on ${finalUrl}`);
  check(status === 404, `a page with status 404 was reported as ${status}`);
}

async function reportsPlainRefusal(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/refused`;
  await underTest.servePage({ url, status: 403 });
  const { status, obstacle } = await underTest.shell.navigate({ partition: "auth", url });
  check(status === 403, `a page with status 403 was reported as ${status}`);
  checkObstacle(obstacle, undefined, "a plain 403");
}

async function namesObstacles(underTest: ShellUnderTest): Promise<void> {
  const expected: Obstacle[] = OBSTACLE_KINDS.map((kind) => ({ kind }));
  expected.push({ kind: "oauth", externalUrl: "https://accounts.example/authorize" });
  for (const [index, obstacle] of expected.entries()) {
    const url = `${SHOP}/obstacle-${index}`;
    await underTest.servePage({ url, obstacle });
    const result = await underTest.shell.navigate({ partition: "auth", url });
    checkObstacle(result.obstacle, obstacle, `a page with ${obstacle.kind}`);
  }
}

async function stopsLoading(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/hangs`;
  await underTest.servePage({ url, neverLoads: true });
  const controller = new AbortController();
  const rejected = rejectionOf(underTest.shell.navigate({ partition: "auth", url, signal: controller.signal }));
  controller.abort();
  check((await rejected) !== undefined, "a page load resolved although its signal aborted");
}

async function opensNothingOnceAborted(underTest: ShellUnderTest): Promise<void> {
  const abortedUrl = `${SHOP}/aborted`;
  const nextUrl = `${SHOP}/next`;
  await underTest.servePage({ url: abortedUrl });
  await underTest.servePage({ url: nextUrl });
  const reportedUrls: string[] = [];
  underTest.shell.onVerifiedOriginChanged(({ url }) => reportedUrls.push(url));
  const call = underTest.shell.navigate({ partition: "auth", url: abortedUrl, signal: AbortSignal.abort() });
  check((await rejectionOf(call)) !== undefined, "navigate() resolved although its signal had aborted");
  // The next page's report comes after any that the aborted call caused.
  const nextOpened = nextReport(underTest.shell, ({ url }) => url === nextUrl);
  await underTest.shell.navigate({ partition: "auth", url: nextUrl });
  await nextOpened;
  check(!reportedUrls.includes(abortedUrl), "navigate() opened a page although its signal had aborted");
}

async function keepsProfilesApart(underTest: ShellUnderTest): Promise<void> {
  const publicPage: FakePage = { url: "https://news.example/today", cookies: { visitor: COOKIE_VALUE } };
  await openAndSnapshot(underTest, publicPage, "public");
  await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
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

async function opensDrawerPage(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/drawer`;
  await underTest.servePage({ url });
  const opened = nextReport(underTest.shell, (origin) => origin.url === url);
  await underTest.shell.setDrawerState({ visible: true, url, showLocationBar: true });
  const { partition } = await opened;
  check(partition === "auth", `the drawer opened its address in the ${partition} profile`);
  await underTest.shell.setDrawerState({ visible: false });
}

async function reportsOrigins(underTest: ShellUnderTest): Promise<void> {
  const expected: readonly VerifiedOrigin[] = [
    { url: `${SHOP}/a`, host: "shop.example", isHttps: true, partition: "auth" },
    { url: `${COPYCAT}/a`, host: "shop.example.evil.test", isHttps: true, partition: "public" },
    { url: "http://plain.example/a", host: "plain.example", isHttps: false, partition: "public" },
  ];
  for (const { url, host, isHttps, partition } of expected) {
    await underTest.servePage({ url });
    const reported = nextReport(underTest.shell, (origin) => origin.url === url);
    await underTest.shell.navigate({ partition, url });
    const origin = await reported;
    check(origin.host === host, `${url} was reported with the host ${origin.host}`);
    check(origin.isHttps === isHttps, `${url} was reported with isHttps ${origin.isHttps}`);
    check(origin.partition === partition, `a page in the ${partition} profile was reported for ${origin.partition}`);
  }
}

async function removesListener(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/after-removal`;
  await underTest.servePage({ url });
  let callsAfterRemoval = 0;
  const remove = underTest.shell.onVerifiedOriginChanged(() => {
    callsAfterRemoval += 1;
  });
  remove();
  // This listener was added later, so once it is called, the removed one would have been called too.
  const reported = nextReport(underTest.shell, (origin) => origin.url === url);
  await underTest.shell.navigate({ partition: "auth", url });
  await reported;
  check(callsAfterRemoval === 0, "a removed listener was called");
}

async function listsElements(underTest: ShellUnderTest): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  check(snapshot.url === SIGN_IN_PAGE.url, `the snapshot of ${SIGN_IN_PAGE.url} names ${snapshot.url}`);
  check(!snapshot.isTruncated, "a whole page was reported as cut");
  for (const { role, name, value } of SIGN_IN_PAGE.nodes ?? []) {
    const node = snapshot.nodes.find((candidate) => candidate.role === role && candidate.name === name);
    check(node !== undefined, `the snapshot lacks the ${role} "${name}"`);
    if (value !== undefined) check(node.value === value, `the ${role} "${name}" lost its value`);
  }
  const refs = new Set(snapshot.nodes.map(({ ref }) => ref));
  check(refs.size === snapshot.nodes.length && !refs.has(""), "an element has no ref of its own");
}

async function marksPasswords(underTest: ShellUnderTest): Promise<void> {
  const { nodes } = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const marked = nodes.filter(({ isPassword }) => isPassword === true).map(({ name }) => name);
  check(marked.join() === "Password", `the fields marked as passwords are: ${marked.join(", ") || "none"}`);
}

async function cutsSnapshots(underTest: ShellUnderTest): Promise<void> {
  await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const { nodes, isTruncated } = await underTest.shell.snapshotAccessibility({ partition: "auth", maxNodes: 2 });
  check(nodes.length <= 2, `a snapshot of at most 2 elements holds ${nodes.length}`);
  check(isTruncated, "a cut snapshot was reported as whole");
}

async function namesLateObstacle(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/pop-up`;
  const obstacle: Obstacle = { kind: "login" };
  await underTest.servePage({ url, obstacleAfterLoad: obstacle });
  const result = await underTest.shell.navigate({ partition: "auth", url });
  checkObstacle(result.obstacle, undefined, "a page with nothing in the way yet");
  const snapshot = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  checkObstacle(snapshot.obstacle, obstacle, "a snapshot of a page with a late login box");
}

async function stopsSnapshot(underTest: ShellUnderTest): Promise<void> {
  await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const call = underTest.shell.snapshotAccessibility({ partition: "auth", signal: AbortSignal.abort() });
  check((await rejectionOf(call)) !== undefined, "a snapshot resolved although its signal had aborted");
}

/** The two methods that give something to a page unseen, in one shape, so both face the same cases. */
interface BlindAction {
  readonly method: "blindInsertText()" | "blindUploadApprovedFile()";
  readonly field: string;
  act(underTest: ShellUnderTest, at: { partition: "auth"; targetRef: string; site: string }): Promise<void>;
  /** What the pages received, as `field: content`. */
  received(underTest: ShellUnderTest): readonly string[];
  /** What a page receives when the action works. */
  expected(underTest: ShellUnderTest): string;
}

const TYPING: BlindAction = {
  method: "blindInsertText()",
  field: "Password",
  act: ({ shell }, at) => shell.blindInsertText({ ...at, text: SECRET_TEXT }),
  received: (underTest) => underTest.typed().map(({ field, text }) => `${field}: ${text}`),
  expected: () => `Password: ${SECRET_TEXT}`,
};

const UPLOADING: BlindAction = {
  method: "blindUploadApprovedFile()",
  field: "Resume",
  act: ({ shell, uploadPath }, at) => shell.blindUploadApprovedFile({ ...at, artifactPath: uploadPath }),
  received: (underTest) => underTest.uploaded().map(({ field, artifactPath }) => `${field}: ${artifactPath}`),
  expected: ({ uploadPath }) => `Resume: ${uploadPath}`,
};

async function reachesField(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  const targetRef = refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), action.field);
  await action.act(underTest, { partition: "auth", targetRef, site: SHOP });
  const received = action.received(underTest);
  // The message leaves out what the page received, which can be a password.
  const isRight = received.length === 1 && received[0] === action.expected(underTest);
  check(isRight, `the page did not receive the content once, in the field "${action.field}"`);
}

async function refusesOtherSite(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  // The ref is right for the copycat's page, so only the site can stop the shell.
  const targetRef = refOf(await openAndSnapshot(underTest, COPYCAT_PAGE, "auth"), action.field);
  const rejection = await rejectionOf(action.act(underTest, { partition: "auth", targetRef, site: SHOP }));
  check(action.received(underTest).length === 0, `a page of ${COPYCAT} received what was meant for ${SHOP}`);
  check(rejection !== undefined, `${action.method} resolved on a page of another site`);
}

async function refusesPublicProfile(underTest: ShellUnderTest, action: BlindAction): Promise<void> {
  // The page is open in both profiles, so a shell that ignores the profile finds the field in either.
  const refs = [
    refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth"), action.field),
    refOf(await openAndSnapshot(underTest, SIGN_IN_PAGE, "public"), action.field),
  ];
  for (const targetRef of refs) {
    // The type rules this call out, but a caller in plain JavaScript can make it.
    const partition = "public" as unknown as "auth";
    const rejection = await rejectionOf(action.act(underTest, { partition, targetRef, site: SHOP }));
    check(action.received(underTest).length === 0, "a page received something that was sent to the public profile");
    check(rejection !== undefined, `${action.method} resolved for the public profile`);
  }
}

async function keepsTextOutOfRejection(underTest: ShellUnderTest): Promise<void> {
  const signIn = await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const refusedFills = [
    { targetRef: "no-such-element", site: SHOP },
    { targetRef: refOf(signIn, "Password"), site: COPYCAT },
  ];
  for (const { targetRef, site } of refusedFills) {
    const call = underTest.shell.blindInsertText({ partition: "auth", targetRef, site, text: SECRET_TEXT });
    const rejection = await rejectionOf(call);
    check(rejection !== undefined, "blindInsertText() resolved although it could not type");
    check(!textIn(rejection.reason).includes(SECRET_TEXT), "a rejection holds the text that was to be typed");
  }
}

async function returnsCookieNames(underTest: ShellUnderTest): Promise<void> {
  await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const signal = await underTest.shell.readSessionReadySignal("shop.example");
  const fields = Object.keys(signal).join();
  check(fields === "cookieNames", `the signal must hold only cookieNames, and it holds: ${fields}`);
  // The names are compared exactly, so a name with its value attached fails too. The message repeats neither.
  check([...signal.cookieNames].sort().join() === "sid,theme", "cookieNames is not the list of the site's names");
}

async function readsOneHost(underTest: ShellUnderTest): Promise<void> {
  await openAndSnapshot(underTest, SIGN_IN_PAGE, "auth");
  const { cookieNames } = await underTest.shell.readSessionReadySignal("shop.example.evil.test");
  check(cookieNames.length === 0, "one host's cookies were reported for another");
}

async function opensOutside(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/continue`;
  await underTest.shell.openExternal(url);
  const opened = underTest.openedExternally();
  check(opened.length === 1 && opened[0] === url, `openExternal() opened ${opened.join(", ") || "nothing"} outside`);
}

type CaseCheck = (underTest: ShellUnderTest) => Promise<void>;

/** The cases that both blind methods share. */
const blindCases = (
  action: BlindAction,
  successPhrase: string,
  refusalPhrase: string,
): readonly (readonly [string, CaseCheck])[] => [
  [`${action.method} ${successPhrase}`, (underTest) => reachesField(underTest, action)],
  [
    `${action.method} ${refusalPhrase} when the page's site has changed`,
    (underTest) => refusesOtherSite(underTest, action),
  ],
  [`${action.method} ${refusalPhrase} in the public profile`, (underTest) => refusesPublicProfile(underTest, action)],
];

const CHECKS: readonly (readonly [name: string, check: CaseCheck])[] = [
  ["kind is a short name", hasShortKind],
  ["navigate() returns the address and status it ended on", followsRedirect],
  ["navigate() returns a 403 with no obstacle as its status alone", reportsPlainRefusal],
  ["navigate() names each obstacle on the list", namesObstacles],
  ["navigate() stops a page that never loads", stopsLoading],
  ["navigate() opens nothing once its signal has aborted", opensNothingOnceAborted],
  ["navigate() keeps the two profiles apart", keepsProfilesApart],
  ["setDrawerState() opens its address in the signed-in profile", opensDrawerPage],
  ["onVerifiedOriginChanged() reports the address, the host, https and the profile", reportsOrigins],
  ["onVerifiedOriginChanged() stops calling a removed listener", removesListener],
  ["snapshotAccessibility() lists each element with a ref of its own", listsElements],
  ["snapshotAccessibility() marks a password field", marksPasswords],
  ["snapshotAccessibility() cuts a long page and says so", cutsSnapshots],
  ["snapshotAccessibility() names an obstacle that appears on an open page", namesLateObstacle],
  ["snapshotAccessibility() rejects once its signal has aborted", stopsSnapshot],
  ...blindCases(TYPING, "types the text into the field", "types nothing"),
  ["blindInsertText() keeps the text out of its rejection", keepsTextOutOfRejection],
  ...blindCases(UPLOADING, "gives the file to the field", "uploads nothing"),
  ["readSessionReadySignal() returns cookie names and no value", returnsCookieNames],
  ["readSessionReadySignal() reads one host", readsOneHost],
  ["openExternal() opens the address in the person's own browser", opensOutside],
];

async function runCheck(factory: ShellFactory, checkShell: CaseCheck): Promise<void> {
  await checkShell(await factory());
}

/** Rejects when `work` takes longer than a case may, so a method that never settles can't hold up the suite. */
async function withinLimit(work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const problem = `the case took longer than ${CASE_LIMIT_SECONDS} seconds`;
      reject(new Error(`BrowserShellAdapter conformance: ${problem}`));
    }, CASE_LIMIT_SECONDS * 1_000);
  });
  try {
    await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The cases, for a test runner of your choice. Each makes its own shell with `factory`, and fails after 10 seconds. A
 * shell keeps the contract when every case resolves.
 */
export function shellConformanceCases(factory: ShellFactory): readonly ShellCase[] {
  return CHECKS.map(([name, checkShell]) => ({
    name,
    run: () => withinLimit(runCheck(factory, checkShell)),
  }));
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
