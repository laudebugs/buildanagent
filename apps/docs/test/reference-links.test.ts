import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "vitest";
import { DOCS_DIR } from "../src/plugins/pages.js";
import { builtSite } from "./built.js";

// Each package's `@module` comment links its quick start, so the generated reference index leads a reader to the guide.
// The link is an absolute address because the same TSDoc reaches readers outside these docs, in an editor's hover or on
// npm, where a site-relative path would lead nowhere. A preview build therefore links to the production page.
const SITE = "https://docs.buildanagent.fyi";

for (const folder of ["agent-safety", "harness", "protocol", "cli"]) {
  test(`the ${folder} reference index links the ${folder} quick start, which is a page of these docs`, () => {
    const page = `${folder}/quick-start`;
    assert.ok(existsSync(`${DOCS_DIR}${page}.md`), `${page} has no page`);
    const index = readFileSync(`${builtSite()}/reference/${folder}/index.html`, "utf8");
    assert.ok(index.includes(`href="${SITE}/${page}/"`), `the ${folder} reference index lacks the quick-start link`);
  });
}

// The gateway and the SDK have no quick start of their own, so their indexes lead to the guide that fits each one.
for (const [folder, page] of [
  ["gateway", "concepts/the-gateway"],
  ["sdk", "start/first-agent"],
] as const) {
  test(`the ${folder} reference index links the ${page} page, which is a page of these docs`, () => {
    assert.ok(existsSync(`${DOCS_DIR}${page}.md`) || existsSync(`${DOCS_DIR}${page}.mdx`), `${page} has no page`);
    const index = readFileSync(`${builtSite()}/reference/${folder}/index.html`, "utf8");
    assert.ok(index.includes(`href="${SITE}/${page}/"`), `the ${folder} reference index lacks the ${page} link`);
  });
}

// The harness has many entry points, so its index lists modules and takes its link from a README file. The package's own
// module page carries the same link through its `@module` comment.
test("the harness module page links the harness quick start through its @module comment", () => {
  const module = readFileSync(`${builtSite()}/reference/harness/buildanagent/harness/index.html`, "utf8");
  assert.ok(module.includes(`href="${SITE}/harness/quick-start/"`), "the harness module page lacks the link");
});
