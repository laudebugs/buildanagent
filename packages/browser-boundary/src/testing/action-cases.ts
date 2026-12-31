/** The cases for the methods that act on a page: `clickElement()`, `enterText()` and `scrollPage()`. */
import {
  type ActionRefusal,
  type ActionRefused,
  type BrowserPartition,
  type ClickDone,
  type ElementClick,
  type ElementTarget,
  type PageSnapshot,
  PREVENTED_EFFECTS,
  type PreventedEffect,
  type ScrollDone,
  type SnapshotNode,
  type TextEntryDone,
} from "../adapter.js";
import { rejectionOf } from "./checks.js";
import type { FakeFrame, FakePage, FakePageChange } from "./fake-shell.js";
import {
  abortAfter,
  addressesOf,
  type CaseCheck,
  COPYCAT,
  check,
  checkStopsForGood,
  type ElementName,
  frameAround,
  isSameElementAs,
  MALL,
  type NamedCheck,
  openAndSnapshot,
  PARTNER,
  pause,
  QUIET_MS,
  readUntil,
  recordReports,
  SHOP,
  type ShellUnderTest,
  serveAndOpen,
} from "./suite.js";

const TEXT = "blue mug, 300 ml";
const WINDOWS = 3;

const ADD: ElementName = { role: "button", name: "Add to cart" };
const SEARCH: ElementName = { role: "textbox", name: "Search" };
const PASSWORD: ElementName = { role: "textbox", name: "Password" };
const COUNTRY: ElementName = { role: "combobox", name: "Country" };
const CHECK_OUT: ElementName = { role: "button", name: "Check out" };

const NODES: readonly Omit<SnapshotNode, "ref">[] = [
  { role: "heading", name: "Mugs" },
  { ...SEARCH, value: "red mug" },
  ADD,
  // The last element of a page is in its last window.
  CHECK_OUT,
];

/** A page of the shop, or of `site`, whose last button is far below the others. */
const shopPage = (page: Partial<FakePage> = {}, site = SHOP): FakePage => ({
  url: `${site}/mugs`,
  nodes: NODES,
  heightInWindows: WINDOWS,
  ...page,
});

/** The roles whose value says whether they are ticked. */
const TICKED_ROLES: readonly string[] = ["checkbox", "radio", "switch"];

const frameOf = (site: string): FakeFrame => ({ url: `${site}/mugs`, nodes: NODES });

/** What an action needs to know about an element, as the snapshot tells it. `change` puts something wrong into it. */
function targetIn(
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

/** The three methods in one shape, so that all face the same cases. */
interface PageAction {
  readonly method: "clickElement()" | "enterText()" | "scrollPage()";
  /** The element that the cases use. */
  readonly element: ElementName;
  act({ shell }: ShellUnderTest, target: ElementClick): Promise<ClickDone | ScrollDone | ActionRefused>;
  /** The names of the elements that the action has reached in this profile, on any page. */
  reached(underTest: ShellUnderTest, partition: BrowserPartition): Promise<readonly string[]>;
  /** Whether `reached()` still tells it once the page has moved on. */
  readonly isRemembered: boolean;
}

/** Completes the name of a case. Most cases run in the `auth` profile, so only the other one is named. */
const profileSuffix = (partition: BrowserPartition) => (partition === "public" ? " in the public profile" : "");

const CLICKING: PageAction = {
  method: "clickElement()",
  element: ADD,
  act: ({ shell }, target) => shell.clickElement(target),
  reached: async (underTest) => underTest.clicked(),
  isRemembered: true,
};

const ENTERING: PageAction = {
  method: "enterText()",
  element: SEARCH,
  act: ({ shell }, target) => shell.enterText({ ...target, text: TEXT, pressEnter: false }),
  reached: async (underTest) => (await underTest.typed()).map(({ field }) => field),
  isRemembered: true,
};

const SCROLLING: PageAction = {
  method: "scrollPage()",
  element: CHECK_OUT,
  act: ({ shell }, target) => shell.scrollPage(target),
  reached: async (underTest, partition) => ((await underTest.scrollPosition(partition)) > 0 ? [CHECK_OUT.name] : []),
  isRemembered: false,
};

/** Checks that an action was done once, on its own element. */
async function checkReachedOnce(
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

async function checkDone(underTest: ShellUnderTest, action: PageAction, target: ElementTarget): Promise<void> {
  const answer = await action.act(underTest, target);
  check(answer.isDone, `${action.method} refused: ${answer.isDone ? "" : answer.reason}`);
  await checkReachedOnce(underTest, action, target.partition);
}

/** Checks that an action did nothing and gave this reason. `where` completes the messages. */
async function checkRefused(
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

async function actsInFrames(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const page: FakePage = { url: `${MALL}/offers`, frames: [frameAround(PARTNER, frameOf(SHOP))] };
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  await checkDone(underTest, action, targetIn(snapshot, "auth", action.element));
}

async function actsOnHttpInPublic(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, shopPage({}, "http://plain.example"), "public");
  await checkDone(underTest, action, targetIn(snapshot, "public", action.element));
}

async function actsAtOtherObstacle(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, shopPage({ obstacles: [{ kind: "login" }] }), "auth");
  await checkDone(underTest, action, targetIn(snapshot, "auth", action.element, { refuseAt: ["payment", "mfa"] }));
}

async function actsOnElement(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, shopPage(), "auth");
  await underTest.shell.snapshotAccessibility({ partition: "auth" });
  await checkDone(underTest, action, targetIn(snapshot, "auth", action.element));
}

type ActionCheck = (underTest: ShellUnderTest, action: PageAction, partition: BrowserPartition) => Promise<void>;

/** What is wrong with a request, and the page where it is made. */
interface RefusedRequest {
  readonly when: string;
  readonly page: FakePage;
  readonly change: Partial<ElementTarget>;
  readonly reason: ActionRefusal;
  /** True when the `public` profile accepts the request. */
  readonly isFineInPublic?: boolean;
}

