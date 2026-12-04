import type { Element, ElementContent, Root } from "hast";
import { visit } from "unist-util-visit";
import type { CodeToken } from "../components/types.js";
import { highlightInline } from "./highlight.js";

// Highlights the fenced code of a Markdown page the way the book highlights a listing: Shiki tokenizes it, the book's
// classifier (code-kinds.ts) sorts each token into one of its syntax kinds, and each kind becomes a `tok-*` class that
// styles/code-kinds.css colours from the panel tokens. No colour reaches the page from Shiki, so a block follows the
// reader's theme. apps/site uses this plugin for its package pages and its blog.

/** The language a fence names, from the `language-*` class that remark-rehype puts on the `<code>` element. */
function languageOf(code: Element): string | undefined {
  const names = Array.isArray(code.properties.className) ? code.properties.className : [];
  return names
    .map(String)
    .find((name) => name.startsWith("language-"))
    ?.slice("language-".length);
}

/** The text under a node: a fence's `<code>` holds only text before this plugin runs. */
function textOf(node: Element | ElementContent): string {
  if (node.type === "text") return node.value;
  return node.type === "element" ? node.children.map(textOf).join("") : "";
}

/** The element for one token: a span with the kind's class, or plain text for a token with no kind. */
function tokenNode(token: CodeToken): ElementContent {
  const text: ElementContent = { type: "text", value: token.text };
  if (token.kind === undefined) return text;
  return { type: "element", tagName: "span", properties: { className: [`tok-${token.kind}`] }, children: [text] };
}

/** The `<code>` element of a `<pre>` that holds only that element, which is how a fence reaches the rehype stage. */
function codeOf(pre: Element): Element | undefined {
  const [only] = pre.children;
  return pre.children.length === 1 && only?.type === "element" && only.tagName === "code" ? only : undefined;
}

/** A fence that names a language: its `<pre>` and `<code>` elements and the language. */
type Fence = { pre: Element; code: Element; lang: string };

function fenceOf(pre: Element): Fence | undefined {
  const code = codeOf(pre);
  if (code === undefined) return undefined;
  const lang = languageOf(code);
  return lang === undefined ? undefined : { pre, code, lang };
}

const NEWLINE: ElementContent = { type: "text", value: "\n" };

/** The nodes of each line, with a newline between one line and the next. */
function joinLines(lines: ElementContent[][]): ElementContent[] {
  return lines.flatMap((line, index) => (index === 0 ? line : [NEWLINE, ...line]));
}

/**
 * A rehype plugin that replaces the text of each fence that names a language with the book's token spans. A fence with
 * no language, or one Shiki does not bundle, keeps its plain text.
 */
export function rehypeCodeKinds() {
  return async (tree: Root): Promise<void> => {
    const fences: Fence[] = [];
    visit(tree, "element", (node) => {
      const fence = node.tagName === "pre" ? fenceOf(node) : undefined;
      if (fence !== undefined) fences.push(fence);
    });
    for (const { pre, code, lang } of fences) {
      // Astro's own highlighter made a block focusable; keeping that lets a keyboard reader scroll a wide line.
      pre.properties.tabIndex = 0;
      // remark-rehype ends a fence's text with a newline; dropping it keeps the last line from showing an empty one.
      const lines = await highlightInline(textOf(code).replace(/\n$/, ""), lang);
      code.children = joinLines(lines.map((line) => line.tokens.map(tokenNode)));
    }
  };
}
