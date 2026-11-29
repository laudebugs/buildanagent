import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { Window } from "happy-dom";
import { test } from "vitest";
import { readTokens } from "../src/design/tokens.js";

// public/scripts/theme.js is a blocking classic script, so it cannot export: it runs here in a sandbox with a happy-dom
// document, a storage this test controls and a prefers-color-scheme this test sets, and the test reads what it put on
// <html>, on the theme button and in the theme list.

const SOURCE = readFileSync(new URL("../public/scripts/theme.js", import.meta.url), "utf8");
const themes = readTokens().color.themes.list;
const palettes = [...new Set(themes.map((theme) => theme.palette))];

/** The picker's markup, as ThemePicker.astro renders it: the mode radios, then one radio per palette. */
const PICKER = `
  <button type="button" data-theme-picker aria-label="Theme" popovertarget="theme-panel" hidden></button>
  <div id="theme-panel" popover="auto" data-theme-panel hidden>
    ${[
      ["light", "Light"],
      ["dark", "Dark"],
      ["device", "Match this device"],
    ]
      .map(
        ([value, label]) =>
          `<label><input type="radio" name="theme-panel-mode" value="${value}" data-theme-group="mode"><span data-theme-name>${label}</span></label>`,
      )
      .join("")}
    ${palettes
      .map((palette) => {
        const label = themes.find((theme) => theme.palette === palette)?.label;
        return `<label><input type="radio" name="theme-panel-palette" value="${palette}" data-theme-group="palette"><span data-theme-name>${label}</span></label>`;
      })
      .join("")}
    <p data-theme-note>Saved on this device</p>
  </div>`;

interface Run {
  win: Window;
  root: HTMLElement;
  store: Map<string, string>;
  button: () => HTMLButtonElement;
  pick: (name: "mode" | "palette", value: string) => void;
  note: () => string;
  checked: (name: "mode" | "palette") => string | undefined;
  setDevice: (dark: boolean) => void;
}

/** Runs the script as a page's <head> would, then fires DOMContentLoaded once the body holds the picker. */
function run(
  options: {
    stored?: Record<string, string>;
    dark?: boolean;
    storage?: "throws";
    blocked?: { on: boolean };
    popover?: boolean;
  } = {},
): Run {
  const win = new Window({ url: "https://manual.buildanagent.fyi/" });
  const document = win.document as unknown as Document;
  const store = new Map<string, string>(Object.entries(options.stored ?? {}));
  const guard = () => {
    if (options.storage === "throws" || options.blocked?.on) throw new Error("storage is off");
  };
  const storage = {
    getItem: (key: string) => {
      guard();
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      guard();
      store.set(key, value);
    },
    removeItem: (key: string) => {
      guard();
      store.delete(key);
    },
  };
  const listeners: (() => void)[] = [];
  const media = {
    matches: options.dark === true,
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
  };
  const HTMLElementLike = win.HTMLElement as unknown as { prototype: Record<string, unknown> };
  if (options.popover === false) Reflect.deleteProperty(HTMLElementLike.prototype, "showPopover");
  else HTMLElementLike.prototype.showPopover ??= () => undefined;
  const context: Record<string, unknown> = {
    document,
    // The page colour the stylesheet would give <html>, so the browser bar's colour can be checked.
    getComputedStyle: () => ({ backgroundColor: "rgb(20, 32, 26)" }),
    localStorage: storage,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    addEventListener: win.addEventListener.bind(win),
    matchMedia: () => media,
  };
  context.window = context;
  runInContext(SOURCE, createContext(context));
  document.head.innerHTML =
    '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#FAF3E8"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#2A1E16">';
  document.body.innerHTML = PICKER;
  document.dispatchEvent(new win.Event("DOMContentLoaded") as unknown as Event);
  const input = (name: string, value: string) =>
    document.querySelector(`input[name="theme-panel-${name}"][value="${value}"]`) as HTMLInputElement;
  return {
    win,
    root: document.documentElement,
    store,
    button: () => document.querySelector("[data-theme-picker]") as HTMLButtonElement,
    pick: (name, value) => {
      const radio = input(name, value);
      radio.checked = true;
      radio.dispatchEvent(new win.Event("change", { bubbles: true }) as unknown as Event);
    },
    note: () => document.querySelector("[data-theme-note]")?.textContent ?? "",
    checked: (name) =>
      (document.querySelector(`input[name="theme-panel-${name}"]:checked`) as HTMLInputElement | null)?.value,
    setDevice: (dark) => {
      media.matches = dark;
      for (const listener of listeners) listener();
    },
  };
}

