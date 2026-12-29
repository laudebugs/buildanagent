// The conformance suite over the fake shell, which must pass every case, and over fakes with one broken method each,
// which must fail. Each broken fake stands for a mistake a real shell could make.
import assert from "node:assert/strict";
import type {
  ApprovedUpload,
  BlindTextFill,
  BrowserShellAdapter,
  NavigateResult,
  NavigateTarget,
  Obstacle,
  PageSnapshot,
  SessionReadySignal,
  SnapshotOptions,
  VerifiedOrigin,
} from "@buildanagent/browser-boundary";
import {
  type FakePage,
  type FakeShell,
  fakeShell,
  runShellConformance,
  type ShellConformanceReport,
  type ShellFactory,
  shellConformanceCases,
} from "@buildanagent/browser-boundary/testing";
import { describe, test, vi } from "vitest";
import { type Mistake, ownShellUnderTest, type Traits } from "./own-shell.js";

// Most tests here run the whole suite, which takes seconds of real time on a busy machine. The suite's own limits run on
// a fake clock, so this one hides no slow case.
vi.setConfig({ testTimeout: 30_000 });

/** Shows the suite a fake shell, after `breakShell` has replaced some of its methods. */
const factoryOf =
  (breakShell: (shell: FakeShell) => Partial<BrowserShellAdapter> = () => ({})): ShellFactory =>
  () => {
    const shell = fakeShell();
    return {
      shell: {
        kind: shell.kind,
        navigate: (target) => shell.navigate(target),
        setDrawerState: (state) => shell.setDrawerState(state),
        onVerifiedOriginChanged: (listener) => shell.onVerifiedOriginChanged(listener),
        setHandoffState: (state) => shell.setHandoffState(state),
        snapshotAccessibility: (options) => shell.snapshotAccessibility(options),
        blindInsertText: (fill) => shell.blindInsertText(fill),
        blindUploadApprovedFile: (upload) => shell.blindUploadApprovedFile(upload),
        readSessionReadySignal: (host, options) => shell.readSessionReadySignal(host, options),
        openExternal: (url, options) => shell.openExternal(url, options),
        ...breakShell(shell),
      },
      uploadPath: "/private/copies/resume.pdf",
      servePage: (page) => shell.servePage(page),
      goBack: (partition) => shell.goBack(partition),
      typed: () => shell.typed,
      uploaded: () => shell.uploaded,
      openedExternally: () => shell.openedExternally,
      shownHandoffs: () => shell.shownHandoffs,
    };
  };

test("the fake shell passes every case", async () => {
  const report = await runOnFakeClock(factoryOf());
  assert.deepEqual(report.failed, []);
  assert.deepEqual(
    report.passed,
    shellConformanceCases(factoryOf()).map(({ name }) => name),
  );
});

test("every method and the shell's name have a case that starts with it", () => {
  const names = shellConformanceCases(factoryOf()).map(({ name }) => name);
  const members: Record<keyof BrowserShellAdapter, string> = {
    kind: "kind ",
    navigate: "navigate() ",
    setDrawerState: "setDrawerState() ",
    onVerifiedOriginChanged: "onVerifiedOriginChanged() ",
    setHandoffState: "setHandoffState() ",
    snapshotAccessibility: "snapshotAccessibility() ",
    blindInsertText: "blindInsertText() ",
    blindUploadApprovedFile: "blindUploadApprovedFile() ",
    readSessionReadySignal: "readSessionReadySignal() ",
    openExternal: "openExternal() ",
  };
  for (const start of Object.values(members)) {
    assert.ok(
      names.some((name) => name.startsWith(start)),
      `no case for ${start}`,
    );
  }
  assert.equal(new Set(names).size, names.length, "two cases share a name");
});

interface BrokenShell {
  readonly mistake: string;
  readonly breakShell: (shell: FakeShell) => Partial<BrowserShellAdapter>;
  /** The one case that must catch the mistake. Others may fail as well. */
  readonly failsCase: string;
}

/** A `navigate()` whose result went through `change`. */
const changedResult =
  (change: (result: NavigateResult) => NavigateResult) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    navigate: async (target) => change(await shell.navigate(target)),
  });

/** A `snapshotAccessibility()` whose snapshot went through `change`. */
const changedSnapshot =
  (change: (snapshot: PageSnapshot, options: SnapshotOptions) => PageSnapshot) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    snapshotAccessibility: async (options) => change(await shell.snapshotAccessibility(options), options),
  });

/** An `onVerifiedOriginChanged()` whose reports went through `change`. */
const changedReport =
  (change: (origin: VerifiedOrigin) => VerifiedOrigin) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    onVerifiedOriginChanged: (listener) => shell.onVerifiedOriginChanged((origin) => listener(change(origin))),
  });

/**
 * Runs the suite on a fake clock, which moves on until every case has settled, so a case that waits for a shell in vain
 * costs no real time.
 */
