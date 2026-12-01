import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { Element, ElementContent, Root } from "hast";
import { SKIP, visit } from "unist-util-visit";
import type { VFile } from "vfile";
import type { Book } from "../book/load.js";
import { type ExerciseTarget, type Route, routesFor, targetOf } from "../exercises/routes.js";
import { playgroundSources, REPLAY_ONLY } from "../playground/build.js";
import { PLAYGROUND_HARNESSES } from "../playground/bundle.js";
import { checkedChapter } from "./chapter-file.js";
import { failAt } from "./fail.js";

/** The longest a labelled step may run, in whitespace-separated words. */
export const MAX_STEP_WORDS = 60;

/** An example's path as an exercise writes it in inline code: `verify/<harness>/examples/<file>.ts` or ours. */
const EXAMPLE_PATH = /^((?:verify|packages)\/[a-z0-9-]+)\/examples\/[A-Za-z0-9._-]+\.ts$/;

/** The class of the label that `:step[Predict]` writes, which the plugin looks for at the start of a paragraph. */
export const STEP_LABEL_CLASS = "exercise-step__label";

/** The text an element holds, without its tags. */
function textOf(node: Element | ElementContent | Root): string {
  if (node.type === "text") return node.value;
  return "children" in node ? node.children.map((child) => textOf(child as ElementContent)).join("") : "";
}

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/**
 * The words a step holds: text that sits in separate elements, such as a glossary link and the card behind it, counts
 * as separate words. Each text node counts on its own, so in-word emphasis such as `**a**b` counts as two, which can
 * only over-count a step.
 */
function wordsIn(node: Element | ElementContent): number {
  if (node.type === "text") return words(node.value);
  if (!("children" in node)) return 0;
  return node.children.reduce((sum, child) => sum + wordsIn(child as ElementContent), 0);
}

const classesOf = (node: Element): readonly string[] =>
  Array.isArray(node.properties.className) ? node.properties.className.map(String) : [];

const isElement = (node: ElementContent | undefined, tag: string): node is Element =>
  node?.type === "element" && node.tagName === tag;

/** A file an exercise names, with the harness directory its example belongs to. */
export interface ExerciseFile {
  readonly path: string;
  readonly harness: string;
}

/**
 * Marks up the chapter's exercises for the playground. Each inline-code path of an example file that exists in the
 * repository gets a hidden `button.exercise-run` right after its first mention in an exercise, and each reference to a
 * listing of such a file gets one after the link. The page script shows "Edit & run" or "Run locally" on the button
 * once the playground's manifest says which the file gets, so a reader without JavaScript sees the exercise as plain
 * text. A paragraph that opens with a `:step[Label]` label gets the class `exercise-step`, and a step longer than
 * MAX_STEP_WORDS words fails the render. A path under a harness the playground bundles, which no listing shows and the
 * build therefore never bundles, fails too, so a button cannot go missing without notice.
 */
export function rehypeExercises(options: { readonly book: Book }) {
  const { book } = options;
  const listed = new Set(playgroundSources(book).map((source) => source.path));
  return (tree: Root, file: VFile): void => {
    checkedChapter(file);
    const list = exerciseList(tree);
    if (list === undefined) {
      stepLabelsOutsideExercises(tree, file);
      return;
    }
    for (const item of list.children) {
      if (isElement(item as ElementContent, "li")) markItem(item as Element, file, book, listed);
    }
    stepLabelsOutsideExercises(tree, file, list);
  };
}

/** The ordered list under the chapter's last "Exercises" heading, which the chapter contract guarantees. */
function exerciseList(tree: Root): Element | undefined {
  const heading = [...tree.children]
    .reverse()
    .find((node): node is Element => node.type === "element" && node.tagName === "h2");
  if (heading === undefined || textOf(heading).trim() !== "Exercises") return undefined;
  const after = tree.children.slice(tree.children.indexOf(heading) + 1);
  return after.find(
    (node): node is Element => node.type === "element" && (node.tagName === "ol" || node.tagName === "ul"),
  );
}

