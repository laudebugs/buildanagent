// The WAI-ARIA tabs pattern with automatic activation (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/), shared by the
// chapter's tabs (tabs.ts) and the playground panel's tabs (playground.ts): one tab selected, its panel shown, and
// the arrow keys, Home and End moving the selection.

/** Selects the tab at `index`, shows its panel and hides the rest; moves focus to it when `focus` is set. */
export function selectTab(tabs: HTMLElement[], panels: HTMLElement[], index: number, focus: boolean): void {
  tabs.forEach((tab, i) => {
    const selected = i === index;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = panels[i];
    if (panel) panel.hidden = !selected;
  });
  if (focus) tabs[index]?.focus();
}

/** The tab a key moves to from `index`, among `count` tabs, or undefined for a key the pattern does not use. */
export function nextTabIndex(key: string, index: number, count: number): number | undefined {
  if (key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}