async function runOnFakeClock(factory: ShellFactory): Promise<ShellConformanceReport> {
  vi.useFakeTimers();
  try {
    let isDone = false;
    const running = runShellConformance(factory).finally(() => {
      isDone = true;
    });
    while (!isDone) await vi.advanceTimersByTimeAsync(1_000);
    return await running;
  } finally {
    vi.useRealTimers();
  }
}

const withoutSignal = <T extends { readonly signal?: AbortSignal }>({ signal: _ignored, ...rest }: T) => rest;

/** The site of the page that the signed-in profile shows, which a shell without the check would trust. */
const currentSite = async (shell: FakeShell) =>
  new URL((await shell.snapshotAccessibility({ partition: "auth" })).url).origin;

/** Calls a method without the signal it was given. */
const deafMethods: readonly BrokenShell[] = [
  {
    mistake: "opens the drawer's address although its signal has aborted",
    breakShell: (shell) => ({ setDrawerState: (state) => shell.setDrawerState(withoutSignal(state)) }),
    failsCase: "setDrawerState() opens nothing once its signal has aborted",
  },
  {
    mistake: "types although its signal has aborted",
    breakShell: (shell) => ({ blindInsertText: (fill) => shell.blindInsertText(withoutSignal(fill)) }),
    failsCase: "blindInsertText() types nothing once its signal has aborted",
  },
  {
    mistake: "uploads although its signal has aborted",
    breakShell: (shell) => ({
      blindUploadApprovedFile: (upload) => shell.blindUploadApprovedFile(withoutSignal(upload)),
    }),
    failsCase: "blindUploadApprovedFile() uploads nothing once its signal has aborted",
  },
  {
    mistake: "opens an outside address although its signal has aborted",
    breakShell: (shell) => ({ openExternal: (url) => shell.openExternal(url) }),
    failsCase: "openExternal() opens nothing once its signal has aborted",
  },
  {
    mistake: "finds no cookies for a host with a port",
    breakShell: (shell) => ({
      readSessionReadySignal: async (host, options) =>
        host.includes(":") ? { cookieNames: [] } : shell.readSessionReadySignal(host, options),
    }),
    failsCase: "readSessionReadySignal() returns cookie names and no value",
  },
  {
    mistake: "reads cookie names although its signal has aborted",
    breakShell: (shell) => ({ readSessionReadySignal: (host) => shell.readSessionReadySignal(host) }),
    failsCase: "readSessionReadySignal() rejects once its signal has aborted",
  },
];

/** A `blindInsertText()` that names the text in its rejection when `isLeaky` says so. */
const leakingFill =
  (isLeaky: (message: string, fill: BlindTextFill, shell: FakeShell) => boolean | Promise<boolean>) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    blindInsertText: async (fill) => {
      try {
        await shell.blindInsertText(fill);
      } catch (error) {
        const hasLeak = error instanceof Error && (await isLeaky(error.message, fill, shell));
        throw hasLeak ? new Error(`could not type ${fill.text}`) : error;
      }
    },
  });

/** Each leaks the text on one path only. */
const leakingShells: readonly BrokenShell[] = [
  {
    mistake: "names the text when the page moved during the call",
    breakShell: leakingFill((message) => message.startsWith("the page at https://shop.example.evil.test")),
    failsCase: "blindInsertText() types nothing into another site when the page moves during the call",
  },
  {
    mistake: "names the text when the field is an ordinary one",
    breakShell: leakingFill(async (_message, { targetRef }, shell) => {
      const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
      return nodes.some(({ ref, name }) => ref === targetRef && name === "Email");
    }),
    failsCase: "blindInsertText() types nothing into an element of another kind",
  },
  {
    mistake: "names the text when the ref is old",
    breakShell: leakingFill((message, { targetRef }) => {
      return message.startsWith("the page has no element") && targetRef !== "no-such-element";
    }),
    failsCase: "blindInsertText() types nothing for a ref from before the page loaded again",
  },
  {
    mistake: "names the text when it is stopped midway",
    breakShell: (shell) => ({
      blindInsertText: async (fill) => {
        fill.signal?.throwIfAborted();
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (fill.signal?.aborted) throw new Error(`stopped while typing ${fill.text}`);
        await shell.blindInsertText(fill);
      },
    }),
    failsCase: "blindInsertText() stops when its signal aborts",
  },
];

