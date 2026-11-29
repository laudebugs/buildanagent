// The sticky header's script: the phone menu, the phone search panel, the phone toolbar at the window's foot, the
// hide-on-scroll rule both bars follow and the reading progress line. The decisions live in header-state.ts; this file
// reads the page, calls them and applies the answers. Without JavaScript the buttons this file shows stay hidden, the
// header stays shown, and the progress line stays empty.
//
// It has one passive scroll listener, which only asks for an animation frame; the frame reads the scroll position and
// the cached measurements, then writes one attribute and one transform. Nothing is measured while scrolling except the
// page's scroll height, which is read before the frame writes anything.

import {
  type HeaderFlags,
  type HeaderState,
  initialHeaderState,
  nextHeaderState,
  readingProgress,
} from "./header-state.js";

// The same query as the phone rules in styles/header.css; test/header-static.test.ts fails if they differ.
const PHONE = "(max-width: 760px), (pointer: coarse)";

const header = document.querySelector<HTMLElement>("[data-site-header]");
const root = document.documentElement;
const phone = window.matchMedia(PHONE);
const inner = header?.querySelector<HTMLElement>(".site-header__inner") ?? null;
const isPhone = () => phone.matches || root.hasAttribute("data-header-compact");

/**
 * Marks the header compact when its desktop row overflows it, so styles/header.css lays it out as a phone's. The mark
 * comes off, the row is measured and the mark goes back on within one call, before the browser paints, so a header
 * that grows wide enough gets its desktop row back. A phone window has the phone row already, so it is never marked.
 */
function fitHeader(): void {
  if (inner === null) return;
  root.removeAttribute("data-header-compact");
  if (!phone.matches && inner.scrollWidth > inner.clientWidth) root.setAttribute("data-header-compact", "");
}
fitHeader();
let wasPhone = isPhone();

let state: HeaderState = initialHeaderState(window.scrollY);
let headerHeight = header?.getBoundingClientRect().height ?? 0;
let frame = 0;

// The menu and the search panel, both present on every page.
const menuButton = header?.querySelector<HTMLButtonElement>("[data-menu-button]") ?? null;
const menu = header?.querySelector<HTMLElement>("[data-menu]") ?? null;
const searchToggle = header?.querySelector<HTMLButtonElement>("[data-search-toggle]") ?? null;
const searchPanel = header?.querySelector<HTMLElement>("[data-header-search]") ?? null;
// The phone toolbar (SiteHeader.astro), a sibling of the header: the scripts that run its panels show its buttons.
const toolbar = document.querySelector<HTMLElement>("[data-tool-bar]");
// The reading settings' panel (public/scripts/reading-panel.js runs it), which the header's "Aa" button and the
// toolbar's Text button open, and the theme list (public/scripts/theme.js), which the theme buttons open.
const settingsPanel = header?.querySelector<HTMLElement>("[data-reading-panel]") ?? null;
const themePanel = header?.querySelector<HTMLElement>("[data-theme-panel]") ?? null;
const isPopoverOpen = (panel: HTMLElement | null) => {
  try {
    return !!panel?.matches(":popover-open");
  } catch {
    // A browser without the popover API cannot match the selector, and has no such panel open.
    return false;
  }
};

const isOpen = (button: HTMLElement | null) => button?.getAttribute("aria-expanded") === "true";

function flags(): HeaderFlags {
  const active = document.activeElement;
  return {
    // Only a phone window hides its header on a scroll; a desktop header in the phone's row stays put.
    phone: phone.matches,
    menuOpen: isOpen(menuButton),
    searchOpen: isOpen(searchToggle),
    settingsOpen: isPopoverOpen(settingsPanel),
    themeOpen: isPopoverOpen(themePanel),
    // A tap leaves focus on a button in some browsers; only focus a keyboard or a typing reader put there counts.
    focusInside:
      !!active && (!!header?.contains(active) || !!toolbar?.contains(active)) && active.matches(":focus-visible"),
    headerHeight,
  };
}

