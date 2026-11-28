import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, beforeEach, test, vi } from "vitest";
import { loadBook } from "../src/book/load.js";
import { fixtureInputs, mutatedFixture, removeFixture, renderLikeAstro, withInteractive } from "./book-fixture.js";

// The tabs and replay scripts run here on the fixture chapter's own HTML, in a happy-dom window whose document, events
// and CSS helpers stand in for the browser's globals. Every way a script could reach the network is replaced by a spy
// that records the attempt, so stepping through a replay and switching tabs must leave the list of requests empty.

const dir = mutatedFixture(withInteractive);
const chapter = await renderLikeAstro(loadBook(fixtureInputs(dir)), "second");
removeFixture(dir);

let requests: string[] = [];
let window: Window;
let document: Document;

beforeEach(() => {
  requests = [];
  vi.resetModules();
  vi.useFakeTimers();
  window = new Window({ url: "https://manual.buildanagent.fyi/second/" });
  document = window.document as unknown as Document;
  for (const name of ["document", "window", "CSS", "HTMLElement", "Element", "KeyboardEvent", "XMLHttpRequest"]) {
    vi.stubGlobal(name, window[name as keyof Window]);
  }
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      requests.push(`${name} ${String(args[0])}`);
      throw new Error(`${name} is not allowed`);
    };
  vi.stubGlobal("fetch", record("fetch"));
  vi.stubGlobal("WebSocket", record("WebSocket"));
  vi.stubGlobal("EventSource", record("EventSource"));
  for (const name of ["fetch", "WebSocket", "EventSource"]) {
    Object.defineProperty(window, name, { configurable: true, value: record(name) });
  }
  vi.spyOn(window.XMLHttpRequest.prototype, "open").mockImplementation(record("XMLHttpRequest"));
  Object.defineProperty(window.navigator, "sendBeacon", { configurable: true, value: record("sendBeacon") });
  document.body.innerHTML = `<article>${chapter}</article>`;
  // An element the scripts add that loads something (an image, a script, a frame, a stylesheet) is a request too.
  const Observer = window.MutationObserver as unknown as typeof MutationObserver;
  new Observer((changes) => {
    for (const change of changes) {
      for (const node of change.addedNodes) {
        if (
          node instanceof (window.Element as unknown as typeof Element) &&
          (node.hasAttribute("src") || node.matches("link[href]"))
        ) {
          requests.push(`element ${node.outerHTML}`);
        }
      }
      if (change.type === "attributes" && ["src", "srcset", "href"].includes(change.attributeName ?? "")) {
        requests.push(`attribute ${change.attributeName}`);
      }
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true });
});

