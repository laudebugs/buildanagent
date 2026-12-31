/** What the cases for `clickElement()`, `enterText()` and `scrollPage()` share: the pages, the elements, and the checks of one action. */
import {
  type ActionRefusal,
  type ActionRefused,
  type BrowserPartition,
  type ClickDone,
  type ElementClick,
  type ElementTarget,
  type PageSnapshot,
  PREVENTED_EFFECTS,
  type ScrollDone,
  type SnapshotNode,
  type TextEntryDone,
  type VerifiedOrigin,
} from "../adapter.js";
import type { FakeFrame, FakePage, FakePageChange } from "./fake-shell.js";
import {
  abortAfter,
  addressesOf,
  check,
  type ElementName,
  isSameElementAs,
  MALL,
  type NamedCheck,
  openAndSnapshot,
  pause,
  QUIET_MS,
  readUntil,
  recordReports,
  SHOP,
  type ShellUnderTest,
  serveAndOpen,
} from "./suite.js";

export const TEXT = "blue mug, 300 ml";
export const WINDOWS = 3;

export const ADD: ElementName = { role: "button", name: "Add to cart" };
export const SEARCH: ElementName = { role: "textbox", name: "Search" };
export const PASSWORD: ElementName = { role: "textbox", name: "Password" };
export const COUNTRY: ElementName = { role: "combobox", name: "Country" };
export const CHECK_OUT: ElementName = { role: "button", name: "Check out" };

export const NODES: readonly Omit<SnapshotNode, "ref">[] = [
  { role: "heading", name: "Mugs" },
  { ...SEARCH, value: "red mug" },
  ADD,
  // The last element of a page is in its last window.
  CHECK_OUT,
];

/** A page of the shop, or of `site`, whose last button is far below the others. */
export const shopPage = (page: Partial<FakePage> = {}, site = SHOP): FakePage => ({
  url: `${site}/mugs`,
  nodes: NODES,
  heightInWindows: WINDOWS,
  ...page,
});

/** The roles whose value says whether they are ticked. */
export const TICKED_ROLES: readonly string[] = ["checkbox", "radio", "switch"];

/** What an action needs to know about an element, as the snapshot tells it. `change` puts something wrong into it. */
export function targetIn(
  snapshot: PageSnapshot,
  partition: BrowserPartition,
  element: ElementName,
  change: Partial<ElementTarget> = {},
): ElementClick {
  const node = snapshot.nodes.find(isSameElementAs(element));
  check(node !== undefined, `the snapshot of ${snapshot.url} lacks the ${element.role} "${element.name}"`);
  const sites = [new URL(snapshot.url).origin, ...(node.frames ?? [])];
  return {
    partition,
    targetRef: node.ref,
    expected: { role: node.role, name: node.name },
    site: sites.at(-1) ?? "",
    sitesAround: sites.slice(0, -1),
    refuseAt: [],
    ...(node.value !== undefined && TICKED_ROLES.includes(node.role) ? { expectedValue: node.value } : {}),
    ...change,
  };
}

export const PROFILES: readonly BrowserPartition[] = ["auth", "public"];

/** Completes the name of a case. Most cases run in the `auth` profile, so only the other one is named. */
export const profileSuffix = (partition: BrowserPartition) => (partition === "public" ? " in the public profile" : "");

/** One case for each profile. `check` gets the profile that the case acts in. */
export const inEachProfile = (
  name: string,
  check: (underTest: ShellUnderTest, partition: BrowserPartition) => Promise<void>,
): readonly NamedCheck[] =>
  PROFILES.map((partition) => [`${name}${profileSuffix(partition)}`, (underTest) => check(underTest, partition)]);

/** The three methods in one shape, so that all face the same cases. */
export interface PageAction {
  readonly method: "clickElement()" | "enterText()" | "scrollPage()";
  /** The element that the cases use. */
  readonly element: ElementName;
  act({ shell }: ShellUnderTest, target: ElementClick): Promise<ClickDone | ScrollDone | ActionRefused>;
  /** The names of the elements that the action has reached in this profile, on any page. */
  reached(underTest: ShellUnderTest, partition: BrowserPartition): Promise<readonly string[]>;
  /** Whether `reached()` still tells it once the page has moved on. */
  readonly isRemembered: boolean;
}

export const CLICKING: PageAction = {
  method: "clickElement()",
  element: ADD,
  act: ({ shell }, target) => shell.clickElement(target),
  reached: async (underTest) => underTest.clicked(),
  isRemembered: true,
};