function applyHeader(): void {
  frame = 0;
  const docEl = document.documentElement;
  // Past the end of the page, an iOS overscroll bounce would read as an upward scroll and bring the header back.
  const y = Math.min(window.scrollY, Math.max(0, docEl.scrollHeight - docEl.clientHeight));
  const next = nextHeaderState(state, y, flags());
  if (next.hidden !== state.hidden) root.toggleAttribute("data-header-hidden", next.hidden);
  state = next;
  if (progress) paintProgress(y);
}

function schedule(): void {
  if (!frame) frame = window.requestAnimationFrame(applyHeader);
}

// ---- The menu and the search panel ---------------------------------------------------------------------------------

function setMenu(open: boolean, refocus = false): void {
  if (!menuButton || !menu) return;
  if (open) setSearch(false);
  menuButton.setAttribute("aria-expanded", String(open));
  menu.hidden = !open;
  if (open) {
    menu.querySelector<HTMLElement>("a")?.focus();
  } else if (refocus) {
    menuButton.focus();
  }
  schedule();
}

function setSearch(open: boolean, refocus = false): void {
  if (!searchToggle || !searchPanel) return;
  if (open) setMenu(false);
  searchToggle.setAttribute("aria-expanded", String(open));
  searchPanel.toggleAttribute("data-open", open);
  if (open) searchPanel.querySelector<HTMLElement>("input")?.focus();
  else if (refocus) searchToggle.focus();
  schedule();
}

function closeAll(): void {
  setMenu(false);
  setSearch(false);
}

menuButton?.addEventListener("click", () => setMenu(!isOpen(menuButton)));
// Opening the reading settings or the theme list closes the menu and the search panel, so only one panel covers the
// page. The reading settings and the theme list are popovers, which a click on the menu or search button closes in
// turn. An open popover pins both bars, as the menu does; the next frame's hide rule sees that.
for (const panel of [settingsPanel, themePanel]) {
  panel?.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState === "open") closeAll();
  });
  panel?.addEventListener("toggle", schedule);
}
searchToggle?.addEventListener("click", () => setSearch(!isOpen(searchToggle)));
if (menuButton) menuButton.hidden = false;
if (searchToggle) searchToggle.hidden = false;

// A link in the menu is a navigation, so the menu closes; the page that opens starts with it closed.
menu?.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("a")) setMenu(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (isOpen(menuButton)) setMenu(false, true);
  else if (isOpen(searchToggle)) setSearch(false, true);
});

document.addEventListener("pointerdown", (event) => {
  if (header && event.target instanceof Node && !header.contains(event.target)) closeAll();
});

// Tabbing out of the header closes whatever is open, so a panel never hangs over the page behind the reader's focus.
header?.addEventListener("focusout", (event) => {
  if (event.relatedTarget instanceof Node && !header.contains(event.relatedTarget)) closeAll();
});

// Keyboard focus moving into a hidden header or toolbar brings both back.
header?.addEventListener("focusin", schedule);
toolbar?.addEventListener("focusin", schedule);
window.addEventListener("pageshow", closeAll);

// ---- The phone toolbar -------------------------------------------------------------------------------------------

// The toolbar is one stop in the tab order, as a toolbar is: the tool last focused keeps tabindex 0, and the arrow
// keys, Home and End move between the tools that show. A tool its script never showed is skipped.
const tools = () =>
  [...(toolbar?.querySelectorAll<HTMLElement>(".tool-bar__tool") ?? [])].filter((tool) => !tool.hidden);
function rove(to: HTMLElement): void {
  for (const tool of tools()) tool.tabIndex = tool === to ? 0 : -1;
}
toolbar?.addEventListener("focusin", (event) => {
  if (event.target instanceof HTMLElement && event.target.matches(".tool-bar__tool")) rove(event.target);
});
/** Where each key moves focus from the tool at `at`, among tools 0 to `last`: arrows wrap, Home and End jump. */
const MOVES: Record<string, (at: number, last: number) => number> = {
  ArrowRight: (at, last) => (at + 1) % (last + 1),
  ArrowLeft: (at, last) => (at + last) % (last + 1),
  Home: () => 0,
  End: (_at, last) => last,
};
toolbar?.addEventListener("keydown", (event) => {
  const list = tools();
  const at = list.indexOf(document.activeElement as HTMLElement);
  if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const last = list.length - 1;
  const move = MOVES[event.key];
  if (!move) return;
  const next = move(at, last);
  event.preventDefault();
  list[next]?.focus();
});