afterEach(async () => {
  await window.happyDOM.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const click = (selector: string) => document.querySelector<HTMLButtonElement>(selector)?.click();
const replay = () => document.querySelector<HTMLElement>("#lst-noted-replay");
const visible = () => [...(replay()?.querySelectorAll(".replay__event:not([data-future])") ?? [])].length;
const currentLines = () =>
  [...document.querySelectorAll<HTMLElement>("#lst-noted .line[data-current-line]")].map((line) => line.dataset.line);

test("the replay steps forward and back, marks the listing line of each event and makes no request", async () => {
  await import("../src/scripts/steps.js");
  await vi.runAllTimersAsync();
  const controls = replay()?.querySelector<HTMLElement>("[data-step-controls]");
  assert.equal(controls?.hidden, false, "the script shows the controls");
  assert.equal(visible(), 1);
  assert.deepEqual(currentLines(), ["6"]);
  const answer = () => replay()?.querySelector<HTMLElement>(".replay__event:has(.replay__answer)");
  assert.equal(answer()?.hasAttribute("data-future"), true, "the answer's usage waits with the answer");
  for (let step = 0; step < 4; step++) click("#lst-noted-replay [data-step-action='next']");
  assert.equal(visible(), 5);
  assert.deepEqual(currentLines(), [], "the model's answer names no line, so no line is marked");
  assert.equal(answer()?.hasAttribute("data-future"), false, "the answer shows its model id and usage when it shows");
  assert.deepEqual(
    [...(answer()?.querySelectorAll(".replay__answer") ?? [])].map((span) => span.textContent),
    ["Model id: demo-model-2", "Usage: 1,000 uncached input, 1,500 cache read, 500 cache write, 200 output tokens"],
  );
  click("#lst-noted-replay [data-step-action='next']");
  assert.deepEqual(currentLines(), ["7"], "the first check came from line 7");
  click("#lst-noted-replay [data-step-action='next']");
  assert.equal(visible(), 7);
  assert.deepEqual(currentLines(), [], "line 2 is outside the listing, so no line is marked");
  assert.equal(replay()?.querySelector("[data-step-status]")?.textContent, "Event 7 of 7");
  click("#lst-noted-replay [data-step-action='back']");
  assert.equal(visible(), 6);
  assert.deepEqual(currentLines(), ["7"]);
  click("#lst-noted-replay [data-step-action='restart']");
  click("#lst-noted-replay [data-step-action='play']");
  await vi.advanceTimersByTimeAsync(10_000);
  assert.equal(visible(), 7, "play steps to the end");
  assert.deepEqual(requests, []);
});

test("the replay scrolls its current event into view inside its panel, never the page, instantly under reduced motion", async () => {
  const scroller = replay()?.querySelector<HTMLElement>("[data-step-scroll]");
  assert.ok(scroller, "the events sit in a scrolling region");
  // happy-dom lays nothing out, so the region and its events report a 100 px window over 60 px rows.
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 420 });
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 100 });
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100 }) as DOMRect;
  for (const item of scroller.querySelectorAll<HTMLElement>("[data-step]")) {
    const top = Number(item.dataset.step) * 60 - scroller.scrollTop;
    item.getBoundingClientRect = () => ({ top, bottom: top + 50, height: 50 }) as DOMRect;
  }
  const scrolls: ScrollToOptions[] = [];
  scroller.scrollTo = ((options: ScrollToOptions) => scrolls.push(options)) as typeof scroller.scrollTo;
  const pageScroll = vi.spyOn(window, "scrollTo");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }),
  });
  await import("../src/scripts/steps.js");
  assert.deepEqual(scrolls, [], "the first event is already in view");
  click("#lst-noted-replay [data-step-action='next']");
  assert.deepEqual(scrolls, [{ top: 10, behavior: "auto" }], "the second event ends 10 px below the window");
  for (let step = 0; step < 2; step++) click("#lst-noted-replay [data-step-action='next']");
  assert.deepEqual(
    scrolls.at(-1),
    { top: 130, behavior: "auto" },
    "the fourth event's bottom, 230 px, meets the window's",
  );
  assert.equal(pageScroll.mock.calls.length, 0, "the page itself never scrolls");
  assert.deepEqual(requests, []);
});

test("the tabs show one listing at a time, switch from the keyboard and make no request", async () => {
  await import("../src/scripts/tabs.js");
  const tabs = [...document.querySelectorAll<HTMLButtonElement>(".tabs [role='tab']")];
  assert.deepEqual(
    tabs.map((tab) => tab.textContent),
    ["demo-sdk", "other-sdk"],
  );
  const panels = [...document.querySelectorAll<HTMLElement>(".tabs__panel")];
  assert.deepEqual(
    panels.map((panel) => panel.hidden),
    [false, true],
  );
  tabs[0]?.dispatchEvent(
    new (window.KeyboardEvent as unknown as typeof KeyboardEvent)("keydown", { key: "ArrowRight", bubbles: true }),
  );
  assert.deepEqual(
    panels.map((panel) => panel.hidden),
    [true, false],
  );
  assert.equal(tabs[1]?.getAttribute("aria-selected"), "true");
  assert.deepEqual(requests, []);
});

