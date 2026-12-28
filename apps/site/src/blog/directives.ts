// How the site reads directives. remark-directive also reads any `:word` in prose as one, so `localhost:port` would
// lose `port`. The site needs only the kind that stands on a line of its own, `::figure`, so blockDirectives turns the
// kind inside prose off, and leftoverDirectives fails the build on a directive that no plugin handled.
import remarkDirective from "remark-directive";

/** The part of a Markdown syntax-tree node that the walk reads. */
interface MarkdownNode {
  readonly type: string;
  readonly name?: string;
  readonly value?: string;
  readonly children?: readonly MarkdownNode[];
  readonly position?: { readonly start: { readonly line: number } } | undefined;
}

/** The part of remark's processor that a plugin adds its syntax to. */
interface SyntaxHost {
  data(): object;
}

/** The remark plugin that parses directives on a line of their own and leaves every colon in prose as text. */
export function blockDirectives(this: SyntaxHost): void {
  remarkDirective.call(this);
  // remark-directive has no option for this. Its syntax extension is the last one added, and `text` is its prose half.
  const added = this.data() as { micromarkExtensions?: { text?: unknown }[] };
  const syntax = added.micromarkExtensions?.at(-1);
  if (syntax?.text === undefined) throw new Error("remark-directive no longer adds a text syntax");
  delete syntax.text;
}

/** Throws, naming the post and the line, on a directive below `node`, or on a figure written inside a sentence. */
function refuse(node: MarkdownNode, path: string): void {
  const where = `${path}:${node.position?.start.line ?? "?"}`;
  if (node.type === "leafDirective" || node.type === "containerDirective") {
    throw new Error(`${where}: no plugin handles the directive "${node.name}"`);
  }
  if (node.type === "text" && /:figure\[/.test(node.value ?? "")) {
    throw new Error(`${where}: a figure goes on a line of its own, ::figure[caption]{…}`);
  }
  for (const child of node.children ?? []) refuse(child, path);
}

/** The remark plugin. It goes after every plugin that handles a directive. */
export const leftoverDirectives = () => (tree: unknown, file: { readonly path?: string }) =>
  // remark passes an mdast Root; MarkdownNode names only the fields the walk reads.
  refuse(tree as MarkdownNode, file.path ?? "a page");
