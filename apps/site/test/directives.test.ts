import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import remarkDirective from "remark-directive";
import { describe, test } from "vitest";
import { leftoverDirectives } from "../src/blog/directives.js";
import { blogFigure } from "../src/blog/figure.js";

const processor = await createMarkdownProcessor({
  remarkPlugins: [remarkDirective, blogFigure, leftoverDirectives],
  syntaxHighlight: false,
});
const fileURL = new URL("file:///site/src/pages/blog/post.md");
const render = async (markdown: string) => (await processor.render(markdown, { fileURL })).code;

describe("a directive that no plugin handles", () => {
  test("in prose is the text the author typed", async () => {
    assert.equal(
      await render("Open localhost:port, **or:this** and [a:b](https://example.com)."),
      '<p>Open localhost:port, <strong>or:this</strong> and <a href="https://example.com">a:b</a>.</p>',
    );
  });

  test.each(['::figre[Caption]{id="a"}', ":::note\nText.\n:::", "See :figre[Caption].", 'A:b{id="c"}.'])(
    "fails the build when it is more than a word: %s",
    async (markdown) => {
      await assert.rejects(render(`Text.\n\n${markdown}`), /post\.md:3: no plugin handles the directive/);
    },
  );

  test("still leaves a real figure to the figure plugin", async () => {
    assert.match(await render('::figure[Caption]{id="gpu-memory" alt="Alt."}'), /id="figure-gpu-memory"/);
  });

  test("is handled by the site's own configuration, after the figure plugin", () => {
    const config = readFileSync(new URL("../astro.config.mjs", import.meta.url), "utf8");
    assert.match(config, /remarkPlugins: \[remarkDirective, blogFigure, leftoverDirectives, blogExample\]/);
  });
});
