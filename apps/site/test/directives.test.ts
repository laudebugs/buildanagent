import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import { describe, test } from "vitest";
import { blockDirectives, leftoverDirectives } from "../src/blog/directives.js";
import { blogFigure } from "../src/blog/figure.js";

const processor = await createMarkdownProcessor({
  remarkPlugins: [blockDirectives, blogFigure, leftoverDirectives],
  syntaxHighlight: false,
});
const plain = await createMarkdownProcessor({ syntaxHighlight: false });
const fileURL = new URL("file:///site/src/pages/blog/post.md");
const render = async (markdown: string) => (await processor.render(markdown, { fileURL })).code;

describe("the site's directives", () => {
  test.each([
    "Open localhost:port, **or:this** and [a:b](https://example.com).",
    "An empty x:y{} or x:y[] keeps its brackets.",
    "![Step 1:install](https://example.com/i.png)",
    'A:b{id="c"} and :note[text].',
  ])("leave a colon in prose alone: %s", async (markdown) => {
    assert.equal(await render(markdown), (await plain.render(markdown)).code);
  });

  test.each(['::figre[Caption]{id="a"}', ":::note\nText.\n:::"])(
    "fail the build when no plugin handles one: %s",
    async (markdown) => {
      await assert.rejects(render(`Text.\n\n${markdown}`), /post\.md:3: no plugin handles the directive/);
    },
  );

  test("fail the build on a figure inside a sentence", async () => {
    await assert.rejects(render("Text.\n\nSee :figure[Caption]."), /post\.md:3: a figure goes on a line of its own/);
  });

  test("leave a real figure to the figure plugin", async () => {
    assert.match(await render('::figure[Caption]{id="gpu-memory" alt="Alt."}'), /id="figure-gpu-memory"/);
  });

  test("are read by the site's own configuration, in this order", () => {
    const config = readFileSync(new URL("../astro.config.mjs", import.meta.url), "utf8");
    assert.match(config, /remarkPlugins: \[blockDirectives, blogFigure, leftoverDirectives, blogExample\]/);
  });
});
