// Writes a published package's docs/INDEX.md when the package is packed: the package's name and version, then a list
// of its guides. Each package's `prepack` runs it from the package's folder:
//
//   node ../../scripts/write-docs-index.mjs
//
// The guides themselves are committed (apps/docs/src/package-guides/guides.ts writes them), because the release's pack
// job doesn't install the docs app. The version is the one part that must be written at pack time, since the Version
// packages pull request changes package.json without touching the guides. The script reads only the package's own
// folder and imports nothing outside Node, so it runs wherever `pnpm pack` does.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The line that stamps the index with what it describes; scripts/ci/packages-pack.test.mjs reads it back. */
export const VERSION_LINE = /^Version: `(@buildanagent\/[\w-]+)@([^`]+)`$/m;

/** Every Markdown file under `dir`, as `/`-separated paths relative to it, sorted. */
export function markdownUnder(dir) {
  if (!existsSync(dir)) return [];
  const walk = (folder) =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) return walk(full);
      return entry.name.endsWith(".md") ? [path.relative(dir, full).split(path.sep).join("/")] : [];
    });
  return walk(dir).sort();
}

/** A guide's title and description: its first line without `# `, and its first paragraph after the title. */
export function headOf(text) {
  const [first = "", ...rest] = text.split("\n");
  const title = first.replace(/^#\s+/, "").trim();
  const paragraph =
    rest
      .join("\n")
      .trim()
      .split(/\n\s*\n/)[0] ?? "";
  const description = paragraph.startsWith("#") || paragraph.startsWith("```") ? "" : paragraph.replace(/\s+/g, " ");
  return { title, description };
}

/** The text of docs/INDEX.md for the package in `packageDir`. Throws when the package has no guides. */
export function renderDocsIndex(packageDir) {
  const { name, version } = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8"));
  const guidesDir = path.join(packageDir, "docs", "guides");
  const guides = markdownUnder(guidesDir);
  if (guides.length === 0) throw new Error(`${name} has no guides in docs/guides; run the docs app's guides script`);
  const lines = guides.map((file) => {
    const { title, description } = headOf(readFileSync(path.join(guidesDir, ...file.split("/")), "utf8"));
    return `- [${title.replace(/[[\]]/g, "\\$&")}](guides/${file})${description === "" ? "" : `: ${description}`}`;
  });
  return [
    `# ${name} docs`,
    "",
    `Version: \`${name}@${version}\``,
    "",
    "These guides describe the version above, the one installed beside this file. They are the pages of " +
      "https://docs.buildanagent.fyi for this package, as Markdown; a link to a page the package doesn't ship goes " +
      "to that site, which describes the newest version.",
    "",
    "- [AGENTS.md snippet](agents-snippet.md): rules for a coding agent, to paste into your repository's AGENTS.md.",
    "",
    "## Guides",
    "",
    ...lines,
    "",
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const packageDir = process.cwd();
  writeFileSync(path.join(packageDir, "docs", "INDEX.md"), renderDocsIndex(packageDir));
}
