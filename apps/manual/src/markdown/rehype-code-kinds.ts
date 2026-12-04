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
function nodeOf(token: CodeToken): ElementContent {
  const text: ElementContent = { type: "text", value: token.text };
  if (token.kind === undefined) return text;
  return { type: "element", tagName: "span", properties: { className: [`tok-${token.kind}`] }, children: [text] };
}

/** Whether a `<pre>` holds one `<code>` element, which is how a fence reaches the rehype stage. */
function codeOf(pre: Element): Element | undefined {
  const [only] = pre.children;
  return pre.children.length === 1 && only?.type === "element" && only.tagName === "code" ? only : undefined;
}

/**
 * A rehype plugin that replaces the text of each fence that names a language with the book's token spans. A fence with
 * no language, or one Shiki does not bundle, keeps its plain text.
 */
export function rehypeCodeKinds() {
  return async (tree: Root): Promise<void> => {
    const fences: { code: Element; lang: string }[] = [];
    visit(tree, "element", (node) => {
      const code = node.tagName === "pre" ? codeOf(node) : undefined;
      const lang = code === undefined ? undefined : languageOf(code);
      if (code !== undefined && lang !== undefined) fences.push({ code, lang });
    });
    for (const { code, lang } of fences) {
      const lines = await highlightInline(textOf(code).replace(/\n$/, ""), lang);
      code.children = lines.flatMap((line, index): ElementContent[] => [
        ...(index === 0 ? [] : [{ type: "text", value: "\n" } as const]),
        ...line.tokens.map(nodeOf),
      ]);
    }
  };
}
