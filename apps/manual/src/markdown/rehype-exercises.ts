import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { Element, ElementContent, Root } from "hast";
import { SKIP, visit } from "unist-util-visit";
import type { VFile } from "vfile";
import type { Book } from "../book/load.js";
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
    const repeat = node.tagName === "code" && named.has(found.path);
    if (node.tagName === "code") named.add(found.path);
    if (repeat || !existsSync(join(book.inputs.repoRoot, found.path))) return undefined;
    checkBundle(found, file, node, listed);
    buttons.push(found);
    parent.children.splice(index + 1, 0, button(found, node.tagName === "a" ? textOf(node) : basename(found.path)));
    return [SKIP, index + 2];
  });
  checkSteps(item, file);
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
  return source === undefined ? undefined : { path: source.path, harness: source.harness };
}

/**
 * Fails a path under a playground harness that no listing shows. The build bundles only the files its listings show,
 * so such a path would get "Run locally" where "Edit & run" was meant. A replay-only example is the one exception: it
 * bundles, but cannot run in a browser, so it gets "Run locally" on purpose.
 */
function checkBundle(found: ExerciseFile, file: VFile, node: Element, listed: ReadonlySet<string>): void {
  if (!PLAYGROUND_HARNESSES.has(found.harness) || listed.has(found.path) || REPLAY_ONLY.has(found.path)) return;
  failAt(
    file,
    `the exercise names ${found.path}, which the playground can run but no listing shows, so the build makes no bundle ` +
      "for it; show it in a listing, or name a file that one shows",
    node,
  );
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
      .reduce((sum, node) => sum + words(textOf(node as Element)), 0);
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
