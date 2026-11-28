// The reader's theme choice. The page loads this file as a blocking script in <head>, so a stored theme applies before
// the first paint and the page never flashes another theme. Without a stored theme the page follows
// prefers-color-scheme in Clay and Cream, light or dark. The header's theme button opens a popover of radios, one for
// following the device and one for each theme in docs/design/book-tokens.json; where the popover API is missing the
// list stays hidden and the button switches between light and dark. Without JavaScript the page follows
// prefers-color-scheme and the button and the list stay hidden. The file is served as-is from public/, not bundled, so
// it stays a same-origin script that a content security policy can allow by path.
(() => {
  const KEY = "manual-theme";
  // The ids book-tokens.json's themes list holds, in its order; test/theme.test.ts keeps the two equal.
  const THEMES = ["light", "dark", "paper", "slate", "forest", "contrast"];
  // The themes whose scheme is dark: the light and dark fallback and the button's icon read them.
  const DARK = ["dark", "forest"];
  const SYSTEM = "system";
  const root = document.documentElement;
  const read = () => {
    try {
      const value = localStorage.getItem(KEY);
      return THEMES.includes(value) ? value : null;
    } catch {
      return null;
    }
  };
  const stored = read();
  if (stored) root.dataset.theme = stored;

  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  const current = () => root.dataset.theme ?? (scheme.matches ? "dark" : "light");
  const mode = () => (DARK.includes(current()) ? "dark" : "light");

  /** Applies a choice and stores it; says whether storage kept it. */
  const choose = (value) => {
    if (value === SYSTEM) delete root.dataset.theme;
    else root.dataset.theme = value;
    try {
      if (value === SYSTEM) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, value);
      return true;
    } catch {
      // Storage can be off; the choice then lasts for this page only.
      return false;
    }
  };

  document.addEventListener("DOMContentLoaded", () => {
    const buttons = [...document.querySelectorAll("[data-theme-picker]")];
    const panels = [...document.querySelectorAll("[data-theme-panel]")];
    const popover = typeof HTMLElement.prototype.showPopover === "function";
    const nameOf = (value) =>
      panels[0]?.querySelector(`input[value="${value}"]`)?.closest("label")?.querySelector("[data-theme-name]")
        ?.textContent ?? value;
    let saved = true;
    // The button names the theme in use, so a reader knows it before opening the list. Without the popover API it
    // names the other mode, which a press switches to.
    const sync = () => {
      const choice = root.dataset.theme ?? SYSTEM;
      for (const button of buttons) {
        const label = popover ? `Theme: ${nameOf(choice)}` : `Switch to ${mode() === "dark" ? "light" : "dark"} theme`;
        button.dataset.mode = mode();
        button.setAttribute("aria-label", label);
        button.title = label;
      }
      for (const panel of panels) {
        for (const input of panel.querySelectorAll("input[type=radio]")) input.checked = input.value === choice;
        const note = panel.querySelector("[data-theme-note]");
        if (note) note.textContent = saved ? "Saved on this device" : "Not saved: this browser blocked storage";
      }
    };
    // With no stored theme the page follows the system, so the button's name follows it too.
    scheme.addEventListener("change", sync);
    // Another tab of the book may pick a theme; this page then shows it.
    window.addEventListener("storage", (event) => {
      if (event.key !== KEY && event.key !== null) return;
      const value = read();
      if (value) root.dataset.theme = value;
      else delete root.dataset.theme;
      sync();
    });
    for (const panel of panels) {
      panel.addEventListener("change", (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.type !== "radio") return;
        saved = choose(input.value === SYSTEM || THEMES.includes(input.value) ? input.value : SYSTEM);
        sync();
      });
    }
    // The list renders hidden, because a browser without the popover API also drops the `:popover-open` rule that
    // hides a closed one; only where popovers work does it take part.
    for (const panel of panels) panel.hidden = !popover;
    for (const button of buttons) {
      button.hidden = false;
      if (popover) continue;
      // Without the popover API the button never opens the list; it switches between light and dark.
      button.removeAttribute("popovertarget");
      button.addEventListener("click", () => {
        saved = choose(mode() === "dark" ? "light" : "dark");
        sync();
      });
    }
    sync();
  });
})();