test("the script knows every palette in book-tokens.json, in its order", () => {
  const list = /const PALETTES = (\[[^\]]*\]);/.exec(SOURCE)?.[1] ?? "";
  assert.deepEqual(JSON.parse(list), palettes);
  assert.deepEqual(palettes, ["clay", "plum", "amethyst", "ocean", "forest", "contrast"]);
});

test("with nothing stored the page shows Clay and Cream and leaves the device's mode to the stylesheet", () => {
  for (const dark of [false, true]) {
    const { root, checked, button } = run({ dark });
    assert.equal(root.dataset.theme, undefined);
    assert.deepEqual([checked("mode"), checked("palette")], ["device", "clay"]);
    assert.equal(
      button().getAttribute("aria-label"),
      `Theme: Clay and Cream, matching this device (${dark ? "dark" : "light"})`,
    );
  }
});

test("a stored light or dark from before palettes still applies, as Clay and Cream", () => {
  for (const mode of ["light", "dark"]) {
    const { root, checked } = run({ stored: { "manual-theme": mode } });
    assert.equal(root.dataset.theme, mode);
    assert.deepEqual([checked("mode"), checked("palette")], [mode, "clay"]);
  }
});

test("a stored palette and mode are on <html> before the body exists, as <palette>-<mode>", () => {
  for (const theme of themes.filter((found) => found.palette !== "clay")) {
    const { root, checked } = run({ stored: { "manual-theme": theme.scheme, "manual-palette": theme.palette } });
    assert.equal(root.dataset.theme, theme.id);
    assert.deepEqual([checked("mode"), checked("palette")], [theme.scheme, theme.palette]);
  }
});

test("a stored palette that follows the device takes the device's mode, and changes with it", () => {
  const { root, setDevice, button } = run({ stored: { "manual-palette": "forest" }, dark: false });
  assert.equal(root.dataset.theme, "forest-light");
  setDevice(true);
  assert.equal(root.dataset.theme, "forest-dark");
  assert.equal(button().getAttribute("aria-label"), "Theme: Forest, matching this device (dark)");
});

test("a stored Paper or Slate, palettes the book replaced, applies as Plum or Ocean in the stored mode", () => {
  for (const [old, palette] of [
    ["paper", "plum"],
    ["slate", "ocean"],
  ] as const) {
    for (const mode of ["light", "dark"]) {
      const { root, checked, button, store } = run({ stored: { "manual-theme": mode, "manual-palette": old } });
      assert.equal(root.dataset.theme, `${palette}-${mode}`);
      assert.deepEqual([checked("mode"), checked("palette")], [mode, palette]);
      const label = themes.find((theme) => theme.palette === palette)?.label;
      assert.equal(button().getAttribute("aria-label"), `Theme: ${label}, ${mode}`);
      // The stored name stays as it was, so an older copy of the page still reads it.
      assert.equal(store.get("manual-palette"), old);
    }
  }
  // Following the device, a stored Paper takes the device's mode, as Plum.
  const { root, setDevice } = run({ stored: { "manual-palette": "paper" }, dark: true });
  assert.equal(root.dataset.theme, "plum-dark");
  setDevice(false);
  assert.equal(root.dataset.theme, "plum-light");
});

test("another tab that still stores Slate reaches this page as Ocean", () => {
  const { win, root, store, checked } = run();
  store.set("manual-palette", "slate");
  store.set("manual-theme", "dark");
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: "manual-palette" });
  win.dispatchEvent(event);
  assert.equal(root.dataset.theme, "ocean-dark");
  assert.deepEqual([checked("mode"), checked("palette")], ["dark", "ocean"]);
});