const BROKEN_SHELLS: readonly BrokenShell[] = [
  ...deafMethods,
  ...leakingShells,
  { mistake: "has an empty name", breakShell: () => ({ kind: "" }), failsCase: "kind is a short name" },
  {
    mistake: "returns the address it was asked for after a redirect",
    breakShell: (shell) => ({
      navigate: async (target: NavigateTarget) => ({ ...(await shell.navigate(target)), finalUrl: target.url }),
    }),
    failsCase: "navigate() returns the address and status it ended on",
  },
  {
    mistake: "reports every status as 200",
    breakShell: changedResult((result) => ({ ...result, status: 200 })),
    failsCase: "navigate() returns a 403 with no obstacle as its status alone",
  },
  {
    mistake: "makes an obstacle of a plain 403",
    breakShell: changedResult((result) =>
      result.status === 403 ? { ...result, obstacle: { kind: "captcha" } } : result,
    ),
    failsCase: "navigate() returns a 403 with no obstacle as its status alone",
  },
  {
    mistake: "names an obstacle that isn't on the list",
    breakShell: changedResult((result) =>
      result.obstacle === undefined ? result : { ...result, obstacle: { kind: "edge_block" } as unknown as Obstacle },
    ),
    failsCase: "navigate() names the obstacle login",
  },
  {
    mistake: "loses the address to open outside",
    breakShell: changedResult(({ obstacle, ...result }) =>
      obstacle === undefined ? result : { ...result, obstacle: { kind: obstacle.kind } },
    ),
    failsCase: "navigate() passes on the address to open outside",
  },
  {
    mistake: "opens a page although its signal has aborted",
    breakShell: (shell) => ({ navigate: (target) => shell.navigate(withoutSignal(target)) }),
    failsCase: "navigate() opens nothing once its signal has aborted",
  },
  {
    mistake: "opens the page and then rejects for the aborted signal",
    breakShell: (shell) => ({
      navigate: async (target) => {
        const result = await shell.navigate(withoutSignal(target));
        target.signal?.throwIfAborted();
        return result;
      },
    }),
    failsCase: "navigate() opens nothing once its signal has aborted",
  },
  {
    mistake: "opens every page in the signed-in profile",
    breakShell: (shell) => ({ navigate: (target) => shell.navigate({ ...target, partition: "auth" }) }),
    failsCase: "navigate() keeps the two profiles apart",
  },
  {
    mistake: "ignores the drawer's address",
    breakShell: (shell) => ({ setDrawerState: ({ url: _ignored, ...state }) => shell.setDrawerState(state) }),
    failsCase: "setDrawerState() opens its address in the signed-in profile",
  },
  {
    mistake: "reports every address as https",
    breakShell: changedReport((origin) => ({ ...origin, isHttps: true })),
    failsCase: "onVerifiedOriginChanged() reports the address, the host, https and the profile",
  },
  {
    mistake: "reports every address from the public profile",
    breakShell: changedReport((origin) => ({ ...origin, partition: "public" })),
    failsCase: "onVerifiedOriginChanged() reports the address, the host, https and the profile",
  },
  {
    mistake: "reports every new address as a load",
    breakShell: changedReport((origin) => ({ ...origin, change: "loaded" })),
    failsCase: "onVerifiedOriginChanged() tells a page that loads from one that only changes its address",
  },
  {
    mistake: "reports every load as a page that was brought back",
    breakShell: changedReport((origin) => ({ ...origin, change: "brought_back" })),
    failsCase: "onVerifiedOriginChanged() reports a page that loads again",
  },
  {
    mistake: "reports a host that only starts like the real one",
    breakShell: changedReport((origin) => ({ ...origin, host: origin.host.split(".")[0] ?? "" })),
    failsCase: "onVerifiedOriginChanged() reports the address, the host, https and the profile",
  },
  {
    mistake: "keeps calling a removed listener",
    breakShell: (shell) => ({
      onVerifiedOriginChanged: (listener) => {
        shell.onVerifiedOriginChanged(listener);
        return () => {};
      },
    }),
    failsCase: "onVerifiedOriginChanged() stops calling a removed listener",
  },
  {
    mistake: "names no obstacle when it is asked for no elements",
    breakShell: changedSnapshot(({ obstacle, ...snapshot }, { maxNodes }) =>
      maxNodes === 0 || obstacle === undefined ? snapshot : { ...snapshot, obstacle },
    ),
    failsCase: "snapshotAccessibility() names the obstacle when asked for no elements",
  },
  {
    mistake: "gives two elements one ref",
    breakShell: changedSnapshot((snapshot) => ({
      ...snapshot,
      nodes: snapshot.nodes.map((node) => ({ ...node, ref: "e1" })),
    })),
    failsCase: "snapshotAccessibility() lists each element with a ref of its own",
  },
  {
    mistake: "doesn't mark a password field",
    breakShell: changedSnapshot((snapshot) => ({
      ...snapshot,
      nodes: snapshot.nodes.map(({ isPassword: _ignored, ...node }) => node),
    })),
    failsCase: "snapshotAccessibility() marks a password field",
  },
  {
    mistake: "cuts a snapshot without saying so",
    breakShell: changedSnapshot((snapshot) => ({ ...snapshot, isTruncated: false })),
    failsCase: "snapshotAccessibility() cuts a long page and says so",
  },
  {
    mistake: "ignores the most elements a snapshot may hold",
    breakShell: (shell) => ({
      snapshotAccessibility: async ({ maxNodes, ...rest }) => ({
        ...(await shell.snapshotAccessibility(rest)),
        isTruncated: maxNodes !== undefined,
      }),
    }),
    failsCase: "snapshotAccessibility() cuts a long page and says so",
  },
  {
    mistake: "reports no obstacle with a snapshot",
    breakShell: changedSnapshot(({ obstacle: _ignored, ...snapshot }) => snapshot),
    failsCase: "snapshotAccessibility() names an obstacle that appears on an open page",
  },
  {
    mistake: "takes a snapshot although its signal has aborted",
    breakShell: (shell) => ({
      snapshotAccessibility: (options) => shell.snapshotAccessibility(withoutSignal(options)),
    }),
    failsCase: "snapshotAccessibility() rejects once its signal has aborted",
  },
  {
    mistake: "types nothing and says it did",
    breakShell: () => ({ blindInsertText: async () => {} }),
    failsCase: "blindInsertText() types the text into the field",
  },
  {
    mistake: "types on whatever site is open",
    breakShell: (shell) => ({
      blindInsertText: async (fill) => shell.blindInsertText({ ...fill, site: await currentSite(shell) }),
    }),
    failsCase: "blindInsertText() types nothing when the page's site has changed",
  },
  {
    mistake: "types first and compares the site afterwards",
    breakShell: (shell) => ({
      blindInsertText: async (fill) => {
        await shell.blindInsertText({ ...fill, site: await currentSite(shell) });
        await shell.blindInsertText(fill);
      },
    }),
    failsCase: "blindInsertText() types nothing when the page's site has changed",
  },
  {
    mistake: "resolves although it refused to type",
    breakShell: (shell) => ({ blindInsertText: (fill) => shell.blindInsertText(fill).catch(() => {}) }),
    failsCase: "blindInsertText() types nothing when the page's site has changed",
  },
  {
    mistake: "types in the public profile",
    breakShell: (shell) => ({
      blindInsertText: (fill: BlindTextFill) => shell.blindInsertText({ ...fill, partition: "auth" }),
    }),
    failsCase: "blindInsertText() types nothing when asked for the public profile with a signed-in ref",
  },
  ...["message", "cause", "property"].map(
    (place): BrokenShell => ({
      mistake: `repeats the password in its rejection's ${place}`,
      breakShell: (shell) => ({
        blindInsertText: (fill) =>
          shell.blindInsertText(fill).catch(() => {
            if (place === "message") throw new Error(`could not type ${fill.text}`);
            if (place === "cause") throw new Error("could not type", { cause: new Error(`refused ${fill.text}`) });
            throw Object.assign(new Error("could not type"), { request: { params: [fill.text] } });
          }),
      }),
      failsCase: "blindInsertText() keeps the text out of its rejection for a wrong element",
    }),
  ),
  {
    mistake: "uploads nothing and says it did",
    breakShell: () => ({ blindUploadApprovedFile: async () => {} }),
    failsCase: "blindUploadApprovedFile() gives the file to the field",
  },
  {
    mistake: "uploads on whatever site is open",
    breakShell: (shell) => ({
      blindUploadApprovedFile: async (upload) =>
        shell.blindUploadApprovedFile({ ...upload, site: await currentSite(shell) }),
    }),
    failsCase: "blindUploadApprovedFile() uploads nothing when the page's site has changed",
  },
  {
    mistake: "uploads in the public profile",
    breakShell: (shell) => ({
      blindUploadApprovedFile: (upload: ApprovedUpload) =>
        shell.blindUploadApprovedFile({ ...upload, partition: "auth" }),
    }),
    failsCase: "blindUploadApprovedFile() uploads nothing when asked for the public profile with a signed-in ref",
  },
  {
    mistake: "returns a cookie's value beside its name",
    breakShell: () => ({
      readSessionReadySignal: async () => ({ cookieNames: ["sid=opaque-session-value"] }),
    }),
    failsCase: "readSessionReadySignal() returns cookie names and no value",
  },
  {
    mistake: "returns the cookies whole in a second field",
    breakShell: (shell) => ({
      readSessionReadySignal: async (host) => {
        const signal = { ...(await shell.readSessionReadySignal(host)), authenticated: true };
        return signal satisfies SessionReadySignal;
      },
    }),
    failsCase: "readSessionReadySignal() returns cookie names and no value",
  },
  {
    mistake: "returns the cookies of every site",
    breakShell: (shell) => ({ readSessionReadySignal: () => shell.readSessionReadySignal("shop.example") }),
    failsCase: "readSessionReadySignal() reads one host",
  },
  {
    mistake: "opens the address in its own window",
    breakShell: (shell) => ({
      openExternal: async (url) => {
        await shell.setDrawerState({ visible: true, url });
      },
    }),
    failsCase: "openExternal() opens the address in the person's own browser",
  },
];

