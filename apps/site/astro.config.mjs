import { defineConfig } from "astro/config";
import remarkDirective from "remark-directive";
import { blogFigure } from "./src/blog/figure.js";

// The website is fully static: Astro's default static output and no adapter. A blog post places a figure with the
// `::figure` directive, which remark-directive parses and the blog's figure plugin inlines.
export default defineConfig({
  site: "https://buildanagent.fyi",
  markdown: { remarkPlugins: [remarkDirective, blogFigure] },
});
