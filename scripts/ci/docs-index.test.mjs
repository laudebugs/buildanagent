// The version-stamped docs index that each published package's prepack writes (scripts/write-docs-index.mjs over
// scripts/docs-index.mjs). The command must write the index however it is reached, a symbolic link included, and must
// fail the pack when it can't, so a tarball never ships without the stamp. Run with `node --test scripts/ci/*.test.mjs`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { linkText, renderDocsIndex, VERSION_LINE } from "../docs-index.mjs";

const SCRIPT = fileURLToPath(new URL("../write-docs-index.mjs", import.meta.url));
const work = mkdtempSync(path.join(tmpdir(), "docs-index-"));
after(() => rmSync(work, { recursive: true, force: true }));

/** A package folder with a package.json and the given files, under the scratch folder. */
function fakePackage(name, files) {
  const dir = mkdtempSync(path.join(work, "pkg-"));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.2.3-alpha.4" }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

const run = (script, cwd) =>
  spawnSync(process.execPath, [script], { cwd, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });

test("the index names the package and version, then lists each guide with its title and description", () => {
  const dir = fakePackage("@buildanagent/fake", { "docs/guides/b/c.md": "# C [x]\n\nWhat C does.\n\n## More\n" });
  const text = renderDocsIndex(dir);
  assert.deepEqual(VERSION_LINE.exec(text)?.slice(1, 3), ["@buildanagent/fake", "1.2.3-alpha.4"]);
  assert.match(text, /^- \[C \\\[x\\\]\]\(guides\/b\/c\.md\): What C does\.$/m);
});

test("the command writes the stamped index when it is run through a symbolic link", () => {
  const dir = fakePackage("@buildanagent/fake", { "docs/guides/a.md": "# A\n\nText.\n" });
  const link = path.join(work, "linked-write-docs-index.mjs");
  symlinkSync(SCRIPT, link);
  const child = run(link, dir);
  assert.equal(child.status, 0, child.stderr);
  const index = readFileSync(path.join(dir, "docs", "INDEX.md"), "utf8");
  assert.match(index, /^Version: `@buildanagent\/fake@1\.2\.3-alpha\.4`$/m);
});

test("the command fails, and leaves no index, when the package has no guides", () => {
  const dir = fakePackage("@buildanagent/fake", { "docs/INDEX.md": "Version: `@buildanagent/fake@0.0.1`\n" });
  const child = run(SCRIPT, dir);
  assert.equal(child.status, 1);
  assert.match(child.stderr, /has no guides/);
  assert.equal(existsSync(path.join(dir, "docs", "INDEX.md")), false, "a stale index stayed behind");
});

test("a description keeps only the text of its links, so none breaks when it moves into the index", () => {
  const paragraph = [
    "See [the tools](../harness/tools.md#a), [the site](https://docs.buildanagent.fyi/x.md) and [a ref][r],",
    'an image ![logo](../logo.png) and <a href="sessions.md">sessions</a>.',
    "[r]: ../other.md",
  ].join("\n");
  const plain = "See the tools, the site and a ref, an image logo and sessions.";
  assert.equal(linkText(paragraph).replace(/\s+/g, " ").trim(), plain);
  const dir = fakePackage("@buildanagent/fake", { "docs/guides/a/b.md": `# B\n\n${paragraph}\n\n## More\n` });
  const line = renderDocsIndex(dir)
    .split("\n")
    .find((entry) => entry.startsWith("- [B]"));
  assert.equal(line, `- [B](guides/a/b.md): ${plain}`);
});