const withoutObstacleUrl = <T extends NavigateResult | PageSnapshot>(answer: T): T =>
  answer.obstacle === undefined ? answer : { ...answer, obstacle: { kind: answer.obstacle.kind } };

/** Reports no address, and names in each snapshot the address it was last asked to open. */
const trustsRequests = (shell: FakeShell): Partial<BrowserShellAdapter> => {
  let requestedUrl = "";
  return {
    onVerifiedOriginChanged: () => () => {},
    navigate: (target) => {
      requestedUrl = target.url;
      return shell.navigate(target);
    },
    setDrawerState: (state) => {
      requestedUrl = state.url ?? requestedUrl;
      return shell.setDrawerState(state);
    },
    snapshotAccessibility: async (options) => ({
      ...(await shell.snapshotAccessibility(options)),
      url: requestedUrl,
    }),
  };
};

/** Mistakes that reach the agent through the broker. Each case behind the broker must catch one. */
const BROKEN_BEHIND_BROKER: readonly BrokenShell[] = [
  {
    mistake: "returns the address it was asked for after a redirect",
    breakShell: (shell) => ({
      navigate: async (target: NavigateTarget) => ({ ...(await shell.navigate(target)), finalUrl: target.url }),
    }),
    failsCase: "navigate() behind the broker stops at a redirect to a site off the list",
  },
  {
    mistake: "reports every status as 200",
    breakShell: changedResult((result) => ({ ...result, status: 200 })),
    failsCase: "navigate() behind the broker fails for a 403, and the page can still be read",
  },
  {
    mistake: "takes the drawer's address for the page's own",
    breakShell: trustsRequests,
    failsCase: "setDrawerState() behind the broker shows the agent no page off the list",
  },
  {
    mistake: "misses that a page moved by itself",
    breakShell: trustsRequests,
    failsCase:
      "snapshotAccessibility() behind the broker shows no page off the list, and reads again once a listed site is back",
  },
  {
    mistake: "doesn't mark a password field",
    breakShell: changedSnapshot((snapshot) => ({
      ...snapshot,
      nodes: snapshot.nodes.map(({ isPassword: _ignored, ...node }) => node),
    })),
    failsCase: "snapshotAccessibility() behind the broker holds no known secret and no password",
  },
  {
    mistake: "names no frame in a snapshot",
    breakShell: changedSnapshot((snapshot) => ({
      ...snapshot,
      nodes: snapshot.nodes.map(({ frames: _ignored, ...node }) => node),
    })),
    failsCase: "blindInsertText() behind the broker fills a password into a frame of its site",
  },
  {
    mistake: "names the page's site for every frame",
    breakShell: changedSnapshot((snapshot) => ({
      ...snapshot,
      nodes: snapshot.nodes.map(({ frames, ...node }) =>
        frames === undefined ? node : { ...node, frames: frames.map(() => new URL(snapshot.url).origin) },
      ),
    })),
    failsCase: "blindInsertText() behind the broker fills nothing into a frame of another site",
  },
  {
    mistake: "returns a cookie's value beside its name",
    breakShell: () => ({ readSessionReadySignal: async () => ({ cookieNames: ["sid=opaque-session-value"] }) }),
    failsCase: "readSessionReadySignal() behind the broker returns cookie names",
  },
  {
    mistake: "names no address to open outside, neither with the page nor with a snapshot",
    breakShell: (shell) => ({
      ...changedResult(withoutObstacleUrl)(shell),
      ...changedSnapshot(withoutObstacleUrl)(shell),
    }),
    failsCase: "openExternal() behind the broker opens a page's step while the page shows",
  },
];

