// Hangs the header's popovers under their own buttons. A panel marked data-popover-anchor and opened by a button
// (popovertarget) gets the custom property --popover-right: the distance from the window's right edge to the button's
// right edge. The stylesheet (styles/theme-picker.css) right-aligns the panel to the button from that distance and keeps it
// inside the window. Beside the docked playground the header narrows, so its buttons no longer sit at the window's
// edge. Without JavaScript the property is unset and the panel stays at the window's right edge.
//
// The file is served as-is from public/, not bundled; the page loads it as a module and the tests import its function.

/**
 * Anchors every panel marked data-popover-anchor under its button: the panel is placed before it first shows, then again
 * on each window resize and each size change of the button's parent while it is open. One resize listener and one
 * observer serve all panels.
 * @param {Window} win
 * @returns {{ place: (panel: Element) => void } | null} null when the page has no such panel
 */
export function anchorPopovers(win) {
  const doc = win.document;
  const root = doc.documentElement;
  const panels = [...doc.querySelectorAll("[data-popover-anchor]")];
  if (panels.length === 0) return null;
  // The header's button and the phone toolbar's open the same panel, and only one of them shows at a time.
  const buttonsOf = (panel) => [...doc.querySelectorAll(`[popovertarget="${panel.id}"]`)];
  const buttonOf = (panel) => {
    const buttons = buttonsOf(panel);
    return buttons.find((button) => button.getClientRects().length > 0) ?? buttons[0];
  };

  // Only a visible button gives a box, so a hidden one leaves the stylesheet's own place, the window's right edge.
  const place = (panel) => {
    const rect = buttonOf(panel)?.getBoundingClientRect();
    if (!rect || rect.width === 0) panel.style.removeProperty("--popover-right");
    else panel.style.setProperty("--popover-right", `${Math.max(0, Math.round(root.clientWidth - rect.right))}px`);
  };
  const placeOpen = () => {
    for (const panel of panels) if (panel.matches(":popover-open")) place(panel);
  };

  // beforetoggle runs before a panel shows, so it is in place at its first frame.
  for (const panel of panels) {
    panel.addEventListener("beforetoggle", (event) => {
      if (event.newState === "open") place(panel);
    });
  }
  win.addEventListener("resize", placeOpen);
  // The docked playground narrows the header without resizing the window, which moves the buttons' parent.
  if (typeof win.ResizeObserver === "function") {
    const observer = new win.ResizeObserver(placeOpen);
    const parents = new Set(panels.flatMap((panel) => buttonsOf(panel).map((button) => button.parentElement)));
    for (const parent of parents) if (parent) observer.observe(parent);
  }
  return { place };
}

if (typeof window !== "undefined" && typeof document !== "undefined") anchorPopovers(window);
