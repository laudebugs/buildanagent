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

/** The picker's markup, as ThemePicker.astro renders it. */
const PICKER = `
  <button type="button" data-theme-picker aria-label="Theme" popovertarget="theme-panel" hidden></button>
  <div id="theme-panel" popover="auto" data-theme-panel hidden>
    <label><input type="radio" name="t" value="system" checked><span data-theme-name>Match this device</span></label>
    ${themes
      .map(
        (theme) =>
          `<label><input type="radio" name="t" value="${theme.id}"><span data-theme-name>${theme.label}</span></label>`,
      )
      .join("")}
    <p data-theme-note>Saved on this device</p>
  </div>`;

interface Run {
  win: Window;
  root: HTMLElement;
  store: Map<string, string>;
  button: () => HTMLButtonElement;
  pick: (value: string) => void;
  note: () => string;
  checked: () => string | undefined;
}

/** Runs the script as a page's <head> would, then fires DOMContentLoaded once the body holds the picker. */
function run(
  options: { stored?: string | undefined; dark?: boolean; storage?: "throws"; popover?: boolean } = {},
): Run {
  const win = new Window({ url: "https://manual.buildanagent.fyi/" });
  const document = win.document as unknown as Document;
  const store = new Map<string, string>(options.stored ? [["manual-theme", options.stored]] : []);
  const storage = {
    getItem: (key: string) => {
      if (options.storage === "throws") throw new Error("storage is off");
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (options.storage === "throws") throw new Error("storage is off");
      store.set(key, value);
    },
    removeItem: (key: string) => {
      if (options.storage === "throws") throw new Error("storage is off");
      store.delete(key);
    },
  };
  const listeners: (() => void)[] = [];
  const media = { matches: options.dark === true, addEventListener: (_: string, fn: () => void) => listeners.push(fn) };
  const HTMLElementLike = win.HTMLElement as unknown as { prototype: Record<string, unknown> };
  if (options.popover === false) Reflect.deleteProperty(HTMLElementLike.prototype, "showPopover");
  else HTMLElementLike.prototype.showPopover ??= () => undefined;
  const context: Record<string, unknown> = {
    document,
    localStorage: storage,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    addEventListener: win.addEventListener.bind(win),
    matchMedia: () => media,
  };
  context.window = context;
  runInContext(SOURCE, createContext(context));
  document.body.innerHTML = PICKER;
  document.dispatchEvent(new win.Event("DOMContentLoaded") as unknown as Event);
  const root = document.documentElement;
  return {
    win,
    root,
    store,
    button: () => document.querySelector("[data-theme-picker]") as HTMLButtonElement,
    pick: (value) => {
      const input = document.querySelector(`input[value="${value}"]`) as HTMLInputElement;
      input.checked = true;
      input.dispatchEvent(new win.Event("change", { bubbles: true }) as unknown as Event);
    },
    note: () => document.querySelector("[data-theme-note]")?.textContent ?? "",
    checked: () => (document.querySelector("input:checked") as HTMLInputElement | null)?.value,
  };
}

test("the script knows every theme in book-tokens.json, in its order", () => {
  const list = /const THEMES = (\[[^\]]*\]);/.exec(SOURCE)?.[1] ?? "";
  assert.deepEqual(
    JSON.parse(list),
    themes.map((theme) => theme.id),
  );
  const dark = /const DARK = (\[[^\]]*\]);/.exec(SOURCE)?.[1] ?? "";
  assert.deepEqual(
    JSON.parse(dark),
    themes.filter((theme) => theme.scheme === "dark").map((theme) => theme.id),
  );
});

test("a stored theme is on <html> before the body exists, and a stored light or dark still works", () => {
  for (const theme of ["paper", "slate", "forest", "contrast", "light", "dark"]) {
    const { root, checked } = run({ stored: theme });
    assert.equal(root.dataset.theme, theme);
    assert.equal(checked(), theme, `${theme} is the checked radio`);
  }
});

test("no stored theme, or one this script does not know, follows the device", () => {
  for (const stored of [undefined, "midnight", ""]) {
    const { root, checked, button } = run({ stored, dark: true });
    assert.equal(root.dataset.theme, undefined);
    assert.equal(checked(), "system");
    assert.equal(button().getAttribute("aria-label"), "Theme: Match this device");
    assert.equal(button().dataset.mode, "dark");
  }
});

test("a pick applies at once, is stored, names the button, and Match this device forgets the choice", () => {
  const { win, root, store, pick, button, note } = run();
  assert.equal(button().hidden, false);
  assert.equal(
    ((win.document as unknown as Document).querySelector("[data-theme-panel]") as HTMLElement).hidden,
    false,
    "where popovers work the list takes part",
  );
  pick("forest");
  assert.equal(root.dataset.theme, "forest");
  assert.equal(store.get("manual-theme"), "forest");
  assert.equal(button().getAttribute("aria-label"), "Theme: Forest");
  assert.equal(button().title, "Theme: Forest");
  assert.equal(button().dataset.mode, "dark", "Forest is a dark theme");
  assert.equal(note(), "Saved on this device");
  pick("contrast");
  assert.equal(button().getAttribute("aria-label"), "Theme: High contrast");
  assert.equal(button().dataset.mode, "light");
  pick("system");
  assert.equal(root.dataset.theme, undefined);
  assert.equal(store.has("manual-theme"), false);
});

test("with storage blocked a pick still applies, and the list says it was not saved", () => {
  const { root, pick, note } = run({ storage: "throws" });
  pick("paper");
  assert.equal(root.dataset.theme, "paper");
  assert.equal(note(), "Not saved: this browser blocked storage");
});

test("another tab's pick reaches this page", () => {
  const { win, root, store, checked } = run();
  store.set("manual-theme", "slate");
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: "manual-theme" });
  win.dispatchEvent(event);
  assert.equal(root.dataset.theme, "slate");
  assert.equal(checked(), "slate");
});

test("without the popover API the button switches between light and dark, as the toggle did", () => {
  const { win, root, button, store } = run({ popover: false });
  assert.equal(button().hasAttribute("popovertarget"), false);
  const panel = (win.document as unknown as Document).querySelector("[data-theme-panel]") as HTMLElement;
  assert.equal(panel.hidden, true, "the list stays hidden, since the :popover-open rule that hides it is dropped");
  assert.equal(button().getAttribute("aria-label"), "Switch to dark theme");
  button().click();
  assert.equal(root.dataset.theme, "dark");
  assert.equal(store.get("manual-theme"), "dark");
  assert.equal(button().getAttribute("aria-label"), "Switch to light theme");
});
