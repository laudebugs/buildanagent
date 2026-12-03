/**
 * The guides each published package ships in its tarball, under `docs/guides/`, so a coding agent that reads
 * `node_modules` finds the docs of the version it installed. Each guide is the Markdown twin of one docs page, made by
 * the twin step's own flattener, with one change to its links:
 *
 * - a link to a page the package ships becomes a relative link to that guide's file, so it resolves inside the package;
 * - a link to any other docs page becomes the address of that page's twin on the site, as in every twin;
 * - no guide links by a relative path to anything else, which `scripts/shipped-docs.mjs` lets the tests check.
 *
 * A package ships the pages of its sidebar topic, as `topics.ts` lists them. The gateway and the SDK share the
 * "SDK & gateway" topic, so both ship it. Two kinds of page stay out: the generated changelog pages, because every
 * tarball already ships its own `CHANGELOG.md`, and the error-code table, which lists all six packages and links to the
 * pages a package doesn't ship. Each package ships the error-code pages its topic lists instead: its own, and for
 * the gateway and the SDK, whose topic is shared, both of theirs.
 *
 * The guides are committed under `packages/<pkg>/docs/guides/`, and a test fails while one differs from what this
 * module renders. They are not built when a package is packed, because the release's pack job installs only the root
 * and the packages, not this app's dependencies. The version stamp is the one part written at pack time
 * (`scripts/write-docs-index.mjs`). The rest of `packages/<pkg>/docs/`, such as `error-codes.md`, holds sources that
 * no package ships.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { API_PACKAGES } from "../api/packages.js";
import { changelogSidebar } from "../changelog/page.js";
import { SITE_ORIGIN } from "../discoverability.js";
import { errorCodePages, PACKAGES_DIR } from "../error-codes/page.js";
import { type TopicItem, topics } from "../topics.js";
import { twinMarkdown } from "../twins/flatten.js";
import { CONTENT_DIR, readPages, splitFrontmatter } from "../twins/pages.js";
import { normalizeSlug } from "../twins/rule.js";

/** One published package and the sidebar topic whose pages it ships. */
export interface GuidePackage {
  /** The folder under `packages/`. */
  readonly folder: string;
  /** The npm name. */
  readonly name: string;
  /** The label of the topic in `topics.ts`. */
  readonly topic: string;
}

/** The six published packages, in release order. */
export const GUIDE_PACKAGES: readonly GuidePackage[] = [
  { folder: "gateway", name: "@buildanagent/gateway", topic: "SDK & gateway" },
  { folder: "sdk", name: "@buildanagent/sdk", topic: "SDK & gateway" },
  { folder: "agent-safety", name: "@buildanagent/agent-safety", topic: "Agent safety" },
  { folder: "protocol", name: "@buildanagent/protocol", topic: "Protocol" },
  { folder: "harness", name: "@buildanagent/harness", topic: "Harness" },
  { folder: "cli", name: "@buildanagent/cli", topic: "CLI" },
];

/** The folder, under a package's own folder, that holds its guides. */
export const GUIDES_FOLDER = "docs/guides";

/** The error-code table's slug, which no package ships: it links to all six packages' pages. */
const ERROR_TABLE = "reference/error-codes";

/** The slugs a list of sidebar items names, in order, groups flattened. */
function itemSlugs(items: readonly TopicItem[]): string[] {
  return items.flatMap((item) => {
    if (typeof item === "string") return [normalizeSlug(item)];
    const slugs: string[] = "slug" in item && typeof item.slug === "string" ? [normalizeSlug(item.slug)] : [];
    return "items" in item && Array.isArray(item.items) ? [...slugs, ...itemSlugs(item.items)] : slugs;
  });
}

/** The slugs of the pages `pkg` ships, in sidebar order. */
export function guideSlugs(pkg: GuidePackage): string[] {
  const topic = topics([]).find((entry) => entry.label === pkg.topic);
  if (topic === undefined) throw new Error(`${pkg.name}: no sidebar topic is labelled ${pkg.topic}`);
  const changelog = new Set(changelogSidebar().map(({ slug }) => normalizeSlug(slug)));
  const slugs = [normalizeSlug(topic.link), ...itemSlugs(topic.items)];
  return [...new Set(slugs)].filter((slug) => !changelog.has(slug) && slug !== ERROR_TABLE);
}