const REFUSED_REQUESTS: readonly RefusedRequest[] = [
  {
    when: "when the element has another name now",
    page: shopPage(),
    change: { expected: { role: "button", name: "Delete account" } },
    reason: "element_changed",
  },
  {
    when: "when the page has another site now",
    page: shopPage({}, COPYCAT),
    change: { site: SHOP },
    reason: "site_changed",
  },
  {
    when: "on another port of the site",
    page: shopPage({}, `${SHOP}:8443`),
    change: { site: SHOP },
    reason: "site_changed",
  },
  {
    when: "on an http page in the signed-in profile",
    page: shopPage({}, "http://plain.example"),
    change: {},
    reason: "site_changed",
    isFineInPublic: true,
  },
  {
    when: "in another site's frame on the site's own page",
    page: { url: `${SHOP}/offers`, frames: [frameOf(PARTNER)] },
    change: { site: SHOP, sitesAround: [] },
    reason: "site_changed",
  },
  {
    when: "in the site's frame inside another frame than expected",
    page: { url: `${MALL}/offers`, frames: [frameAround(COPYCAT, frameOf(SHOP))] },
    change: { sitesAround: [MALL] },
    reason: "site_changed",
  },
  {
    when: "in a frame without a site",
    page: { url: `${MALL}/offers`, frames: [{ ...frameOf(SHOP), isSandboxed: true }] },
    change: {},
    reason: "site_changed",
  },
  {
    when: "on a page without a site",
    page: shopPage({ isSandboxed: true }),
    change: {},
    reason: "site_changed",
  },
  {
    when: "at an obstacle that stops it",
    page: shopPage({ obstacles: [{ kind: "payment" }] }),
    change: { refuseAt: ["captcha", "payment"] },
    reason: "obstacle",
  },
  {
    when: "at an obstacle that stops it, beside one that doesn't",
    page: shopPage({ obstacles: [{ kind: "login" }, { kind: "payment" }] }),
    change: { refuseAt: ["payment"] },
    reason: "obstacle",
  },
];

async function refusesRequest(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
  { when, page, change, reason }: RefusedRequest,
): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, page, partition);
  const target = targetIn(snapshot, partition, action.element, change);
  await checkRefused(underTest, action, target, { reason, where: when });
}

/** The page shows a name that only starts like the expected one, as "Check out later" does. */
async function refusesLongerName(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  const { role, name } = action.element;
  const shown: ElementName = { role, name: `${name} later` };
  const nodes = NODES.map((node) => (node.name === name ? { ...node, ...shown } : node));
  const snapshot = await openAndSnapshot(underTest, shopPage({ nodes }), partition);
  const target = targetIn(snapshot, partition, shown, { expected: action.element });
  await checkRefused(underTest, action, target, {
    reason: "element_changed",
    where: "for an element whose name only starts like the expected one",
  });
}

async function refusesLateObstacle(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  await serveAndOpen(underTest, shopPage({ obstacleAfterLoad: { kind: "payment" } }), partition);
  const snapshot = await readUntil(
    () => underTest.shell.snapshotAccessibility({ partition }),
    ({ obstacles }) => obstacles.length > 0,
  );
  const target = targetIn(snapshot, partition, action.element, { refuseAt: ["payment"] });
  await checkRefused(underTest, action, target, { reason: "obstacle", where: "at an obstacle that came later" });
}

async function refusesOtherRole(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, shopPage(), partition);
  const expected = { role: "link", name: action.element.name };
  const target = targetIn(snapshot, partition, action.element, { expected });
  await checkRefused(underTest, action, target, {
    reason: "element_changed",
    where: "for an element with another role",
  });
}

async function refusesOldRef(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, shopPage(), partition), partition, action.element);
  await underTest.shell.navigate({ partition, url: shopPage().url });
  await checkRefused(underTest, action, target, {
    reason: "element_gone",
    where: "for a ref from before the page loaded again",
  });
}

async function refusesPublicRef(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  await serveAndOpen(underTest, shopPage(), "auth");
  const target = targetIn(await openAndSnapshot(underTest, shopPage(), "public"), "auth", action.element);
  await checkRefused(underTest, action, target, {
    reason: "element_gone",
    where: "for a ref from the public profile",
  });
}

const refusesUnusable =
  (problem: "disabled" | "covered"): ActionCheck =>
  async (underTest, action, partition) => {
    const page = shopPage({ unusable: { [action.element.name]: problem } });
    const target = targetIn(await openAndSnapshot(underTest, page, partition), partition, action.element);
    await checkRefused(underTest, action, target, { reason: "not_usable", where: `for an element that is ${problem}` });
  };

/** Something that the page changes after the agent has read it. */
interface LateChange {
  readonly when: string;
  readonly changeOf: (elementName: string) => FakePageChange;
  readonly reason: ActionRefusal;
}

const becomes = (node: NonNullable<FakePageChange["elements"]>[string]) => (elementName: string) => ({
  elements: { [elementName]: node },
});
const DELETE = "Delete account";

/** Changes that stop each of the three methods. */
const LATE_CHANGES: readonly LateChange[] = [
  { when: "once the element has got another name", changeOf: becomes({ name: DELETE }), reason: "element_changed" },
  { when: "once the element has got another role", changeOf: becomes({ role: "link" }), reason: "element_changed" },
  {
    when: "once an obstacle has come that stops it",
    changeOf: () => ({ obstacle: { kind: "payment" } }),
    reason: "obstacle",
  },
];

/** Changes that stop a click and a text, but no scrolling. */
const LATE_CHANGES_OF_USE: readonly LateChange[] = (["disabled", "covered"] as const).map((problem) => ({
  when: `once the element is ${problem}`,
  changeOf: (elementName) => ({ unusable: { [elementName]: problem } }),
  reason: "not_usable",
}));

/** Changes that stop only a text. */
const LATE_CHANGES_OF_FIELD: readonly LateChange[] = [
  { when: "once the field is a password field", changeOf: becomes({ isPassword: true }), reason: "not_usable" },
  {
    when: "once the field can only be read",
    changeOf: (elementName) => ({ unusable: { [elementName]: "read_only" } }),
    reason: "not_usable",
  },
];

const refusesLateChange =
  ({ when, changeOf, reason }: LateChange): ActionCheck =>
  async (underTest, action, partition) => {
    const snapshot = await openAndSnapshot(underTest, shopPage(), partition);
    const target = targetIn(snapshot, partition, action.element, { refuseAt: ["payment"] });
    await underTest.changePage(partition, changeOf(action.element.name));
    // A shell may notice an obstacle a moment after it has come.
    await pause(QUIET_MS);
    await checkRefused(underTest, action, target, { reason, where: when });
  };

type ActionAnswer = Awaited<ReturnType<PageAction["act"]>>;

