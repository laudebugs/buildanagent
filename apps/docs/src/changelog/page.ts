/** Writes the generated changelog pages into the content folder, from the six packages' `CHANGELOG.md` files. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_PACKAGES } from "../api/packages.js";
import {
  type ChangelogPage,
  changelogSlugs,
  mergeChangelogs,
  type Release,
  renderChangelogPages,
} from "./transform.js";

const CONTENT_DIR = fileURLToPath(new URL("../content/docs/", import.meta.url));
const PACKAGES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../packages");

/** The releases of the six packages, newest first, from their changelogs. */
export function releases(): Release[] {
  return mergeChangelogs(
    API_PACKAGES.map(({ name, folder }) => ({
      name,
      markdown: readFileSync(join(PACKAGES_DIR, folder, "CHANGELOG.md"), "utf8"),
    })),
  );
}

/** The changelog pages' text, in order. */
export function changelogPages(): ChangelogPage[] {
  return renderChangelogPages(releases());
}

/** The changelog pages' slugs and titles, which the sidebar lists. */
export function changelogSidebar(): { slug: string; title: string }[] {
  return changelogSlugs(releases());
}

/** The pages written at build time, as paths under `src/content/docs/`. Page checks skip them, as they skip the API reference. */
export function generatedPages(): string[] {
  return changelogSidebar().map(({ slug }) => `${slug}.md`);
}

const PAGE_FILE = /^changelog(?:-\d+)?\.md$/;

/** Writes each page whose text changed, through a temporary file so that a test reading the folder never sees half of one. */
export function writeChangelogPages(): void {
  const folder = join(CONTENT_DIR, "reference");
  const pages = changelogPages();
  mkdirSync(folder, { recursive: true });
  const wanted = new Set(pages.map(({ slug }) => `${slug.split("/").at(-1)}.md`));
  // A page the changelog no longer needs, such as a page 3 after the pages were merged, would stay in the sidebar-less folder.
  for (const name of readdirSync(folder)) if (PAGE_FILE.test(name) && !wanted.has(name)) rmSync(join(folder, name));
  for (const { slug, text } of pages) {
    const target = join(CONTENT_DIR, `${slug}.md`);
    if (existsSync(target) && readFileSync(target, "utf8") === text) continue;
    const temporary = `${target}.tmp`;
    writeFileSync(temporary, text);
    renameSync(temporary, target);
  }
}
