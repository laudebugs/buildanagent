// The exercises' side of the playground (book plan BK25). The build leaves a hidden button after each example
// file an exercise names (src/markdown/rehype-exercises.ts). Once the playground's manifest has loaded, this module
// shows each one as "Edit & run", which opens the playground on the file with the exercise's card above it, or as "Run
// locally", which shows the command that runs the example on the reader's machine, for a file the playground has no
// bundle of. Without JavaScript, or when the manifest cannot load, every button stays hidden and the exercise reads in
// full.

import { ICON_PATHS } from "../components/icons.js";
import { type RouteId, runCommand, targetOf } from "../exercises/routes.js";
import {
  type KeyValueStore,
  localCommand,
  type PanelManifest,
  ROUTE_KEY,
  readStored,
  writeStored,
} from "../playground/panel-state.js";
import { element, icon } from "./playground-dom.js";

/** What the build says about one exercise button, and where it sits. */
export interface ExerciseButton {
  readonly button: HTMLButtonElement;
  /** The example's path from the repository root. */
  readonly file: string;
  readonly harness: string;
  /** What the exercise calls the file, for the button's accessible name: a file name or a listing's number. */
  readonly name: string;
  /** The exercise's list item. */
  readonly item: HTMLElement;
}

/** What the panel needs to open on an exercise's file. */
export interface ExerciseRequest {
  readonly file: string;
  readonly harness: string;
  readonly name: string;
  readonly item: HTMLElement;
}

/** The exercise buttons the build left in `root`, in page order. */
export function exerciseButtonsIn(root: ParentNode): ExerciseButton[] {
  const found: ExerciseButton[] = [];
  for (const button of root.querySelectorAll<HTMLButtonElement>("button.exercise-run")) {
    const { exerciseFile: file, exerciseHarness: harness, exerciseName: name } = button.dataset;
    const item = button.closest<HTMLElement>("li.exercise");
    if (file && harness && name && item) found.push({ button, file, harness, name, item });
  }
  return found;
}

/** Whether the manifest holds a bundle for the file, so the playground can run it. */
export const runsInPlayground = (manifest: PanelManifest, file: string): boolean =>
  manifest.examples[file] !== undefined;

/**
 * Shows the button. A file with a bundle gets "Edit & run", which calls `open`. Any other example gets "Run locally": a
 * small group under the button holds the command that runs it on the reader's machine, with a Copy button.
 */
export function showExerciseButton(
  entry: ExerciseButton,
  manifest: PanelManifest,
  open: (request: ExerciseRequest, opener: HTMLButtonElement) => void,
): void {
  const { button, file, harness, name, item } = entry;
  if (runsInPlayground(manifest, file)) {
    button.append(icon(ICON_PATHS.play), element("span", undefined, "Edit & run"));
    button.setAttribute("aria-label", `Edit and run ${name} in the playground`);
    button.addEventListener("click", () => open({ file, harness, name, item }, button));
  } else {
    button.classList.add("exercise-run--local");
    button.append(icon(ICON_PATHS.terminal), element("span", undefined, "Run locally"));
    button.setAttribute("aria-label", `Run ${name} on your machine`);
    addLocalGroup(button, file, harness);
  }
  button.hidden = false;
}

/** Copies `text` and says, in `status`, whether it worked, for a screen reader to hear. */
async function copyText(text: string, status: HTMLElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = "Copied the command";
  } catch {
    status.textContent = "Could not copy: select the command to copy it";
  }
}

let groups = 0;

