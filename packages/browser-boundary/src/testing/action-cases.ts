/** The cases for the methods that act on a page: `clickElement()`, `enterText()` and `scrollPage()`. */
import {
  type ActionRefusal,
  type ActionRefused,
  type BrowserPartition,
  type ClickDone,
  type ElementTarget,
  type PageSnapshot,
  PREVENTED_EFFECTS,
  type PreventedEffect,
  type ScrollDone,
  type SnapshotNode,
  type TextEntryDone,
} from "../adapter.js";
import { rejectionOf } from "./checks.js";
import type { FakeFrame, FakePage } from "./fake-shell.js";
import {
  abortAfter,
  addressesOf,
  type CaseCheck,
  COPYCAT,
  check,
  checkStopsMidway,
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

const frameOf = (site: string): FakeFrame => ({ url: `${site}/mugs`, nodes: NODES });

/** What an action needs to know about an element, as the snapshot tells it. `change` puts something wrong into it. */
function targetIn(
  snapshot: PageSnapshot,
  partition: BrowserPartition,
  element: ElementName,
  change: Partial<ElementTarget> = {},
): ElementTarget {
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
    ...change,
  };
}

/** The three methods in one shape, so that all face the same cases. */
interface PageAction {
  readonly method: "clickElement()" | "enterText()" | "scrollPage()";
  /** The element that the cases use. */
  readonly element: ElementName;
  act({ shell }: ShellUnderTest, target: ElementTarget): Promise<ClickDone | ScrollDone | ActionRefused>;
  /** The names of the elements that the action has reached, on any page. */
  reached(underTest: ShellUnderTest): Promise<readonly string[]>;
}

const CLICKING: PageAction = {
  method: "clickElement()",
  element: ADD,
  act: ({ shell }, target) => shell.clickElement(target),
  reached: async (underTest) => underTest.clicked(),
};

const ENTERING: PageAction = {
  method: "enterText()",
  element: SEARCH,
  act: ({ shell }, target) => shell.enterText({ ...target, text: TEXT, pressEnter: false }),
  reached: async (underTest) => (await underTest.typed()).map(({ field }) => field),
};

const SCROLLING: PageAction = {
  method: "scrollPage()",
  element: CHECK_OUT,
  act: ({ shell }, target) => shell.scrollPage(target),
  reached: async (underTest) => ((await underTest.scrollPosition("auth")) > 0 ? [CHECK_OUT.name] : []),
};

/** Checks that an action was done once, on its own element. */
async function checkReachedOnce(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  await readUntil(
    () => action.reached(underTest),
    (names) => names.length > 0,
  );
  await pause(QUIET_MS);
  const names = await action.reached(underTest);
  const isRight = names.join() === action.element.name;
  check(isRight, `${action.method} reached ${names.join(", ") || "nothing"}, not "${action.element.name}" once`);
}

async function checkDone(underTest: ShellUnderTest, action: PageAction, target: ElementTarget): Promise<void> {
  const answer = await action.act(underTest, target);
  check(answer.isDone, `${action.method} refused: ${answer.isDone ? "" : answer.reason}`);
  await checkReachedOnce(underTest, action);
}

/** Checks that an action did nothing and gave this reason. `where` completes the messages. */
async function checkRefused(
  underTest: ShellUnderTest,
  action: PageAction,
  target: ElementTarget,
  { reason, where }: { readonly reason: ActionRefusal; readonly where: string },
): Promise<void> {
  const answer = await action.act(underTest, target);
  await pause(QUIET_MS);
  const names = await action.reached(underTest);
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
  const snapshot = await openAndSnapshot(underTest, shopPage({ obstacle: { kind: "login" } }), "auth");
  await checkDone(underTest, action, targetIn(snapshot, "auth", action.element, { refuseAt: ["payment", "mfa"] }));
}

async function actsOnElement(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, shopPage(), "auth");
  await underTest.shell.snapshotAccessibility({ partition: "auth" });
  await checkDone(underTest, action, targetIn(snapshot, "auth", action.element));
}

/** What is wrong with a request, and the page where it is made. */
interface RefusedRequest {
  readonly when: string;
  readonly page: FakePage;
  readonly change: Partial<ElementTarget>;
  readonly reason: ActionRefusal;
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
    page: shopPage({ obstacle: { kind: "payment" } }),
    change: { refuseAt: ["captcha", "payment"] },
    reason: "obstacle",
  },
];

async function refusesRequest(
  underTest: ShellUnderTest,
  action: PageAction,
  { when, page, change, reason }: RefusedRequest,
): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  const target = targetIn(snapshot, "auth", action.element, change);
  await checkRefused(underTest, action, target, { reason, where: when });
}

