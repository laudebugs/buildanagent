import { unified } from "@astrojs/markdown-remark";
import { rehypeCodeKinds } from "@buildanagent/manual/markdown/rehype-code-kinds";
import { defineConfig } from "astro/config";

// The website is fully static: Astro's default static output and no adapter. Fenced code takes the manual's syntax
// kinds (`tok-*` classes) instead of Astro's own Shiki colours, so a block follows the reader's theme. Smart quotes
// stay off, as they are under Astro's default processor, which `unified()` replaces here to run the rehype plugin.
export default defineConfig({
  site: "https://buildanagent.fyi",
  // The theme and popover scripts are served as files, never inlined as data URIs.
  vite: { build: { assetsInlineLimit: 0 } },
  markdown: {
    // Off, or Astro's Shiki would colour each block before the plugin runs.
    syntaxHighlight: false,
    processor: unified({ rehypePlugins: [rehypeCodeKinds], smartypants: false }),
  },
});
