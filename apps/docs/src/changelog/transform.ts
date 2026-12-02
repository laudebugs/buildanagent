/**
 * The changelog transform. Each published package keeps a `CHANGELOG.md` that Changesets writes, one section for each
 * version. The docs show them as one page, by version, newest first. The transform drops what a reader of the site cannot
 * use: the commit hash that starts each entry, the "Updated dependencies" entries, the lines that name a dependency's new
 * version, and a version in which a package changed nothing. It reads text and writes text, so a test needs no build.
 */

/** One package's changelog text. */
export interface PackageChangelog {
  /** The npm name, such as `@buildanagent/sdk`. */
  readonly name: string;
  /** The text of the package's `CHANGELOG.md`. */
  readonly markdown: string;
}

/** The entries of one kind (`Minor Changes` or `Patch Changes`) that one package made in one version. */
export interface ChangeGroup {
  readonly kind: "minor" | "patch" | "major";
  /** Each entry's Markdown, without its leading `- ` and without the commit hash; later lines keep their indent. */
  readonly entries: readonly string[];
}

/** What one version changed, package by package. */
export interface Release {
  readonly version: string;
  readonly packages: readonly { readonly name: string; readonly groups: readonly ChangeGroup[] }[];
}

const KINDS = { "Major Changes": "major", "Minor Changes": "minor", "Patch Changes": "patch" } as const;

/** The commit hash that starts an entry, such as `7d87f8f: `. */
const HASH_PREFIX = /^[0-9a-f]{7,40}:\s+/;

/** An entry that only records a dependency's new version: `Updated dependencies [hash]` or `@buildanagent/sdk@1.2.3`. */
const DEPENDENCY_ENTRY = /^(?:Updated dependencies(?:\s*\[[^\]]*\])?|@[\w-]+\/[\w-]+@\S+)\s*$/;

/** The entries of one `###` section: each starts with `- ` at the left margin, and its later lines are indented. */
function entriesOf(lines: readonly string[]): string[] {
  const entries: string[][] = [];
  for (const line of lines) {
    if (line.startsWith("- ")) entries.push([line.slice(2)]);
    else if (entries.length > 0) entries.at(-1)?.push(line.trimEnd() === "" ? "" : line);
  }
  return entries
    .map((entry) => entry.join("\n").trimEnd())
    .map((text) => text.replace(HASH_PREFIX, ""))
    .filter(
      (text) =>
        text !== "" && !DEPENDENCY_ENTRY.test(text.split("\n")[0] ?? "") && text !== "No changes in this release.",
    );
}

/** The versions in one package's changelog, each with its groups of entries; a group with no entry is left out. */
export function parseChangelog(markdown: string): Map<string, ChangeGroup[]> {
  const versions = new Map<string, ChangeGroup[]>();
  let version: string | undefined;
  let kind: ChangeGroup["kind"] | undefined;
  let buffer: string[] = [];
  const flush = () => {
    if (version !== undefined && kind !== undefined) {
      const entries = entriesOf(buffer);
      if (entries.length > 0) versions.get(version)?.push({ kind, entries });
    }
    buffer = [];
  };
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^(#{2,3})\s+(.+?)\s*$/.exec(line);
    if (heading?.[1] === "##") {
      flush();
      version = heading[2];
      kind = undefined;
      if (version !== undefined && !versions.has(version)) versions.set(version, []);
    } else if (heading?.[1] === "###") {
      flush();
      kind = KINDS[(heading[2] ?? "") as keyof typeof KINDS];
    } else {
      buffer.push(line);
    }
  }
  flush();
  return versions;
}