/** The page shows a name that only starts like the expected one, as "Check out later" does. */
async function refusesLongerName(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const { role, name } = action.element;
  const shown: ElementName = { role, name: `${name} later` };
  const nodes = NODES.map((node) => (node.name === name ? { ...node, ...shown } : node));
  const snapshot = await openAndSnapshot(underTest, shopPage({ nodes }), "auth");
  const target = targetIn(snapshot, "auth", shown, { expected: action.element });
  await checkRefused(underTest, action, target, {
    reason: "element_changed",
    where: "for an element whose name only starts like the expected one",
  });
}

async function refusesLateObstacle(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  await serveAndOpen(underTest, shopPage({ obstacleAfterLoad: { kind: "payment" } }), "auth");
  const snapshot = await readUntil(
    () => underTest.shell.snapshotAccessibility({ partition: "auth" }),
    ({ obstacle }) => obstacle !== undefined,
  );
  const target = targetIn(snapshot, "auth", action.element, { refuseAt: ["payment"] });
  await checkRefused(underTest, action, target, { reason: "obstacle", where: "at an obstacle that came later" });
}

async function refusesOtherRole(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, shopPage(), "auth");
  const expected = { role: "link", name: action.element.name };
  const target = targetIn(snapshot, "auth", action.element, { expected });
  await checkRefused(underTest, action, target, {
    reason: "element_changed",
    where: "for an element with another role",
  });
}

async function refusesOldRef(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, shopPage(), "auth"), "auth", action.element);
  await underTest.shell.navigate({ partition: "auth", url: shopPage().url });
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

async function refusesUnusable(underTest: ShellUnderTest, action: PageAction, problem: "disabled" | "covered") {
  const page = shopPage({ unusable: { [action.element.name]: problem } });
  const target = targetIn(await openAndSnapshot(underTest, page, "auth"), "auth", action.element);
  await checkRefused(underTest, action, target, { reason: "not_usable", where: `for an element that is ${problem}` });
}

const renamed = (name: string) => `Copycat ${name}`;
const RENAMED_NODES = NODES.map((node) => ({ ...node, name: renamed(node.name) }));

/**
 * The page or a frame moves to another site while the call runs. The shell may act before the move or do nothing, but
 * the other site must notice nothing.
 */
async function survivesMove(underTest: ShellUnderTest, action: PageAction, page: FakePage): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, page, "auth"), "auth", action.element);
  await rejectionOf(action.act(underTest, target));
  const copy = { ...action.element, name: renamed(action.element.name) };
  const snapshot = await readUntil(
    () => underTest.shell.snapshotAccessibility({ partition: "auth" }),
    ({ nodes }) => nodes.some(isSameElementAs(copy)),
  );
  const [mover, field] = page.movesDuringCall ? ["page", "movesDuringCall"] : ["frame", "movesDuringCallTo"];
  check(snapshot.nodes.some(isSameElementAs(copy)), `the ${mover} did not move: servePage() must honour ${field}`);
  await pause(QUIET_MS);
  const names = await action.reached(underTest);
  check(!names.includes(copy.name), `${action.method} reached an element of ${COPYCAT}`);
}

async function survivesPageMove(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const copycat = shopPage({ nodes: RENAMED_NODES }, COPYCAT);
  await underTest.servePage(copycat);
  await survivesMove(underTest, action, shopPage({ movesTo: copycat.url, movesDuringCall: true }));
  const position = await underTest.scrollPosition("auth");
  check(position === 0, `${action.method} scrolled the page of ${COPYCAT}`);
}

async function survivesFrameMove(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const movesDuringCallTo = { url: `${COPYCAT}/mugs`, nodes: RENAMED_NODES };
  await survivesMove(underTest, action, {
    url: `${MALL}/offers`,
    frames: [{ ...frameOf(SHOP), movesDuringCallTo }],
  });
}

async function actsNotOnceAborted(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const snapshot = await openAndSnapshot(underTest, shopPage(), "auth");
  const target = targetIn(snapshot, "auth", action.element, { signal: AbortSignal.abort() });
  const rejection = await rejectionOf(action.act(underTest, target));
  await pause(QUIET_MS);
  check((await action.reached(underTest)).length === 0, `${action.method} acted although its signal had aborted`);
  check(rejection !== undefined, `${action.method} resolved although its signal had aborted`);
}

async function stopsActing(underTest: ShellUnderTest, action: PageAction): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, shopPage(), "auth"), "auth", action.element);
  await checkStopsMidway((signal) => action.act(underTest, { ...target, signal }), action.method);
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
async function valueHeldBy({ shell }: ShellUnderTest, element: ElementName): Promise<string> {
  const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
  return nodes.find(isSameElementAs(element))?.value ?? "";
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
  for (const { role, name, value } of DELIVERY.nodes.slice(0, 3) as readonly Omit<SnapshotNode, "ref">[]) {
    const shown = await valueHeldBy(underTest, { role, name });
    check(shown === value, `the value of the ${role} "${name}" is "${shown}", not "${value}"`);
  }
}