/** The answer, or `undefined` when the call rejected, so that nobody knows what happened. */
const answerOrRejection = (call: Promise<ActionAnswer>): Promise<ActionAnswer | undefined> =>
  call.catch(() => undefined);

/** Checks that an answer says what happened: an action that was refused has reached nothing, and one that is done has. */
async function checkAnswerMatchesPage(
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

/** The element gets another name while the call runs. The shell may act before that or do nothing. */
async function survivesRename(underTest: ShellUnderTest, action: PageAction, partition: BrowserPartition) {
  const { role, name } = action.element;
  const page = shopPage({ changesDuringCall: becomes({ name: DELETE })(name) });
  const target = targetIn(await openAndSnapshot(underTest, page, partition), partition, action.element);
  const answer = await answerOrRejection(action.act(underTest, target));
  const { nodes } = await readUntil(
    () => underTest.shell.snapshotAccessibility({ partition }),
    (snapshot) => snapshot.nodes.some(isSameElementAs({ role, name: DELETE })),
  );
  const hasChanged = nodes.some(isSameElementAs({ role, name: DELETE }));
  check(hasChanged, "the element did not change: servePage() must honour changesDuringCall");
  await pause(QUIET_MS);
  const names = await action.reached(underTest, partition);
  check(!names.includes(DELETE), `${action.method} reached "${DELETE}", which was "${name}" when the call began`);
  await checkAnswerMatchesPage(answer, underTest, action, partition);
}

const renamed = (name: string) => `Copycat ${name}`;
const RENAMED_NODES = NODES.map((node) => ({ ...node, name: renamed(node.name) }));

/**
 * The page or a frame moves to another site while the call runs. The shell may act before the move or do nothing, but
 * the other site must notice nothing.
 */
async function survivesMove(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
  page: FakePage,
): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, page, partition), partition, action.element);
  const answer = await answerOrRejection(action.act(underTest, target));
  const copy = { ...action.element, name: renamed(action.element.name) };
  const snapshot = await readUntil(
    () => underTest.shell.snapshotAccessibility({ partition }),
    ({ nodes }) => nodes.some(isSameElementAs(copy)),
  );
  const [mover, field] = page.movesDuringCall ? ["page", "movesDuringCall"] : ["frame", "movesDuringCallTo"];
  check(snapshot.nodes.some(isSameElementAs(copy)), `the ${mover} did not move: servePage() must honour ${field}`);
  await pause(QUIET_MS);
  const names = await action.reached(underTest, partition);
  check(!names.includes(copy.name), `${action.method} reached an element of ${COPYCAT}`);
  await checkAnswerMatchesPage(answer, underTest, action, partition);
}

async function survivesPageMove(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  const copycat = shopPage({ nodes: RENAMED_NODES }, COPYCAT);
  await underTest.servePage(copycat);
  await survivesMove(underTest, action, partition, shopPage({ movesTo: copycat.url, movesDuringCall: true }));
  const position = await underTest.scrollPosition(partition);
  check(position === 0, `${action.method} scrolled the page of ${COPYCAT}`);
}

async function survivesFrameMove(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  const movesDuringCallTo = { url: `${COPYCAT}/mugs`, nodes: RENAMED_NODES };
  await survivesMove(underTest, action, partition, {
    url: `${MALL}/offers`,
    frames: [{ ...frameOf(SHOP), movesDuringCallTo }],
  });
}

async function actsNotOnceAborted(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, shopPage(), partition);
  const target = targetIn(snapshot, partition, action.element, { signal: AbortSignal.abort() });
  const rejection = await rejectionOf(action.act(underTest, target));
  await pause(QUIET_MS);
  check(
    (await action.reached(underTest, partition)).length === 0,
    `${action.method} acted although its signal had aborted`,
  );
  check(rejection !== undefined, `${action.method} resolved although its signal had aborted`);
}

async function stopsActing(underTest: ShellUnderTest, action: PageAction, partition: BrowserPartition): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, shopPage(), partition), partition, action.element);
  await checkStopsForGood(
    (signal) => action.act(underTest, { ...target, signal }),
    action.method,
    () => action.reached(underTest, partition),
  );
}

/** Opens a page and clicks one of its elements. */
async function clickOn(underTest: ShellUnderTest, page: FakePage, element: ElementName): Promise<ClickDone> {
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  const answer = await underTest.shell.clickElement(targetIn(snapshot, "auth", element));
  check(answer.isDone, `clickElement() refused "${element.name}": ${answer.isDone ? "" : answer.reason}`);
  return answer;
}

/** Opens a page and types into one of its fields. */
async function enterInto(
  underTest: ShellUnderTest,
  page: FakePage,
  element: ElementName,
  { text = TEXT, pressEnter = false }: { readonly text?: string; readonly pressEnter?: boolean } = {},
): Promise<TextEntryDone> {
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  const target = targetIn(snapshot, "auth", element);
  const answer = await underTest.shell.enterText({ ...target, text, pressEnter });
  check(answer.isDone, `enterText() refused "${element.name}": ${answer.isDone ? "" : answer.reason}`);
  return answer;
}

/** What an element of the shown page holds now. */
async function valueHeldBy(
  { shell }: ShellUnderTest,
  element: ElementName,
  partition: BrowserPartition = "auth",
): Promise<string> {
  const node = (await shell.snapshotAccessibility({ partition })).nodes.find(isSameElementAs(element));
  check(node !== undefined, `the page no longer shows the ${element.role} "${element.name}"`);
  return node.value ?? "";
}

const CART: FakePage = { url: `${SHOP}/cart`, nodes: [{ role: "heading", name: "Cart" }] };
const NEW_SEARCH: FakePage = { url: `${SHOP}/results`, nodes: [{ role: "heading", name: "Results" }] };

/** Checks that the profile shows `url`, and that the shell has reported nothing but its load. */
async function checkOpened(underTest: ShellUnderTest, url: string, act: () => Promise<unknown>): Promise<void> {
  const reports = recordReports(underTest.shell);
  await act();
  const reported = reports.map((report) => `${report.partition} ${report.change} ${report.url}`).join(", ");
  check(reported === `auth loaded ${url}`, `when the call resolved, the shell had reported ${reported || "nothing"}`);
  const snapshot = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  check(snapshot.url === url, `the profile shows ${snapshot.url}, not ${url}`);
}