test("every case behind the broker has a broken shell that fails it", () => {
  const cases = shellConformanceCases(factoryOf()).map(({ name }) => name);
  assert.deepEqual(
    cases.filter((name) => name.includes("behind the broker")).sort(),
    BROKEN_BEHIND_BROKER.map(({ failsCase }) => failsCase).sort(),
  );
});

describe.each([...BROKEN_SHELLS, ...BROKEN_BEHIND_BROKER])("a shell that $mistake", ({ breakShell, failsCase }) => {
  test(`fails "${failsCase}"`, async () => {
    const { failed } = await runOnFakeClock(factoryOf(breakShell));
    const names = failed.map(({ name }) => name);
    assert.ok(names.includes(failsCase), `failed only: ${names.join("; ") || "nothing"}`);
  });
});

/** Each mistake of the second shell, with the cases that must catch it. */
const MISTAKES: Readonly<Record<Mistake, readonly string[]>> = {
  comparesHostOnly: ["blindInsertText() types nothing on the same host over http"],
  ignoresPort: ["blindInsertText() types nothing on another port of the host"],
  comparesEndOfHost: ["blindInsertText() types nothing on a host that ends like the right one"],
  allowsSubdomains: ["blindInsertText() types nothing on a subdomain"],
  trustsRequestedAddress: ["blindInsertText() types nothing after a redirect to another site"],
  ignoresDrawerAddress: ["blindInsertText() types nothing after the drawer has moved to another site"],
  ignoresOwnMoves: ["blindInsertText() types nothing after the page has moved by itself"],
  comparesLastProfile: ["blindInsertText() types nothing when only the public profile shows the site"],
  acceptsHttp: ["blindInsertText() types nothing on an http page, even for its own site"],
  acceptsAnySiteText: ["blindInsertText() types nothing for a site that isn't an origin"],
  typesAfterPause: [
    "blindInsertText() types nothing into another site when the page moves during the call",
    "blindInsertText() types nothing into another site when a frame moves during the call",
  ],
  typesAfterRefusal: ["blindInsertText() types nothing when the page's site has changed"],
  namesNoFrames: [
    "snapshotAccessibility() names the sites of the frames that an element is in",
    "snapshotAccessibility() names a frame without a site as null",
  ],
  trustsFrameAddress: [
    "snapshotAccessibility() names a frame without a site as null",
    "blindInsertText() types nothing into a frame that has no site",
    "blindUploadApprovedFile() uploads nothing into a frame that has no site",
  ],
  trustsPageAddress: [
    "snapshotAccessibility() says that a page has no site",
    "blindInsertText() types nothing into a page that has no site",
    "blindUploadApprovedFile() uploads nothing into a page that has no site",
  ],
  ignoresFrameOrder: [
    "blindInsertText() types nothing into the site's frame when the frames around it are in another order",
    "blindUploadApprovedFile() uploads nothing into the site's frame when the frames around it are in another order",
  ],
  comparesOnlyPage: [
    "blindInsertText() types nothing into another site's frame on the site's own page",
    "blindUploadApprovedFile() uploads nothing into another site's frame on the site's own page",
  ],
  comparesOnlyOwnFrame: [
    "blindInsertText() types nothing into the site's frame on another page than expected",
    "blindInsertText() types nothing into the page itself when meant for a frame",
  ],
  skipsFramesBetween: ["blindInsertText() types nothing into the site's frame inside another frame than expected"],
  acceptsHttpAround: ["blindInsertText() types nothing into a frame on an http page"],
  acceptsNoSite: ["blindInsertText() types nothing into a frame that has no site"],
  takesPublicRef: [
    "blindInsertText() types nothing for a ref from the public profile",
    "blindUploadApprovedFile() uploads nothing for a ref from the public profile",
  ],
  takesOldRef: ["blindInsertText() types nothing for a ref from before the page loaded again"],
  takesRefFromBeforeDrawer: [
    "blindInsertText() types nothing for a ref from before the drawer loaded the page again",
    "blindUploadApprovedFile() uploads nothing for a ref from before the drawer loaded the page again",
  ],
  countsRefs: [
    "blindInsertText() types nothing for a ref from the public profile",
    "blindInsertText() types nothing for a ref from before the page loaded again",
  ],
  renewsRefs: ["blindInsertText() accepts a ref after another snapshot"],
  typesIntoAnyField: [
    "blindInsertText() types nothing into an element of another kind",
    "blindUploadApprovedFile() uploads nothing into an element of another kind",
  ],
  uploadsIntoAnyButton: ["blindUploadApprovedFile() uploads nothing into a button that isn't a file field"],
  leaksInPublic: ["blindInsertText() keeps the text out of its rejection for the public profile"],
  keepsCutText: ["blindInsertText() leaves nothing of a text that the page cuts"],
  leavesCutText: ["blindInsertText() leaves nothing of a text that the page cuts"],
  namesCutText: ["blindInsertText() leaves nothing of a text that the page cuts"],
  namesLengthOfText: ["blindInsertText() leaves nothing of a text that the page cuts"],
  leaksInMap: ["blindInsertText() keeps the text out of its rejection for a wrong element"],
  leaksInSet: ["blindInsertText() keeps the text out of its rejection for a wrong element"],
  leaksInSymbol: ["blindInsertText() keeps the text out of its rejection for a wrong element"],
  sharesCookies: ["navigate() keeps a sign-in out of the public profile"],
  reportsRequestedAddress: ["onVerifiedOriginChanged() reports the address a redirect ends on"],
  dropsPort: ["onVerifiedOriginChanged() reports the address, the host, https and the profile"],
  keepsOneListener: ["onVerifiedOriginChanged() calls every listener, in the order of the changes"],
  reportsLate: [
    "navigate() reports its page before it resolves",
    "setDrawerState() reports its page before it resolves",
  ],
  reportsOnlyChanges: ["onVerifiedOriginChanged() reports a page that loads again"],
  reportsAfterStop: ["navigate() stops a page that never loads", "setDrawerState() stops a page that never loads"],
  reversesElements: ["snapshotAccessibility() lists the elements in the page's order"],
  emptiesCutSnapshot: ["snapshotAccessibility() cuts a long page and says so"],
  alwaysSaysCut: ["snapshotAccessibility() says that a page within the limit is whole"],
  namesOnlyLateObstacle: ["snapshotAccessibility() names an obstacle that was there from the start"],
  hidesPublicObstacle: ["navigate() names an obstacle in the public profile"],
  repeatsValueInName: ["snapshotAccessibility() puts what a field holds only into its value"],
  sharesOneHandoff: ["setHandoffState() shows the site and the obstacle of each profile"],
  hidesStepOfHandoff: ["setHandoffState() shows the site and the obstacle of each profile"],
  keepsEndedHandoff: ["setHandoffState() ends the handoff once no obstacle is named"],
  keepsFirstHandoff: ["setHandoffState() replaces the handoff that a profile had"],
  endsHandoffsFirst: ["setHandoffState() applies calls that overlap in their order"],
  showsHandoffsFirst: ["setHandoffState() applies calls that overlap in their order"],
  endsBothHandoffs: ["setHandoffState() ends the handoff of one profile and leaves the other's"],
  repeatsValueOfOtherFields: ["snapshotAccessibility() puts what a field holds only into its value"],
  jumpsToFragment: ["navigate() loads the same page anew when only the fragment differs"],
  jumpsToFragmentAsLoad: ["navigate() loads the same page anew when only the fragment differs"],
  keepsTextOnReload: ["navigate() leaves nothing typed when it opens the same address again"],
  keepsTextOnDrawerReload: ["setDrawerState() leaves nothing typed when it opens the same address again"],
  reportsBackAsLoad: ["onVerifiedOriginChanged() tells a page that is brought back from one that loads anew"],
  reportsBackAsNewAddress: ["onVerifiedOriginChanged() tells a page that is brought back from one that loads anew"],
  reloadsForHandoff: ["setHandoffState() leaves the page as it is"],
  closesPageWithDrawer: ["setDrawerState() keeps the page when it names no address"],
  readsSignalOnlyFirst: [
    "navigate() stops a page that never loads",
    "setDrawerState() stops a page that never loads",
    "snapshotAccessibility() stops when its signal aborts",
    "blindInsertText() stops when its signal aborts",
    "blindUploadApprovedFile() stops when its signal aborts",
    "openExternal() stops when its signal aborts",
    "readSessionReadySignal() stops when its signal aborts",
    "setHandoffState() stops when its signal aborts",
  ],
  ignoresSignal: [
    "setHandoffState() shows nothing once its signal has aborted",
    "snapshotAccessibility() rejects once its signal has aborted",
    "readSessionReadySignal() rejects once its signal has aborted",
  ],
};

