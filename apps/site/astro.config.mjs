import { unified } from "@astrojs/markdown-remark";
import { rehypeCodeKinds } from "@buildanagent/manual/markdown/rehype-code-kinds";
import { defineConfig } from "astro/config";
import remarkDirective from "remark-directive";
import { leftoverDirectives } from "./src/blog/directives.js";
import { blogExample } from "./src/blog/example.js";
import { blogFigure } from "./src/blog/figure.js";

// The website is fully static: Astro's default static output and no adapter. A blog post places a figure with the
// `::figure` directive, which remark-directive parses and the blog's figure plugin inlines. A directive left after that
// goes back to text or fails the build. A fenced block may name a tested example file, which the example plugin reads.
// The remark plugins run before the rehype one, so a `file=` fence is filled before the manual's syntax kinds (`tok-*`
// classes) mark it up: a block follows the reader's theme instead of Astro's own Shiki colours. Smart quotes stay off,
// as they are under Astro's default processor, which `unified()` replaces here to run the rehype plugin.
export default defineConfig({
  site: "https://buildanagent.fyi",
  // The theme and popover scripts are served as files, never inlined as data URIs.
  vite: { build: { assetsInlineLimit: 0 } },
  markdown: {
    remarkPlugins: [remarkDirective, blogFigure, leftoverDirectives, blogExample],
    // Off, or Astro's Shiki would colour each block before the plugin runs.
    syntaxHighlight: false,
    processor: unified({ rehypePlugins: [rehypeCodeKinds], smartypants: false }),
  },
});
