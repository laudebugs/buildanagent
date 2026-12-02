import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { PACKAGES_DIR } from "../src/error-codes/page.js";
import { GUIDE_PACKAGES, guidesDir } from "../src/package-guides/guides.js";
import { parseExampleRef } from "../src/plugins/example-code.js";

// Each published package ships an AGENTS.md snippet, `docs/agents-snippet.md`, that a user pastes into their own
// repository. The "Use with a coding agent" page shows every snippet and explains its points, so the two must agree:
// each snippet makes the page's points, in the page's order, and names its own package's paths.

const PAGE = new URL("../src/content/docs/start/coding-agents.mdx", import.meta.url);
const page = readFileSync(PAGE, "utf8");
const POINTS_HEADING = "## Each point stops one mistake an agent makes";

/** The bold key of each top-level list item, such as `What it is` from `- **What it is.** ...`. */
function points(markdown: string): string[] {
  return [...markdown.matchAll(/^- \*\*([^*]+?)\.\*\*/gm)].map((match) => match[1] ?? "");
}

/** The page's own list of points: the list under its points heading. */
function pagePoints(): string[] {
  const section = page.split(POINTS_HEADING)[1]?.split("\n## ")[0];
  assert.ok(section !== undefined, `the page has no "${POINTS_HEADING}" section`);
  return points(section);
}

const snippetPath = (folder: string) => join(PACKAGES_DIR, folder, "docs", "agents-snippet.md");

test("the page lists six points, and each snippet makes them in the same order", () => {
  const expected = pagePoints();
  assert.equal(expected.length, 6);
  for (const { folder } of GUIDE_PACKAGES) {
    assert.deepEqual(points(readFileSync(snippetPath(folder), "utf8")), expected, `${folder}'s snippet`);
  }
});

test("the page shows every package's snippet from its file, and no other", () => {
  const shown = [...page.matchAll(/^\s*```\w*\s+([^\n]*)$/gm)]
    .map((match) => parseExampleRef(match[1])?.file)
    .filter((file) => file?.endsWith("/agents-snippet.md"));
  assert.deepEqual(
    shown.sort(),
    GUIDE_PACKAGES.map(({ folder }) => `packages/${folder}/docs/agents-snippet.md`).sort(),
  );
});

describe.each(GUIDE_PACKAGES)("$name's snippet", (pkg) => {
  const snippet = readFileSync(snippetPath(pkg.folder), "utf8");
  const point = (name: string) => new RegExp(`^- \\*\\*${name}\\.\\*\\*(.*)$`, "m").exec(snippet)?.[1] ?? "";

  test("is headed by the package's name and fits in a few lines", () => {
    assert.equal(snippet.split("\n")[0], `## ${pkg.name}`);
    assert.ok(snippet.trim().split("\n").length <= 10, "a snippet stays short enough to paste");
  });

  test("imports from the package and names the guides inside it", () => {
    assert.ok(point("Import").includes(`"${pkg.name}`), "the Import point names the package");
    assert.ok(point("Guides").includes(`node_modules/${pkg.name}/docs/INDEX.md`), "the Guides point names INDEX.md");
  });

  test("keeps tests offline and names the provider key variables", () => {
    assert.ok(point("Offline").includes('import "@buildanagent/gateway/testing/setup";'));
    for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) assert.ok(point("Keys").includes(name), name);
  });

  test("names a real code and the shipped guide that explains it", () => {
    const prefix = `node_modules/${pkg.name}/docs/guides/`;
    const [, file] = /`(node_modules\/[\w@/-]+\.md)`/.exec(point("Error codes")) ?? [];
    if (file === undefined || !file.startsWith(prefix))
      assert.fail("the Error codes point names no guide of the package");
    const guide = join(guidesDir(pkg), file.slice(prefix.length));
    assert.ok(existsSync(guide), `${file} is not one of the package's guides`);
    const [, code] = /such as `([a-z_]+)`/.exec(point("Error codes")) ?? [];
    assert.ok(code !== undefined && readFileSync(guide, "utf8").includes(`## \`${code}\``), `${code} has no entry`);
  });
});
