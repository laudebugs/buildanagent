/** The cases that only `scrollPage()` has. */

import { CHECK_OUT, checkDone, SCROLLING, shopPage, targetIn, WINDOWS } from "./action-steps.js";
import { COPYCAT, check, type NamedCheck, openAndSnapshot, SHOP, type ShellUnderTest, serveAndOpen } from "./suite.js";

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

export const SCROLL_CHECKS: readonly NamedCheck[] = [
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
