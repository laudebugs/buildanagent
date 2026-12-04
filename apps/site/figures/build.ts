// Writes the site's figure files: the landing page's, whose change starts in layers.ts, and the blog's, whose scripts
// sit in blog/. The site's tests fail when a committed SVG differs from what this script writes, or when a drawing has
// an overlap or a clipped label.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { drawBlogFigure } from "./blog/draw.js";
import { FIGURE_IDS, svgOf } from "./blog/registry.js";
import { layers } from "./layers.js";

for (const { path, drawing } of layers()) {
  const problems = drawing.problems();
  if (problems.length > 0) throw new Error(`${path}: ${problems.join("; ")}`);
  const url = new URL(`../${path}`, import.meta.url);
  writeFileSync(url, drawing.toSvg());
  console.log(`wrote ${fileURLToPath(url)}`);
}

for (const id of FIGURE_IDS) {
  writeFileSync(svgOf(id), await drawBlogFigure(id));
  console.log(`wrote ${fileURLToPath(new URL(`blog/${id}.svg`, import.meta.url))}`);
}
