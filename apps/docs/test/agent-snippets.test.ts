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
//
// pnpm links into a project's node_modules only the packages the project adds itself, so a user's code can import a
// package only after adding it, even one that the snippet's package depends on. A snippet that names another of our
// packages must therefore carry the `pnpm add` command that adds it; reading the package's own dependencies would not
// tell whether the user can import one.

/**
 * What is wrong with `snippet`, the snippet of the package named `own`, one line each: a `node_modules` path into
 * another package, another package named without a `pnpm add` command in the snippet that adds it, an install that
 * lacks the `alpha` tag, and an Import point without the command that installs the package itself.
 */
function snippetProblems(snippet: string, own: string): string[] {
  const problems: string[] = [];
  const commands = [...snippet.matchAll(/`(pnpm add [^`]+)`/g)].map((match) => match[1] ?? "");
  const added = commands.flatMap((command) => command.split(/\s+/).filter((word) => word.startsWith("@")));
  for (const word of added) if (!word.endsWith("@alpha")) problems.push(`${word} is installed without @alpha`);
  const installed = new Set(added.map((word) => word.replace(/@alpha$/, "")));
  for (const [, name] of snippet.matchAll(/node_modules\/(@buildanagent\/[\w-]+)/g)) {
    if (name !== own) problems.push(`a node_modules path leads into ${name}`);
  }
  const named = new Set([...snippet.matchAll(/(?<!node_modules\/)(@buildanagent\/[\w-]+)/g)].map((match) => match[1]));
  for (const name of named) {
    if (name !== undefined && name !== own && !installed.has(name)) problems.push(`${name} is named, never installed`);
  }
  const importPoint = /^- \*\*Import\.\*\*(.*)$/m.exec(snippet)?.[1] ?? "";
  if (!commands.some((command) => importPoint.includes(command) && command.includes(`${own}@alpha`)))
    problems.push("the Import point has no pnpm add command for the package");
  return problems;
}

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

test("the page lists seven points, and each snippet makes them in the same order", () => {
  const expected = pagePoints();
  assert.equal(expected.length, 7);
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

  test("names only its own package, or one it installs, with the alpha tag", () => {
    assert.deepEqual(snippetProblems(snippet, pkg.name), []);
  });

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

test("the snippet check finds another package's path, a package it never installs and a missing tag", () => {
  const own = "@buildanagent/harness";
  const good = [
    "- **Import.** Install it with `pnpm add @buildanagent/harness@alpha`.",
    "- **Offline.** Add `pnpm add -D @buildanagent/sdk@alpha`, then use `@buildanagent/sdk/testing`.",
  ].join("\n");
  assert.deepEqual(snippetProblems(good, own), []);
  const bad = [
    '- **Import.** `import { x } from "@buildanagent/harness";` with `pnpm add -D @buildanagent/sdk`.',
    "- **Guides.** Read `node_modules/@buildanagent/sdk/docs/INDEX.md`.",
    '- **Offline.** Start with `import "@buildanagent/gateway/testing/setup";`.',
  ].join("\n");
  assert.deepEqual(snippetProblems(bad, own), [
    "@buildanagent/sdk is installed without @alpha",
    "a node_modules path leads into @buildanagent/sdk",
    "@buildanagent/gateway is named, never installed",
    "the Import point has no pnpm add command for the package",
  ]);
});
