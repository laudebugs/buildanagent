import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
// @ts-expect-error: the rule module is plain JavaScript and ships no types.
import { FORBIDDEN_TEXT, forbiddenText, shippedLinkProblems } from "../../../scripts/shipped-docs.mjs";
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

  test("link by a relative path only to another guide of the package, and to a heading it has", () => {
    assert.deepEqual(shippedLinkProblems(rendered), []);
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

test("the link check reads inline links, reference definitions, HTML and anchors, and skips code", () => {
  const files = new Map<string, string | null>([
    ["a/one.md", "# One\n\n## Has a heading\n"],
    ["img.png", null],
    [
      "a/two.md",
      [
        '[ok](one.md#has-a-heading) [same](#two) [site](https://x.test/y.md) <img src="../img.png">',
        "[gone](missing.md) [bad anchor](one.md#nope) [root](/k/)",
        "[ref]: ./gone-too.md",
        '<a href="one.md#also-nope">x</a> <a href="/root/">y</a>',
        "`[code](skipped.md)`",
        "```md",
        "[fenced](skipped.md)",
        "```",
        "# Two",
      ].join("\n"),
    ],
  ]);
  assert.deepEqual(shippedLinkProblems(files), [
    "a/two.md:2: missing.md: no tracked file or directory at a/missing.md",
    'a/two.md:2: one.md#nope: no heading in a/one.md is "#nope"',
    "a/two.md:3: ./gone-too.md: no tracked file or directory at a/gone-too.md",
    "a/two.md:2: /k/ is a root path",
    'a/two.md:4: one.md#also-nope: no heading in a/one.md is "#also-nope"',
    "a/two.md:4: /root/ is a root path",
  ]);
});

test("the forbidden-text check catches each kind it names, and passes ordinary prose", () => {
  const samples: Record<string, string> = {
    "a macOS home folder": "/Users/someone/repo",
    "a Linux home folder": "/home/someone/repo/",
    "a Windows path": "C:\\Users",
    "a file URL": "file:///x",
    "a temp folder": "/private/tmp/x",
    "an Anthropic key": `sk-ant-${"a".repeat(10)}`,
    "an OpenAI key": `sk-${"A".repeat(24)}`,
    "an AWS key id": `AKIA${"A".repeat(16)}`,
    "a GitHub token": `ghp_${"a".repeat(24)}`,
    "a private key": "-----BEGIN PRIVATE KEY-----",
  };
  const kinds: { name: string }[] = FORBIDDEN_TEXT;
  assert.deepEqual(
    Object.keys(samples),
    kinds.map(({ name }) => name),
    "one sample for each kind",
  );
  for (const [name, sample] of Object.entries(samples)) assert.ok(forbiddenText(sample).includes(name), name);
  assert.deepEqual(forbiddenText("A guide with a [link](b.md) and `sk-ant` as a word."), []);
});
