import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { expect, test } from "vitest";
import { anchorPopovers } from "../public/scripts/popover-anchor.js";

// The header's two popovers, the theme list and the reading settings panel, hang under their buttons. These tests drive
// the script in happy-dom with the box each button would have, then read the stylesheet's clamp as text.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The header's row, as the page renders it: each button beside its panel, in one parent. */
const HEADER = `
  <div id="actions">
    <button type="button" id="aa" popovertarget="reading-panel"></button>
    <div id="reading-panel" popover="auto" data-popover-anchor></div>
    <button type="button" id="theme" popovertarget="theme-panel"></button>
    <div id="theme-panel" popover="auto" data-popover-anchor></div>
  </div>`;

/** A window whose ResizeObserver this test fires by hand, as the docked playground does by narrowing the header. */
function headerWindow() {
  const win = new Window({ url: "https://manual.buildanagent.fyi/" });
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = HEADER;
  Object.defineProperty(doc.documentElement, "clientWidth", { value: 1200, configurable: true });
  const observers: { watched: Element[]; tick: () => void }[] = [];
  Object.assign(win, {
    ResizeObserver: class {
      watched: Element[] = [];
      tick: () => void;
      constructor(callback: () => void) {
        this.tick = callback;
        observers.push(this);
      }
      observe(target: Element) {
        this.watched.push(target);
      }
    },
  });
  const rights = { aa: 576, theme: 676 };
  for (const id of ["aa", "theme"] as const) {
    (doc.getElementById(id) as HTMLElement).getBoundingClientRect = () =>
      ({ left: rights[id] - 36, right: rights[id], top: 10, bottom: 46, width: 36, height: 36 }) as DOMRect;
  }
  const open = new Set<string>();
  const panel = (id: string) => {
    const element = doc.getElementById(id) as HTMLElement;
    element.matches = ((selector: string) => selector === ":popover-open" && open.has(id)) as typeof element.matches;
    return element;
  };
  const toggle = (id: string, newState: "open" | "closed") => {
    if (newState === "open") open.add(id);
    else open.delete(id);
    const event = new win.Event("beforetoggle") as unknown as { newState: string };
    event.newState = newState;
    panel(id).dispatchEvent(event as unknown as Event);
  };
  const distance = (id: string) => panel(id).style.getPropertyValue("--popover-right");
  anchorPopovers(win as unknown as globalThis.Window);
  return { win, doc, rights, observers, toggle, distance };
}

test("a panel opens at its button's distance from the window's right edge, and one without a button box keeps the stylesheet's place", () => {
  const { doc, toggle, distance } = headerWindow();
  assert.equal(distance("theme-panel"), "", "closed: the stylesheet's own place");
  toggle("theme-panel", "open");
  assert.equal(distance("theme-panel"), "524px", "1200 - 676");
  toggle("reading-panel", "open");
  assert.equal(distance("reading-panel"), "624px", "1200 - 576");
  toggle("theme-panel", "closed");
  (doc.getElementById("theme") as HTMLElement).getBoundingClientRect = () =>
    ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
  toggle("theme-panel", "open");
  assert.equal(distance("theme-panel"), "", "a hidden button gives no box");
});

test("with the playground docked, the header narrowing moves an open panel with no window resize", () => {
  const { rights, observers, toggle, distance } = headerWindow();
  toggle("theme-panel", "open");
  toggle("reading-panel", "open");
  // The playground narrows the header: both buttons move left and the observer fires, but the window does not resize.
  rights.theme = 340;
  rights.aa = 300;
  for (const observer of observers) observer.tick();
  assert.equal(distance("theme-panel"), "860px");
  assert.equal(distance("reading-panel"), "900px");
});

test("a window resize moves an open panel, and a closed panel is not measured", () => {
  const { win, rights, toggle, distance } = headerWindow();
  toggle("theme-panel", "open");
  rights.theme = 600;
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(distance("theme-panel"), "600px");
  toggle("theme-panel", "closed");
  rights.theme = 500;
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(distance("theme-panel"), "600px");
});

test("every panel shares one observer, which watches each button's parent once", () => {
  const { observers } = headerWindow();
  assert.equal(observers.length, 1);
  assert.deepEqual(
    observers[0]?.watched.map((element) => element.id),
    ["actions"],
  );
});

test("a page without a marked panel gets no listener", () => {
  const win = new Window();
  assert.equal(anchorPopovers(win as unknown as globalThis.Window), null);
});

test("the stylesheet keeps both panels inside the window by the width the script measures, not the viewport's", () => {
  const components = read("../src/styles/components.css");
  const reading = read("../src/styles/reading-panel.css");
  const rule = /\n\[data-popover-anchor\] \{([^}]*)\}/.exec(components)?.[1] ?? "";
  assert.match(rule, /min\(var\(--popover-right, 0px\), calc\(100% - 8px - var\(--popover-width\)\)\)/);
  assert.match(rule, /env\(safe-area-inset-right\)/, "the safe area still holds the right edge");
  // 100vw counts a classic scrollbar, which the script's clientWidth does not, so no sizing of either panel may use it.
  for (const css of [
    rule,
    /\.theme-panel \{([^}]*)\}/.exec(components)?.[1] ?? "",
    /\.reading-panel \{([^}]*)\}/.exec(reading)?.[1] ?? "",
  ]) {
    expect(css).not.toMatch(/\bvw\b/);
  }
  assert.match(components, /\.theme-panel \{[^}]*--popover-width: min\(19rem, calc\(100% - 16px\)\)/);
  assert.match(reading, /\.reading-panel \{[^}]*--popover-width: min\(21em, calc\(100% - 16px\)\)/);
});

test("both panels carry the marker and the page loads the script", () => {
  assert.match(read("../src/components/ThemePicker.astro"), /data-theme-panel data-popover-anchor/);
  assert.match(read("../src/components/ReadingSettings.astro"), /data-reading-panel data-popover-anchor/);
  assert.match(read("../src/layouts/BaseLayout.astro"), /type="module" src="\/scripts\/popover-anchor\.js"/);
});

test("the theme picker script leaves placement to popover-anchor.js", () => {
  const theme = read("../public/scripts/theme.js");
  assert.doesNotMatch(theme, /--popover-right/);
  assert.doesNotMatch(theme, /ResizeObserver/);
});