/** Orders two versions, newest first: numbers compare as numbers, and a release comes after its prereleases. */
export function compareNewestFirst(a: string, b: string): number {
  const split = (version: string) => {
    const [core = "", pre] = version.split("-", 2);
    return { core: core.split(".").map(Number), pre: pre === undefined ? undefined : pre.split(".") };
  };
  const left = split(a);
  const right = split(b);
  for (let i = 0; i < Math.max(left.core.length, right.core.length); i += 1) {
    const diff = (right.core[i] ?? 0) - (left.core[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (left.pre === undefined || right.pre === undefined)
    return left.pre === right.pre ? 0 : left.pre === undefined ? -1 : 1;
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i += 1) {
    const x = left.pre[i];
    const y = right.pre[i];
    if (x === undefined || y === undefined) return x === undefined ? 1 : -1;
    const numeric = /^\d+$/.test(x) && /^\d+$/.test(y);
    const diff = numeric ? Number(y) - Number(x) : y < x ? -1 : y > x ? 1 : 0;
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The changelogs of several packages as releases, newest first. A version in which no package changed is left out. */
export function mergeChangelogs(changelogs: readonly PackageChangelog[]): Release[] {
  const parsed = changelogs.map(({ name, markdown }) => ({ name, versions: parseChangelog(markdown) }));
  const versions = [...new Set(parsed.flatMap((pkg) => [...pkg.versions.keys()]))].sort(compareNewestFirst);
  return versions.flatMap((version) => {
    const packages = parsed.flatMap(({ name, versions: byVersion }) => {
      const groups = byVersion.get(version) ?? [];
      return groups.length > 0 ? [{ name, groups }] : [];
    });
    return packages.length > 0 ? [{ version, packages }] : [];
  });
}

const LABELS: Record<ChangeGroup["kind"], string> = {
  major: "major changes",
  minor: "minor changes",
  patch: "patch changes",
};

/** The most Markdown characters on one page. At the measured 2.7 HTML bytes for each, a page stays under the 200 KiB budget. */
export const MAX_PAGE_CHARACTERS = 45_000;

/** One page of the changelog, as the content folder holds it. */
export interface ChangelogPage {
  /** The page's slug under `src/content/docs/`: `reference/changelog`, then `reference/changelog-2` and so on. */
  readonly slug: string;
  /** The sidebar label and the page title. */
  readonly title: string;
  /** The page's text, front matter included. */
  readonly text: string;
}

/** The Markdown of one release: its heading, then each package's groups of entries. */
function renderRelease({ version, packages }: Release): string {
  const body = packages.flatMap(({ name, groups }) =>
    groups.flatMap(({ kind, entries }) => [
      "",
      `**${name}, ${LABELS[kind]}**`,
      "",
      ...entries.map((entry) => `- ${entry}`),
    ]),
  );
  return ["", `## ${version}`, ...body].join("\n");
}

/** Cuts the releases into runs whose Markdown stays within `limit`; a single release is never cut. */
export function paginate(releases: readonly Release[], limit = MAX_PAGE_CHARACTERS): Release[][] {
  const pages: Release[][] = [];
  let size = 0;
  for (const release of releases) {
    const length = renderRelease(release).length;
    if (pages.length === 0 || size + length > limit) {
      pages.push([]);
      size = 0;
    }
    pages.at(-1)?.push(release);
    size += length;
  }
  return pages;
}

const slugOfPage = (index: number) => (index === 0 ? "reference/changelog" : `reference/changelog-${index + 1}`);
const titleOfPage = (index: number) => (index === 0 ? "Changelog" : `Changelog, page ${index + 1}`);

/** The slugs and titles the changelog pages will have for these releases, which the sidebar lists. */
export function changelogSlugs(
  releases: readonly Release[],
  limit = MAX_PAGE_CHARACTERS,
): { slug: string; title: string }[] {
  return paginate(releases, limit).map((_, index) => ({ slug: slugOfPage(index), title: titleOfPage(index) }));
}

/** The changelog as pages: front matter, an introduction, one section for each release and a link to the next page. */
export function renderChangelogPages(releases: readonly Release[], limit = MAX_PAGE_CHARACTERS): ChangelogPage[] {
  const runs = paginate(releases, limit);
  return runs.map((run, index) => {
    const newest = run[0]?.version ?? "";
    const oldest = run.at(-1)?.version ?? "";
    const intro =
      index === 0
        ? [
            "This page lists what changed in each version of the six packages, newest first. The six share one version, and a package that changed nothing in a version is left out of it. [The versioning policy](/reference/versioning-policy/) says how a version number reads.",
            "",
            'Each entry is the text its author wrote for the changelog. A breaking change starts with "Breaking Changes".',
          ]
        : [
            `This page continues [the changelog](/reference/changelog/) with versions ${newest} to ${oldest}, newest first.`,
          ];
    const next =
      runs[index + 1] === undefined
        ? "Start with [your first agent](/start/first-agent/) if you have not built one yet."
        : `Next, see [the changelog, page ${index + 2}](/${slugOfPage(index + 1)}/).`;
    const text = [
      "---",
      `title: ${titleOfPage(index)}`,
      `description: What changed in versions ${newest} to ${oldest} of the six @buildanagent packages, newest first.`,
      "---",
      "",
      ...intro,
      ...run.map(renderRelease),
      "",
      next,
      "",
    ].join("\n");
    return { slug: slugOfPage(index), title: titleOfPage(index), text };
  });
}
