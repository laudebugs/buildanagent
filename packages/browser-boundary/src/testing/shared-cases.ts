/** The cases that several of the methods for actions share, most of them about what must stop an action. */
import type { ActionRefusal, BrowserPartition, ElementTarget } from "../adapter.js";
import {
  answerOrRejection,
  becomes,
  checkAnswerMatchesPage,
  checkDone,
  checkRefused,
  DELETE,
  frameOf,
  inEachProfile,
  LATE_CHANGES,
  LATE_CHANGES_OF_USE,
  type LateChange,
  NODES,
  type PageAction,
  PROFILES,
  profileSuffix,
  shopPage,
  targetIn,
} from "./action-steps.js";
import { rejectionOf } from "./checks.js";
import type { FakePage } from "./fake-shell.js";
import {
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
  SHOP,
  type ShellUnderTest,
  serveAndOpen,
} from "./suite.js";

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

const refusesLateChange =
  ({ when, changeOf, reason }: LateChange): ActionCheck =>
  async (underTest, action, partition) => {
    const snapshot = await openAndSnapshot(underTest, shopPage(), partition);
    const target = targetIn(snapshot, partition, action.element, { refuseAt: ["payment"] });
    await underTest.changePage(partition, changeOf(action.element.name));
    await checkRefused(underTest, action, target, { reason, where: when });
  };

/**
 * The element gets another name while the call runs. The contract lets a shell work out the name in an earlier step, so
 * it may act on the element under either name, but the answer must match what the page got.
 */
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
  const reached = async () =>
    (await action.reached(underTest, partition)).map((reachedName) => (reachedName === DELETE ? name : reachedName));
  await checkAnswerMatchesPage(answer, underTest, { ...action, reached }, partition);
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

export async function actsNotOnceAborted(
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

export async function stopsActing(
  underTest: ShellUnderTest,
  action: PageAction,
  partition: BrowserPartition,
): Promise<void> {
  const target = targetIn(await openAndSnapshot(underTest, shopPage(), partition), partition, action.element);
  await checkStopsForGood(
    (signal) => action.act(underTest, { ...target, signal }),
    action.method,
    () => action.reached(underTest, partition),
  );
}

/** What must stop an action. `when` completes the name of the case. */
interface RefusalCase {
  readonly when: string;
  readonly check: ActionCheck;
  /** The profiles in which it must. */
  readonly partitions: readonly BrowserPartition[];
}

const inBothProfiles = ([when, check]: readonly [when: string, check: ActionCheck]): RefusalCase => ({
  when,
  check,
  partitions: PROFILES,
});

export const ofLateChange = (change: LateChange): RefusalCase =>
  inBothProfiles([change.when, refusesLateChange(change)]);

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
      ["to a disabled element", refusesUnusable("disabled")],
      ["to a covered element", refusesUnusable("covered")],
    ] as const
  ).map(inBothProfiles),
];

export const refusalChecks = (action: PageAction, refusals: readonly RefusalCase[]): readonly NamedCheck[] =>
  refusals.flatMap(({ when, check, partitions }) =>
    partitions.map((partition): NamedCheck => {
      const name = `${action.method} does nothing ${when}${profileSuffix(partition)}`;
      return [name, (underTest) => check(underTest, action, partition)];
    }),
  );

export const sharedChecks = (action: PageAction): readonly NamedCheck[] => [
  [`${action.method} reaches its element once`, (underTest) => actsOnElement(underTest, action)],
  [
    `${action.method} goes on at an obstacle that doesn't stop it`,
    (underTest) => actsAtOtherObstacle(underTest, action),
  ],
  [
    `${action.method} works on an http page in the public profile`,
    (underTest) => actsOnHttpInPublic(underTest, action),
  ],
  ...refusalChecks(action, REFUSALS),
  ...inEachProfile(`${action.method} stops when its signal aborts`, (underTest, partition) =>
    stopsActing(underTest, action, partition),
  ),
];

/** What clicking and typing share, and scrolling doesn't. */
export const usingChecks = (action: PageAction): readonly NamedCheck[] => [
  [`${action.method} reaches an element in a frame inside another`, (underTest) => actsInFrames(underTest, action)],
  ...refusalChecks(action, REFUSALS_OF_USE),
  ...inEachProfile(
    `${action.method} says what happened to an element that gets another name during the call`,
    (underTest, partition) => survivesRename(underTest, action, partition),
  ),
];