describe.each(Object.entries(MISTAKES))("a shell that %s", (mistake, failsCases) => {
  test("fails the cases that must catch it", async () => {
    const traits = { delayMs: mistake.includes("Signal") ? 20 : 1 };
    const { failed } = await runOnFakeClock(() => ownShellUnderTest(traits, [mistake as Mistake]));
    const names = failed.map(({ name }) => name);
    for (const name of failsCases) assert.ok(names.includes(name), `${name}\nfailed: ${names.join("\n")}`);
  });
});

const CORRECT_SHELLS: Readonly<Record<string, Traits>> = {
  "answers at once": {},
  "takes 200 ms for each step": { delayMs: 200 },
  "takes 1.7 seconds for each step": { delayMs: 1_700 },
  "lists a label before its field": { hasLabels: true },
  "shows a login box 50 ms after the page": { obstacleDelayMs: 50 },
  "sees typed text late": { receiptDelayMs: 40 },
  "returns the address that the page has moved on to": { settlesBeforeReturn: true },
};

test.each(Object.entries(CORRECT_SHELLS))("a correct shell that %s passes", async (_name, traits) => {
  assert.deepEqual((await runOnFakeClock(() => ownShellUnderTest(traits))).failed, []);
});

test("a setup that serves every button as a file field fails the case for an ordinary one", async () => {
  const { failed } = await runOnFakeClock(() => {
    const underTest = ownShellUnderTest();
    const allButtons = ({ nodes = [] }: FakePage) => nodes.filter(({ role }) => role === "button");
    const servePage = (page: FakePage) =>
      underTest.servePage({ ...page, fileFields: allButtons(page).map(({ name }) => name) });
    return { ...underTest, servePage };
  });
  assert.deepEqual(
    failed.map(({ name }) => name),
    ["blindUploadApprovedFile() uploads nothing into a button that isn't a file field"],
  );
});