/** The group under a "Run locally" button: the command, a Copy button and a line a screen reader hears when it copies. */
function addLocalGroup(button: HTMLButtonElement, file: string, harness: string): void {
  const id = `exercise-local-${++groups}`;
  const group = element("span", "exercise-pop");
  group.id = id;
  group.hidden = true;
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", `Run ${file} on your machine`);
  // The one command the tray's routes use to run this example, so the check that runs them covers it; a file that is
  // no numbered example falls back to the harness's whole test command.
  const target = targetOf(file);
  const command = target === undefined ? localCommand(harness) : runCommand(target);
  const copy = element("button", "exercise-pop__copy", "Copy command");
  copy.type = "button";
  const status = element("span", "visually-hidden");
  status.setAttribute("role", "status");
  copy.addEventListener("click", () => void copyText(command, status));
  group.append(
    element("span", "exercise-pop__text", "This example does not run in the browser, so it runs on your machine:"),
    element("code", "exercise-pop__command", command),
    copy,
    status,
  );
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", id);
  button.after(group);
  const setOpen = (open: boolean) => {
    group.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  };
  button.addEventListener("click", () => setOpen(group.hidden === true));
  group.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setOpen(false);
    button.focus();
  });
  document.addEventListener("pointerdown", (event) => {
    if (
      !group.hidden &&
      event.target instanceof Node &&
      !group.contains(event.target) &&
      !button.contains(event.target)
    ) {
      setOpen(false);
    }
  });
}

/** The chapter's number from the page's label ("Chapter 3"), for "Exercise 3.1"; undefined when the page has none. */
function chapterNumber(): string | undefined {
  return /\d+/.exec(document.querySelector(".chapter-head__label")?.textContent ?? "")?.[0];
}

/** The exercise's number among its list's items, counted from 1. */
function numberOf(item: HTMLElement): number {
  return [...(item.parentElement?.children ?? [])].indexOf(item) + 1;
}

/** What the exercise's title reads: the text of the bold that opens it. */
export function titleOf(item: HTMLElement): string {
  return (item.querySelector(".exercise-title strong, strong")?.textContent ?? "").trim();
}

/**
 * A copy of the exercise's steps for the card: each block of the item except the title and the tray, with the buttons,
 * ids and glossary cards that would not work in a copy taken out. A paragraph that opens with the title keeps the text
 * after it, so an exercise not yet split into steps still gives one step.
 */
function stepsOf(item: HTMLElement): HTMLElement[] {
  const steps: HTMLElement[] = [];
  // An exercise written as one run of text holds no paragraph; it is then its own single block.
  const blocks = item.querySelector(":scope > p") === null ? [item] : [...item.children];
  for (const block of blocks) {
    if (!(block instanceof HTMLElement) || block.matches("details, button")) continue;
    const copy = block.cloneNode(true) as HTMLElement;
    for (const extra of copy.querySelectorAll(".exercise-run, .exercise-pop, .glossary-card, details")) extra.remove();
    for (const withId of copy.querySelectorAll("[id]")) withId.removeAttribute("id");
    // A link to a listing on the page would scroll the page behind the panel and take focus out of the card.
    for (const link of copy.querySelectorAll("a")) link.replaceWith(...link.childNodes);
    copy.removeAttribute("id");
    // The title is the bold that opens the item; what follows it in the same paragraph is the first step.
    const lead = copy.firstElementChild;
    if (steps.length === 0 && lead?.matches("strong")) {
      lead.remove();
      if (!copy.textContent?.trim()) continue;
    }
    const step = element("li", "exercise-card__step");
    step.append(...copy.childNodes);
    steps.push(step);
  }
  return steps;
}

/** The card's pieces, which the panel puts above the editor. */
export interface ExerciseCard {
  readonly root: HTMLDetailsElement;
  /** The Reset file button, which the panel connects to the editor's Reset. */
  readonly reset: HTMLButtonElement;
}

/**
 * The card the playground shows above an exercise's file: its number and title, its steps, a link back to the exercise
 * and a button that puts the file back. It is a disclosure, open at first, so a reader short of room can fold it.
 */