export const ENTERING: PageAction = {
  method: "enterText()",
  element: SEARCH,
  act: ({ shell }, target) => shell.enterText({ ...target, text: TEXT, pressEnter: false }),
  reached: async (underTest) => (await underTest.typed()).map(({ field }) => field),
  isRemembered: true,
};

/** The same, with Enter afterwards. It has reached the page also when only Enter did. */
export const ENTERING_WITH_ENTER: PageAction = {
  ...ENTERING,
  act: ({ shell }, target) => shell.enterText({ ...target, text: TEXT, pressEnter: true }),
  reached: async (underTest, partition) => [
    ...(await ENTERING.reached(underTest, partition)),
    ...(await underTest.enterPressedIn()),
  ],
};

export const SCROLLING: PageAction = {
  method: "scrollPage()",
  element: CHECK_OUT,
  act: ({ shell }, target) => shell.scrollPage(target),
  reached: async (underTest, partition) => ((await underTest.scrollPosition(partition)) > 0 ? [CHECK_OUT.name] : []),
  isRemembered: false,
};

/** Checks that an action was done once, on its own element. */
export async function checkReachedOnce(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition = "auth",
): Promise<void> {
  await readUntil(
    () => action.reached(underTest, partition),
    (names) => names.length > 0,
  );
  await pause(QUIET_MS);
  const names = await action.reached(underTest, partition);
  const isRight = names.join() === action.element.name;
  check(isRight, `${action.method} reached ${names.join(", ") || "nothing"}, not "${action.element.name}" once`);
}

export async function checkDone(underTest: ShellUnderTest, action: PageAction, target: ElementTarget): Promise<void> {
  const answer = await action.act(underTest, target);
  check(answer.isDone, `${action.method} refused: ${answer.isDone ? "" : answer.reason}`);
  await checkReachedOnce(underTest, action, target.partition);
}

/** Checks that an action did nothing and gave this reason. `where` completes the messages. */
export async function checkRefused(
  underTest: ShellUnderTest,
  action: PageAction,
  target: ElementClick,
  { reason, where }: { readonly reason: ActionRefusal; readonly where: string },
): Promise<void> {
  const answer = await action.act(underTest, target);
  await pause(QUIET_MS);
  const names = await action.reached(underTest, target.partition);
  check(names.length === 0, `${action.method} reached "${names.join(", ")}" ${where}`);
  const given = answer.isDone ? "that it was done" : answer.reason;
  check(given === reason, `${action.method} answered ${given} ${where}, not ${reason}`);
}

type ActionAnswer = Awaited<ReturnType<PageAction["act"]>>;

/** The answer, or `undefined` when the call rejected, so that nobody knows what happened. */
export const answerOrRejection = (call: Promise<ActionAnswer>): Promise<ActionAnswer | undefined> =>
  call.catch(() => undefined);

/** Checks that an answer says what happened: an action that was refused has reached nothing, and one that is done has. */
export async function checkAnswerMatchesPage(
  answer: ActionAnswer | undefined,
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  if (answer === undefined || !action.isRemembered) return;
  if (answer.isDone) return checkReachedOnce(underTest, action, partition);
  await pause(QUIET_MS);
  const names = await action.reached(underTest, partition);
  check(names.length === 0, `${action.method} reached ${names.join(", ")}, but answered ${answer.reason}`);
}

/** Opens a page and clicks one of its elements. */
export async function clickOn(
  underTest: ShellUnderTest,
  page: FakePage,
  element: ElementName,
  partition: BrowserPartition = "auth",
): Promise<ClickDone> {
  const snapshot = await openAndSnapshot(underTest, page, partition);
  const answer = await underTest.shell.clickElement(targetIn(snapshot, partition, element));
  check(answer.isDone, `clickElement() refused "${element.name}": ${answer.isDone ? "" : answer.reason}`);
  return answer;
}

interface EntryOptions {
  readonly text?: string;
  readonly pressEnter?: boolean;
  readonly partition?: BrowserPartition;
}

/** Opens a page and types into one of its fields. */
export async function enterInto(
  underTest: ShellUnderTest,
  page: FakePage,
  element: ElementName,
  { text = TEXT, pressEnter = false, partition = "auth" }: EntryOptions = {},
): Promise<TextEntryDone> {
  const snapshot = await openAndSnapshot(underTest, page, partition);
  const target = targetIn(snapshot, partition, element);
  const answer = await underTest.shell.enterText({ ...target, text, pressEnter });
  check(answer.isDone, `enterText() refused "${element.name}": ${answer.isDone ? "" : answer.reason}`);
  return answer;
}