// Contents goes to the contents page, as its link says, except on a chapter: there it opens the chapter's own "All
// chapters" list, above the text on a phone, scrolls it into view and gives it focus, so the reader can pick a chapter
// or close the list and keep reading the one they are on.
const chaptersList = document.querySelector<HTMLDetailsElement>(".sidebar__chapters details");
toolbar?.querySelector<HTMLAnchorElement>("[data-tool-contents]")?.addEventListener("click", (event) => {
  if (!chaptersList || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  closeAll();
  chaptersList.open = true;
  const summary = chaptersList.querySelector<HTMLElement>("summary");
  summary?.focus({ preventScroll: true });
  chaptersList.scrollIntoView({ block: "start" });
});

// ---- The reading progress line -------------------------------------------------------------------------------------

const progress = document.querySelector<HTMLElement>("[data-reading-progress]");
const bar = progress?.querySelector<HTMLElement>("[data-reading-bar]") ?? null;
const chapter = document.querySelector<HTMLElement>("[data-reading-chapter]");
let start = 0;
let end = 0;

/** The chapter's top and the end of its main text, as document positions; remeasured when the page's size changes. */
function measure(): void {
  headerHeight = header?.getBoundingClientRect().height ?? 0;
  if (!chapter) return;
  const top = (element: Element) => element.getBoundingClientRect().top + window.scrollY;
  const layout = chapter.closest(".layout") ?? chapter;
  const sources = chapter.querySelector(".chapter-sources");
  start = top(layout);
  end = sources ? top(sources) : top(chapter) + chapter.getBoundingClientRect().height;
}

let painted = -1;
function paintProgress(y: number): void {
  if (!bar) return;
  // Four decimals keep the line within a pixel on any screen and skip writes while the value has not changed.
  const value = Math.round(readingProgress(y, start, end, window.innerHeight) * 10000) / 10000;
  if (value === painted) return;
  painted = value;
  bar.style.transform = `scaleX(${value})`;
}

// ---- Start ---------------------------------------------------------------------------------------------------------

window.addEventListener("scroll", schedule, { passive: true });
window.addEventListener("resize", refresh);
/** Switches between the phone header and the desktop header when the window or the header's own width crosses over. */
function onPhoneChange(): void {
  const now = isPhone();
  if (now === wasPhone) return;
  wasPhone = now;
  if (!now) closeAll();
  measure();
  state = initialHeaderState(window.scrollY);
  root.removeAttribute("data-header-hidden");
  schedule();
}
phone.addEventListener("change", () => {
  fitHeader();
  onPhoneChange();
});
// The header is fitted again whenever it or a part of its row changes size: the window, the docked playground, a
// button the page shows, or a font that loads.
if (header && inner && "ResizeObserver" in window) {
  const observer = new ResizeObserver(() => {
    fitHeader();
    onPhoneChange();
  });
  observer.observe(header);
  for (const part of inner.children) observer.observe(part);
}
/** Remeasures the chapter and the header, then paints the next frame. */
function refresh(): void {
  measure();
  schedule();
}

// Below 64rem the sidebar sits above the article, so opening its "All chapters" list moves the article without resizing
// it: the body is observed as well, and a details element's toggle (which does not bubble) is caught while capturing.
if (typeof ResizeObserver === "function") {
  const observer = new ResizeObserver(refresh);
  if (chapter) observer.observe(chapter);
  observer.observe(document.body);
}
document.addEventListener(
  "toggle",
  (event) => {
    if (event.target instanceof HTMLDetailsElement) refresh();
  },
  { capture: true },
);
window.addEventListener("load", refresh);
document.fonts?.ready.then(refresh);
refresh();
