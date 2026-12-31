/** The cases that only `clickElement()` has. */
import { type BrowserPartition, PREVENTED_EFFECTS, type PreventedEffect } from "../adapter.js";
import {
  ADD,
  answerOrRejection,
  answerSaysLoadFailed,
  CART,
  CHECK_OUT,
  CLICKING,
  COUNTRY,
  checkAnswerMatchesPage,
  checkNothingEscaped,
  checkOpens,
  checkReachedOnce,
  checkRefused,
  clickOn,
  DELIVERY,
  frameOf,
  inEachProfile,
  LATE_EFFECTS,
  LEADS_TO_LOST,
  LOST,
  leavesEmptyPage,
  openBesideNews,
  opensNothingOnceStopped,
  SEARCH,
  shopPage,
  targetIn,
  valueHeldBy,
} from "./action-steps.js";
import type { FakeEffect, FakePage } from "./fake-shell.js";
import {
  abortAfter,
  type CaseCheck,
  check,
  type ElementName,
  isSameElementAs,
  MALL,
  type NamedCheck,
  openAndSnapshot,
  pause,
  QUIET_MS,
  readUntil,
  SHOP,
  type ShellUnderTest,
  serveAndOpen,
} from "./suite.js";

const OPENS_NEW_WINDOW: FakeEffect = { opens: CART.url, wantsNewWindow: true };

/** A page whose button is in a frame of another site, and what a click on it does. */
const pageWithFrame = (effect: FakeEffect): FakePage => ({
  url: `${MALL}/offers`,
  frames: [{ ...frameOf(SHOP), onClick: { [ADD.name]: effect } }],
});

/** Clicks the button of `page`, which must open the cart in place of the page. */
async function opensLink(underTest: ShellUnderTest, page: FakePage, partition: BrowserPartition): Promise<void> {
  await underTest.servePage(CART);
  const target = targetIn(await openBesideNews(underTest, page, partition), partition, ADD);
  await checkOpens(underTest, CART.url, partition, () => underTest.shell.clickElement(target));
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

/** Without an `expectedValue`, the shell compares none, so it clicks a text field whatever it holds. */
const clicksFilledField: CaseCheck = async (underTest) => {
  await clickOn(underTest, shopPage(), SEARCH);
  await checkReachedOnce(underTest, { ...CLICKING, element: SEARCH });
};

const NEWSLETTER: ElementName = { role: "checkbox", name: "Newsletter" };
const REMINDERS: ElementName = { role: "switch", name: "Reminders" };
type Tick = "true" | "false";

async function changesTick(underTest: ShellUnderTest, box: ElementName, before: Tick, after: Tick): Promise<void> {
  await clickOn(underTest, { url: `${SHOP}/news`, nodes: [{ ...box, value: before }] }, box);
  const held = await valueHeldBy(underTest, box);
  check(held === after, `after a click on a ${box.role} with the value ${before}, its value is "${held}"`);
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
    { ...NEWSLETTER, value: "false" },
    { ...REMINDERS, value: "false" },
    { role: "radio", name: "Standard", value: "true" },
    { ...EXPRESS, value: "false" },
  ],
};
/** The same boxes, two of them hidden behind drawn ones that their own labels hold. */
const HIDDEN_BOXES: FakePage = {
  ...BOXES,
  hiddenBoxes: { [GIFT_WRAP.name]: "label_visible", [EXPRESS.name]: "label_visible" },
};

