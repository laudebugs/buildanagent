import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, inject, test } from "vitest";
import { isoDate, readingMinutes } from "../src/blog/post.js";
import {
  codeBlockLines,
  exampleFiles,
  frontmatterValue,
  MAX_CODE_LINES,
  type PostContext,
  postProblems,
} from "./blog-rules.js";
import { FIXTURE_POSTS, ROOT } from "./build.js";

const OUT = inject("siteOut");
const POSTS = join(ROOT, "src/pages/blog");

/** A built file, or a folder with an index page. */
const isBuilt = (path: string) => existsSync(join(OUT, path)) || existsSync(join(OUT, path, "index.html"));
const context: PostContext = {
  today: new Date().toISOString().slice(0, 10),
  isBuilt,
  hasFile: (path) => existsSync(join(ROOT, "../..", path)),
};

/** The posts of the live site, then the fixtures the build copied in and removed. */
const posts = [POSTS, FIXTURE_POSTS].flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => ({
      slug: name.replace(/\.md$/, ""),
      source: readFileSync(join(dir, name), "utf8"),
    })),
);

const VALID = `---
layout: ../../layouts/Post.astro
title: A title
description: A description.
date: "2026-01-15"
---

Body with a [site link](/packages/sdk/), an [anchor](#top) and an [outside link](https://example.com/a).
`;

describe("the blog's rules", () => {
  test("accept a post that meets them", () => {
    assert.deepEqual(postProblems(VALID, context), []);
  });

  test("fail a post without front matter", () => {
    assert.deepEqual(postProblems("A body.\n", context), ["has no front matter"]);
  });

  test.each(["title", "description", "date"])("fail a post with no %s", (field) => {
    const source = VALID.replace(new RegExp(`^${field}: .*\\n`, "m"), "");
    assert.ok(postProblems(source, context).includes(`has no ${field} in its front matter`));
  });

  test("fail a future date", () => {
    const source = VALID.replace("2026-01-15", "2999-01-01");
    assert.match(postProblems(source, context).join(), /is dated 2999-01-01, after today/);
  });

  test("fail a date that is not a day", () => {
    assert.match(postProblems(VALID.replace("2026-01-15", "next week"), context).join(), /not YYYY-MM-DD/);
    assert.match(postProblems(VALID.replace("2026-01-15", "2026-13-45"), context).join(), /not YYYY-MM-DD/);
  });

  test.each(["../../docs/plans/x.md", "docs/guidelines/docs-writing.md", "sdk/", "./other"])(
    "fail a relative or repository-path link, %s",
    (link) => {
      const problems = postProblems(`${VALID}\nSee [it](${link}).\n`, context);
      assert.match(problems.join(), /not an absolute URL or a site route/);
    },
  );

  test("fail a link to a site route that was not built", () => {
    assert.match(postProblems(`${VALID}\nSee [it](/packages/nope/).\n`, context).join(), /does not build/);
  });

  test("count the lines of each fenced code block", () => {
    const source = `${VALID}\n\`\`\`js\none\ntwo\n\`\`\`\n\nText.\n\n\`\`\`\na\n\n\`\`\`\n`;
    assert.deepEqual(codeBlockLines(source), [2, 2]);
  });

  test("accept a code block of the most lines allowed and fail one more", () => {
    const block = (lines: number) => `${VALID}\n\`\`\`js\n${"x\n".repeat(lines - 1)}x\n\`\`\`\n`;
    assert.deepEqual(postProblems(block(MAX_CODE_LINES), context), []);
    assert.match(postProblems(block(MAX_CODE_LINES + 1), context).join(), /a code block of 6 lines, over the 5/);
  });

  test("leave a fence that names an example file out of the line count, and list the files named", () => {
    const fence = `\`\`\`ts file="apps/site/examples/blog/shared.ts" region="x"\n\`\`\``;
    const source = `${VALID}\n${fence}\n\n\`\`\`js\nx\n\`\`\`\n`;
    assert.deepEqual(codeBlockLines(source), [1]);
    assert.deepEqual(exampleFiles(source), ["apps/site/examples/blog/shared.ts"]);
  });

  test("accept a fence that names an example file, however long its code", () => {
    const source = `${VALID}\n\`\`\`ts file="apps/site/examples/blog/envelope-schema.ts" region="schema"\n\`\`\`\n`;
    assert.deepEqual(postProblems(source, context), []);
  });

  test("fail a fence that names a file that does not exist or lies outside the examples folder", () => {
    const fence = (file: string) => `${VALID}\n\`\`\`ts file="${file}"\n\`\`\`\n`;
    assert.match(
      postProblems(fence("apps/site/examples/blog/nope.ts"), context).join(),
      /nope\.ts, which does not exist/,
    );
    assert.match(postProblems(fence("packages/sdk/src/index.ts"), context).join(), /not a \.ts or \.jsonl file in/);
    assert.match(
      postProblems(fence("apps/site/examples/blog/../x.ts"), context).join(),
      /not a \.ts or \.jsonl file in/,
    );
  });

  test("leave links inside code blocks alone", () => {
    assert.deepEqual(postProblems(`${VALID}\n\`\`\`md\n[x](docs/a.md)\n\`\`\`\n`, context), []);
  });
});

describe("the posts", () => {
  test.each(posts.map((post) => [post.slug, post.source] as const))("%s meets the rules", (_slug, source) => {
    assert.deepEqual(postProblems(source, context), []);
  });

  test("each has a built page with its title, date, description and reading time", () => {
    for (const { slug, source } of posts) {
      const html = readFileSync(join(OUT, "blog", slug, "index.html"), "utf8");
      assert.ok(html.includes(`<h1>${frontmatterValue(source, "title")}</h1>`), slug);
      assert.ok(html.includes(`<time datetime="${frontmatterValue(source, "date")}">`), slug);
      assert.ok(html.includes(frontmatterValue(source, "description")), slug);
      assert.match(html, /\d+ min read/, slug);
      assert.ok(html.includes('<a class="back" href="/blog/">All posts</a>'), slug);
    }
  });
});

describe("the blog index", () => {
  const html = readFileSync(join(OUT, "blog", "index.html"), "utf8");

  test("lists every post with its title, date and description", () => {
    for (const { slug, source } of posts) {
      assert.ok(html.includes(`href="/blog/${slug}/"`), `${slug} is listed`);
      assert.ok(html.includes(frontmatterValue(source, "title")), slug);
      assert.ok(html.includes(`datetime="${frontmatterValue(source, "date")}"`), slug);
      assert.ok(html.includes(frontmatterValue(source, "description")), slug);
    }
    assert.ok(!html.includes("No posts yet."), "shows the empty line only when there is no post");
  });

  test("lists the newest post first", () => {
    const listed = [...html.matchAll(/<li>[\s\S]*?datetime="([^"]+)"/g)].map((match) => match[1] ?? "");
    assert.ok(listed.length >= 2, "two fixture posts give the order something to check");
    assert.deepEqual(listed, [...listed].sort().reverse());
  });

  test("has a line for an empty blog in its source", () => {
    assert.match(readFileSync(join(ROOT, "src/pages/blog/index.astro"), "utf8"), /<p>No posts yet\.<\/p>/);
  });
});

describe("a post's helpers", () => {
  test("read a quoted or parsed date as the same day", () => {
    assert.equal(isoDate(new Date("2026-03-02T00:00:00Z")), "2026-03-02");
    assert.equal(isoDate("2026-03-02"), "2026-03-02");
  });

  test("count at least one minute and round up", () => {
    assert.equal(readingMinutes("one two"), 1);
    assert.equal(readingMinutes("word ".repeat(221)), 2);
  });
});