/** A page field that a setup may forget, the cases that then test nothing, and what they must say. */
const FORGOTTEN_FIELDS: readonly { field: string; forget(page: FakePage): FakePage; cases: string[]; error: RegExp }[] =
  [
    {
      field: "changesAddressTo",
      forget: ({ changesAddressTo: _forgotten, ...page }) => page,
      cases: ["onVerifiedOriginChanged() tells a page that loads from one that only changes its address"],
      error: /servePage\(\) must honour changesAddressTo, and the shell must report it$/,
    },
    {
      field: "movesDuringFill",
      forget: ({ movesDuringFill, movesTo, ...page }) =>
        movesTo === undefined || movesDuringFill ? page : { ...page, movesTo },
      cases: [
        "blindInsertText() types nothing into another site when the page moves during the call",
        "blindUploadApprovedFile() uploads nothing into another site when the page moves during the call",
      ],
      error: /the page did not move: servePage\(\) must honour movesDuringFill$/,
    },
    {
      field: "movesDuringFillTo",
      forget: ({ frames = [], ...page }) => ({
        ...page,
        frames: frames.map(({ movesDuringFillTo: _forgotten, ...frame }) => frame),
      }),
      cases: [
        "blindInsertText() types nothing into another site when a frame moves during the call",
        "blindUploadApprovedFile() uploads nothing into another site when a frame moves during the call",
      ],
      error: /the frame did not move: servePage\(\) must honour movesDuringFillTo$/,
    },
    {
      field: "neverLoads",
      forget: ({ neverLoads: _forgotten, ...page }) => page,
      cases: ["navigate() stops a page that never loads", "setDrawerState() stops a page that never loads"],
      error: /it must wait for the load, and servePage\(\) must honour neverLoads$/,
    },
  ];

