/**
 * The remark plugin that fills a ` ```ts file="…" ` fence from its example file (example-code.ts), and puts the
 * output an `output="…"` attribute names in a panel below the code. The panel is a second code block in a terminal
 * frame titled "Output", inside a `<div class="example-output">` that the stylesheet places close under the code. It
 * needs no script, so the content security policy is unchanged.
 */
import type { Blockquote, Code, Root } from "mdast";
import { visit } from "unist-util-visit";
import {
  exampleSource,
  isTranscript,
  OUTPUT_META,
  outputSource,
  parseExampleRef,
  parseOutputRef,
  rewriteMeta,
} from "./example-code.js";

/** The class of the element that holds an output panel. */
export const OUTPUT_CLASS = "example-output";

/**
 * The node that renders as the output panel. mdast has no plain container, so a block quote carries the code block and
 * `hName` turns it into a `<div>`, the way figure.ts turns a paragraph into a `<figure>`.
 */
function outputNode(file: string): Blockquote {
  const code: Code = { type: "code", lang: "text", meta: OUTPUT_META, value: outputSource(file) };
  return { type: "blockquote", data: { hName: "div", hProperties: { className: [OUTPUT_CLASS] } }, children: [code] };
}

export function exampleFile() {
  return (tree: Root) => {
    visit(tree, "code", (node: Code, index, parent) => {
      const ref = parseExampleRef(node.meta);
      const output = parseOutputRef(node.meta);
      if (ref === undefined && output === undefined) return;
      if (parent === undefined || index === undefined) throw new Error("a file= or output= fence has no parent");
      if (ref === undefined) {
        // An output alone: the fence is a placeholder, so any code written in it would be lost without a sign.
        if (node.value.trim() !== "") throw new Error(`the output-only fence for ${output} must be empty`);
        parent.children.splice(index, 1, outputNode(output as string));
        return index + 1;
      }
      if (output !== undefined && isTranscript(ref.file)) {
        throw new Error(`${ref.file} is a transcript, which shows its own output; it takes no output= attribute`);
      }
      node.value = exampleSource(ref);
      node.meta = rewriteMeta(node.meta, ref);
      if (output === undefined) return;
      parent.children.splice(index + 1, 0, outputNode(output));
      // Past the panel, whose own code block names no file.
      return index + 2;
    });
  };
}
