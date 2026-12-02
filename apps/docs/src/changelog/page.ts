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

/**
 * Writes each page whose text changed, through a temporary file so that a test reading the folder never sees half of one.
 * It removes a page it wrote earlier and no longer needs, and it refuses to overwrite a page of the same name that someone
 * wrote by hand.
 */
export function writeChangelogPages(): void {
  const folder = join(CONTENT_DIR, "reference");
  const pages = changelogPages();
  mkdirSync(folder, { recursive: true });
  const wanted = new Set(pages.map(({ slug }) => `${slug.split("/").at(-1)}.md`));
  for (const name of stalePages(folder, wanted)) rmSync(join(folder, name));
  for (const { slug, text } of pages) {
    const target = join(CONTENT_DIR, `${slug}.md`);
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
