import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, test } from "vitest";
// @ts-expect-error: the rule module is plain JavaScript and ships no types.
import { FORBIDDEN_TEXT, forbiddenText, relativeLinks } from "../../../scripts/shipped-docs.mjs";
import { changelogSidebar } from "../src/changelog/page.js";
import { SITE_ORIGIN } from "../src/discoverability.js";
import {
  filesUnder,
  GUIDE_PACKAGES,
  guideFile,
  guideSlugs,
  guidesDir,
  renderGuides,
} from "../src/package-guides/guides.js";

// Each published package ships its guides in its tarball (src/package-guides/guides.ts). They are committed, so these
// tests fail while a committed guide differs from the page it comes from, and check the rules a guide must keep
// because it ships to npm: its relative links stay inside the package's guides, and it holds nothing local or secret.

const REWRITE = "run `pnpm --filter @buildanagent/docs guides`";

describe.each(GUIDE_PACKAGES)("$name's guides", (pkg) => {
  const dir = guidesDir(pkg);
  const rendered = renderGuides(pkg);
  const committed = filesUnder(dir);

  test("are committed, one file for each page the package ships, and nothing else", () => {
    assert.deepEqual(committed, [...rendered.keys()].sort(), REWRITE);
  });

  test("match the pages they come from", () => {
    for (const [file, text] of rendered)
      assert.equal(readFileSync(join(dir, file), "utf8"), text, `${file}: ${REWRITE}`);
  });

  test("include the package's own error codes and no changelog page", () => {
    assert.ok(rendered.has(`reference/error-codes/${pkg.folder}.md`), "the package's error-code page is missing");
    for (const { slug } of changelogSidebar()) assert.ok(!rendered.has(guideFile(slug)), `${slug} ships`);
    assert.ok(!rendered.has("reference/error-codes.md"), "the error-code table ships");
  });

  test("link by a relative path only to another guide of the package", () => {
    for (const [file, text] of rendered) {
      for (const target of relativeLinks(text) as string[]) {
        const resolved = posix.normalize(posix.join(posix.dirname(file), target));
        assert.ok(rendered.has(resolved), `${file} links to ${target}, which the package doesn't ship`);
      }
    }
  });

  test("link to every other docs page by its address on the site", () => {
    const shipped = new Set(guideSlugs(pkg));
    for (const [file, text] of rendered) {
      for (const [, slug] of text.matchAll(new RegExp(`${SITE_ORIGIN}/([\\w/-]+)\\.md`, "g"))) {
        assert.ok(!shipped.has(slug ?? ""), `${file} links to the site for ${slug}, which the package ships`);
      }
    }
  });

  test("hold no local path and nothing shaped like a secret", () => {
    for (const [file, text] of rendered) assert.deepEqual(forbiddenText(text), [], file);
  });
});

test("the relative-link reader skips addresses, anchors and code", () => {
  const text = ["[a](b.md) [c](../d.md#e) [f](https://x.test/g.md) [h](#i) [j](/k/)", "```md", "[l](m.md)", "```"].join(
    "\n",
  );
  assert.deepEqual(relativeLinks(text), ["b.md", "../d.md"]);
});

test("the forbidden-text patterns catch what they name", () => {
  const samples = [
    "/Users/someone/repo",
    "/home/someone/repo/",
    "C:\\Users",
    "file:///x",
    "/private/tmp/x",
    `sk-ant-${"a".repeat(10)}`,
    `sk-${"A".repeat(24)}`,
    `AKIA${"A".repeat(16)}`,
    `ghp_${"a".repeat(24)}`,
    "-----BEGIN PRIVATE KEY-----",
  ];
  const kinds: { name: string; pattern: RegExp }[] = FORBIDDEN_TEXT;
  for (const [index, { name, pattern }] of kinds.entries()) assert.match(samples[index] ?? "", pattern, name);
  assert.deepEqual(forbiddenText("A guide with a [link](b.md) and `sk-ant` as a word."), []);
});