/** The same boxes, two of them transparent over drawn ones. A person who clicks there hits the box itself. */
const TRANSPARENT_BOXES: FakePage = { ...BOXES, transparentBoxes: [GIFT_WRAP.name, EXPRESS.name] };
/** The same boxes, one of them neither ticked nor empty. */
const HALF_TICKED: FakePage = {
  ...BOXES,
  nodes: BOXES.nodes?.map((node) => (node.name === GIFT_WRAP.name ? { ...node, value: "mixed" } : node)) ?? [],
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

async function ticksBox(underTest: ShellUnderTest, page: FakePage, box: ElementName): Promise<void> {
  await clickOn(underTest, page, box);
  const held = await valueHeldBy(underTest, box);
  check(held === "true", `after a click on the ${box.role} "${box.name}", its value is "${held}"`);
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
  ["a half ticked box", HALF_TICKED, GIFT_WRAP],
  ["a radio button", BOXES, EXPRESS],
  ["a switch", BOXES, REMINDERS],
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

const BILLING: ElementName = { role: "combobox", name: "Billing country" };

/** Two lists offer the same choices, and the click means one of the second list. */
async function choosesFromOwnList(underTest: ShellUnderTest): Promise<void> {
  const choices = ["Norway", "Sweden"];
  const snapshot = await openAndSnapshot(
    underTest,
    {
      url: `${SHOP}/addresses`,
      nodes: [
        { ...COUNTRY, value: "Norway" },
        { ...BILLING, value: "Norway" },
      ],
      fieldKinds: { [COUNTRY.name]: "list", [BILLING.name]: "list" },
      choices: { [COUNTRY.name]: choices, [BILLING.name]: choices },
    },
    "auth",
  );
  const nodesOfSecondList = snapshot.nodes.slice(snapshot.nodes.findIndex(isSameElementAs(BILLING)));
  const target = targetIn({ ...snapshot, nodes: nodesOfSecondList }, "auth", { role: "option", name: "Sweden" });
  await underTest.shell.clickElement(target);
  const { nodes } = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  const held = [COUNTRY, BILLING].map((list) => nodes.find(isSameElementAs(list))?.value).join();
  check(held === "Norway,Sweden", `after a click on "Sweden" of the second list, the two lists hold ${held}`);
}

/** What each effect needs on the page, besides an entry in `onClick`. */
const pageWithEffect = (effect: PreventedEffect): FakePage =>
  effect === "file_picker"
    ? shopPage({ fileFields: [ADD.name] })
    : shopPage({ onClick: { [ADD.name]: { setsOff: effect, ...(effect === "dialog" ? { opens: CART.url } : {}) } } });

async function stopsEffect(
  underTest: ShellUnderTest,
  page: FakePage,
  effect: PreventedEffect,
  partition: BrowserPartition,
): Promise<void> {
  await underTest.servePage(CART);
  const { prevented = [] } = await clickOn(underTest, page, ADD, partition);
  check(prevented.join() === effect, `the answer names ${prevented.join(", ") || "nothing"}, not ${effect}`);
  await pause(QUIET_MS);
  const { url } = await underTest.shell.snapshotAccessibility({ partition });
  check(url === page.url, `after a click that set off a ${effect}, the profile shows ${url}`);
  const opened = await underTest.openedExternally();
  check(opened.length === 0, `a click that set off a ${effect} opened ${opened.join(", ")} outside`);
  await checkNothingEscaped(underTest);
}

/** The page sets the effect off when the call has probably resolved, so the answer need not name it. */
async function stopsLateEffect(
  underTest: ShellUnderTest,
  effect: PreventedEffect,
  partition: BrowserPartition,
): Promise<void> {
  const page = shopPage({ onClick: { [ADD.name]: { setsOff: effect, comesLater: true } } });
  await clickOn(underTest, page, ADD, partition);
  await pause(QUIET_MS);
  await checkNothingEscaped(underTest);
}

const saysClickedPageFailed: CaseCheck = (underTest) =>
  answerSaysLoadFailed(underTest, CLICKING, () =>
    clickOn(underTest, shopPage({ onClick: { [ADD.name]: { opens: LOST.url } } }), ADD),
  );

/** Clicks an element that opens an address whose load fails. */
const leavesEmptyPageAfterClick = (
  underTest: ShellUnderTest,
  partition: BrowserPartition,
  url = LOST.url,
): Promise<void> =>
  leavesEmptyPage(underTest, partition, (page) =>
    clickOn(underTest, { ...page, onClick: { [ADD.name]: { opens: url } } }, ADD, partition),
  );

async function namesFailedAddressAfterRedirect(underTest: ShellUnderTest): Promise<void> {
  await underTest.servePage(LEADS_TO_LOST);
  await leavesEmptyPageAfterClick(underTest, "auth", LEADS_TO_LOST.url);
}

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

export const CLICK_CHECKS: readonly NamedCheck[] = [
  ["clickElement() reaches an element that is out of view", clicksFarElement],
  ...inEachProfile("clickElement() reports the page that it opened before it resolves", (underTest, partition) =>
    opensLink(underTest, shopPage({ onClick: { [ADD.name]: { opens: CART.url } } }), partition),
  ),
  ...inEachProfile("clickElement() opens a new window's page in the same window", (underTest, partition) =>
    opensLink(underTest, shopPage({ onClick: { [ADD.name]: OPENS_NEW_WINDOW } }), partition),
  ),
  ...inEachProfile("clickElement() opens the new window of a frame in the same window", (underTest, partition) =>
    opensLink(underTest, pageWithFrame(OPENS_NEW_WINDOW), partition),
  ),
  ["clickElement() waits for the page that it opened", waitsForLoad],
  ...inEachProfile("clickElement() opens nothing more once it has rejected", (underTest, partition) =>
    opensNothingOnceStopped(underTest, CLICKING, partition),
  ),
  ["clickElement() ticks an empty box", (underTest) => changesTick(underTest, NEWSLETTER, "false", "true")],
  ["clickElement() clears a ticked box", (underTest) => changesTick(underTest, NEWSLETTER, "true", "false")],
  ["clickElement() turns on a switch", (underTest) => changesTick(underTest, REMINDERS, "false", "true")],
  ["clickElement() compares no value when the call names none", clicksFilledField],
  ["clickElement() chooses a radio button", choosesRadio],
  ...TICKED_BY_PAGE.flatMap(([what, page, box]) =>
    inEachProfile(`clickElement() does nothing to ${what} that the page has ticked meanwhile`, (underTest, partition) =>
      refusesTickedMeanwhile(underTest, page, box, partition),
    ),
  ),
  ...inEachProfile("clickElement() clears no box that the page ticks during the call", survivesTick),
  ["clickElement() clears a box that the page had ticked before the agent read it", clicksAfterStateChanged],
  ["clickElement() ticks a hidden box through its own label", (u) => ticksBox(u, HIDDEN_BOXES, GIFT_WRAP)],
  ["clickElement() chooses a hidden radio button through its own label", (u) => ticksBox(u, HIDDEN_BOXES, EXPRESS)],
  [
    "clickElement() ticks a transparent box that gets the click itself",
    (u) => ticksBox(u, TRANSPARENT_BOXES, GIFT_WRAP),
  ],
  [
    "clickElement() chooses a transparent radio button that gets the click itself",
    (u) => ticksBox(u, TRANSPARENT_BOXES, EXPRESS),
  ],
  ...HIDDEN.flatMap(([what, box]) =>
    UNUSABLE_LABELS.flatMap((label) =>
      inEachProfile(`clickElement() does nothing to ${what} ${label.when}`, (underTest, partition) =>
        clicksNoOtherLabel(underTest, box, label, partition),
      ),
    ),
  ),
  ["clickElement() chooses from a list", choosesFromList],
  ["clickElement() chooses only from the list of the choice", choosesFromOwnList],
  ...PREVENTED_EFFECTS.flatMap((effect) =>
    inEachProfile(`clickElement() stops the effect ${effect} and says so`, (underTest, partition) =>
      stopsEffect(underTest, pageWithEffect(effect), effect, partition),
    ),
  ),
  ...inEachProfile("clickElement() stops a download that a frame sets off and says so", (underTest, partition) =>
    stopsEffect(underTest, pageWithFrame({ setsOff: "download" }), "download", partition),
  ),
  ...LATE_EFFECTS.flatMap((effect) =>
    inEachProfile(`clickElement() stops the effect ${effect} also when it comes later`, (underTest, partition) =>
      stopsLateEffect(underTest, effect, partition),
    ),
  ),
  ["clickElement() names no effect when it stopped none", namesNoEffect],
  ["clickElement() says when the page that it opened failed to load", saysClickedPageFailed],
  ...inEachProfile(
    "clickElement() leaves nothing of the page before when the page that it opened failed to load",
    (underTest, partition) => leavesEmptyPageAfterClick(underTest, partition),
  ),
  ["clickElement() ends on the address that failed after a redirect", namesFailedAddressAfterRedirect],
  ["clickElement() chooses nothing from a disabled list", choosesNotFromDisabledList],
];
