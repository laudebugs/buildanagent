/** The cases that only `clickElement()` has. */
import { type BrowserPartition, PREVENTED_EFFECTS, type PreventedEffect } from "../adapter.js";
import {
  ADD,
  answerOrRejection,
  CART,
  CHECK_OUT,
  CLICKING,
  COUNTRY,
  checkAnswerMatchesPage,
  checkNothingEscaped,
  checkOpened,
  checkReachedOnce,
  checkRefused,
  clickOn,
  DELIVERY,
  LATE_EFFECTS,
  LOST,
  PROFILES,
  profileSuffix,
  saysLoadFailed,
  shopPage,
  targetIn,
  valueHeldBy,
} from "./action-steps.js";
import type { FakePage } from "./fake-shell.js";
import {
  abortAfter,
  type CaseCheck,
  check,
  type ElementName,
  isSameElementAs,
  type NamedCheck,
  openAndSnapshot,
  pause,
  QUIET_MS,
  readUntil,
  SHOP,
  type ShellUnderTest,
  serveAndOpen,
} from "./suite.js";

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

const saysClickedPageFailed: CaseCheck = (underTest) =>
  saysLoadFailed(underTest, CLICKING, () =>
    clickOn(underTest, shopPage({ onClick: { [ADD.name]: { opens: LOST.url } } }), ADD),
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

export const CLICK_CHECKS: readonly NamedCheck[] = [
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
];
