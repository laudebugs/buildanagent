/** Writes the generated changelog pages into the content folder, from the six packages' `CHANGELOG.md` files. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_PACKAGES } from "../api/packages.js";
import {
  type ChangelogPage,
  changelogSlugs,
  GENERATED_MARKER,
  mergeChangelogs,
  type Release,
  renderChangelogPages,
} from "./transform.js";

const CONTENT_DIR = fileURLToPath(new URL("../content/docs/", import.meta.url));
const PACKAGES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../packages");

let cached: Release[] | undefined;

/** The releases of the six packages, newest first, from their changelogs; read once for each process. */
function releases(): Release[] {
  cached ??= mergeChangelogs(
    API_PACKAGES.map(({ name, folder }) => ({
      name,
      markdown: readFileSync(join(PACKAGES_DIR, folder, "CHANGELOG.md"), "utf8"),
    })),
  );
  requirePages(cached);
  return cached;
}

/** The changelog pages' text, in order. */
export function changelogPages(): ChangelogPage[] {
  return renderChangelogPages(releases());
}

/** The changelog pages' slugs and titles, which the sidebar lists. */
export function changelogSidebar(): Pick<ChangelogPage, "slug" | "title">[] {
  return changelogSlugs(releases());
}

/** The changelog pages' files, as paths under `src/content/docs/`. Page checks skip them, as they skip the API reference. */
export function changelogPageFiles(): string[] {
  return changelogSidebar().map(({ slug }) => `${slug}.md`);
}

/** The names a generated page can have: `changelog.md`, `changelog-2.md` and so on. */
const PAGE_FILE = /^changelog(?:-[0-9]+)?\.md$/;

/** Whether the file at `path` is a page this generator wrote, which its marker line shows. */
function isGenerated(path: string): boolean {
  return readFileSync(path, "utf8").includes(`\n${GENERATED_MARKER}\n`);
}

/** The generated changelog pages in `folder` that `wanted` does not name: ones the generator wrote and no longer needs. */
export function stalePages(folder: string, wanted: ReadonlySet<string>): string[] {
  return readdirSync(folder).filter(
    (name) => PAGE_FILE.test(name) && !wanted.has(name) && isGenerated(join(folder, name)),
  );
}

/** A temporary file this generator leaves behind when a write stops between its two steps. */
const TEMPORARY_FILE = /^changelog(?:-[0-9]+)?\.md\.tmp$/;

/** Throws when there are no pages, because writing none would delete the generated pages that links still point at. */
function requirePages<T>(pages: readonly T[]): readonly T[] {
  if (pages.length === 0) throw new Error("no releases found in the six CHANGELOG.md files");
  return pages;
}

/**
 * Writes each page whose text changed into `reference/` under `contentDir`, through a temporary file so that a test
 * reading the folder never sees half of one. It removes a page it wrote earlier and no longer needs, and a temporary
 * file an interrupted write left, and it refuses to overwrite a page of the same name that someone wrote by hand.
 */
export function writeChangelogPages(
  contentDir = CONTENT_DIR,
  pages: readonly ChangelogPage[] = changelogPages(),
): void {
  requirePages(pages);
  const folder = join(contentDir, "reference");
  mkdirSync(folder, { recursive: true });
  const wanted = new Set(pages.map(({ slug }) => `${slug.split("/").at(-1)}.md`));
  for (const name of readdirSync(folder)) if (TEMPORARY_FILE.test(name)) rmSync(join(folder, name));
  for (const name of stalePages(folder, wanted)) rmSync(join(folder, name));
  for (const { slug, text } of pages) {
    const target = join(contentDir, `${slug}.md`);
    if (existsSync(target)) {
      if (!isGenerated(target))
        throw new Error(`${slug}.md exists and is not generated; rename it, since the changelog needs the name`);
      if (readFileSync(target, "utf8") === text) continue;
    }
    const temporary = `${target}.tmp`;
    writeFileSync(temporary, text);
    renameSync(temporary, target);
  }
}