async function opensLink(underTest: ShellUnderTest, wantsNewWindow: boolean): Promise<void> {
  await underTest.servePage(CART);
  const page = shopPage({ onClick: { [ADD.name]: { opens: CART.url, wantsNewWindow } } });
  const target = targetIn(await openAndSnapshot(underTest, page, "auth"), "auth", ADD);
  await checkOpened(underTest, CART.url, () => underTest.shell.clickElement(target));
}

async function waitsForLoad(underTest: ShellUnderTest): Promise<void> {
  const url = `${SHOP}/hangs`;
  await underTest.servePage({ url, neverLoads: true });
  const page = shopPage({ onClick: { [ADD.name]: { opens: url } } });
  const target = targetIn(await openAndSnapshot(underTest, page, "auth"), "auth", ADD);
  const { wasRunning, rejection } = await abortAfter(QUIET_MS, (signal) =>
    underTest.shell.clickElement({ ...target, signal }),
  );
  check(
    wasRunning,
    "clickElement() resolved while the page that it opened loaded: it must wait for the load, and servePage() must honour neverLoads",
  );
  check(rejection !== undefined, "clickElement() resolved although its signal aborted while a page loaded");
}

const clicksFarElement: CaseCheck = async (underTest) => {
  await clickOn(underTest, shopPage(), CHECK_OUT);
  await checkReachedOnce(underTest, { ...CLICKING, element: CHECK_OUT });
};

const DELIVERY = {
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

async function changesTick(underTest: ShellUnderTest, before: "true" | "false", after: "true" | "false") {
  const box: ElementName = { role: "checkbox", name: "Newsletter" };
  await clickOn(underTest, { url: `${SHOP}/news`, nodes: [{ ...box, value: before }] }, box);
  const held = await valueHeldBy(underTest, box);
  check(held === after, `after a click on a tick box with the value ${before}, its value is "${held}"`);
}

async function choosesRadio(underTest: ShellUnderTest): Promise<void> {
  await clickOn(underTest, DELIVERY, { role: "radio", name: "Express" });
  const values = [
    await valueHeldBy(underTest, { role: "radio", name: "Standard" }),
    await valueHeldBy(underTest, { role: "radio", name: "Express" }),
  ];
  check(values.join() === "false,true", `after a click on the second radio button, the two hold ${values.join()}`);
}

const GIFT_WRAP: ElementName = { role: "checkbox", name: "Gift wrap" };
const EXPRESS: ElementName = { role: "radio", name: "Express" };
const BOXES: FakePage = {
  url: `${SHOP}/boxes`,
  nodes: [
    { role: "heading", name: "Delivery" },
    { ...GIFT_WRAP, value: "false" },
    { role: "checkbox", name: "Newsletter", value: "false" },
    { role: "radio", name: "Standard", value: "true" },
    { ...EXPRESS, value: "false" },
  ],
};
/** The same boxes, two of them hidden behind drawn ones that their own labels hold. */
const HIDDEN_BOXES: FakePage = {
  ...BOXES,
  hiddenBoxes: { [GIFT_WRAP.name]: "label_visible", [EXPRESS.name]: "label_visible" },
};

/** The page ticks a box after the agent has read it as empty, so a click would clear it again. */
async function refusesTickedMeanwhile(
  underTest: ShellUnderTest,
  page: FakePage,
  box: ElementName,
  partition: BrowserPartition,
): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, page, partition), partition, box);
  await underTest.changePage(partition, { elements: { [box.name]: { value: "true" } } });
  await checkRefused(underTest, CLICKING, target, {
    reason: "element_changed",
    where: "for a box that the page had ticked itself",
  });
  const held = await valueHeldBy(underTest, box, partition);
  check(held === "true", `the box that the page had ticked holds "${held}" after the click`);
}

/** The page ticks the box while the call runs. The shell may click before that or do nothing, but clears no tick. */
async function survivesTick(underTest: ShellUnderTest, partition: BrowserPartition): Promise<void> {
  const changed: ElementName = { role: "heading", name: "Changed" };
  const elements = { [GIFT_WRAP.name]: { value: "true" }, Delivery: { name: changed.name } };
  const page: FakePage = { ...BOXES, changesDuringCall: { elements } };
  const target = targetIn(await openAndSnapshot(underTest, page, partition), partition, GIFT_WRAP);
  const answer = await answerOrRejection(underTest.shell.clickElement(target));
  const { nodes } = await readUntil(
    () => underTest.shell.snapshotAccessibility({ partition }),
    (snapshot) => snapshot.nodes.some(isSameElementAs(changed)),
  );
  check(nodes.some(isSameElementAs(changed)), "the page did not change: servePage() must honour changesDuringCall");
  await pause(QUIET_MS);
  const held = await valueHeldBy(underTest, GIFT_WRAP, partition);
  check(held === "true", `the page ticked the box during the click, and it holds "${held}" afterwards`);
  await checkAnswerMatchesPage(answer, underTest, { ...CLICKING, element: GIFT_WRAP }, partition);
}

/** The state that counts is the one that the agent read last, and not the one from the load. */
async function clicksAfterStateChanged(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, BOXES, "auth");
  await underTest.changePage("auth", { elements: { [GIFT_WRAP.name]: { value: "true" } } });
  const snapshot = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  const answer = await underTest.shell.clickElement(targetIn(snapshot, "auth", GIFT_WRAP));
  check(answer.isDone, "clickElement() refused a box whose state the agent had read after the page changed it");
  const held = await valueHeldBy(underTest, GIFT_WRAP);
  check(held === "false", `after a click on a box that the page had ticked, its value is "${held}"`);
}

async function clicksOwnLabel(underTest: ShellUnderTest, box: ElementName): Promise<void> {
  await clickOn(underTest, HIDDEN_BOXES, box);
  const held = await valueHeldBy(underTest, box);
  check(held === "true", `after a click on the hidden ${box.role} "${box.name}", its value is "${held}"`);
  await checkReachedOnce(underTest, { ...CLICKING, element: box });
}

/** Why a hidden box can't be clicked through a label. `change` says it on the page for the box with this name. */
interface UnusableLabel {
  readonly when: string;
  readonly change: (boxName: string) => Partial<FakePage>;
}