function markItem(item: Element, file: VFile, book: Book, listed: ReadonlySet<string>): void {
  item.properties.className = [...classesOf(item), "exercise"];
  const named = new Set<string>();
  const buttons: ExerciseFile[] = [];
  visit(item, "element", (node, index, parent) => {
    if (parent === undefined || index === undefined) return undefined;
    // A path in a code block is code the reader reads, not a file the exercise asks them to open.
    if (node.tagName === "pre") return SKIP;
    const found = node.tagName === "code" ? pathOf(node) : node.tagName === "a" ? listingFile(node, book) : undefined;
    if (found === undefined) return undefined;
    // A path in code counts once per exercise, and so does a listing's link: the same file may carry both buttons, one
    // after its name and one after the listing's link, as the design shows.
    const key = node.tagName === "code" ? found.path : `listing:${found.path}`;
    const repeat = named.has(key);
    named.add(key);
    if (repeat || !existsSync(join(book.inputs.repoRoot, found.path))) return undefined;
    checkBundle(found, file, node, listed);
    buttons.push(found);
    parent.children.splice(index + 1, 0, button(found, node.tagName === "a" ? textOf(node) : basename(found.path)));
    return [SKIP, index + 2];
  });
  checkSteps(item, file);
  const tray = trayOf(buttons);
  if (tray !== undefined) item.children.push(tray);
}

const el = (tagName: string, className: string | undefined, children: ElementContent[] = [], extra = {}): Element => ({
  type: "element",
  tagName,
  properties: { ...(className === undefined ? {} : { className: [className] }), ...extra },
  children,
});
const text = (value: string): ElementContent => ({ type: "text", value });

/**
 * The closed disclosure under an exercise that names a file: three routes to run the exercise on the reader's machine,
 * listed one under another, so a reader without JavaScript has every command. The page script turns them into a switch
 * that shows one route and adds Copy buttons. A file that has no routes, such as one that is not a numbered example,
 * gives no tray.
 */
function trayOf(files: readonly ExerciseFile[]): Element | undefined {
  const targets: ExerciseTarget[] = [];
  for (const { path } of files) {
    const target = targetOf(path);
    if (target !== undefined && !targets.some((each) => each.path === target.path)) targets.push(target);
  }
  const perTarget = targets.map((target) => ({ target, routes: routesFor(target) })).filter((x) => x.routes.length > 0);
  if (perTarget.length === 0) return undefined;
  const ids = [...new Set(perTarget.flatMap(({ routes }) => routes.map((route) => route.id)))];
  const sections = ids.map((id) => {
    const parts: ElementContent[] = [];
    let label = "";
    for (const { target, routes } of perTarget) {
      const route = routes.find((each) => each.id === id);
      if (route === undefined) continue;
      label = route.label;
      if (perTarget.length > 1) parts.push(el("p", "exercise-local__file", [text(target.path)]));
      parts.push(routeSteps(route));
    }
    return el("section", "exercise-local__route", [el("p", "exercise-local__label", [text(label)]), ...parts], {
      dataRoute: id,
    });
  });
  return el("details", "exercise-local", [
    el("summary", undefined, [text("Run this exercise on your machine")]),
    el("div", "exercise-local__routes", sections),
  ]);
}

function routeSteps(route: Route): Element {
  return el(
    "ol",
    "exercise-local__steps",
    route.steps.map((step) => {
      const parts: ElementContent[] = [el("span", "exercise-local__text", [text(step.text.replaceAll("`", ""))])];
      if (step.command !== undefined)
        parts.push(el("pre", "exercise-local__command", [el("code", undefined, [text(step.command)])]));
      if (step.href !== undefined) {
        parts.push(el("a", "exercise-local__download", [text("Download")], { href: step.href, download: true }));
      }
      return el("li", undefined, parts);
    }),
  );
}

/** The example path an inline code span holds, or undefined for any other code. */
function pathOf(code: Element): ExerciseFile | undefined {
  const match = EXAMPLE_PATH.exec(textOf(code).trim());
  return match?.[1] === undefined ? undefined : { path: textOf(code).trim(), harness: match[1] };
}