/** A guide's file under `docs/guides/`: the page's slug plus `.md`, so `harness/quick-start` is `harness/quick-start.md`. */
export const guideFile = (slug: string): string => `${slug}.md`;

/** One page as the guides read it: its source text and whether it is MDX. */
interface GuideSource {
  readonly slug: string;
  readonly file: string;
  readonly text: string;
  readonly mdx: boolean;
}

/**
 * Every page a guide can be made from, by slug: the committed pages in the content folder and the error-code pages,
 * which the build generates and which come here from their generator, not from a file a build may have left behind.
 */
function guideSources(): Map<string, GuideSource> {
  const sources = new Map<string, GuideSource>();
  for (const page of readPages(CONTENT_DIR, [])) {
    const source = { slug: page.slug, file: page.file, text: readFileSync(page.source, "utf8"), mdx: page.mdx };
    sources.set(page.slug, source);
  }
  for (const { slug, text } of errorCodePages()) sources.set(slug, { slug, file: `${slug}.md`, text, mdx: false });
  return sources;
}

/** Whether a link to `slug` reaches a page with a twin on the site: a written page, a generated one or the API reference. */
function siteHasTwin(sources: ReadonlyMap<string, GuideSource>): (slug: string) => boolean {
  const changelog = new Set(changelogSidebar().map(({ slug }) => normalizeSlug(slug)));
  return (slug) => {
    const key = normalizeSlug(slug);
    return (
      sources.has(key) ||
      changelog.has(key) ||
      API_PACKAGES.some((api) => key === api.output || key.startsWith(`${api.output}/`))
    );
  };
}

/** The guides of `pkg`, as text by file path under `docs/guides/`, in sidebar order. */
export function renderGuides(pkg: GuidePackage): Map<string, string> {
  const sources = guideSources();
  const shipped = new Set(guideSlugs(pkg));
  const hasTwin = siteHasTwin(sources);
  const guides = new Map<string, string>();
  for (const slug of shipped) {
    const source = sources.get(slug);
    if (source === undefined) throw new Error(`${pkg.name}: the sidebar names ${slug}, which has no page`);
    const from = posix.dirname(guideFile(slug));
    const linkTo = (target: string): string | undefined => {
      const key = normalizeSlug(target);
      return shipped.has(key) ? posix.relative(from, guideFile(key)) : undefined;
    };
    const { data, body, lines } = splitFrontmatter(source.text);
    const page = {
      title: typeof data.title === "string" ? data.title : slug,
      description: typeof data.description === "string" ? data.description : undefined,
    };
    const ctx = { site: SITE_ORIGIN, hasTwin, linkTo, page: source.file, lineOffset: lines };
    guides.set(guideFile(slug), twinMarkdown(page, body, source.mdx, ctx));
  }
  return guides;
}

/** The guides folder of `pkg` in the repository. */
export const guidesDir = (pkg: GuidePackage, packagesDir = PACKAGES_DIR): string =>
  join(packagesDir, pkg.folder, ...GUIDES_FOLDER.split("/"));

/** Every file under `dir`, as `/`-separated paths relative to it, sorted. */
export function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const walk = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name);
      return entry.isDirectory() ? walk(path) : [relative(dir, path).split("\\").join("/")];
    });
  return walk(dir).sort();
}

/** Writes the guides of `pkg` into its guides folder and deletes every other file there. */
export function writeGuides(pkg: GuidePackage, packagesDir = PACKAGES_DIR): void {
  const dir = guidesDir(pkg, packagesDir);
  const guides = renderGuides(pkg);
  for (const stale of filesUnder(dir).filter((file) => !guides.has(file))) rmSync(join(dir, stale));
  for (const [file, text] of guides) {
    const target = join(dir, ...file.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  // A folder that held only stale guides is left empty; remove it so git and the tarball agree.
  for (const folder of readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const path = join(dir, folder.name);
    if (filesUnder(path).length === 0) rmSync(path, { recursive: true });
  }
}