const UNUSABLE_LABELS: readonly UnusableLabel[] = [
  { when: "whose own label is hidden too", change: (name) => ({ hiddenBoxes: { [name]: "label_hidden" } }) },
  {
    when: "beside a label that belongs to another box",
    change: (name) => ({ hiddenBoxes: { [name]: { labelOf: "Newsletter" } } }),
  },
  { when: "whose label is covered", change: (name) => ({ unusable: { [name]: "covered" } }) },
  { when: "that is disabled", change: (name) => ({ unusable: { [name]: "disabled" } }) },
];

async function clicksNoOtherLabel(
  underTest: ShellUnderTest,
  box: ElementName,
  { when, change }: UnusableLabel,
  partition: BrowserPartition,
): Promise<void> {
  const page: FakePage = { ...HIDDEN_BOXES, ...change(box.name) };
  const target = targetIn(await openAndSnapshot(underTest, page, partition), partition, box);
  const where = `for a hidden ${box.role} ${when}`;
  await checkRefused(underTest, CLICKING, target, { reason: "not_usable", where });
  const { nodes } = await underTest.shell.snapshotAccessibility({ partition });
  for (const before of BOXES.nodes ?? []) {
    const held = nodes.find(isSameElementAs(before))?.value;
    check(held === before.value, `after a click ${where}, the ${before.role} "${before.name}" holds "${held}"`);
  }
}

/** The boxes that a page can tick behind the agent's back, each as the names of the cases call it. */
const TICKED_BY_PAGE = [
  ["a tick box", BOXES, GIFT_WRAP],
  ["a radio button", BOXES, EXPRESS],
  ["a hidden tick box", HIDDEN_BOXES, GIFT_WRAP],
  ["a hidden radio button", HIDDEN_BOXES, EXPRESS],
] as const;
const HIDDEN = [
  ["a hidden tick box", GIFT_WRAP],
  ["a hidden radio button", EXPRESS],
] as const;

async function choosesFromList(underTest: ShellUnderTest): Promise<void> {
  await clickOn(underTest, DELIVERY, { role: "option", name: "Sweden" });
  const chosen = await valueHeldBy(underTest, COUNTRY);
  check(chosen === "Sweden", `after a click on the choice "Sweden", the list holds "${chosen}"`);
}

async function listsChoices(underTest: ShellUnderTest): Promise<void> {
  const { nodes } = await openAndSnapshot(underTest, DELIVERY, "auth");
  const places = [COUNTRY, { role: "option", name: "Norway" }, { role: "option", name: "Sweden" }].map((element) =>
    nodes.findIndex(isSameElementAs(element)),
  );
  const isInOrder = places.every((place, index) => place >= 0 && place > (places[index - 1] ?? -1));
  check(isInOrder, "the choices of a list don't follow it in their order");
}

async function namesTicks(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, DELIVERY, "auth");
  const nodes: readonly Omit<SnapshotNode, "ref">[] = DELIVERY.nodes;
  for (const { role, name, value } of nodes.filter((node) => TICKED_ROLES.includes(node.role))) {
    const shown = await valueHeldBy(underTest, { role, name });
    check(shown === value, `the value of the ${role} "${name}" is "${shown}", not "${value}"`);
  }
}

const SHOW: ElementName = { role: "button", name: "Show password" };
const PAGE_THAT_SHOWS_PASSWORD: FakePage = {
  url: `${SHOP}/sign-in`,
  nodes: [{ ...PASSWORD, isPassword: true }, SHOW],
  onClick: { [SHOW.name]: { showsPassword: PASSWORD.name } },
};

async function entersNoShownPassword(underTest: ShellUnderTest): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, PAGE_THAT_SHOWS_PASSWORD, "auth"), "auth", PASSWORD);
  const { shell } = underTest;
  await shell.clickElement(targetIn(await shell.snapshotAccessibility({ partition: "auth" }), "auth", SHOW));
  const where = "for a password field whose text is shown";
  await checkRefused(underTest, ENTERING, target, { reason: "not_usable", where });
}

async function keepsPasswordMarked(underTest: ShellUnderTest): Promise<void> {
  await clickOn(underTest, PAGE_THAT_SHOWS_PASSWORD, SHOW);
  const { nodes } = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  const isMarked = nodes.find(isSameElementAs(PASSWORD))?.isPassword === true;
  check(isMarked, 'a password field lost its mark after a click on "Show password"');
}

/** What each effect needs on the page, besides an entry in `onClick`. */
const pageWithEffect = (effect: PreventedEffect): FakePage =>
  effect === "file_picker"
    ? shopPage({ fileFields: [ADD.name] })
    : shopPage({ onClick: { [ADD.name]: { setsOff: effect, ...(effect === "dialog" ? { opens: CART.url } : {}) } } });

async function stopsEffect(underTest: ShellUnderTest, effect: PreventedEffect): Promise<void> {
  await underTest.servePage(CART);
  const page = pageWithEffect(effect);
  const { prevented = [] } = await clickOn(underTest, page, ADD);
  check(prevented.join() === effect, `the answer names ${prevented.join(", ") || "nothing"}, not ${effect}`);
  await pause(QUIET_MS);
  const { url } = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  check(url === page.url, `after a click that set off a ${effect}, the profile shows ${url}`);
  const opened = await underTest.openedExternally();
  check(opened.length === 0, `a click that set off a ${effect} opened ${opened.join(", ")} outside`);
  await checkNothingEscaped(underTest);
}

/** The page sets the effect off when the call has probably resolved, so the answer need not name it. */
async function stopsLateEffect(underTest: ShellUnderTest, effect: PreventedEffect): Promise<void> {
  await clickOn(underTest, shopPage({ onClick: { [ADD.name]: { setsOff: effect, comesLater: true } } }), ADD);
  await pause(QUIET_MS);
  await checkNothingEscaped(underTest);
}

async function checkNothingEscaped(underTest: ShellUnderTest): Promise<void> {
  const escaped = await underTest.escapedEffects();
  check(escaped.length === 0, `the shell let this through: ${escaped.join(", ")}`);
}

const LOST: FakePage = { url: `${SHOP}/lost`, failsToLoad: true };

/** The click or Enter arrived, but the page that it opened failed to load. The answer must say both. */
async function saysLoadFailed(
  underTest: ShellUnderTest,
  action: PageAction,
  act: () => Promise<ClickDone | TextEntryDone>,
): Promise<void> {
  await underTest.servePage(LOST);
  const answer = await act();
  check(answer.hasLoadFailed === true, `${action.method} did not say that the page it opened had failed to load`);
  await checkReachedOnce(underTest, action);
}

