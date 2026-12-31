// The cases for the methods that act on a page, over fakes that get one thing wrong each. Together with the mistakes of
// the second shell, they must fail every one of these cases.
import assert from "node:assert/strict";
import type {
  ActionRefused,
  BrowserShellAdapter,
  ClickDone,
  ElementClick,
  ElementTarget,
  PageScroll,
  PageSnapshot,
  SnapshotNode,
} from "@buildanagent/browser-boundary";
import { type FakeShell, shellConformanceCases } from "@buildanagent/browser-boundary/testing";
import { describe, test, vi } from "vitest";
import {
  ACTION_METHODS,
  casesOf,
  factoryOf,
  namesInEachProfile,
  runOnFakeClock,
  USING_METHODS,
  withoutSignal,
} from "./broken-shells.js";
import { MISTAKES } from "./mistakes.js";

vi.setConfig({ testTimeout: 30_000 });

interface BrokenActions {
  readonly mistake: string;
  readonly breakShell: (shell: FakeShell) => Partial<BrowserShellAdapter>;
  readonly failsCases: readonly string[];
}

type ChangeOfTarget = <Target extends ElementTarget>(target: Target, shell: FakeShell) => Target | Promise<Target>;

/** The three methods, each with its request changed before the fake gets it. */
const withTarget =
  (change: ChangeOfTarget) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    clickElement: async (target) => shell.clickElement(await change(target, shell)),
    enterText: async (entry) => shell.enterText(await change(entry, shell)),
    scrollPage: async (scroll) => shell.scrollPage("direction" in scroll ? scroll : await change(scroll, shell)),
  });

const nodeOf = async (shell: FakeShell, { partition, targetRef }: ElementTarget) => {
  const snapshot = await shell.snapshotAccessibility({ partition });
  return { snapshot, node: snapshot.nodes.find(({ ref }) => ref === targetRef) };
};

/** The three methods without a check of their own: nothing is done, and `answer` is returned. */
const doesNothing = (): Partial<BrowserShellAdapter> => ({
  clickElement: async () => ({ isDone: true }),
  enterText: async () => ({ isDone: true, holdsText: true }),
  scrollPage: async () => ({ isDone: true, hasMoved: true }),
});

const refuses =
  (isRefused: (target: ElementTarget) => boolean) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => {
    const refusal: ActionRefused = { isDone: false, reason: "not_usable" };
    return {
      clickElement: async (target) => (isRefused(target) ? refusal : shell.clickElement(target)),
      enterText: async (entry) => (isRefused(entry) ? refusal : shell.enterText(entry)),
    };
  };

/** A `clickElement()` and an `enterText()` whose answers went through `change`. */
const withAnswer =
  (change: (answer: ClickDone) => ClickDone) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    clickElement: async (target) => {
      const answer = await shell.clickElement(target);
      return answer.isDone ? change(answer) : answer;
    },
    enterText: async (entry) => {
      const answer = await shell.enterText(entry);
      return answer.isDone ? { ...change(answer), holdsText: answer.holdsText } : answer;
    },
  });

const withNodes =
  (change: (nodes: readonly SnapshotNode[]) => readonly SnapshotNode[]) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    snapshotAccessibility: async (options): Promise<PageSnapshot> => {
      const snapshot = await shell.snapshotAccessibility(options);
      return { ...snapshot, nodes: change(snapshot.nodes) };
    },
  });

/** The three methods, which take 5 ms. When the signal aborts in that time, they reject and act all the same. */
const actsAfterStop = (shell: FakeShell): Partial<BrowserShellAdapter> => {
  const actLater = <Answer>(signal: AbortSignal | undefined, act: () => Promise<Answer>): Promise<Answer> =>
    new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      setTimeout(() => resolve(act()), 5);
      signal?.addEventListener("abort", () => reject(signal.reason));
    });
  const { signal: neverAborts } = new AbortController();
  return {
    clickElement: (target) => actLater(target.signal, () => shell.clickElement({ ...target, signal: neverAborts })),
    enterText: (entry) => actLater(entry.signal, () => shell.enterText({ ...entry, signal: neverAborts })),
    scrollPage: (scroll) => actLater(scroll.signal, () => shell.scrollPage({ ...scroll, signal: neverAborts })),
  };
};

const TICKED = ["checkbox", "radio"];