const shownPanels = () => [...document.querySelectorAll<HTMLElement>(".tabs__panel")].map((panel) => !panel.hidden);
const linkTo = (href: string, attributes = "") => {
  document.body.insertAdjacentHTML("beforeend", `<a href="${href}" ${attributes}>Listing</a>`);
  return document.body.lastElementChild as HTMLAnchorElement;
};
const spyOnScroll = () =>
  vi.spyOn(window.HTMLElement.prototype as unknown as HTMLElement, "scrollIntoView").mockImplementation(() => {});

test("arriving with the fragment of a listing in a hidden tab shows that tab and scrolls to the listing", async () => {
  const scroll = spyOnScroll();
  window.location.hash = "#lst-hello-other";
  await import("../src/scripts/tabs.js");
  assert.deepEqual(shownPanels(), [false, true]);
  assert.equal((scroll.mock.contexts[0] as unknown as HTMLElement | undefined)?.id, "lst-hello-other");
  assert.deepEqual(requests, []);
});

for (const type of ["reload", "back_forward"]) {
  test(`a ${type} navigation with that fragment shows the tab but keeps the scroll position the browser restored`, async () => {
    const scroll = spyOnScroll();
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type } as unknown as PerformanceEntry]);
    window.location.hash = "#lst-hello-other";
    await import("../src/scripts/tabs.js");
    assert.deepEqual(shownPanels(), [false, true]);
    assert.equal(scroll.mock.calls.length, 0);
  });
}

test("a percent-encoded fragment finds its element as HTML does, as written first and then decoded", async () => {
  document.getElementById("lst-hello-other")?.setAttribute("id", "lst-héllo-other");
  window.location.hash = "#lst-h%C3%A9llo-other";
  await import("../src/scripts/tabs.js");
  assert.deepEqual(shownPanels(), [false, true]);
});

test("a plain click on a link into a hidden tab shows the tab, even when the address bar already holds its fragment", async () => {
  window.location.hash = "#lst-hello-other";
  await import("../src/scripts/tabs.js");
  document.querySelector<HTMLButtonElement>(".tabs [role='tab']")?.click();
  assert.deepEqual(shownPanels(), [true, false]);
  linkTo("/second/#lst-hello-other")?.click();
  assert.deepEqual(shownPanels(), [false, true]);
  assert.deepEqual(requests, []);
});

test("a click that opens the link in another tab, downloads it or that another script handled leaves the tabs alone", async () => {
  await import("../src/scripts/tabs.js");
  const link = linkTo("/second/#lst-hello-other");
  const MouseEventClass = window.MouseEvent as unknown as typeof MouseEvent;
  for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    link?.dispatchEvent(new MouseEventClass("click", { bubbles: true, cancelable: true, ...init }));
  }
  for (const attributes of ['target="_blank"', "download"]) {
    linkTo("/second/#lst-hello-other", attributes)?.dispatchEvent(
      new MouseEventClass("click", { bubbles: true, cancelable: true }),
    );
  }
  link?.addEventListener("click", (event) => event.preventDefault(), { once: true });
  link?.dispatchEvent(new MouseEventClass("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(shownPanels(), [true, false]);
});

test("a hash change, as going back to a fragment makes, shows the tab and scrolls to the listing", async () => {
  const scroll = spyOnScroll();
  await import("../src/scripts/tabs.js");
  // happy-dom fires hashchange on its own timers, which the fake timers hold, so the test fires it as the browser does.
  window.location.hash = "#lst-hello-other";
  window.dispatchEvent(new window.Event("hashchange"));
  assert.deepEqual(shownPanels(), [false, true]);
  assert.equal((scroll.mock.contexts[0] as unknown as HTMLElement | undefined)?.id, "lst-hello-other");
  assert.deepEqual(requests, []);
});

test("neither script names an API that can reach the network", () => {
  for (const name of ["steps", "tabs"]) {
    const source = readFileSync(new URL(`../src/scripts/${name}.ts`, import.meta.url), "utf8");
    assert.doesNotMatch(
      source,
      /\bfetch\b|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\bimport\(|new Image|\.src\s*=|navigator\./,
      `${name}.ts`,
    );
  }
});