/** The example file a link to a listing shows, when the listing shows a file at all. */
function listingFile(link: Element, book: Book): ExerciseFile | undefined {
  const href = typeof link.properties.href === "string" ? link.properties.href : "";
  const id = /#lst-([a-z0-9-]+)$/.exec(href)?.[1];
  const source = id === undefined ? undefined : book.index.blocks.get(`lst:${id}`)?.source;
  // A helper under `examples/lib/` is not an example to run, so its listing gets no button, as a path in code gets none.
  return source === undefined || !EXAMPLE_PATH.test(source.path)
    ? undefined
    : { path: source.path, harness: source.harness };
}

/**
 * Why a path under a playground harness cannot get its button, or undefined when it can: the build bundles only the
 * files its listings show, so a path that no listing shows would get "Run locally" where "Edit & run" was meant. A
 * replay-only example is the one exception: it bundles, but cannot run in a browser, so it gets "Run locally" on
 * purpose.
 */
export function bundleProblem(
  found: ExerciseFile,
  listed: ReadonlySet<string>,
  harnesses: ReadonlyMap<string, unknown> = PLAYGROUND_HARNESSES,
  replayOnly: ReadonlyMap<string, string> = REPLAY_ONLY,
): string | undefined {
  if (!harnesses.has(found.harness) || listed.has(found.path) || replayOnly.has(found.path)) return undefined;
  return (
    `the exercise names ${found.path}, which the playground can run but no listing shows, so the build makes no bundle ` +
    "for it; show it in a listing, or name a file that one shows"
  );
}

function checkBundle(found: ExerciseFile, file: VFile, node: Element, listed: ReadonlySet<string>): void {
  const problem = bundleProblem(found, listed);
  if (problem !== undefined) failAt(file, problem, node);
}

/** The hidden button that the page script turns into "Edit & run" or "Run locally", or removes. */
function button(found: ExerciseFile, name: string): Element {
  return {
    type: "element",
    tagName: "button",
    properties: {
      type: "button",
      hidden: true,
      className: ["exercise-run"],
      dataExerciseFile: found.path,
      dataExerciseHarness: found.harness,
      dataExerciseName: name,
    },
    children: [],
  };
}

/** Checks each labelled step's length and marks its paragraph, and marks the paragraph that holds the title. */
function checkSteps(item: Element, file: VFile): void {
  const paragraphs = item.children.filter((node): node is Element => isElement(node, "p"));
  const [title] = paragraphs;
  if (title !== undefined && isElement(title.children[0], "strong")) {
    title.properties.className = [...classesOf(title), "exercise-title"];
  }
  const labelled = paragraphs.filter((paragraph) =>
    paragraph.children.some((node) => isElement(node, "span") && classesOf(node).includes(STEP_LABEL_CLASS)),
  );
  for (const paragraph of labelled) paragraph.properties.className = [...classesOf(paragraph), "exercise-step"];
  // An exercise with no labelled step is not split yet, so its paragraphs keep whatever length they have.
  if (labelled.length === 0) return;
  for (const paragraph of paragraphs) {
    // The bold title and a step's label are not part of the step's text.
    const count = paragraph.children
      .filter((node) => !(isElement(node, "span") && classesOf(node).includes(STEP_LABEL_CLASS)))
      .filter((node) => !(paragraph === title && node === title.children[0]))
      .reduce((sum, node) => sum + wordsIn(node as Element), 0);
    if (count > MAX_STEP_WORDS) {
      failAt(
        file,
        `an exercise's step runs to ${count} words; split it, because a step holds ${MAX_STEP_WORDS} at most`,
        paragraph,
      );
    }
  }
}

/** Fails a `:step` label that sits anywhere but at the start of a paragraph of an exercise. */
function stepLabelsOutsideExercises(tree: Root, file: VFile, list?: Element): void {
  visit(tree, "element", (node, _index, parent) => {
    if (node.tagName !== "span" || !classesOf(node).includes(STEP_LABEL_CLASS)) return;
    const inside = list !== undefined && withinList(list, node);
    const first =
      parent !== undefined && parent.type === "element" && parent.tagName === "p" && parent.children[0] === node;
    if (!inside || !first) {
      failAt(file, "a :step[Label] goes at the start of a paragraph of an exercise, and nowhere else", node);
    }
  });
}

function withinList(list: Element, target: Element): boolean {
  let found = false;
  visit(list, "element", (node) => {
    if (node === target) found = true;
  });
  return found;
}
