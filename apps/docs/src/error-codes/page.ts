/** Writes the generated error-code pages into the content folder, from `packages/<pkg>/docs/error-codes.md`. */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ERROR_PACKAGES } from "./packages.js";
import { type ErrorPage, GENERATED_MARKER, parseEntries, renderErrorPages, type Source } from "./transform.js";

const CONTENT_DIR = fileURLToPath(new URL("../content/docs/", import.meta.url));
export const PACKAGES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../packages");

/** The source file of one package. */
export const sourcePath = (folder: string): string => join(PACKAGES_DIR, folder, "docs", "error-codes.md");

/** The six packages' entries, read from their source files. */
export function readSources(): Source[] {
  return ERROR_PACKAGES.map((pkg) => ({
    pkg,
    entries: parseEntries(readFileSync(sourcePath(pkg.folder), "utf8"), `packages/${pkg.folder}/docs/error-codes.md`),
  }));
}

/** The generated pages' text, in sidebar order. */
export function errorCodePages(): ErrorPage[] {
  return renderErrorPages(readSources());
}

/** The generated pages' files, as paths under `src/content/docs/`. Page checks skip them, as they skip the API reference. */
export function errorCodePageFiles(): string[] {
  return [...ERROR_PACKAGES.map((pkg) => pkg.slug), "reference/error-codes"].map((slug) => `${slug}.md`);
}

/** Writes each page whose text changed. It refuses to overwrite a page of the same name that someone wrote by hand. */
export function writeErrorCodePages(contentDir = CONTENT_DIR, pages: readonly ErrorPage[] = errorCodePages()): void {
  mkdirSync(join(contentDir, "reference", "error-codes"), { recursive: true });
  for (const { slug, text } of pages) {
    const target = join(contentDir, `${slug}.md`);
    if (existsSync(target)) {
      const current = readFileSync(target, "utf8");
      if (!current.includes(`\n${GENERATED_MARKER}\n`))
        throw new Error(`${slug}.md exists and is not generated; rename it, since the error codes need the name`);
      if (current === text) continue;
    }
    const temporary = `${target}.tmp`;
    writeFileSync(temporary, text);
    renameSync(temporary, target);
  }
  rmSync(join(contentDir, "reference", "error-codes", ".keep"), { force: true });
}