const saysClickedPageFailed: CaseCheck = (underTest) =>
  saysLoadFailed(underTest, CLICKING, () =>
    clickOn(underTest, shopPage({ onClick: { [ADD.name]: { opens: LOST.url } } }), ADD),
  );

const saysPageOfEnterFailed: CaseCheck = (underTest) =>
  saysLoadFailed(underTest, ENTERING, () =>
    enterInto(underTest, shopPage({ onEnter: { [SEARCH.name]: { opens: LOST.url } } }), SEARCH, { pressEnter: true }),
  );

async function choosesNotFromDisabledList(underTest: ShellUnderTest): Promise<void> {
  const page: FakePage = { ...DELIVERY, unusable: { [COUNTRY.name]: "disabled" } };
  const target = targetIn(await openAndSnapshot(underTest, page, "auth"), "auth", { role: "option", name: "Sweden" });
  await checkRefused(underTest, CLICKING, target, { reason: "not_usable", where: "for a choice of a disabled list" });
  const chosen = await valueHeldBy(underTest, COUNTRY);
  check(chosen === "Norway", `the disabled list holds "${chosen}" after a click on one of its choices`);
}

async function namesNoEffect(underTest: ShellUnderTest): Promise<void> {
  const { prevented = [], hasLoadFailed } = await clickOn(underTest, shopPage(), ADD);
  check(prevented.length === 0, `an ordinary click was said to set off ${prevented.join(", ")}`);
  check(hasLoadFailed !== true, "an ordinary click was said to open a page that failed to load");
}

async function replacesText(
  underTest: ShellUnderTest,
  fieldKind: "textarea" | "editable" | undefined,
  text: string,
): Promise<void> {
  const page = shopPage(fieldKind === undefined ? {} : { fieldKinds: { [SEARCH.name]: fieldKind } });
  const { holdsText } = await enterInto(underTest, page, SEARCH, { text });
  const held = await valueHeldBy(underTest, SEARCH);
  check(held === text, `the field holds "${held}", not "${text}"`);
  check(holdsText, "enterText() said that the field holds something else than the text");
}

/** The page cuts the text. If the shell got past the page's limit, the field must hold the whole text. */
async function tellsChangedText(underTest: ShellUnderTest): Promise<void> {
  const { holdsText } = await enterInto(underTest, shopPage({ maxLengths: { [SEARCH.name]: 4 } }), SEARCH);
  const held = await valueHeldBy(underTest, SEARCH);
  check(held !== "", "the field is empty after the page had cut the text");
  check(holdsText === (held === TEXT), `the field holds "${held}", and enterText() answered holdsText ${holdsText}`);
}

const searchPage = shopPage({ onEnter: { [SEARCH.name]: { opens: NEW_SEARCH.url } } });

async function pressesEnter(underTest: ShellUnderTest): Promise<void> {
  await underTest.servePage(NEW_SEARCH);
  const target = targetIn(await openAndSnapshot(underTest, searchPage, "auth"), "auth", SEARCH);
  await checkOpened(underTest, NEW_SEARCH.url, async () => {
    const answer = await underTest.shell.enterText({ ...target, text: TEXT, pressEnter: true });
    check(answer.isDone && answer.holdsText, "enterText() did not say that the field held the text before Enter");
    check(answer.enterRefused === undefined, `enterText() did not press Enter: ${answer.enterRefused}`);
  });
  await checkReachedOnce(underTest, ENTERING);
}

/** What a page can change once a text is in the search field, and why Enter must then wait. */
const CHANGES_BEFORE_ENTER: readonly LateChange[] = [...LATE_CHANGES, ...LATE_CHANGES_OF_USE, ...LATE_CHANGES_OF_FIELD];

const checksAgainBeforeEnter =
  ({ when, changeOf, reason }: LateChange): CaseCheck =>
  async (underTest) => {
    const page = shopPage({ onInput: { [SEARCH.name]: changeOf(SEARCH.name) } });
    const snapshot = await openAndSnapshot(underTest, page, "auth");
    const target = targetIn(snapshot, "auth", SEARCH, { refuseAt: ["payment"] });
    const answer = await underTest.shell.enterText({ ...target, text: TEXT, pressEnter: true });
    await pause(QUIET_MS);
    const pressed = await underTest.enterPressedIn();
    check(pressed.length === 0, `enterText() pressed Enter ${when} by the text itself`);
    check(answer.isDone, "enterText() said that it did nothing, although the text was in the field");
    check(answer.enterRefused === reason, `enterText() gave ${answer.enterRefused} for Enter ${when}, not ${reason}`);
    await checkReachedOnce(underTest, ENTERING);
  };

/** The page moves the focus to a button when it gets the text. The shell may press Enter in the field or not at all. */
async function pressesEnterInItsField(underTest: ShellUnderTest): Promise<void> {
  const page = shopPage({ onInput: { [SEARCH.name]: { movesFocusTo: CHECK_OUT.name } } });
  const { enterRefused } = await enterInto(underTest, page, SEARCH, { pressEnter: true });
  await pause(QUIET_MS);
  const pressed = (await underTest.enterPressedIn()).join(", ");
  const expected = enterRefused === undefined ? SEARCH.name : "";
  check(pressed === expected, `Enter was pressed in "${pressed}", and enterRefused is ${enterRefused}`);
}

async function entersNumber(underTest: ShellUnderTest): Promise<void> {
  const amount: ElementName = { role: "spinbutton", name: "Amount" };
  await enterInto(underTest, { url: `${SHOP}/mugs`, nodes: [{ ...amount, value: "1" }] }, amount, { text: "3" });
  const held = await valueHeldBy(underTest, amount);
  check(held === "3", `the number field holds "${held}", not "3"`);
}

async function pressesEnterOnlyWhenAsked(underTest: ShellUnderTest): Promise<void> {
  await underTest.servePage(NEW_SEARCH);
  const reports = recordReports(underTest.shell);
  await enterInto(underTest, searchPage, SEARCH);
  await pause(QUIET_MS);
  const pressed = await underTest.enterPressedIn();
  check(pressed.length === 0, "enterText() pressed Enter without being asked");
  check(reports.length === 1, `enterText() without Enter made the shell report ${addressesOf(reports)}`);
}

