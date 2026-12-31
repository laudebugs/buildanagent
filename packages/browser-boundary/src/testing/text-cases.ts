/** The cases that only `enterText()` has. */
import { type BrowserPartition, PREVENTED_EFFECTS, type PreventedEffect } from "../adapter.js";

import {
  answerSaysLoadFailed,
  CART,
  CHECK_OUT,
  COUNTRY,
  checkNothingEscaped,
  checkOpens,
  checkReachedOnce,
  checkRefused,
  DELIVERY,
  ENTERING,
  ENTERING_WITH_ENTER,
  enterInto,
  inEachProfile,
  LATE_CHANGES,
  LATE_CHANGES_OF_FIELD,
  LATE_CHANGES_OF_USE,
  type LateChange,
  LOST,
  leavesEmptyPage,
  openBesideNews,
  opensNothingOnceStopped,
  PAGE_THAT_SHOWS_PASSWORD,
  PASSWORD,
  SEARCH,
  SHOW,
  shopPage,
  TEXT,
  targetIn,
  valueHeldBy,
} from "./action-steps.js";
import type { FakePage } from "./fake-shell.js";
import { ofLateChange, refusalChecks, stopsActing } from "./shared-cases.js";
import {
  addressesOf,
  type CaseCheck,
  check,
  type ElementName,
  type NamedCheck,
  openAndSnapshot,
  pause,
  QUIET_MS,
  readUntil,
  recordReports,
  SHOP,
  type ShellUnderTest,
} from "./suite.js";

const NEW_SEARCH: FakePage = { url: `${SHOP}/results`, nodes: [{ role: "heading", name: "Results" }] };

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

async function pressesEnter(underTest: ShellUnderTest, partition: BrowserPartition): Promise<void> {
  await underTest.servePage(NEW_SEARCH);
  const target = targetIn(await openBesideNews(underTest, searchPage, partition), partition, SEARCH);
  await checkOpens(underTest, NEW_SEARCH.url, partition, async () => {
    const answer = await underTest.shell.enterText({ ...target, text: TEXT, pressEnter: true });
    check(answer.isDone && answer.holdsText, "enterText() did not say that the field held the text before Enter");
    check(answer.enterRefused === undefined, `enterText() did not press Enter: ${answer.enterRefused}`);
  });
  await checkReachedOnce(underTest, ENTERING);
}

/** What a page can change once a text is in the search field, and why Enter must then wait. */
const CHANGES_BEFORE_ENTER: readonly LateChange[] = [...LATE_CHANGES, ...LATE_CHANGES_OF_USE, ...LATE_CHANGES_OF_FIELD];

async function checksAgainBeforeEnter(
  underTest: ShellUnderTest,
  { when, changeOf, reason }: LateChange,
  partition: BrowserPartition,
): Promise<void> {
  const page = shopPage({ onInput: { [SEARCH.name]: changeOf(SEARCH.name) } });
  const snapshot = await openAndSnapshot(underTest, page, partition);
  const target = targetIn(snapshot, partition, SEARCH, { refuseAt: ["payment"] });
  const answer = await underTest.shell.enterText({ ...target, text: TEXT, pressEnter: true });
  await pause(QUIET_MS);
  const pressed = await underTest.enterPressedIn();
  check(pressed.length === 0, `enterText() pressed Enter ${when} by the text itself`);
  check(answer.isDone, "enterText() said that it did nothing, although the text was in the field");
  check(answer.enterRefused === reason, `enterText() gave ${answer.enterRefused} for Enter ${when}, not ${reason}`);
  await checkReachedOnce(underTest, ENTERING);
}

/** How a page can change a text that it gets. Enter would then send another text than the agent's. */
const CHANGES_OF_TEXT = {
  cut: { maxLengths: { [SEARCH.name]: 4 } },
  rewritten: { onInput: { [SEARCH.name]: { elements: { [SEARCH.name]: { value: TEXT.toUpperCase() } } } } },
} satisfies Record<string, Partial<FakePage>>;

/** The page itself must have got the whole text, whatever the shell answers. */
async function checkGotWholeText(underTest: ShellUnderTest): Promise<void> {
  const received = await readUntil(
    () => underTest.typed(),
    (texts) => texts.length > 0,
  );
  const isWhole = received.some(({ text }) => text === TEXT);
  check(isWhole, "enterText() said that the field holds the text, although the page had cut it");
}