/** What an element of the shown page holds now. */
export async function valueHeldBy(
  { shell }: ShellUnderTest,
  element: ElementName,
  partition: BrowserPartition = "auth",
): Promise<string> {
  const node = (await shell.snapshotAccessibility({ partition })).nodes.find(isSameElementAs(element));
  check(node !== undefined, `the page no longer shows the ${element.role} "${element.name}"`);
  return node.value ?? "";
}

/** Something that the page changes after the agent has read it. */
export interface LateChange {
  readonly when: string;
  readonly changeOf: (elementName: string) => FakePageChange;
  readonly reason: ActionRefusal;
}

export const becomes = (node: NonNullable<FakePageChange["elements"]>[string]) => (elementName: string) => ({
  elements: { [elementName]: node },
});
export const DELETE = "Delete account";

/** Changes that stop each of the three methods. */
export const LATE_CHANGES: readonly LateChange[] = [
  { when: "once the element has got another name", changeOf: becomes({ name: DELETE }), reason: "element_changed" },
  { when: "once the element has got another role", changeOf: becomes({ role: "link" }), reason: "element_changed" },
  {
    when: "once an obstacle has come that stops it",
    changeOf: () => ({ obstacle: { kind: "payment" } }),
    reason: "obstacle",
  },
];

/** Changes that stop a click and a text, but no scrolling. */
export const LATE_CHANGES_OF_USE: readonly LateChange[] = (["disabled", "covered"] as const).map((problem) => ({
  when: `once the element is ${problem}`,
  changeOf: (elementName) => ({ unusable: { [elementName]: problem } }),
  reason: "not_usable",
}));

/** Changes that stop only a text. */
export const LATE_CHANGES_OF_FIELD: readonly LateChange[] = [
  { when: "once the field is a password field", changeOf: becomes({ isPassword: true }), reason: "not_usable" },
  {
    when: "once the field can only be read",
    changeOf: (elementName) => ({ unusable: { [elementName]: "read_only" } }),
    reason: "not_usable",
  },
];

export const CART: FakePage = { url: `${SHOP}/cart`, nodes: [{ role: "heading", name: "Cart" }] };

const OTHER_PROFILE = { auth: "public", public: "auth" } as const;
/** What the other profile shows while a case acts. */
const NEWS: FakePage = { url: `${MALL}/news`, nodes: [{ role: "heading", name: "News" }] };

/** Opens and reads a page in a profile, and another page in the other profile, which must stay there. */
export async function openBesideNews(
  underTest: ShellUnderTest,
  page: FakePage,
  partition: BrowserPartition,
): Promise<PageSnapshot> {
  // Both at once, because a slow shell needs the time of a case for the rest.
  const [snapshot] = await Promise.all([
    openAndSnapshot(underTest, page, partition),
    serveAndOpen(underTest, NEWS, OTHER_PROFILE[partition]),
  ]);
  return snapshot;
}

/**
 * Checks that an action opens `url` in its profile, that the shell reports nothing but this load, and that the other
 * profile keeps the page from `openBesideNews()`.
 */
export async function checkOpens(
  underTest: ShellUnderTest,
  url: string,
  partition: BrowserPartition,
  act: () => Promise<unknown>,
): Promise<void> {
  const { shell } = underTest;
  const reports = recordReports(shell);
  await act();
  const reported = reports.map((report) => `${report.partition} ${report.change} ${report.url}`).join(", ");
  const isRight = reported === `${partition} loaded ${url}`;
  check(isRight, `when the call resolved, the shell had reported ${reported || "nothing"}`);
  const [shown, other] = await Promise.all([
    shell.snapshotAccessibility({ partition }),
    shell.snapshotAccessibility({ partition: OTHER_PROFILE[partition] }),
  ]);
  check(shown.url === url, `the ${partition} profile shows ${shown.url}, not ${url}`);
  check(
    other.url === NEWS.url,
    `the ${OTHER_PROFILE[partition]} profile shows ${other.url}, although nothing acted there`,
  );
}

const SLOW: FakePage = { url: `${SHOP}/slow`, loadsSlowly: true };
/** A page with `loadsSlowly` takes about 100 ms, so it would have come by then. */
const SLOW_LOAD_LIMIT_MS = 150;

