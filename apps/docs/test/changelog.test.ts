import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { changelogPages, stalePages, writeChangelogPages } from "../src/changelog/page.js";
import {
  changelogSlugs,
  compareNewestFirst,
  GENERATED_MARKER,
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

/** The smallest page limit that holds the longest of these releases alone, so that no two releases share a page. */
function tightLimit(releases: Parameters<typeof paginate>[0]): number {
  for (let limit = 1; ; limit += 1) {
    try {
      paginate(releases, limit);
      return limit;
    } catch {}
  }
}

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

test("a long changelog is cut between releases", () => {
  assert.deepEqual(
    paginate(BOTH, tightLimit(BOTH)).map((run) => run.map((release) => release.version)),
    [["0.1.0-alpha.10"], ["0.1.0-alpha.3"]],
  );
  assert.deepEqual(changelogSlugs(BOTH, tightLimit(BOTH)), [
    { slug: "reference/changelog", title: "Changelog" },
    { slug: "reference/changelog-2", title: "Changelog, page 2" },
  ]);
});

test("a release longer than a page fails the build instead of making an over-budget page", () => {
  assert.throws(() => paginate(BOTH, 5), /over the 5 a page may hold/);
});

test("each page links the next, and the last links the start of the docs", () => {
  const [first, second] = renderChangelogPages(BOTH, tightLimit(BOTH));
  assert.match(first?.text ?? "", /\nNext, see \[the changelog, page 2\]\(\/reference\/changelog-2\/\)\.\n$/);
  assert.match(second?.text ?? "", /^---\ntitle: Changelog, page 2\n/);
  assert.match(
    second?.text ?? "",
    /continues \[the changelog\]\(\/reference\/changelog\/\) with versions 0\.1\.0-alpha\.3 to 0\.1\.0-alpha\.3/,
  );
  assert.match(second?.text ?? "", /\nStart with \[your first agent\]\(\/start\/first-agent\/\)/);
});

test("every generated page carries the marker that lets the generator delete it", () => {
  for (const page of renderChangelogPages(BOTH, tightLimit(BOTH)))
    assert.ok(page.text.includes(`\n${GENERATED_MARKER}\n`));
});

test("a prerelease keeps everything after its first hyphen", () => {
  assert.deepEqual(["1.0.0-rc-1", "1.0.0-rc-2"].sort(compareNewestFirst), ["1.0.0-rc-2", "1.0.0-rc-1"]);
  assert.notEqual(compareNewestFirst("1.0.0-rc-1", "1.0.0-rc-2"), 0);
});

test("prerelease identifiers follow the semver rule: numbers rank below words, and words compare as text", () => {
  const sorted = [
    "1.0.0-alpha.1",
    "1.0.0-alpha.beta",
    "1.0.0-beta",
    "1.0.0-alpha",
    "1.0.0-beta.2",
    "1.0.0-beta.11",
  ].sort(compareNewestFirst);
  assert.deepEqual(sorted, [
    "1.0.0-beta.11",
    "1.0.0-beta.2",
    "1.0.0-beta",
    "1.0.0-alpha.beta",
    "1.0.0-alpha.1",
    "1.0.0-alpha",
  ]);
});

test("a section of an unknown kind fails the build instead of dropping its entries", () => {
  assert.throws(
    () => parseChangelog("# @buildanagent/sdk\n\n## 1.0.0\n\n### Security Changes\n\n- abcdef1: Fix it.\n"),
    /unknown section "Security Changes"/,
  );
});

test("a major section is read as major changes", () => {
  const groups = parseChangelog("## 1.0.0\n\n### Major Changes\n\n- abcdef1: Remove it.\n").get("1.0.0");
  assert.deepEqual(groups, [{ kind: "major", entries: ["Remove it."] }]);
});

test("the generator deletes only the pages it wrote", () => {
  const folder = mkdtempSync(join(tmpdir(), "changelog-"));
  try {
    writeFileSync(join(folder, "changelog-3.md"), `---\ntitle: x\n---\n\n${GENERATED_MARKER}\n\nbody\n`);
    writeFileSync(join(folder, "changelog-4.md"), "---\ntitle: Mine\n---\n\nwritten by hand\n");
    writeFileSync(join(folder, "changelog-policy.md"), `---\ntitle: y\n---\n\n${GENERATED_MARKER}\n`);
    assert.deepEqual(stalePages(folder, new Set(["changelog.md"])), ["changelog-3.md"]);
    assert.deepEqual(stalePages(folder, new Set(["changelog-3.md"])), []);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("the real changelogs leave no hash prefix, dependency entry or empty version", () => {
  const all = changelogPages()
    .map((page) => page.text)
    .join("\n");
  assert.doesNotMatch(all, /^- [0-9a-f]{7}: /m);
  assert.doesNotMatch(all, /Updated dependencies|No changes in this release/);
  assert.doesNotMatch(all, /^- @buildanagent\/[\w-]+@\S+$/m);
});

test("the real changelogs show an entry of each of the six packages", () => {
  const all = changelogPages()
    .map((page) => page.text)
    .join("\n");
  for (const name of ["gateway", "sdk", "agent-safety", "protocol", "harness", "cli"]) {
    assert.match(all, new RegExp(`\\*\\*@buildanagent/${name}, `), `${name} has an entry`);
  }
});

test("each real page stays near its character limit", () => {
  // A page holds releases up to the limit, plus the front matter, the marker, the introduction and the closing link,
  // which come to under 1,000 characters; 5,000 leaves room for a long introduction without hiding a real overrun.
  for (const page of changelogPages()) {
    assert.ok(page.text.length < MAX_PAGE_CHARACTERS + 5_000, `${page.slug} is ${page.text.length} characters`);
  }
});

/** Runs `check` with a content folder that holds an empty `reference/` folder, and removes it afterwards. */
function withContentFolder(check: (contentDir: string, reference: string) => void): void {
  const contentDir = mkdtempSync(join(tmpdir(), "changelog-content-"));
  const reference = join(contentDir, "reference");
  mkdirSync(reference);
  try {
    check(contentDir, reference);
  } finally {
    rmSync(contentDir, { recursive: true, force: true });
  }
}

const TWO_PAGES = renderChangelogPages(BOTH, tightLimit(BOTH));

test("writing the pages creates each file with its text", () => {
  withContentFolder((contentDir, reference) => {
    writeChangelogPages(contentDir, TWO_PAGES);
    assert.equal(readFileSync(join(reference, "changelog.md"), "utf8"), TWO_PAGES[0]?.text);
    assert.equal(readFileSync(join(reference, "changelog-2.md"), "utf8"), TWO_PAGES[1]?.text);
  });
});

test("writing the pages again leaves an identical file alone", () => {
  withContentFolder((contentDir, reference) => {
    writeChangelogPages(contentDir, TWO_PAGES);
    const target = join(reference, "changelog.md");
    utimesSync(target, new Date(0), new Date(0));
    writeChangelogPages(contentDir, TWO_PAGES);
    assert.equal(statSync(target).mtimeMs, 0);
  });
});

test("writing the pages refuses to overwrite a hand-written changelog.md", () => {
  withContentFolder((contentDir, reference) => {
    writeFileSync(join(reference, "changelog.md"), "---\ntitle: Mine\n---\n\nwritten by hand\n");
    assert.throws(() => writeChangelogPages(contentDir, TWO_PAGES), /changelog\.md exists and is not generated/);
    assert.match(readFileSync(join(reference, "changelog.md"), "utf8"), /written by hand/);
  });
});

test("writing fewer pages deletes the generated page it no longer needs, and no hand-written one", () => {
  withContentFolder((contentDir, reference) => {
    writeChangelogPages(contentDir, TWO_PAGES);
    writeFileSync(join(reference, "changelog-9.md"), "---\ntitle: Mine\n---\n\nwritten by hand\n");
    writeChangelogPages(contentDir, TWO_PAGES.slice(0, 1));
    assert.ok(!existsSync(join(reference, "changelog-2.md")), "the stale generated page is deleted");
    assert.ok(existsSync(join(reference, "changelog-9.md")), "the hand-written page stays");
  });
});

test("writing the pages removes a temporary file that an interrupted write left", () => {
  withContentFolder((contentDir, reference) => {
    writeFileSync(join(reference, "changelog-2.md.tmp"), "half");
    writeFileSync(join(reference, "other.md.tmp"), "not ours");
    writeChangelogPages(contentDir, TWO_PAGES);
    assert.ok(!existsSync(join(reference, "changelog-2.md.tmp")));
    assert.ok(existsSync(join(reference, "other.md.tmp")));
  });
});

test("writing no pages fails with a clear message, and deletes nothing", () => {
  withContentFolder((contentDir, reference) => {
    writeChangelogPages(contentDir, TWO_PAGES);
    assert.throws(() => writeChangelogPages(contentDir, []), /no releases found in the six CHANGELOG\.md files/);
    assert.ok(existsSync(join(reference, "changelog.md")));
  });
});
