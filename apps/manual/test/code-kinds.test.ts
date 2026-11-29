// The book's listings and the playground editor colour code with the same eight kinds (src/markdown/code-kinds.ts). This
// test tokenizes every example of our SDK both ways, with Shiki as the build does and with CodeMirror's TypeScript
// grammar as the editor does, and fails where any character's kind differs, so "Try it" never recolours a listing.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { highlightTree } from "@lezer/highlight";
import { test } from "vitest";
import { isConstantName } from "../src/markdown/code-kinds.js";
import { highlightInline } from "../src/markdown/highlight.js";
import { editorLanguage, kindHighlighter } from "../src/playground/editor/kinds.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const dir = join(repoRoot, "packages/sdk/examples");
const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts"));

/** Each character's kind as the book's listings colour it. */
async function listingKinds(code: string): Promise<(string | undefined)[]> {
  const kinds: (string | undefined)[] = [];
  const lines = await highlightInline(code, "typescript");
  lines.forEach((line, index) => {
    for (const token of line.tokens) for (const _ of token.text) kinds.push(token.kind);
    if (index < lines.length - 1) kinds.push(undefined);
  });
  return kinds;
}

/** Each character's kind as the editor colours it: the highlighter's class, or constant for a name in capitals. */
function editorKinds(code: string): (string | undefined)[] {
  const kinds: (string | undefined)[] = Array.from(code, () => undefined);
  const tree = editorLanguage.parser.parse(code);
  highlightTree(tree, kindHighlighter, (from, to, classes) => {
    const kind = /tok-([a-z]+)/.exec(classes)?.[1];
    for (let i = from; i < to; i += 1) kinds[i] = kind;
  });
  tree.iterate({
    enter: (node) => {
      if (
        ["VariableName", "VariableDefinition", "PropertyName", "PropertyDefinition"].includes(node.name) &&
        isConstantName(code.slice(node.from, node.to))
      ) {
        for (let i = node.from; i < node.to; i += 1)
          if (kinds[i] === undefined || kinds[i] === "property") kinds[i] = "constant";
      }
    },
  });
  return kinds;
}

/**
 * Differences the editor cannot avoid, each with its reason. CodeMirror's TypeScript grammar leaves the name of
 * `function messagesOf` untagged in this file only: every prefix of the file tags it, so the parser's reading of the
 * code after it changes that line. The file is a helper the examples import, which no listing shows.
 */
const KNOWN = new Set(['lib/transcript.ts:51 "messagesOf" listing function, editor plain']);

test("every example of our SDK is coloured the same in its listing and in the editor", async () => {
  const differences: string[] = [];
  for (const file of files) {
    const code = readFileSync(join(dir, file), "utf8");
    const listing = await listingKinds(code);
    const editor = editorKinds(code);
    assert.equal(listing.length, code.length, `${file}: the listing's tokens cover the file`);
    for (let i = 0; i < code.length; i += 1) {
      if (/\s/.test(code[i] ?? "") || listing[i] === editor[i]) continue;
      // Report one difference per token: the run of characters that differ the same way.
      let end = i;
      while (
        end + 1 < code.length &&
        listing[end + 1] === listing[i] &&
        editor[end + 1] === editor[i] &&
        !/\s/.test(code[end + 1] ?? "")
      )
        end += 1;
      const line = code.slice(0, i).split("\n").length;
      const difference = `${file}:${line} ${JSON.stringify(code.slice(i, end + 1))} listing ${listing[i] ?? "plain"}, editor ${editor[i] ?? "plain"}`;
      if (!KNOWN.has(difference)) differences.push(difference);
      i = end;
    }
  }
  assert.deepEqual(differences, [], `${differences.length} tokens differ:\n${differences.slice(0, 60).join("\n")}`);
});
