/**
 * An Expressive Code plugin that prepares a name for each code block. Expressive Code's script gives a code block that
 * scrolls sideways `tabindex="0"` and `role="region"`, so a keyboard can scroll it, but no name. Two such blocks on one
 * page are then two regions that a screen reader cannot tell apart, which axe reports as `landmark-unique`.
 *
 * The name can't go on the `<pre>` as `aria-label` at build time: a block that does not scroll keeps no role, and ARIA
 * forbids naming an element with no role. So the plugin writes the name to `data-region-label`, and the docs' script
 * (src/components/code-regions.ts) copies it to `aria-label` exactly while the block is a region. The name is the
 * block's place on the page and its title, such as "Code block 3: make-model.ts", so no two blocks on a page share one.
 */
import type { Element, ElementContent } from "hast";

/** The parts of Expressive Code's block that the plugin reads. */
interface Block {
  readonly props: { readonly title?: string | undefined };
  readonly parentDocument?: { readonly positionInDocument?: { readonly groupIndex: number } | undefined } | undefined;
}

/** The plugin's hook context, as far as it is used here. */
interface Context {
  readonly codeBlock: Block;
  readonly renderData: { readonly blockAst: Element };
}

/** The accessible name of a block: its 1-based place among the page's code blocks, then its title when it has one. */
export function codeBlockLabel(block: Block): string {
  const index = block.parentDocument?.positionInDocument?.groupIndex;
  const place = index === undefined ? "Code block" : `Code block ${index + 1}`;
  const title = block.props.title?.trim();
  return title ? `${place}: ${title}` : place;
}

function findPre(node: ElementContent | Element): Element | undefined {
  if (node.type !== "element") return undefined;
  if (node.tagName === "pre") return node;
  for (const child of node.children) {
    const pre = findPre(child);
    if (pre !== undefined) return pre;
  }
  return undefined;
}

/** The plugin, for `expressiveCode.plugins` in astro.config.mjs. */
export function codeBlockLabels() {
  return {
    name: "docs-code-block-labels",
    hooks: {
      postprocessRenderedBlock({ codeBlock, renderData }: Context): void {
        const pre = findPre(renderData.blockAst);
        if (pre !== undefined) pre.properties.dataRegionLabel = codeBlockLabel(codeBlock);
      },
    },
  };
}
