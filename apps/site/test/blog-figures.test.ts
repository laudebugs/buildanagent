import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, inject, test } from "vitest";
import { figureSvg } from "../../docs/src/plugins/figure-svg.js";
import { drawBlogFigure } from "../figures/blog/draw.js";
import { FIGURE_IDS, FIGURE_WIDTH, strayFiles, svgOf } from "../figures/blog/registry.js";
import { FIXTURE_POSTS, ROOT } from "./build.js";

const OUT = inject("siteOut");
const POSTS = join(ROOT, "src/pages/blog");

/** The figure directives of every post, as `{ slug, id, alt, caption }`, read from the Markdown. */
const placed = [POSTS, FIXTURE_POSTS].flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .flatMap((name) =>
      [...readFileSync(join(dir, name), "utf8").matchAll(/^::figure\[([^\]]*)\]\{id="([^"]+)" alt="([^"]*)"\}$/gm)].map(
        (match) => ({
          slug: name.replace(/\.md$/, ""),
          caption: match[1] ?? "",
          id: match[2] ?? "",
          alt: match[3] ?? "",
        }),
      ),
    ),
);

/** Text as Astro writes it into an attribute or an element: the four characters HTML reserves are entities. */
const escaped = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

describe("the blog's figures", () => {
  test("leave no file in the folder that the registry does not name", () => {
    assert.deepEqual(strayFiles(), [], "register these in figures/blog/registry.ts or delete them");
  });

  test.each(FIGURE_IDS)("%s is the SVG its script draws now", async (id) => {
    assert.equal(readFileSync(svgOf(id), "utf8"), await drawBlogFigure(id), `run pnpm figures:build for ${id}`);
  });

  test.each(FIGURE_IDS)("%s passes the check every inlined figure passes and fits a phone", (id) => {
    const svg = figureSvg(readFileSync(svgOf(id), "utf8"), { figureId: id, alt: "alt" });
    assert.ok(
      Number(svg.properties.width) <= FIGURE_WIDTH,
      `${id} is wider than ${FIGURE_WIDTH}, the width that fits a 390 px phone`,
    );
  });

  test.each(FIGURE_IDS)("%s is placed in a post", (id) => {
    assert.ok(
      placed.some((figure) => figure.id === id),
      `${id} is drawn but no post shows it`,
    );
  });

  test("appear in the built post with their alt text and caption", () => {
    assert.ok(placed.length >= FIGURE_IDS.length, "the posts place the figures");
    for (const { slug, id, alt, caption } of placed) {
      const html = readFileSync(join(OUT, "blog", slug, "index.html"), "utf8");
      assert.ok(html.includes(`id="figure-${id}"`), `${slug} inlines ${id}`);
      assert.ok(html.includes(`role="img" aria-label="${escaped(alt)}"`), `${slug}: ${id} has its alt text`);
      assert.ok(html.includes(`>${escaped(caption)}</figcaption>`), `${slug}: ${id} has its caption`);
    }
  });

  test("hold no colour of their own in the drawing", () => {
    for (const id of FIGURE_IDS) {
      const drawing = readFileSync(svgOf(id), "utf8").split("</style>")[1] ?? "";
      assert.doesNotMatch(drawing, /#[0-9a-fA-F]{3,8}\b|\bfill="|\bstroke="|\bstyle="/, id);
    }
  });
});
