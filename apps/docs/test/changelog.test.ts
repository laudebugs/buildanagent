import assert from "node:assert/strict";
import { test } from "vitest";
import { changelogPages } from "../src/changelog/page.js";
import {
  changelogSlugs,
  compareNewestFirst,
  MAX_PAGE_CHARACTERS,
  mergeChangelogs,
  paginate,
  parseChangelog,
  renderChangelogPages,
} from "../src/changelog/transform.js";

// The transform turns Changesets' per-package changelogs into one page by version. These tests run it on text, then on
// the six real changelogs.

const SDK = `# @buildanagent/sdk

## 0.1.0-alpha.3

### Minor Changes

- 2d6d028: Breaking Changes: \`run()\` now needs a model.
  
  - It used to guess one.

### Patch Changes

- Updated dependencies [7d87f8f]
  - @buildanagent/gateway@0.1.0-alpha.3

## 0.1.0-alpha.2

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.2

## 0.1.0-alpha.10

### Patch Changes

- abcdef1: Fix a retry.
`;

const GATEWAY = `# @buildanagent/gateway

## 0.1.0-alpha.3

### Patch Changes

- 0123abc: Price cached tokens.

## 0.1.0-alpha.2

No changes in this release.

## 0.1.0-alpha.10

No changes in this release.
`;

test("an entry loses its commit hash and keeps its later lines", () => {
  const groups = parseChangelog(SDK).get("0.1.0-alpha.3");
  assert.deepEqual(groups, [
    { kind: "minor", entries: ["Breaking Changes: `run()` now needs a model.\n\n  - It used to guess one."] },
  ]);
});

test("dependency entries and an empty release leave no group", () => {
  assert.deepEqual(parseChangelog(SDK).get("0.1.0-alpha.2"), []);
  assert.deepEqual(parseChangelog(GATEWAY).get("0.1.0-alpha.2"), []);
});

test("versions compare as numbers, newest first, and a release follows its prereleases", () => {
  const sorted = ["0.1.0-alpha.2", "0.1.0", "0.1.0-alpha.10", "0.0.1", "0.2.0-alpha.1"].sort(compareNewestFirst);
  assert.deepEqual(sorted, ["0.2.0-alpha.1", "0.1.0", "0.1.0-alpha.10", "0.1.0-alpha.2", "0.0.1"]);
});

test("changelogs merge by version, and a version no package changed is left out", () => {
  const releases = mergeChangelogs([
    { name: "@buildanagent/sdk", markdown: SDK },
    { name: "@buildanagent/gateway", markdown: GATEWAY },
  ]);
  assert.deepEqual(
    releases.map((release) => release.version),
    ["0.1.0-alpha.10", "0.1.0-alpha.3"],
  );
  assert.deepEqual(
    releases[1]?.packages.map((pkg) => pkg.name),
    ["@buildanagent/sdk", "@buildanagent/gateway"],
  );
});

const BOTH = mergeChangelogs([
  { name: "@buildanagent/sdk", markdown: SDK },
  { name: "@buildanagent/gateway", markdown: GATEWAY },
]);

test("the page names each version and package once and shows no commit hash", () => {
  const [page, ...more] = renderChangelogPages(BOTH);
  assert.equal(more.length, 0);
  assert.equal(page?.slug, "reference/changelog");
  const text = page?.text ?? "";
  assert.match(text, /^---\ntitle: Changelog\n/);
  assert.ok(text.indexOf("## 0.1.0-alpha.10") < text.indexOf("## 0.1.0-alpha.3"));
  assert.match(text, /\*\*@buildanagent\/sdk, minor changes\*\*\n\n- Breaking Changes: `run\(\)` now needs a model\./);
  assert.doesNotMatch(text, /2d6d028|abcdef1|0123abc|Updated dependencies/);
});

test("a long changelog is cut between releases, and each page links the next", () => {
  assert.deepEqual(
    paginate(BOTH, 10).map((run) => run.map((release) => release.version)),
    [["0.1.0-alpha.10"], ["0.1.0-alpha.3"]],
  );
  assert.deepEqual(changelogSlugs(BOTH, 10), [
    { slug: "reference/changelog", title: "Changelog" },
    { slug: "reference/changelog-2", title: "Changelog, page 2" },
  ]);
  const [first, second] = renderChangelogPages(BOTH, 10);
  assert.match(first?.text ?? "", /\nNext, see \[the changelog, page 2\]\(\/reference\/changelog-2\/\)\.\n$/);
  assert.match(second?.text ?? "", /^---\ntitle: Changelog, page 2\n/);
  assert.match(
    second?.text ?? "",
    /continues \[the changelog\]\(\/reference\/changelog\/\) with versions 0\.1\.0-alpha\.3 to 0\.1\.0-alpha\.3/,
  );
  assert.match(second?.text ?? "", /\nStart with \[your first agent\]\(\/start\/first-agent\/\)/);
});

test("the six real changelogs give pages with no hash prefix, dependency entry or empty version", () => {
  const pages = changelogPages();
  const all = pages.map((page) => page.text).join("\n");
  assert.doesNotMatch(all, /^- [0-9a-f]{7}: /m);
  assert.doesNotMatch(all, /Updated dependencies|No changes in this release/);
  assert.doesNotMatch(all, /^- @buildanagent\/[\w-]+@\S+$/m);
  for (const name of ["gateway", "sdk", "agent-safety", "protocol", "harness", "cli"]) {
    assert.match(all, new RegExp(`\\*\\*@buildanagent/${name}, `), `${name} has an entry`);
  }
  for (const page of pages) {
    assert.ok(page.text.length < MAX_PAGE_CHARACTERS + 5_000, `${page.slug} is ${page.text.length} characters`);
  }
});