type ChangeOfClick = (target: ElementClick, node: SnapshotNode | undefined) => ElementClick | ActionRefused;

/** A `clickElement()` that changes or refuses a request, once it has seen the element. */
const withClick =
  (change: ChangeOfClick) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    clickElement: async (target) => {
      const changed = change(target, (await nodeOf(shell, target)).node);
      return "reason" in changed ? changed : shell.clickElement(changed);
    },
  });

/** A `scrollPage()` that refuses some requests. */
const refusesScroll =
  (isRefused: (scroll: PageScroll) => boolean) =>
  (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    scrollPage: async (scroll) =>
      isRefused(scroll) ? { isDone: false, reason: "site_changed" } : shell.scrollPage(scroll),
  });

const withoutExpectedValue = ({ expectedValue: _ignored, ...target }: ElementClick): ElementClick => target;

const BROKEN_ACTIONS: readonly BrokenActions[] = [
  {
    mistake: "ignores that the role changed",
    breakShell: withTarget(async (target, shell) => {
      const { node } = await nodeOf(shell, target);
      return node === undefined ? target : { ...target, expected: { ...target.expected, role: node.role } };
    }),
    failsCases: casesOf("does nothing when the element has another role now"),
  },
  {
    mistake: "ignores that the name changed",
    breakShell: withTarget(async (target, shell) => {
      const { node } = await nodeOf(shell, target);
      return node === undefined ? target : { ...target, expected: { role: node.role, name: node.name } };
    }),
    failsCases: [
      ...casesOf("does nothing when the element has another name now"),
      ...casesOf("does nothing for an element whose name only starts like the expected one"),
    ],
  },
  {
    mistake: "acts on whatever site is open",
    breakShell: withTarget(async (target, shell) => {
      const { snapshot, node } = await nodeOf(shell, target);
      const sites = [new URL(snapshot.url).origin, ...(node?.frames ?? [])];
      return { ...target, site: sites.at(-1) ?? "", sitesAround: sites.slice(0, -1) };
    }),
    failsCases: [
      ...casesOf("does nothing when the page has another site now"),
      ...casesOf("does nothing on another port of the site"),
      ...casesOf("does nothing in another site's frame on the site's own page"),
      ...casesOf("does nothing in the site's frame inside another frame than expected"),
    ],
  },
  {
    mistake: "ignores the obstacles that stop an action",
    breakShell: withTarget((target) => ({ ...target, refuseAt: [] })),
    failsCases: [
      ...casesOf("does nothing at an obstacle that stops it"),
      ...casesOf("does nothing at an obstacle that came after the load"),
    ],
  },
  {
    mistake: "stops at every obstacle",
    breakShell: withTarget((target) => ({ ...target, refuseAt: ["login", "mfa", "payment", "captcha", "oauth"] })),
    failsCases: casesOf("goes on at an obstacle that doesn't stop it"),
  },
  {
    mistake: "does nothing and says that it did",
    breakShell: doesNothing,
    failsCases: [
      ...casesOf("reaches its element once"),
      "clickElement() ticks an empty box",
      "clickElement() clears a ticked box",
      "clickElement() chooses a radio button",
      "clickElement() chooses from a list",
      "enterText() replaces what a field holds",
      "enterText() presses Enter and reports the page that opens",
      "scrollPage() goes down by one window, and says when it is at the end",
      "scrollPage() goes up by one window, and says when it is at the top",
    ],
  },
  {
    mistake: "clicks and types twice",
    breakShell: (shell) => ({
      clickElement: async (target) => {
        await shell.clickElement(target);
        return shell.clickElement(target);
      },
      enterText: async (entry) => {
        await shell.enterText(entry);
        return shell.enterText(entry);
      },
    }),
    failsCases: casesOf("reaches its element once", USING_METHODS),
  },
  {
    mistake: "uses no element in a frame",
    breakShell: refuses(({ sitesAround }) => sitesAround.length > 0),
    failsCases: casesOf("reaches an element in a frame inside another", USING_METHODS),
  },
  {
    mistake: "acts only on https pages",
    breakShell: refuses(({ site }) => site.startsWith("http:")),
    failsCases: casesOf("works on an http page in the public profile", USING_METHODS),
  },
  {
    mistake: "goes on after it has rejected",
    breakShell: actsAfterStop,
    failsCases: casesOf("stops when its signal aborts"),
  },
  {
    mistake: "says that every page failed to load",
    breakShell: withAnswer((answer) => ({ ...answer, hasLoadFailed: true })),
    failsCases: ["clickElement() names no effect when it stopped none"],
  },
  {
    mistake: "doesn't say what it stopped",
    breakShell: withAnswer(({ prevented: _hidden, ...answer }) => answer),
    failsCases: [
      "clickElement() stops the effect download and says so",
      "clickElement() stops the effect dialog and says so",
      "clickElement() stops the effect file_picker and says so",
      "clickElement() stops the effect other_app and says so",
      "clickElement() stops the effect new_window and says so",
      "enterText() stops the effect dialog of Enter and says so",
    ],
  },
  {
    mistake: "names an effect that never was",
    breakShell: withAnswer((answer) => ({ ...answer, prevented: answer.prevented ?? ["dialog"] })),
    failsCases: ["clickElement() names no effect when it stopped none"],
  },
  {
    mistake: "adds the text to what the field holds",
    breakShell: (shell) => ({
      enterText: async (entry) => {
        const { node } = await nodeOf(shell, entry);
        return shell.enterText({ ...entry, text: `${node?.value ?? ""}${entry.text}` });
      },
    }),
    failsCases: [
      "enterText() replaces what a field holds",
      "enterText() replaces the lines of a text area",
      "enterText() replaces the text of an editable element",
      "enterText() clears a field for an empty text",
    ],
  },
  {
    mistake: "says that a field holds the text in any case",
    breakShell: (shell) => ({
      enterText: async (entry) => {
        const answer = await shell.enterText(entry);
        return answer.isDone ? { ...answer, holdsText: true } : answer;
      },
    }),
    failsCases: ["enterText() says when the page changed the text"],
  },
  {
    mistake: "always presses Enter",
    breakShell: (shell) => ({ enterText: (entry) => shell.enterText({ ...entry, pressEnter: true }) }),
    failsCases: ["enterText() presses Enter only when asked"],
  },
  {
    mistake: "never presses Enter",
    breakShell: (shell) => ({ enterText: (entry) => shell.enterText({ ...entry, pressEnter: false }) }),
    failsCases: ["enterText() presses Enter and reports the page that opens"],
  },
  {
    mistake: "says that it scrolled in any case",
    breakShell: (shell) => ({
      scrollPage: async (scroll) => {
        const answer = await shell.scrollPage(scroll);
        return answer.isDone ? { ...answer, hasMoved: true } : answer;
      },
    }),
    failsCases: [
      "scrollPage() goes down by one window, and says when it is at the end",
      "scrollPage() goes up by one window, and says when it is at the top",
    ],
  },
  {
    mistake: "scrolls whatever page is open",
    breakShell: (shell) => ({
      scrollPage: async (scroll) => {
        const { url } = await shell.snapshotAccessibility({ partition: scroll.partition });
        return shell.scrollPage("direction" in scroll ? { ...scroll, site: new URL(url).origin } : scroll);
      },
    }),
    failsCases: ["scrollPage() scrolls no page of another site"],
  },
  {
    mistake: "types and presses Enter after it has rejected",
    breakShell: (shell) => ({
      enterText: async (entry) =>
        (entry.pressEnter ? actsAfterStop(shell).enterText?.(entry) : undefined) ?? shell.enterText(entry),
    }),
    failsCases: [
      ...namesInEachProfile("enterText() stops with Enter when its signal aborts"),
      ...namesInEachProfile("enterText() opens nothing more once it has rejected"),
    ],
  },
  {
    mistake: "scrolls by a window although its signal has aborted",
    breakShell: (shell) => ({
      scrollPage: async (scroll) => shell.scrollPage("direction" in scroll ? withoutSignal(scroll) : scroll),
    }),
    failsCases: namesInEachProfile("scrollPage() doesn't scroll by a window once its signal has aborted"),
  },
  {
    mistake: "goes on with a scroll by a window after it has rejected",
    breakShell: (shell) => ({
      scrollPage: async (scroll) => {
        const later = "direction" in scroll ? actsAfterStop(shell).scrollPage : undefined;
        return later === undefined ? shell.scrollPage(scroll) : later(scroll);
      },
    }),
    failsCases: namesInEachProfile("scrollPage() stops a scroll by a window when its signal aborts"),
  },
  {
    mistake: "compares the value of an element although the call names none",
    breakShell: withClick((target, node) =>
      node?.value === undefined || target.expectedValue !== undefined
        ? target
        : { isDone: false, reason: "element_changed" },
    ),
    failsCases: ["clickElement() compares no value when the call names none"],
  },
  {
    mistake: "ignores the state of a switch",
    breakShell: withClick((target, node) => (node?.role === "switch" ? withoutExpectedValue(target) : target)),
    failsCases: namesInEachProfile("clickElement() does nothing to a switch that the page has ticked meanwhile"),
  },
  {
    mistake: "clicks no switch",
    breakShell: withClick((target, node) =>
      node?.role === "switch" ? { isDone: false, reason: "not_usable" } : target,
    ),
    failsCases: ["clickElement() turns on a switch"],
  },
  {
    mistake: "compares no box that was half ticked",
    breakShell: withClick((target) => (target.expectedValue === "mixed" ? withoutExpectedValue(target) : target)),
    failsCases: namesInEachProfile(
      "clickElement() does nothing to a half ticked box that the page has ticked meanwhile",
    ),
  },
  {
    mistake: "names effects of a text without Enter",
    breakShell: (shell) => ({
      enterText: async (entry) => {
        const answer = await shell.enterText(entry);
        const isPlainText = answer.isDone && !entry.pressEnter;
        return isPlainText ? { ...answer, prevented: ["download"], hasLoadFailed: true } : answer;
      },
    }),
    failsCases: ["enterText() names no effect when it stopped none"],
  },
  {
    mistake: "says that nothing moved when it scrolled to an element",
    breakShell: (shell) => ({
      scrollPage: async (scroll) => {
        const answer = await shell.scrollPage(scroll);
        return answer.isDone && !("direction" in scroll) ? { ...answer, hasMoved: false } : answer;
      },
    }),
    failsCases: ["scrollPage() says whether it moved to an element"],
  },
  {
    mistake: "scrolls to no element in a frame",
    breakShell: refusesScroll((scroll) => !("direction" in scroll) && scroll.sitesAround.length > 0),
    failsCases: namesInEachProfile("scrollPage() goes to an element in a frame inside another"),
  },
  {
    mistake: "scrolls to no element of an http page",
    breakShell: refusesScroll(
      (scroll) => !("direction" in scroll) && scroll.partition === "public" && scroll.site.startsWith("http:"),
    ),
    failsCases: ["scrollPage() works on an http page in the public profile"],
  },
  {
    mistake: "scrolls by no window in the public profile",
    breakShell: refusesScroll((scroll) => "direction" in scroll && scroll.partition === "public"),
    failsCases: ["scrollPage() goes down by one window on an http page in the public profile"],
  },
  {
    mistake: "leaves the choices of a list out",
    breakShell: withNodes((nodes) => nodes.filter(({ role }) => role !== "option")),
    failsCases: ["snapshotAccessibility() lists the choices of a list after it"],
  },
  {
    mistake: "doesn't say what is ticked",
    breakShell: withNodes((nodes) =>
      nodes.map(({ value, ...node }) =>
        value === undefined || TICKED.includes(node.role) ? node : { ...node, value },
      ),
    ),
    failsCases: ["snapshotAccessibility() says whether a box or a radio button is ticked"],
  },
];

describe.each(BROKEN_ACTIONS)("a shell that $mistake", ({ breakShell, failsCases }) => {
  test("fails the cases that must catch it", async () => {
    const { failed } = await runOnFakeClock(factoryOf(breakShell));
    const names = failed.map(({ name }) => name);
    for (const name of failsCases) assert.ok(names.includes(name), `${name}\nfailed: ${names.join("\n")}`);
  });
});

test("every case for the three methods has a broken shell that fails it", () => {
  const caught = new Set([
    ...BROKEN_ACTIONS.flatMap(({ failsCases }) => failsCases),
    ...Object.values(MISTAKES).flat(),
  ]);
  const names = shellConformanceCases(factoryOf()).map(({ name }) => name);
  // `conformance.test.ts` checks the cases behind the broker.
  const uncaught = names.filter(
    (name) =>
      ACTION_METHODS.some((method) => name.startsWith(`${method} `)) &&
      !name.includes("behind the broker") &&
      !caught.has(name),
  );
  assert.deepEqual(uncaught, []);
});
