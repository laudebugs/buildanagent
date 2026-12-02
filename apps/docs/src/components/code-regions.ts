/**
 * Names each code block while Expressive Code's script makes it a region. That script adds `role="region"` and
 * `tabindex="0"` to a block that scrolls sideways, and removes them when a resize makes it fit, but sets no name. The
 * build writes each block's name to `data-region-label` (src/design/code-labels.ts); this copies it to `aria-label`
 * while the block has the role and removes it otherwise, because ARIA forbids naming an element with no role.
 *
 * Footer.astro runs it on every page. It is static text with no values spliced in, so the content security policy
 * allows it by one hash or as a same-origin file.
 */

/** The parts of a `<pre>` the step touches, so a test can pass a fake. */
export interface CodeRegion {
  readonly dataset: { regionLabel?: string };
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** Gives `pre` its name while it is a region, and takes the name away when it is not. */
export function nameCodeRegion(pre: CodeRegion): void {
  const label = pre.dataset.regionLabel;
  if (label === undefined) return;
  if (pre.getAttribute("role") === "region") pre.setAttribute("aria-label", label);
  else pre.removeAttribute("aria-label");
}
