// The reader's theme: a palette in a mode. The page loads this file as a blocking script in <head>, so a stored choice
// applies before the first paint and the page never flashes another theme. The palette is Clay and Cream, Plum,
// Amethyst, Ocean, Forest or High contrast, and the mode is light, dark or matching the device. With nothing stored the
// page shows Clay and Cream and follows prefers-color-scheme. The header's theme button opens a popover with the mode as
// three radios and the palettes as six; where the popover API is missing the list stays hidden and the button switches
// between light and dark. Without JavaScript the page follows prefers-color-scheme in Clay and Cream, and the button and
// the list stay hidden. The file is served as-is from public/, not bundled, so a content security policy can allow it
// by path.
(() => {
  // The mode key holds "light" or "dark", as it did before palettes existed, and nothing while the page follows the
  // device. The palette key holds a palette other than Clay and Cream.
  const MODE_KEY = "manual-theme";
  const PALETTE_KEY = "manual-palette";
  const CLAY = "clay";
  const DEVICE = "device";
  // The palettes book-tokens.json's themes list names, in its order; test/theme.test.ts keeps the two equal.
  const PALETTES = ["clay", "plum", "amethyst", "ocean", "forest", "contrast"];
  // Palettes the book has replaced, and the palette each one's readers now get. Keep this map: a reader's browser
  // still stores "paper" or "slate", and an offline or cached copy of an older page may keep writing those names.
  // Without the map, such a reader would fall back to Clay and Cream.
  const RENAMED = new Map([
    ["paper", "plum"],
    ["slate", "ocean"],
  ]);
  const root = document.documentElement;
  const read = (key, allowed) => {
    try {
      const stored = localStorage.getItem(key);
      // Only the palette key holds a renamed value; the mode key is "light" or "dark".
      const value = key === PALETTE_KEY ? (RENAMED.get(stored) ?? stored) : stored;
      return allowed.includes(value) ? value : null;
    } catch {
      return null;
    }
  };
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  const state = { mode: DEVICE, palette: CLAY };
  const load = () => {
    state.mode = read(MODE_KEY, ["light", "dark"]) ?? DEVICE;
    state.palette = read(PALETTE_KEY, PALETTES) ?? CLAY;
  };
  /** The mode in effect: the stored one, or the device's. */
  const mode = () => (state.mode === DEVICE ? (scheme.matches ? "dark" : "light") : state.mode);
  /**
   * Puts the theme on <html>: `light` or `dark` for Clay and Cream, `<palette>-<mode>` for any other palette. Clay and
   * Cream following the device takes no attribute, so the stylesheet's own media query follows the device.
   */
  const apply = () => {
    if (state.palette === CLAY && state.mode === DEVICE) delete root.dataset.theme;
    else root.dataset.theme = state.palette === CLAY ? mode() : `${state.palette}-${mode()}`;
    paintBar();
  };
  /**
   * The browser's own bar takes the page's colour. The layout's two theme-color tags give Clay and Cream's colours for
   * the device's light and dark; a picked theme puts its own page colour in both, read from the stylesheet once it has
   * loaded, and no pick gives the tags back their own colours.
   */
  const bars = [];
  const paintBar = () => {
    if (bars.length === 0) return;
    const picked = root.dataset.theme !== undefined;
    const color = picked ? getComputedStyle(root).backgroundColor : "";
    for (const bar of bars) bar.meta.setAttribute("content", picked && color ? color : bar.own);
  };
  load();
  apply();
  // A palette other than Clay and Cream follows the device through this script, so it changes with the device. Any other
  // choice puts the same attribute back, which changes nothing.
  scheme.addEventListener("change", apply);

  /** Stores one choice, or forgets it for its default; says whether storage kept it. */
  const store = (key, value, fallback) => {
    try {
      if (value === fallback) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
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
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      bars.push({ meta, own: meta.getAttribute("content") ?? "" });
    }
    paintBar();
    const nameOf = (value) =>
      panels[0]?.querySelector(`input[value="${value}"]`)?.closest("label")?.querySelector("[data-theme-name]")
        ?.textContent ?? value;
    let saved = true;
    // The button names the palette and the mode, such as "Theme: Plum, dark". Without the popover API it names the
    // other mode, which a press switches to.
    const sync = () => {
      const how = state.mode === DEVICE ? `matching this device (${mode()})` : mode();
      const other = mode() === "dark" ? "light" : "dark";
      for (const button of buttons) {
        const label = popover ? `Theme: ${nameOf(state.palette)}, ${how}` : `Switch to ${other} theme`;
        button.dataset.mode = mode();
        button.setAttribute("aria-label", label);
        button.title = label;
      }
      for (const panel of panels) {
        for (const input of panel.querySelectorAll("input[type=radio]")) {
          input.checked = input.value === (input.dataset.themeGroup === "mode" ? state.mode : state.palette);
        }
        const note = panel.querySelector("[data-theme-note]");
        if (note) note.textContent = saved ? "Saved on this device" : "Not saved: this browser blocked storage";
      }
    };
    scheme.addEventListener("change", sync);
    /**
     * Hangs a list under its button: the CSS right-aligns the list to the button's right edge from this distance, the
     * window's right edge to the button's, and keeps it inside the window (styles/components.css). Only a visible
     * button gives a rect, so a hidden one leaves the CSS's own place, the window's right edge.
     */
    const place = (panel) => {
      const button = buttons.find((candidate) => candidate.getAttribute("popovertarget") === panel.id);
      const rect = button?.getBoundingClientRect();
      if (!rect || rect.width === 0) panel.style.removeProperty("--popover-right");
      else panel.style.setProperty("--popover-right", `${Math.max(0, Math.round(root.clientWidth - rect.right))}px`);
    };
    for (const panel of panels) {
      // beforetoggle runs before the list shows, so it is in place at its first frame. While open it follows a resize,
      // including the one the docked playground causes by narrowing the header.
      panel.addEventListener("beforetoggle", (event) => {
        if (event.newState === "open") place(panel);
      });
      window.addEventListener("resize", () => {
        if (panel.matches(":popover-open")) place(panel);
      });
      if (typeof ResizeObserver === "function") {
        const observer = new ResizeObserver(() => {
          if (panel.matches(":popover-open")) place(panel);
        });
        for (const button of buttons) if (button.parentElement) observer.observe(button.parentElement);
      }
    }
    // Another tab of the book may change the theme; this page then shows it.
    window.addEventListener("storage", (event) => {
      if (event.key !== MODE_KEY && event.key !== PALETTE_KEY && event.key !== null) return;
      load();
      apply();
      // The other tab's write was stored, so the note stops saying this tab's own pick was not.
      saved = true;
      sync();
    });
    for (const panel of panels) {
      panel.addEventListener("change", (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.type !== "radio" || !input.dataset.themeGroup) return;
        if (input.dataset.themeGroup === "mode") {
          state.mode = ["light", "dark"].includes(input.value) ? input.value : DEVICE;
          saved = store(MODE_KEY, state.mode, DEVICE);
        } else {
          state.palette = PALETTES.includes(input.value) ? input.value : CLAY;
          saved = store(PALETTE_KEY, state.palette, CLAY);
        }
        apply();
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
        state.mode = mode() === "dark" ? "light" : "dark";
        saved = store(MODE_KEY, state.mode, DEVICE);
        apply();
        sync();
      });
    }
    sync();
  });
})();