test("values this script does not know are ignored", () => {
  const { root, checked } = run({ stored: { "manual-theme": "midnight", "manual-palette": "neon" }, dark: true });
  assert.equal(root.dataset.theme, undefined);
  assert.deepEqual([checked("mode"), checked("palette")], ["device", "clay"]);
});

test("a pick applies at once and is stored; the defaults are forgotten rather than stored", () => {
  const { root, store, pick, button, note } = run({ dark: true });
  assert.equal(button().hidden, false);
  pick("palette", "plum");
  assert.equal(root.dataset.theme, "plum-dark", "the device is dark");
  assert.equal(store.get("manual-palette"), "plum");
  assert.equal(store.has("manual-theme"), false, "the mode still follows the device");
  pick("mode", "light");
  assert.equal(root.dataset.theme, "plum-light");
  assert.equal(store.get("manual-theme"), "light");
  assert.equal(button().getAttribute("aria-label"), "Theme: Plum, light");
  assert.equal(button().title, "Theme: Plum, light");
  assert.equal(note(), "Saved on this device");
  pick("palette", "contrast");
  assert.equal(root.dataset.theme, "contrast-light");
  assert.equal(button().getAttribute("aria-label"), "Theme: High contrast, light");
  pick("palette", "clay");
  pick("mode", "device");
  assert.equal(root.dataset.theme, undefined);
  assert.equal(store.size, 0);
});

test("with storage blocked a pick still applies, and the list says it was not saved", () => {
  const { root, pick, note } = run({ storage: "throws" });
  pick("palette", "amethyst");
  assert.equal(root.dataset.theme, "amethyst-light");
  assert.equal(note(), "Not saved: this browser blocked storage");
});

test("another tab's pick reaches this page", () => {
  const { win, root, store, checked } = run();
  store.set("manual-palette", "ocean");
  store.set("manual-theme", "dark");
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: "manual-palette" });
  win.dispatchEvent(event);
  assert.equal(root.dataset.theme, "ocean-dark");
  assert.deepEqual([checked("mode"), checked("palette")], ["dark", "ocean"]);
});

test("another tab's stored pick clears this tab's \"Not saved\" note", () => {
  const blocked = { on: true };
  const { win, store, pick, note } = run({ blocked });
  pick("palette", "ocean");
  assert.equal(note(), "Not saved: this browser blocked storage");
  blocked.on = false;
  store.set("manual-palette", "plum");
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: "manual-palette" });
  win.dispatchEvent(event);
  assert.equal(note(), "Saved on this device");
});

test("without the popover API the list stays hidden and the button switches the mode, keeping the palette", () => {
  const { win, root, button, store } = run({ popover: false, stored: { "manual-palette": "forest" } });
  assert.equal(button().hasAttribute("popovertarget"), false);
  const panel = (win.document as unknown as Document).querySelector("[data-theme-panel]") as HTMLElement;
  assert.equal(panel.hidden, true, "the list stays hidden, since the :popover-open rule that hides it is dropped");
  assert.equal(button().getAttribute("aria-label"), "Switch to dark theme");
  button().click();
  assert.equal(root.dataset.theme, "forest-dark");
  assert.equal(store.get("manual-theme"), "dark");
  assert.equal(button().getAttribute("aria-label"), "Switch to light theme");
});

test("where popovers work the list takes part", () => {
  const { win } = run();
  const panel = (win.document as unknown as Document).querySelector("[data-theme-panel]") as HTMLElement;
  assert.equal(panel.hidden, false);
});

test("a picked theme gives the browser bar its page colour, and following the device gives the bar back", () => {
  const { win, pick } = run();
  const bars = () =>
    [...(win.document as unknown as Document).querySelectorAll('meta[name="theme-color"]')].map((meta) =>
      meta.getAttribute("content"),
    );
  assert.deepEqual(bars(), ["#FAF3E8", "#2A1E16"], "nothing picked: the layout's own colours");
  pick("palette", "forest");
  assert.deepEqual(bars(), ["rgb(20, 32, 26)", "rgb(20, 32, 26)"]);
  pick("palette", "clay");
  assert.deepEqual(bars(), ["#FAF3E8", "#2A1E16"]);
});
