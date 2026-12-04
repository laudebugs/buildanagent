// Builds the site once for every test file: two Astro builds at the same time share one `.astro` cache folder and break
// each other. The folder's path reaches the tests through `inject("siteOut")`.
import { copyFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { buildSite, FIXTURE_POSTS, ROOT } from "./build.js";

let out = "";

const BLOG = join(ROOT, "src/pages/blog");

/** Builds the site, with the fixture posts in the blog for the build alone, before the first test file runs. */
export async function setup(project: TestProject): Promise<void> {
  const copies = readdirSync(FIXTURE_POSTS).map((name) => join(BLOG, name));
  try {
    for (const name of readdirSync(FIXTURE_POSTS))
      copyFileSync(join(FIXTURE_POSTS, name), join(BLOG, name));
    out = await buildSite();
  } finally {
    for (const copy of copies) rmSync(copy, { force: true });
  }
  project.provide("siteOut", out);
}

/** Removes the build output after the last test file. */
export function teardown(): void {
  rmSync(out, { recursive: true, force: true });
}

declare module "vitest" {
  export interface ProvidedContext {
    siteOut: string;
  }
}
