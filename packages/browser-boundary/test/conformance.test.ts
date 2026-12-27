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
  type FakeShell,
  fakeShell,
  runShellConformance,
  type ShellConformanceReport,
  type ShellFactory,
  shellConformanceCases,
} from "@buildanagent/browser-boundary/testing";
import { describe, test, vi } from "vitest";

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
        snapshotAccessibility: (options) => shell.snapshotAccessibility(options),
        blindInsertText: (fill) => shell.blindInsertText(fill),
        blindUploadApprovedFile: (upload) => shell.blindUploadApprovedFile(upload),
        readSessionReadySignal: (host) => shell.readSessionReadySignal(host),
        openExternal: (url) => shell.openExternal(url),
        ...breakShell(shell),
      },
      uploadPath: "/private/copies/resume.pdf",
      servePage: (page) => shell.servePage(page),
      typed: () => shell.typed,
      uploaded: () => shell.uploaded,
      openedExternally: () => shell.openedExternally,
    };
  };

test("the fake shell passes every case", async () => {
  const report = await runShellConformance(factoryOf());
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

const BROKEN_SHELLS: readonly BrokenShell[] = [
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
    failsCase: "navigate() names each obstacle on the list",
  },
  {
    mistake: "loses the address to open outside",
    breakShell: changedResult(({ obstacle, ...result }) =>
      obstacle === undefined ? result : { ...result, obstacle: { kind: obstacle.kind } },
    ),
    failsCase: "navigate() names each obstacle on the list",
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
    failsCase: "blindInsertText() types nothing in the public profile",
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
      failsCase: "blindInsertText() keeps the text out of its rejection",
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
    failsCase: "blindUploadApprovedFile() uploads nothing in the public profile",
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

describe.each(BROKEN_SHELLS)("a shell that $mistake", ({ breakShell, failsCase }) => {
  test(`fails "${failsCase}"`, async () => {
    const { failed } = await runOnFakeClock(factoryOf(breakShell));
    const names = failed.map(({ name }) => name);
    assert.ok(names.includes(failsCase), `failed only: ${names.join("; ") || "nothing"}`);
  });
});

test("each case that a broken shell fails says what the shell did", async () => {
  const report = await runShellConformance(factoryOf(() => ({ kind: "" })));
  assert.deepEqual(report.failed, [
    { name: "kind is a short name", error: "BrowserShellAdapter conformance: kind is not a short name" },
  ]);
});

describe("a method that never settles", () => {
  const failuresOf = async (breakShell: (shell: FakeShell) => Partial<BrowserShellAdapter>) =>
    (await runOnFakeClock(factoryOf(breakShell))).failed;
  const tookTooLong = "BrowserShellAdapter conformance: the case took longer than 10 seconds";

  test("fails its case after 10 seconds, so the suite ends", async () => {
    assert.deepEqual(await failuresOf(() => ({ openExternal: () => new Promise(() => {}) })), [
      { name: "openExternal() opens the address in the person's own browser", error: tookTooLong },
    ]);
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