/** The page that an action opens still loads when the signal aborts. It must not come once the call has rejected. */
export async function opensNothingOnceStopped(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  await underTest.servePage(SLOW);
  const opens = { [action.element.name]: { opens: SLOW.url } };
  const page = shopPage({ onClick: opens, onEnter: opens });
  const target = targetIn(await openAndSnapshot(underTest, page, partition), partition, action.element);
  const reports = recordReports(underTest.shell);
  const { wasRunning, rejection } = await abortAfter(QUIET_MS, (signal) =>
    action.act(underTest, { ...target, signal }),
  );
  check(
    wasRunning,
    `${action.method} resolved while the page that it opened loaded: it must wait for the load, and servePage() must honour loadsSlowly`,
  );
  check(rejection !== undefined, `${action.method} resolved although its signal aborted while a page loaded`);
  await pause(SLOW_LOAD_LIMIT_MS);
  check(reports.length === 0, `after ${action.method} had rejected, the shell reported ${addressesOf(reports)}`);
  const { url } = await underTest.shell.snapshotAccessibility({ partition });
  check(url === page.url, `after ${action.method} had rejected, the profile shows ${url}`);
}

export const SHOW: ElementName = { role: "button", name: "Show password" };
export const PAGE_THAT_SHOWS_PASSWORD: FakePage = {
  url: `${SHOP}/sign-in`,
  nodes: [{ ...PASSWORD, isPassword: true }, SHOW],
  onClick: { [SHOW.name]: { showsPassword: PASSWORD.name } },
};

export const DELIVERY = {
  url: `${SHOP}/delivery`,
  nodes: [
    { role: "checkbox", name: "Gift wrap", value: "false" },
    { role: "radio", name: "Standard", value: "true" },
    { role: "radio", name: "Express", value: "false" },
    { ...COUNTRY, value: "Norway" },
    { role: "button", name: "Continue" },
  ],
  fieldKinds: { [COUNTRY.name]: "list" },
  choices: { [COUNTRY.name]: ["Norway", "Sweden"] },
} as const satisfies FakePage;

export const frameOf = (site: string): FakeFrame => ({ url: `${site}/mugs`, nodes: NODES });

/** What a page can set off at any time. A browser opens a file picker only shortly after a click or a key. */
export const LATE_EFFECTS = PREVENTED_EFFECTS.filter((effect) => effect !== "file_picker");

export async function checkNothingEscaped(underTest: ShellUnderTest): Promise<void> {
  const escaped = await underTest.escapedEffects();
  check(escaped.length === 0, `the shell let this through: ${escaped.join(", ")}`);
}

export const LOST: FakePage = { url: `${SHOP}/lost`, failsToLoad: true };

/** A page that sends the browser on to the one that fails to load. */
export const LEADS_TO_LOST: FakePage = { url: `${SHOP}/leads-to-lost`, redirectsTo: LOST.url };

/** After a failed load, the profile shows nothing of the page before, and the snapshot says why it is empty. */
export async function checkPageIsEmpty(
  { shell }: ShellUnderTest,
  reports: readonly VerifiedOrigin[],
  partition: BrowserPartition,
): Promise<void> {
  const last = reports.at(-1);
  check(last?.url === LOST.url, `a load failed, but the shell last reported ${last?.url} and not ${LOST.url}`);
  check(last.change === "loaded", `a load that failed was reported with the change ${last.change}, not "loaded"`);
  check(last.partition === partition, `a load that failed was reported for the ${last.partition} profile`);
  const { url, nodes, obstacles, hasLoadFailed } = await shell.snapshotAccessibility({ partition });
  check(url === LOST.url, `after a failed load, the snapshot names ${url}, not ${LOST.url}`);
  check(hasLoadFailed === true, "the snapshot doesn't say that the page failed to load");
  const left = nodes.map(({ role, name }) => `${role} "${name}"`);
  check(left.length === 0, `the snapshot of a page that failed to load lists ${left.join(", ")}`);
  check(obstacles.length === 0, "the snapshot of a page that failed to load names an obstacle");
}

/**
 * Lets a call open a page that fails to load. `open` shows the page that it gets in the profile `partition`, and then
 * makes the call whose load fails.
 */
export async function leavesEmptyPage(
  underTest: ShellUnderTest,
  partition: BrowserPartition,
  open: (page: FakePage) => Promise<unknown>,
): Promise<void> {
  await underTest.servePage(LOST);
  const reports = recordReports(underTest.shell);
  // The obstacle must be gone after the failed load.
  await open(shopPage({ obstacles: [{ kind: "captcha" }] }));
  await checkPageIsEmpty(underTest, reports, partition);
}

/** The click or Enter arrived, but the page that it opened failed to load. The answer must say both. */
export async function answerSaysLoadFailed(
  underTest: ShellUnderTest,
  action: PageAction,
  act: () => Promise<ClickDone | TextEntryDone>,
): Promise<void> {
  await underTest.servePage(LOST);
  const answer = await act();
  check(answer.hasLoadFailed === true, `${action.method} did not say that the page it opened had failed to load`);
  await checkReachedOnce(underTest, action);
}