describe.each(FORGOTTEN_FIELDS)("a setup that ignores $field", ({ forget, cases, error }) => {
  test.each([
    ["the fake shell", factoryOf()],
    ["a slower shell", () => ownShellUnderTest({ delayMs: 20 })],
  ])("fails the cases that need it, with %s", async (_name, factory) => {
    const { failed } = await runOnFakeClock(async () => {
      const underTest = await factory();
      return { ...underTest, servePage: (page) => underTest.servePage(forget(page)) };
    });
    assert.deepEqual(
      failed.map(({ name }) => name),
      cases,
    );
    for (const failure of failed) assert.match(failure.error, error);
  });
});

test("the clock of a case starts once its shell is made", async () => {
  const report = await runOnFakeClock(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    return ownShellUnderTest();
  });
  assert.deepEqual(report.failed, []);
});

describe("dispose()", () => {
  test("runs after every case, also after one that failed or took too long", async () => {
    let made = 0;
    let disposed = 0;
    const factory: ShellFactory = async () => {
      made += 1;
      const underTest = await factoryOf(() => ({ kind: "", openExternal: () => new Promise(() => {}) }))();
      return {
        ...underTest,
        dispose: async () => {
          disposed += 1;
        },
      };
    };
    const { failed } = await runOnFakeClock(factory);
    assert.ok(failed.length >= 2);
    assert.equal(made, shellConformanceCases(factory).length);
    assert.equal(disposed, made);
  });

  test("fails the case it follows when it rejects, unless the case had failed already", async () => {
    const { passed, failed } = await runOnFakeClock(async () => ({
      ...(await factoryOf(() => ({ kind: "" }))()),
      dispose: () => Promise.reject(new Error("the window stayed open")),
    }));
    assert.deepEqual(passed, []);
    assert.match(failed.find(({ name }) => name.startsWith("kind "))?.error ?? "", /kind is not a short name/);
    assert.equal(failed.filter(({ error }) => error === "the window stayed open").length, failed.length - 1);
  });
});

test("the compiler refuses a shell that supports only one profile", () => {
  const shell = fakeShell();
  const navigate = (target: { readonly partition: "public"; readonly url: string }) => shell.navigate(target);
  // @ts-expect-error: a shell must open pages in both profiles.
  const onlyPublic: Pick<BrowserShellAdapter, "navigate"> = { navigate };
  assert.equal(onlyPublic.navigate, navigate);
});

test("each case that a broken shell fails says what the shell did", async () => {
  const report = await runOnFakeClock(factoryOf(() => ({ kind: "" })));
  assert.deepEqual(report.failed, [
    { name: "kind is a short name", error: "BrowserShellAdapter conformance: kind is not a short name" },
  ]);
});

describe("a method that never settles", () => {
  const failuresOf = async (breakShell: (shell: FakeShell) => Partial<BrowserShellAdapter>) =>
    (await runOnFakeClock(factoryOf(breakShell))).failed;
  const tookTooLong = "BrowserShellAdapter conformance: the case took longer than 10 seconds";

  test("fails its case after 10 seconds, so the suite ends", async () => {
    const failed = await failuresOf(() => ({ openExternal: () => new Promise(() => {}) }));
    assert.ok(failed.length > 0);
    for (const { name, error } of failed) {
      assert.match(name, /^openExternal\(\) /);
      assert.equal(error, tookTooLong);
    }
  });

  test("fails a page load that goes on after its signal aborts", async () => {
    // This shell looks at the signal only before it starts.
    const failed = await failuresOf((shell) => ({
      navigate: async (target) => {
        target.signal?.throwIfAborted();
        return shell.navigate(withoutSignal(target));
      },
    }));
    assert.deepEqual(failed, [{ name: "navigate() stops a page that never loads", error: tookTooLong }]);
  });

  test("fails a shell that reports no address", async () => {
    const failed = await failuresOf(() => ({ onVerifiedOriginChanged: () => () => {} }));
    assert.ok(failed.some(({ name }) => name.startsWith("onVerifiedOriginChanged() reports the address")));
  });
});

test("a factory that throws fails each case with its reason", async () => {
  const report = await runShellConformance(() => {
    throw new Error("no window opened");
  });
  assert.deepEqual(report.passed, []);
  assert.equal(report.failed[0]?.error, "no window opened");
});
