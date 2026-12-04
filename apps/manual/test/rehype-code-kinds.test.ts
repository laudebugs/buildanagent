import assert from "node:assert/strict";
import type { Element, Root } from "hast";
import { test } from "vitest";
import { rehypeCodeKinds } from "../src/markdown/rehype-code-kinds.js";

const fence = (className: string[], text: string): Element => ({
  type: "element",
  tagName: "pre",
  properties: {},
  children: [
    { type: "element", tagName: "code", properties: { className }, children: [{ type: "text", value: text }] },
  ],
});

test("a fence with a language gets the book's token kinds, one line per source line", async () => {
  const typed = fence(
    ["language-ts"],
    'const answer = 42; // done\nexport function greet(name: string) { return "hi"; }\n',
  );
  await rehypeCodeKinds()({ type: "root", children: [typed] } satisfies Root);
  const html = JSON.stringify(typed);
  for (const kind of ["keyword", "number", "comment", "function", "string", "punctuation"]) {
    assert.match(html, new RegExp(`tok-${kind}`), kind);
  }
  const code = typed.children[0] as Element;
  assert.equal(code.children.filter((node) => node.type === "text" && node.value === "\n").length, 1);
});

test("a fence without a language keeps its plain text", async () => {
  const plain = fence([], "plain text");
  await rehypeCodeKinds()({ type: "root", children: [plain] } satisfies Root);
  assert.deepEqual((plain.children[0] as Element).children, [{ type: "text", value: "plain text" }]);
});

test("a highlighted block is focusable, so a wide line scrolls from the keyboard", async () => {
  const typed = fence(["language-ts"], "const a = 1;\n");
  await rehypeCodeKinds()({ type: "root", children: [typed] } satisfies Root);
  assert.equal(typed.properties.tabIndex, 0);
});
