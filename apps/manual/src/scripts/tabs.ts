// Progressive enhancement for `.tabs`: without this script every panel shows under its own heading. With it, a tab
// list built from those headings shows one panel at a time, following the WAI-ARIA tabs pattern with automatic
// activation (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/).

function select(tabs: HTMLButtonElement[], panels: HTMLElement[], index: number, focus: boolean): void {
  tabs.forEach((tab, i) => {
    const selected = i === index;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = panels[i];
    if (panel) panel.hidden = !selected;
  });
  if (focus) tabs[index]?.focus();
}

function nextIndex(key: string, index: number, count: number): number | undefined {
  if (key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

// Maps each enhanced panel to the call that shows it, so a link to anything inside a hidden panel can show the panel.
const panelShowers = new Map<HTMLElement, () => void>();

function enhance(root: HTMLElement): void {
  const panels = [...root.querySelectorAll<HTMLElement>(":scope > .tabs__panel")];
  if (panels.length === 0) return;
  const list = document.createElement("div");
  list.className = "tabs__list";
  list.setAttribute("role", "tablist");
  const label = root.dataset.label;
  if (label) list.setAttribute("aria-label", label);
  const tabs = panels.map((panel, i) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "tabs__tab";
    tab.id = `${panel.id}-tab`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panel.id);
    tab.textContent = panel.querySelector(".tabs__heading")?.textContent?.trim() ?? `Tab ${i + 1}`;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    list.append(tab);
    return tab;
  });
  tabs.forEach((tab, i) => {
    const show = () => select(tabs, panels, i, false);
    const panel = panels[i];
    if (panel) panelShowers.set(panel, show);
    tab.addEventListener("click", show);
    tab.addEventListener("keydown", (event) => {
      const next = nextIndex(event.key, i, tabs.length);
      if (next === undefined) return;
      event.preventDefault();
      select(tabs, panels, next, true);
    });
  });
  root.prepend(list);
  root.dataset.enhanced = "";
  select(tabs, panels, 0, false);
}

/**
 * Finds the element a fragment names, as HTML does: the fragment as written first, then percent-decoded.
 */
function fragmentTarget(hash: string): HTMLElement | null {
  const raw = hash.slice(1);
  if (raw === "") return null;
  const found = document.getElementById(raw);
  if (found) return found;
  try {
    return document.getElementById(decodeURIComponent(raw));
  } catch {
    return null;
  }
}

/**
 * Shows the tab that holds the element a fragment names, such as a listing in a tab other than the first. A browser
 * cannot scroll to an element inside a hidden panel, so a link to one would otherwise do nothing. Returns the element
 * if its tab was hidden and is now shown.
 */
function reveal(hash: string): HTMLElement | undefined {
  const target = fragmentTarget(hash);
  const panel = target?.closest<HTMLElement>(".tabs__panel");
  const show = panel?.hidden ? panelShowers.get(panel) : undefined;
  if (!target || !show) return undefined;
  show();
  return target;
}

for (const root of document.querySelectorAll<HTMLElement>(".tabs")) enhance(root);

// A plain click on a link into this page shows the tab before the browser follows the link, so the browser's own
// scroll finds the target visible. This covers a link to the fragment already in the address bar, which fires no
// hashchange. Three kinds of click leave the page as it is: one that opens the link in another tab or window, one that
// downloads it, and one that another script has handled.
document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href*='#']") : null;
  if (!link || link.hasAttribute("download") || (link.target !== "" && link.target !== "_self")) return;
  if (link.pathname === window.location.pathname && link.origin === window.location.origin) reveal(link.hash);
});

// When the fragment changes, as on going back or forward, the browser has already tried to scroll while the panel was
// hidden, so the script scrolls once the tab shows.
window.addEventListener("hashchange", () => reveal(window.location.hash)?.scrollIntoView());

// On arrival with a fragment the browser fails to scroll for the same reason, so the script scrolls too. A reload or a
// return through history restores the reader's own scroll position, so there the tab shows and the page stays put.
function arrive(): void {
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const restored = navigation?.type === "reload" || navigation?.type === "back_forward";
  const target = reveal(window.location.hash);
  if (!restored) target?.scrollIntoView();
}

arrive();

// A module, so its functions stay out of the global scope the other page scripts share.
export {};