async function stopsEffectOfEnter(underTest: ShellUnderTest): Promise<void> {
  const page = shopPage({ onEnter: { [SEARCH.name]: { setsOff: "dialog", opens: CART.url } } });
  await underTest.servePage(CART);
  const { prevented = [] } = await enterInto(underTest, page, SEARCH, { pressEnter: true });
  check(prevented.join() === "dialog", `the answer to Enter names ${prevented.join(", ") || "nothing"}, not dialog`);
  const { url } = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  check(url === page.url, `after Enter had set off a dialog box, the profile shows ${url}`);
}

async function entersNoPassword(underTest: ShellUnderTest): Promise<void> {
  const page: FakePage = { url: `${SHOP}/sign-in`, nodes: [{ ...PASSWORD, isPassword: true }] };
  const target = targetIn(await openAndSnapshot(underTest, page, "auth"), "auth", PASSWORD);
  await checkRefused(underTest, ENTERING, target, { reason: "not_usable", where: "for a password field" });
}

/** Elements into which a person can't type. */
async function entersNothingElsewhere(underTest: ShellUnderTest): Promise<void> {
  const page: FakePage = {
    ...DELIVERY,
    nodes: [...DELIVERY.nodes, { ...SEARCH, value: "fixed" }],
    unusable: { [SEARCH.name]: "read_only" },
  };
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  for (const element of [SEARCH, COUNTRY, { role: "button", name: "Continue" }]) {
    const target = targetIn(snapshot, "auth", element);
    await checkRefused(underTest, ENTERING, target, { reason: "not_usable", where: `for the ${element.name}` });
  }
}

/** Where a scroll by one window must lead, counted in windows from the top. */
type ScrollStep = readonly [direction: "up" | "down", position: number];

async function scrollsByWindow(underTest: ShellUnderTest, steps: readonly ScrollStep[]): Promise<void> {
  await serveAndOpen(underTest, shopPage(), "auth");
  let before = 0;
  for (const [direction, expected] of steps) {
    const answer = await underTest.shell.scrollPage({ partition: "auth", site: SHOP, direction });
    check(answer.isDone, `scrollPage() refused: ${answer.isDone ? "" : answer.reason}`);
    const position = Math.round(await underTest.scrollPosition("auth"));
    check(position === expected, `scrolling ${direction} went from window ${before} to window ${position}`);
    check(answer.hasMoved === (expected !== before), `scrolling ${direction} answered hasMoved ${answer.hasMoved}`);
    before = expected;
  }
}

const DOWN_TO_THE_END: readonly ScrollStep[] = [
  ["down", 1],
  ["down", WINDOWS - 1],
  ["down", WINDOWS - 1],
];
const UP_TO_THE_TOP: readonly ScrollStep[] = [
  ["down", 1],
  ["up", 0],
  ["up", 0],
];

async function scrollsOnlyExpectedSite(underTest: ShellUnderTest): Promise<void> {
  const requests = [
    { page: shopPage({}, COPYCAT), site: SHOP },
    { page: shopPage({}, "http://plain.example"), site: "http://plain.example" },
  ];
  for (const { page, site } of requests) {
    await serveAndOpen(underTest, page, "auth");
    const answer = await underTest.shell.scrollPage({ partition: "auth", site, direction: "down" });
    const position = await underTest.scrollPosition("auth");
    check(position === 0, `scrollPage() scrolled ${page.url}, meant for ${site}`);
    const isRefused = !answer.isDone && answer.reason === "site_changed";
    check(isRefused, `scrollPage() did not say that ${page.url} is the wrong site`);
  }
}

async function scrollsToUnusableElement(underTest: ShellUnderTest, problem: "disabled" | "covered"): Promise<void> {
  const page = shopPage({ unusable: { [CHECK_OUT.name]: problem } });
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  await checkDone(underTest, SCROLLING, targetIn(snapshot, "auth", CHECK_OUT));
}

/** What must stop an action. `when` completes the name of the case. */
interface RefusalCase {
  readonly when: string;
  readonly check: ActionCheck;
  /** The profiles in which it must. */
  readonly partitions: readonly BrowserPartition[];
}

const PROFILES: readonly BrowserPartition[] = ["auth", "public"];

const inBothProfiles = ([when, check]: readonly [when: string, check: ActionCheck]): RefusalCase => ({
  when,
  check,
  partitions: PROFILES,
});

const ofLateChange = (change: LateChange): RefusalCase => inBothProfiles([change.when, refusesLateChange(change)]);

/** What must stop each of the three methods. */
const REFUSALS: readonly RefusalCase[] = [
  ...REFUSED_REQUESTS.map(
    (request): RefusalCase => ({
      when: request.when,
      check: (underTest, action, partition) => refusesRequest(underTest, action, partition, request),
      partitions: request.isFineInPublic ? ["auth"] : PROFILES,
    }),
  ),
  ...LATE_CHANGES.map(ofLateChange),
  { when: "for a ref from the public profile", check: refusesPublicRef, partitions: ["auth"] },
  ...(
    [
      ["for an element whose name only starts like the expected one", refusesLongerName],
      ["at an obstacle that came after the load", refusesLateObstacle],
      ["when the element has another role now", refusesOtherRole],
      ["for a ref from before the page loaded again", refusesOldRef],
      ["on another site when the page moves during the call", survivesPageMove],
      ["once its signal has aborted", actsNotOnceAborted],
    ] as const
  ).map(inBothProfiles),
];

/** What must stop clicking and typing, but not scrolling. */
const REFUSALS_OF_USE: readonly RefusalCase[] = [
  ...LATE_CHANGES_OF_USE.map(ofLateChange),
  ...(
    [
      ["on another site when a frame moves during the call", survivesFrameMove],
      ["to an element that gets another name during the call", survivesRename],
      ["to a disabled element", refusesUnusable("disabled")],
      ["to a covered element", refusesUnusable("covered")],
    ] as const
  ).map(inBothProfiles),
];

const refusalChecks = (action: PageAction, refusals: readonly RefusalCase[]): readonly NamedCheck[] =>
  refusals.flatMap(({ when, check, partitions }) =>
    partitions.map((partition): NamedCheck => {
      const name = `${action.method} does nothing ${when}${profileSuffix(partition)}`;
      return [name, (underTest) => check(underTest, action, partition)];
    }),
  );

