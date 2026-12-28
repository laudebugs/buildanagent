// The blog's `file=` fence: the docs' example reader (apps/docs/src/plugins/example-code.ts), pointed at the blog's own
// examples folder. A post writes ```ts file="apps/site/examples/blog/tool-prompt.ts" region="prompt" and the build
// fills the fence with that region of the file, or fails naming the file. A test runs every file in the folder
// (test/examples.test.ts), so a fence of more than five lines is code that runs.
import { readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { attributePattern, codeOf, type ExampleRef, parseExampleRef } from "../../../docs/src/plugins/example-code.js";

/** The folder a post's `file=` fence may name, as a path from the repository root. */
export const EXAMPLES_DIR = "apps/site/examples/blog";

const REPO_ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
/** A file the blog may show: a TypeScript example or a JSON Lines recording, straight in the examples folder. */
const SHOWABLE = new RegExp(`^${EXAMPLES_DIR}/[\\w-]+\\.(?:ts|jsonl)$`);

/** Whether `file` is a path the blog may show. It says nothing of whether the file exists. */
export const isShowable = (file: string) => SHOWABLE.test(file);

/** The code `ref` names. Throws when the path is outside the examples folder, the file is missing or the region is. */
export function blogExampleSource(ref: ExampleRef, root = REPO_ROOT): string {
  if (!isShowable(ref.file)) throw new Error(`${ref.file} is not a .ts or .jsonl file directly in ${EXAMPLES_DIR}/`);
  let real: string;
  try {
    real = realpathSync(resolve(root, ref.file));
  } catch {
    throw new Error(`${ref.file}, which a fence names, does not exist`);
  }
  // A symbolic link could lead out of the folder, so the real path must stay inside it.
  if (!real.startsWith(realpathSync(resolve(root, EXAMPLES_DIR)) + sep)) {
    throw new Error(`${ref.file} leads outside ${EXAMPLES_DIR}/ through a symbolic link`);
  }
  return codeOf(readFileSync(real, "utf8"), ref);
}

/** The part of a Markdown syntax-tree node that the walk reads. */
interface MarkdownNode {
  type: string;
  meta?: string | null;
  value?: string;
  children?: MarkdownNode[];
}

/** Fills every fence that names a `file=` from its example, and removes the `file` and `region` attributes. */
function fillFences(node: MarkdownNode): void {
  if (node.type === "code") {
    const ref = parseExampleRef(node.meta);
    if (ref === undefined) return;
    node.value = blogExampleSource(ref);
    node.meta = (node.meta ?? "")
      .replace(attributePattern("file"), " ")
      .replace(attributePattern("region"), " ")
      .trim();
  }
  for (const child of node.children ?? []) fillFences(child);
}

export const blogExample = () => fillFences;
