/** The cases that only `scrollPage()` has. */

import type { BrowserPartition } from "../adapter.js";
import {
  CHECK_OUT,
  checkDone,
  frameOf,
  inEachProfile,
  type PageAction,
  SCROLLING,
  shopPage,
  targetIn,
  WINDOWS,
} from "./action-steps.js";
import type { FakePage } from "./fake-shell.js";
import { actsNotOnceAborted, stopsActing } from "./refusal-cases.js";
import {
  COPYCAT,
  check,
  frameAround,
  MALL,
  type NamedCheck,
  openAndSnapshot,
  PARTNER,
  SHOP,
  type ShellUnderTest,
  serveAndOpen,
} from "./suite.js";

/** Where a scroll by one window must lead, counted in windows from the top. */
type ScrollStep = readonly [direction: "up" | "down", position: number];

async function scrollsByWindow(
  underTest: ShellUnderTest,
  steps: readonly ScrollStep[],
  { partition, site }: { readonly partition: BrowserPartition; readonly site: string } = {
    partition: "auth",
    site: SHOP,
  },
): Promise<void> {
  await serveAndOpen(underTest, shopPage({}, site), partition);
  let before = 0;
  for (const [direction, expected] of steps) {
    const answer = await underTest.shell.scrollPage({ partition, site, direction });
    check(answer.isDone, `scrollPage() refused: ${answer.isDone ? "" : answer.reason}`);
    const position = Math.round(await underTest.scrollPosition(partition));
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

/** One scroll down by a window, in the shape of the other actions. */
const SCROLLING_DOWN: PageAction = {
  ...SCROLLING,
  act: ({ shell }, { partition, site, signal }) =>
    shell.scrollPage({ partition, site, direction: "down", ...(signal === undefined ? {} : { signal }) }),
};

/** The second scroll finds the element in view already. */
async function saysWhetherItMoved(underTest: ShellUnderTest): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, shopPage(), "auth"), "auth", CHECK_OUT);
  for (const hasMoved of [true, false]) {
    const answer = await underTest.shell.scrollPage(target);
    check(answer.isDone, `scrollPage() refused: ${answer.isDone ? "" : answer.reason}`);
    const place = hasMoved ? "far below" : "in view already";
    check(answer.hasMoved === hasMoved, `scrollPage() answered hasMoved ${answer.hasMoved} for an element ${place}`);
  }
}

/** The page is no longer than the window, so only the answer can tell that the element was found. */
async function findsElementInFrame(underTest: ShellUnderTest, partition: BrowserPartition): Promise<void> {
  const page: FakePage = { url: `${MALL}/offers`, frames: [frameAround(PARTNER, frameOf(SHOP))] };
  const target = targetIn(await openAndSnapshot(underTest, page, partition), partition, CHECK_OUT);
  const answer = await underTest.shell.scrollPage(target);
  check(answer.isDone, `scrollPage() refused an element in a frame: ${answer.isDone ? "" : answer.reason}`);
}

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
  [
    "scrollPage() goes down by one window on an http page in the public profile",
    (underTest) => scrollsByWindow(underTest, DOWN_TO_THE_END, { partition: "public", site: "http://plain.example" }),
  ],
  ...inEachProfile("scrollPage() doesn't scroll by a window once its signal has aborted", (underTest, partition) =>
    actsNotOnceAborted(underTest, SCROLLING_DOWN, partition),
  ),
  ...inEachProfile("scrollPage() stops a scroll by a window when its signal aborts", (underTest, partition) =>
    stopsActing(underTest, SCROLLING_DOWN, partition),
  ),
  ["scrollPage() says whether it moved to an element", saysWhetherItMoved],
  ...inEachProfile("scrollPage() goes to an element in a frame inside another", findsElementInFrame),
  ["scrollPage() scrolls no page of another site", scrollsOnlyExpectedSite],
  ["scrollPage() goes to a disabled element too", (underTest) => scrollsToUnusableElement(underTest, "disabled")],
  ["scrollPage() goes to a covered element too", (underTest) => scrollsToUnusableElement(underTest, "covered")],
];
