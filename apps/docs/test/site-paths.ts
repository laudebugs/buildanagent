// The URL paths of a built site, shared by the tests that compare the build with a committed list.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { API_PACKAGES } from "../src/api/packages.js";

/** The URL path a built HTML file answers, or undefined for a file that is not a page (404.html, assets). */
export function urlPathOf(file: string): string | undefined {
  if (file === "index.html") return "/";
  const match = /^(.*\/)index\.html$/.exec(file);
  return match === null ? undefined : `/${match[1]}`;
}

/** Whether a built file is the stub Astro writes for an entry in `redirects`, a page that only forwards the reader. */
export const isRedirectStub = (html: string) => /<meta http-equiv="refresh"/i.test(html);

/**
 * Every page path in a built site, sorted. The generated 404 page has no address, and a redirect's stub is no page of
 * its own: Astro leaves it out of the sitemap too.
 */
export function builtPagePaths(dist: string): string[] {
  const paths: string[] = [];
  for (const file of readdirSync(dist, { recursive: true, encoding: "utf8" })) {
    const path = urlPathOf(file);
    if (path !== undefined && !isRedirectStub(readFileSync(join(dist, file), "utf8"))) paths.push(path);
  }
  return paths.sort();
}

/**
 * Whether a path is one of TypeDoc's member pages, such as `/reference/sdk/functions/run/`. Each package's index page is
 * not: it is written by hand in `src/api/readmes/` or generated from the package's entry, and readers link to it. The
 * member pages follow the API, so a removed export removes its page, and no list of them could stay in step.
 */
export function isApiMemberPage(path: string): boolean {
  return API_PACKAGES.some((pkg) => path.startsWith(`/${pkg.output}/`) && path !== `/${pkg.output}/`);
}

/**
 * Whether a path is a later page of the generated changelog, such as `/reference/changelog-3/`. The generator cuts the
 * changelog between releases at a size limit (src/changelog/page.ts), so each release can add a page and the count
 * cannot be listed ahead of time. The first page, `/reference/changelog/`, is listed like any other.
 */
export function isGeneratedChangelogPage(path: string): boolean {
  return /^\/reference\/changelog-\d+\/$/.test(path);
}
