// What the tests of the conformance suite share: a fake shell with some methods replaced, and a clock that costs no time.
import type { BrowserShellAdapter } from "@buildanagent/browser-boundary";
import {
  type FakeShell,
  fakeShell,
  runShellConformance,
  type ShellConformanceReport,
  type ShellFactory,
} from "@buildanagent/browser-boundary/testing";
import { vi } from "vitest";

/** Shows the suite a fake shell, after `breakShell` has replaced some of its methods. */
export const factoryOf =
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
        clickElement: (target) => shell.clickElement(target),
        enterText: (entry) => shell.enterText(entry),
        scrollPage: (scroll) => shell.scrollPage(scroll),
        readSessionReadySignal: (host, options) => shell.readSessionReadySignal(host, options),
        openExternal: (url, options) => shell.openExternal(url, options),
        ...breakShell(shell),
      },
      uploadPath: "/private/copies/resume.pdf",
      servePage: (page) => shell.servePage(page),
      goBack: (partition) => shell.goBack(partition),
      changePage: (partition, change) => shell.changePage(partition, change),
      typed: () => shell.typed,
      uploaded: () => shell.uploaded,
      clicked: () => shell.clicked,
      enterPressedIn: () => shell.enterPressedIn,
      scrollPosition: (partition) => shell.scrollPosition(partition),
      openedExternally: () => shell.openedExternally,
      // The fake opens no real window and saves no real file, so nothing can get out.
      escapedEffects: () => [],
      shownHandoffs: () => shell.shownHandoffs,
    };
  };

/** The methods that act on a page, as the names of the cases begin with them. */
export const ACTION_METHODS = ["clickElement()", "enterText()", "scrollPage()"] as const;
/** The methods that a disabled or covered element stops. */
export const USING_METHODS = ACTION_METHODS.slice(0, 2);

/** The cases with this ending for some methods, or for all three. */
export const casesOf = (ending: string, methods: readonly string[] = ACTION_METHODS) =>
  methods.map((method) => `${method} ${ending}`);

export const inPublic = (names: readonly string[]) => names.map((name) => `${name} in the public profile`);
/** The names of one case, which runs in both profiles. */
export const namesInEachProfile = (name: string) => [name, ...inPublic([name])];

export interface BrokenShell {
  readonly mistake: string;
  readonly breakShell: (shell: FakeShell) => Partial<BrowserShellAdapter>;
  /** The one case that must catch the mistake. Others may fail as well. */
  readonly failsCase: string;
}

/**
 * Runs the suite on a fake clock, which moves on until every case has settled, so a case that waits for a shell in vain
 * costs no real time.
 */
export async function runOnFakeClock(factory: ShellFactory): Promise<ShellConformanceReport> {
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

export const withoutSignal = <T extends { readonly signal?: AbortSignal }>({ signal: _ignored, ...rest }: T) => rest;
