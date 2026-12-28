// What happens to the directives no plugin handled. remark-directive reads any `:word` in prose as a directive, so
// `localhost:port` would lose `port`, and a misspelled `::figure` would vanish. This plugin runs after the figure
// plugin: it puts plain text back and fails the build on everything else.

/** The part of a Markdown syntax-tree node that the walk reads. */
interface MarkdownNode {
  type: string;
  name?: string;
  value?: string;
  attributes?: Record<string, unknown> | null;
  children?: MarkdownNode[];
  position?: { readonly start: { readonly line: number } } | undefined;
}

const DIRECTIVES = new Set(["textDirective", "leafDirective", "containerDirective"]);

/** `node` as the text the author typed. Throws, naming the post and the line, when it is more than `:word`. */
function asText(node: MarkdownNode, path: string): MarkdownNode {
  const name = node.name ?? "";
  const plain =
    node.type === "textDirective" &&
    (node.children ?? []).length === 0 &&
    Object.keys(node.attributes ?? {}).length === 0;
  if (plain) return { type: "text", value: `:${name}` };
  const where = `${path}:${node.position?.start.line ?? "?"}`;
  throw new Error(`${where}: no plugin handles the directive "${name}". Fix its name, or write \\: for a colon.`);
}

/** Replaces each directive below `node` with its text. */
function restore(node: MarkdownNode, path: string): void {
  if (node.children === undefined) return;
  node.children = node.children.map((child) => (DIRECTIVES.has(child.type) ? asText(child, path) : child));
  for (const child of node.children) restore(child, path);
}

/** The remark plugin. It goes after every plugin that handles a directive. */
export const leftoverDirectives = () => (tree: unknown, file: { readonly path?: string }) =>
  // remark passes an mdast Root; MarkdownNode names only the fields the walk reads.
  restore(tree as MarkdownNode, file.path ?? "a page");
