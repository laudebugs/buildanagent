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
} from "../adapter.js";
import type { FakePage, FakePageChange } from "./fake-shell.js";
import {
  check,
  type ElementName,
  isSameElementAs,
  openAndSnapshot,
  pause,
  QUIET_MS,
  readUntil,
  recordReports,
  SHOP,
  type ShellUnderTest,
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
export async function clickOn(underTest: ShellUnderTest, page: FakePage, element: ElementName): Promise<ClickDone> {
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  const answer = await underTest.shell.clickElement(targetIn(snapshot, "auth", element));
  check(answer.isDone, `clickElement() refused "${element.name}": ${answer.isDone ? "" : answer.reason}`);
  return answer;
}

/** Opens a page and types into one of its fields. */
export async function enterInto(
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

/** Checks that the profile shows `url`, and that the shell has reported nothing but its load. */
export async function checkOpened(underTest: ShellUnderTest, url: string, act: () => Promise<unknown>): Promise<void> {
  const reports = recordReports(underTest.shell);
  await act();
  const reported = reports.map((report) => `${report.partition} ${report.change} ${report.url}`).join(", ");
  check(reported === `auth loaded ${url}`, `when the call resolved, the shell had reported ${reported || "nothing"}`);
  const snapshot = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  check(snapshot.url === url, `the profile shows ${snapshot.url}, not ${url}`);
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

/** The effects that a page can set off without a new click. A browser opens a file picker only for a click. */
export const LATE_EFFECTS = PREVENTED_EFFECTS.filter((effect) => effect !== "file_picker");

export async function checkNothingEscaped(underTest: ShellUnderTest): Promise<void> {
  const escaped = await underTest.escapedEffects();
  check(escaped.length === 0, `the shell let this through: ${escaped.join(", ")}`);
}

export const LOST: FakePage = { url: `${SHOP}/lost`, failsToLoad: true };

/** The click or Enter arrived, but the page that it opened failed to load. The answer must say both. */
export async function saysLoadFailed(
  underTest: ShellUnderTest,
  action: PageAction,
  act: () => Promise<ClickDone | TextEntryDone>,
): Promise<void> {
  await underTest.servePage(LOST);
  const answer = await act();
  check(answer.hasLoadFailed === true, `${action.method} did not say that the page it opened had failed to load`);
  await checkReachedOnce(underTest, action);
}
