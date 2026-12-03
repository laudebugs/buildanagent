// Builds a published package's docs/INDEX.md: the package's name and version, then a list of its guides. Each
// package's `prepack` writes it through scripts/write-docs-index.mjs, the command line in front of this module.
//
// The guides themselves are committed (apps/docs/src/package-guides/guides.ts writes them), because the release's pack
// job doesn't install the docs app. The version is the one part that must be written at pack time, since the Version
// packages pull request changes package.json without touching the guides. The module reads only the package's own
// folder and imports nothing outside Node, so it runs wherever `pnpm pack` does.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The line that stamps the index with what it describes; scripts/ci/packages-pack.test.mjs reads it back. */
export const VERSION_LINE = /^Version: `(@buildanagent\/[\w-]+)@([^`]+)`$/m;

/** Every file under `dir`, as `/`-separated paths relative to it, sorted; none when `dir` doesn't exist. */
export function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  const walk = (folder) =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(folder, entry.name);
      return entry.isDirectory() ? walk(full) : [path.relative(dir, full).split(path.sep).join("/")];
    });
  return walk(dir).sort();
}

/** Every Markdown file under `dir`, as `filesUnder()` lists them. */
export function markdownUnder(dir) {
  return filesUnder(dir).filter((file) => file.endsWith(".md"));
}

/**
 * A Markdown paragraph with every link reduced to its text: inline links and images, reference links, and HTML `<a>`
 * tags; reference definitions go. A description moves from the guide's folder to the index's, so a relative link in it
 * would point elsewhere.
 */
export function linkText(paragraph) {
  return paragraph
    .replace(/^ {0,3}\[[^\]]+\]:.*$/gm, "")
    .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1");
}

/** A guide's title and description: its first line without `# `, and its first paragraph after the title as plain text. */
export function headOf(text) {
  const [first = "", ...rest] = text.split("\n");
  const title = first.replace(/^#\s+/, "").trim();
  const paragraph =
    rest
      .join("\n")
      .trim()
      .split(/\n\s*\n/)[0] ?? "";
  const skip = paragraph.startsWith("#") || paragraph.startsWith("```");
  return { title, description: skip ? "" : linkText(paragraph).replace(/\s+/g, " ").trim() };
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

/**
 * Writes docs/INDEX.md for the package in `packageDir` and reads it back, and throws unless the file now holds the
 * package's version line, so a pack can never go on without the stamp. A stale index is removed first, so a failure
 * leaves none behind for the pack to ship.
 */
export function writeDocsIndex(packageDir) {
  const target = path.join(packageDir, "docs", "INDEX.md");
  rmSync(target, { force: true });
  writeFileSync(target, renderDocsIndex(packageDir));
  const { name, version } = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8"));
  const stamp = existsSync(target) ? VERSION_LINE.exec(readFileSync(target, "utf8")) : null;
  if (stamp?.[1] !== name || stamp?.[2] !== version) throw new Error(`${target} holds no stamp for ${name}@${version}`);
  return target;
}