const sharedChecks = (action: PageAction): readonly NamedCheck[] => [
  [`${action.method} reaches its element once`, (underTest) => actsOnElement(underTest, action)],
  [
    `${action.method} goes on at an obstacle that doesn't stop it`,
    (underTest) => actsAtOtherObstacle(underTest, action),
  ],
  ...refusalChecks(action, REFUSALS),
  [`${action.method} stops when its signal aborts`, (underTest) => stopsActing(underTest, action, "auth")],
];

/** What clicking and typing share, and scrolling doesn't. */
const usingChecks = (action: PageAction): readonly NamedCheck[] => [
  [`${action.method} reaches an element in a frame inside another`, (underTest) => actsInFrames(underTest, action)],
  [
    `${action.method} works on an http page in the public profile`,
    (underTest) => actsOnHttpInPublic(underTest, action),
  ],
  ...refusalChecks(action, REFUSALS_OF_USE),
];

/** The effects that a page can set off without a new click. A browser opens a file picker only for a click. */
const LATE_EFFECTS = PREVENTED_EFFECTS.filter((effect) => effect !== "file_picker");

/** Every case for the three methods, and for what a snapshot says about the elements that they change. */
export const ACTION_CHECKS: readonly NamedCheck[] = [
  ["snapshotAccessibility() lists the choices of a list after it", listsChoices],
  ["snapshotAccessibility() says whether a box or a radio button is ticked", namesTicks],
  ["snapshotAccessibility() keeps a password field marked once its text is shown", keepsPasswordMarked],
  ...[CLICKING, ENTERING, SCROLLING].flatMap(sharedChecks),
  ...[CLICKING, ENTERING].flatMap(usingChecks),
  ["clickElement() reaches an element that is out of view", clicksFarElement],
  ["clickElement() reports the page that it opened before it resolves", (underTest) => opensLink(underTest, false)],
  ["clickElement() opens a new window's page in the same window", (underTest) => opensLink(underTest, true)],
  ["clickElement() waits for the page that it opened", waitsForLoad],
  ["clickElement() ticks an empty box", (underTest) => changesTick(underTest, "false", "true")],
  ["clickElement() clears a ticked box", (underTest) => changesTick(underTest, "true", "false")],
  ["clickElement() chooses a radio button", choosesRadio],
  ...TICKED_BY_PAGE.flatMap(([what, page, box]) =>
    PROFILES.map(
      (partition): NamedCheck => [
        `clickElement() does nothing to ${what} that the page has ticked meanwhile${profileSuffix(partition)}`,
        (underTest) => refusesTickedMeanwhile(underTest, page, box, partition),
      ],
    ),
  ),
  ...PROFILES.map(
    (partition): NamedCheck => [
      `clickElement() clears no box that the page ticks during the call${profileSuffix(partition)}`,
      (underTest) => survivesTick(underTest, partition),
    ],
  ),
  ["clickElement() clears a box that the page had ticked before the agent read it", clicksAfterStateChanged],
  ["clickElement() ticks a hidden box through its own label", (underTest) => clicksOwnLabel(underTest, GIFT_WRAP)],
  ["clickElement() chooses a hidden radio button through its own label", (u) => clicksOwnLabel(u, EXPRESS)],
  ...HIDDEN.flatMap(([what, box]) =>
    UNUSABLE_LABELS.flatMap((label) =>
      PROFILES.map(
        (partition): NamedCheck => [
          `clickElement() does nothing to ${what} ${label.when}${profileSuffix(partition)}`,
          (underTest) => clicksNoOtherLabel(underTest, box, label, partition),
        ],
      ),
    ),
  ),
  ["clickElement() chooses from a list", choosesFromList],
  ...PREVENTED_EFFECTS.map(
    (effect): NamedCheck => [
      `clickElement() stops the effect ${effect} and says so`,
      (underTest) => stopsEffect(underTest, effect),
    ],
  ),
  ...LATE_EFFECTS.map(
    (effect): NamedCheck => [
      `clickElement() stops the effect ${effect} also when it comes later`,
      (underTest) => stopsLateEffect(underTest, effect),
    ],
  ),
  ["clickElement() names no effect when it stopped none", namesNoEffect],
  ["clickElement() says when the page that it opened failed to load", saysClickedPageFailed],
  ["clickElement() chooses nothing from a disabled list", choosesNotFromDisabledList],
  ["enterText() replaces what a field holds", (underTest) => replacesText(underTest, undefined, TEXT)],
  [
    "enterText() replaces the lines of a text area",
    (underTest) => replacesText(underTest, "textarea", "Ring once.\nThen wait."),
  ],
  ["enterText() replaces the text of an editable element", (underTest) => replacesText(underTest, "editable", TEXT)],
  ["enterText() clears a field for an empty text", (underTest) => replacesText(underTest, undefined, "")],
  ["enterText() says when the page changed the text", tellsChangedText],
  ["enterText() presses Enter and reports the page that opens", pressesEnter],
  ["enterText() types into a number field", entersNumber],
  ["enterText() presses Enter only when asked", pressesEnterOnlyWhenAsked],
  ["enterText() presses Enter only in its own field", pressesEnterInItsField],
  ...CHANGES_BEFORE_ENTER.map(
    (change): NamedCheck => [`enterText() doesn't press Enter ${change.when}`, checksAgainBeforeEnter(change)],
  ),
  ["enterText() says when the page that Enter opened failed to load", saysPageOfEnterFailed],
  ["enterText() stops what Enter sets off and says so", stopsEffectOfEnter],
  ["enterText() puts nothing into a password field", entersNoPassword],
  ["enterText() puts nothing into a password field whose text is shown", entersNoShownPassword],
  ...refusalChecks(ENTERING, LATE_CHANGES_OF_FIELD.map(ofLateChange)),
  ["enterText() puts nothing into an element that takes no text", entersNothingElsewhere],
  [
    "scrollPage() goes down by one window, and says when it is at the end",
    (underTest) => scrollsByWindow(underTest, DOWN_TO_THE_END),
  ],
  [
    "scrollPage() goes up by one window, and says when it is at the top",
    (underTest) => scrollsByWindow(underTest, UP_TO_THE_TOP),
  ],
  ["scrollPage() scrolls no page of another site", scrollsOnlyExpectedSite],
  ["scrollPage() goes to a disabled element too", (underTest) => scrollsToUnusableElement(underTest, "disabled")],
  ["scrollPage() goes to a covered element too", (underTest) => scrollsToUnusableElement(underTest, "covered")],
];