export function exerciseCard(request: ExerciseRequest, back: () => void): ExerciseCard {
  const root = element("details", "exercise-card");
  root.open = true;
  const chapter = chapterNumber();
  const number = `Exercise ${chapter === undefined ? "" : `${chapter}.`}${numberOf(request.item)}`;
  const summary = element("summary", "exercise-card__summary");
  summary.append(
    element("span", "exercise-card__label", number),
    element("strong", "exercise-card__title", titleOf(request.item)),
  );
  const steps = element("ol", "exercise-card__steps");
  steps.append(...stepsOf(request.item));
  const actions = element("div", "exercise-card__actions");
  const backButton = element("button", "control exercise-card__back", "Back to the exercise");
  backButton.type = "button";
  backButton.addEventListener("click", back);
  const reset = element("button", "control exercise-card__reset");
  reset.type = "button";
  reset.append(icon(ICON_PATHS.restart), element("span", undefined, "Reset file"));
  reset.disabled = true;
  actions.append(backButton, reset);
  root.append(summary, steps, actions);
  return { root, reset };
}

/** The route the tray shows before the reader chooses: cloning only this harness, the owner's choice of 2026-11-29. */
const DEFAULT_ROUTE: RouteId = "sparse";

/**
 * Turns each tray's routes, which the build lists one under another, into a switch that shows one route at a time, and
 * adds a Copy button to each command. The reader's choice is kept in `storage` and applies to every tray, so it
 * survives a reload and carries from one exercise to the next. A tray without this script keeps every route in view.
 */
export function enhanceTrays(root: ParentNode, storage: KeyValueStore | undefined): void {
  const trays = [...root.querySelectorAll<HTMLElement>("details.exercise-local")];
  const choose = (route: string) => {
    writeStored(storage, ROUTE_KEY, route);
    for (const tray of trays) showRoute(tray, route);
  };
  for (const tray of trays) {
    const sections = [...tray.querySelectorAll<HTMLElement>(".exercise-local__route")];
    const ids = [...new Set(sections.map((section) => section.dataset.route ?? ""))].filter(Boolean);
    if (ids.length === 0) continue;
    const switcher = element("div", "exercise-local__switch");
    switcher.setAttribute("role", "group");
    switcher.setAttribute("aria-label", "How you get the files");
    for (const id of ids) {
      const label = sections.find((section) => section.dataset.route === id)?.querySelector(".exercise-local__label");
      const button = element("button", "exercise-local__choice", label?.textContent ?? id);
      button.type = "button";
      button.dataset.route = id;
      button.addEventListener("click", () => choose(id));
      switcher.append(button);
    }
    tray.querySelector(".exercise-local__routes")?.before(switcher);
    const status = element("span", "visually-hidden");
    status.setAttribute("role", "status");
    tray.append(status);
    for (const command of tray.querySelectorAll<HTMLElement>(".exercise-local__command")) {
      const copy = element("button", "exercise-local__copy", "Copy");
      copy.type = "button";
      // Each button names its command, so a screen reader can tell the four of a route apart.
      copy.setAttribute("aria-label", `Copy: ${(command.textContent ?? "").split("\n")[0]}`);
      copy.addEventListener("click", () => void copyText(command.textContent ?? "", status));
      command.after(copy);
    }
    tray.classList.add("exercise-local--switched");
  }
  const stored = readStored(storage, ROUTE_KEY);
  for (const tray of trays) {
    const ids = [...tray.querySelectorAll<HTMLElement>(".exercise-local__choice")].map(
      (button) => button.dataset.route ?? "",
    );
    const wanted = [stored, DEFAULT_ROUTE, ids[0]].find((id): id is string => id != null && ids.includes(id));
    if (wanted !== undefined) showRoute(tray, wanted);
  }
}

/** Shows one route of a tray, if the tray offers it, and marks its choice pressed. */
function showRoute(tray: HTMLElement, route: string): void {
  const sections = [...tray.querySelectorAll<HTMLElement>(".exercise-local__route")];
  if (!sections.some((section) => section.dataset.route === route)) return;
  for (const section of sections) section.hidden = section.dataset.route !== route;
  for (const button of tray.querySelectorAll<HTMLButtonElement>(".exercise-local__choice")) {
    button.setAttribute("aria-pressed", String(button.dataset.route === route));
  }
}