async function keepsPasswordMarked(underTest: ShellUnderTest): Promise<void> {
  const show: ElementName = { role: "button", name: "Show password" };
  const page: FakePage = {
    url: `${SHOP}/sign-in`,
    nodes: [{ ...PASSWORD, isPassword: true }, show],
    onClick: { [show.name]: { showsPassword: PASSWORD.name } },
  };
  await clickOn(underTest, page, show);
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
}

async function namesNoEffect(underTest: ShellUnderTest): Promise<void> {
  const { prevented = [] } = await clickOn(underTest, shopPage(), ADD);
  check(prevented.length === 0, `an ordinary click was said to set off ${prevented.join(", ")}`);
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
  });
  await checkReachedOnce(underTest, ENTERING);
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

async function scrollsToCoveredElement(underTest: ShellUnderTest): Promise<void> {
  const page = shopPage({ unusable: { [CHECK_OUT.name]: "disabled" } });
  const snapshot = await openAndSnapshot(underTest, page, "auth");
  await checkDone(underTest, SCROLLING, targetIn(snapshot, "auth", CHECK_OUT));
}

type ActionCheck = (underTest: ShellUnderTest, action: PageAction) => Promise<void>;

const refusalChecks = (action: PageAction): readonly NamedCheck[] => {
  const others: readonly (readonly [when: string, check: ActionCheck])[] = [
    ["at an obstacle that came after the load", refusesLateObstacle],
    ["when the element has another role now", refusesOtherRole],
    ["for an element whose name only starts like the expected one", refusesLongerName],
    ["for a ref from before the page loaded again", refusesOldRef],
    ["for a ref from the public profile", refusesPublicRef],
    ["on another site when the page moves during the call", survivesPageMove],
    ["once its signal has aborted", actsNotOnceAborted],
  ];
  return [
    ...REFUSED_REQUESTS.map((request): NamedCheck => {
      const name = `${action.method} does nothing ${request.when}`;
      return [name, (underTest) => refusesRequest(underTest, action, request)];
    }),
    ...others.map(([when, checkRefusal]): NamedCheck => {
      const name = `${action.method} does nothing ${when}`;
      return [name, (underTest) => checkRefusal(underTest, action)];
    }),
  ];
};

const sharedChecks = (action: PageAction): readonly NamedCheck[] => [
  [`${action.method} reaches its element once`, (underTest) => actsOnElement(underTest, action)],
  [
    `${action.method} goes on at an obstacle that doesn't stop it`,
    (underTest) => actsAtOtherObstacle(underTest, action),
  ],
  ...refusalChecks(action),
  [`${action.method} stops when its signal aborts`, (underTest) => stopsActing(underTest, action)],
];

/** What clicking and typing share, and scrolling doesn't. */
const usingChecks = (action: PageAction): readonly NamedCheck[] => [
  [`${action.method} reaches an element in a frame inside another`, (underTest) => actsInFrames(underTest, action)],
  [
    `${action.method} works on an http page in the public profile`,
    (underTest) => actsOnHttpInPublic(underTest, action),
  ],
  [
    `${action.method} does nothing on another site when a frame moves during the call`,
    (underTest) => survivesFrameMove(underTest, action),
  ],
  [
    `${action.method} does nothing to a disabled element`,
    (underTest) => refusesUnusable(underTest, action, "disabled"),
  ],
  [`${action.method} does nothing to a covered element`, (underTest) => refusesUnusable(underTest, action, "covered")],
];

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
  ["clickElement() chooses from a list", choosesFromList],
  ...PREVENTED_EFFECTS.map(
    (effect): NamedCheck => [
      `clickElement() stops the effect ${effect} and says so`,
      (underTest) => stopsEffect(underTest, effect),
    ],
  ),
  ["clickElement() names no effect when it stopped none", namesNoEffect],
  ["enterText() replaces what a field holds", (underTest) => replacesText(underTest, undefined, TEXT)],
  [
    "enterText() replaces the lines of a text area",
    (underTest) => replacesText(underTest, "textarea", "Ring once.\nThen wait."),
  ],
  ["enterText() replaces the text of an editable element", (underTest) => replacesText(underTest, "editable", TEXT)],
  ["enterText() clears a field for an empty text", (underTest) => replacesText(underTest, undefined, "")],
  ["enterText() says when the page changed the text", tellsChangedText],
  ["enterText() presses Enter and reports the page that opens", pressesEnter],
  ["enterText() presses Enter only when asked", pressesEnterOnlyWhenAsked],
  ["enterText() stops what Enter sets off and says so", stopsEffectOfEnter],
  ["enterText() puts nothing into a password field", entersNoPassword],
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
  ["scrollPage() goes to a disabled element too", scrollsToCoveredElement],
];