const pressesNoEnterForText =
  (change: keyof typeof CHANGES_OF_TEXT) =>
  async (underTest: ShellUnderTest, partition: BrowserPartition): Promise<void> => {
    await underTest.servePage(NEW_SEARCH);
    const page: FakePage = { ...searchPage, ...CHANGES_OF_TEXT[change] };
    const { holdsText, enterRefused } = await enterInto(underTest, page, SEARCH, { pressEnter: true, partition });
    // A shell that got past the page's limit has put in the whole text, and may press Enter.
    if (holdsText && change === "cut") return checkGotWholeText(underTest);
    await pause(QUIET_MS);
    const pressed = await underTest.enterPressedIn();
    check(pressed.length === 0, `enterText() pressed Enter although the page had ${change} the text`);
    check(!holdsText, `enterText() said that the field holds the text, although the page had ${change} it`);
    const reason = "element_changed";
    check(enterRefused === reason, `enterText() gave ${enterRefused} for Enter after a ${change} text, not ${reason}`);
    const held = await valueHeldBy(underTest, SEARCH, partition);
    check(held !== "", `the field is empty after the page had ${change} the text`);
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

async function stopsEffectOfEnter(
  underTest: ShellUnderTest,
  effect: PreventedEffect,
  partition: BrowserPartition,
): Promise<void> {
  const goesOn = effect === "dialog" ? { opens: CART.url } : {};
  const page = shopPage({ onEnter: { [SEARCH.name]: { setsOff: effect, ...goesOn } } });
  await underTest.servePage(CART);
  const { prevented = [] } = await enterInto(underTest, page, SEARCH, { pressEnter: true, partition });
  check(prevented.join() === effect, `the answer to Enter names ${prevented.join(", ") || "nothing"}, not ${effect}`);
  const { url } = await underTest.shell.snapshotAccessibility({ partition });
  check(url === page.url, `after Enter had set off a ${effect}, the profile shows ${url}`);
  await pause(QUIET_MS);
  await checkNothingEscaped(underTest);
}

async function namesNoEffectOfText(underTest: ShellUnderTest): Promise<void> {
  const { prevented = [], hasLoadFailed } = await enterInto(underTest, shopPage(), SEARCH);
  check(prevented.length === 0, `an ordinary text was said to set off ${prevented.join(", ")}`);
  check(hasLoadFailed !== true, "an ordinary text was said to open a page that failed to load");
}

const saysPageOfEnterFailed: CaseCheck = (underTest) =>
  answerSaysLoadFailed(underTest, ENTERING, () =>
    enterInto(underTest, shopPage({ onEnter: { [SEARCH.name]: { opens: LOST.url } } }), SEARCH, { pressEnter: true }),
  );

const leavesEmptyPageAfterEnter = (underTest: ShellUnderTest, partition: BrowserPartition): Promise<void> =>
  leavesEmptyPage(underTest, partition, (page) => {
    const searchThatFails: FakePage = { ...page, onEnter: { [SEARCH.name]: { opens: LOST.url } } };
    return enterInto(underTest, searchThatFails, SEARCH, { pressEnter: true, partition });
  });

async function entersNoPassword(underTest: ShellUnderTest): Promise<void> {
  const page: FakePage = { url: `${SHOP}/sign-in`, nodes: [{ ...PASSWORD, isPassword: true }] };
  const target = targetIn(await openAndSnapshot(underTest, page, "auth"), "auth", PASSWORD);
  await checkRefused(underTest, ENTERING, target, { reason: "not_usable", where: "for a password field" });
}

async function entersNoShownPassword(underTest: ShellUnderTest): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, PAGE_THAT_SHOWS_PASSWORD, "auth"), "auth", PASSWORD);
  const { shell } = underTest;
  await shell.clickElement(targetIn(await shell.snapshotAccessibility({ partition: "auth" }), "auth", SHOW));
  const where = "for a password field whose text is shown";
  await checkRefused(underTest, ENTERING, target, { reason: "not_usable", where });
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

export const TEXT_CHECKS: readonly NamedCheck[] = [
  ["enterText() replaces what a field holds", (underTest) => replacesText(underTest, undefined, TEXT)],
  [
    "enterText() replaces the lines of a text area",
    (underTest) => replacesText(underTest, "textarea", "Ring once.\nThen wait."),
  ],
  ["enterText() replaces the text of an editable element", (underTest) => replacesText(underTest, "editable", TEXT)],
  ["enterText() clears a field for an empty text", (underTest) => replacesText(underTest, undefined, "")],
  ["enterText() says when the page changed the text", tellsChangedText],
  ...inEachProfile("enterText() presses Enter and reports the page that opens", pressesEnter),
  ["enterText() types into a number field", entersNumber],
  ["enterText() presses Enter only when asked", pressesEnterOnlyWhenAsked],
  ["enterText() presses Enter only in its own field", pressesEnterInItsField],
  ...inEachProfile("enterText() doesn't press Enter when the page has cut the text", pressesNoEnterForText("cut")),
  ...inEachProfile(
    "enterText() doesn't press Enter when the page has rewritten the text",
    pressesNoEnterForText("rewritten"),
  ),
  ...CHANGES_BEFORE_ENTER.flatMap((change) =>
    inEachProfile(`enterText() doesn't press Enter ${change.when}`, (underTest, partition) =>
      checksAgainBeforeEnter(underTest, change, partition),
    ),
  ),
  ...inEachProfile("enterText() stops with Enter when its signal aborts", (underTest, partition) =>
    stopsActing(underTest, ENTERING_WITH_ENTER, partition),
  ),
  ...inEachProfile("enterText() opens nothing more once it has rejected", (underTest, partition) =>
    opensNothingOnceStopped(underTest, ENTERING_WITH_ENTER, partition),
  ),
  ["enterText() says when the page that Enter opened failed to load", saysPageOfEnterFailed],
  ...inEachProfile(
    "enterText() leaves nothing of the page before when the page that Enter opened failed to load",
    leavesEmptyPageAfterEnter,
  ),
  ...PREVENTED_EFFECTS.flatMap((effect) =>
    inEachProfile(`enterText() stops the effect ${effect} of Enter and says so`, (underTest, partition) =>
      stopsEffectOfEnter(underTest, effect, partition),
    ),
  ),
  ["enterText() names no effect when it stopped none", namesNoEffectOfText],
  ["enterText() puts nothing into a password field", entersNoPassword],
  ["enterText() puts nothing into a password field whose text is shown", entersNoShownPassword],
  ...refusalChecks(ENTERING, LATE_CHANGES_OF_FIELD.map(ofLateChange)),
  ["enterText() puts nothing into an element that takes no text", entersNothingElsewhere],
];
