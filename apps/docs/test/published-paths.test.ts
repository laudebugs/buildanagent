import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import { REDIRECTS } from "../src/redirects.js";
import { builtSite } from "./built.js";
import { builtPagePaths, isApiMemberPage, isGeneratedChangelogPage, isRedirectStub } from "./site-paths.js";

// Readers, search results and other sites link to a page's address, so an address must not vanish silently. The file
// test/published-paths.txt lists every page we publish, one path a line. A listed path that the build no longer writes
// needs an entry in src/redirects.ts, and a page that the file lacks fails too, so the list stays complete.
//
// The guard is our own design; src/redirects.ts says how to read it. TypeDoc's member pages are left out (see
// isApiMemberPage), because they follow the API, and the changelog's later pages (see isGeneratedChangelogPage),
// because each release can add one.
const LIST = fileURLToPath(new URL("./published-paths.txt", import.meta.url));

/** The listed paths, without blank lines. */
const listedPaths = () =>
  readFileSync(LIST, "utf8")
    .split("\n")
    .filter((line) => line !== "");

/** The listed paths that the build does not write and no redirect covers. */
function lostPaths(listed: readonly string[], built: readonly string[], redirects: Record<string, string>) {
  const present = new Set(built);
  return listed.filter((path) => !present.has(path) && !Object.hasOwn(redirects, path));
}

describe("the published paths", () => {
  test("the list is sorted, unique and made of absolute page paths", () => {
    const listed = listedPaths();
    assert.deepEqual(listed, [...new Set(listed)].sort());
    for (const path of listed) assert.match(path, /^\/([a-z0-9][a-z0-9._-]*\/)*$/, path);
  });

  test("a listed path that leaves the build needs a redirect, and a covered one does not fail", () => {
    assert.deepEqual(lostPaths(["/a/", "/b/", "/c/"], ["/a/"], { "/b/": "/a/" }), ["/c/"]);
    assert.deepEqual(lostPaths(["/a/"], ["/a/"], {}), []);
  });

  test("a redirect's stub is told from a page", () => {
    assert.equal(
      isRedirectStub(`<!doctype html><title>Redirecting</title><meta http-equiv="refresh" content="0;url=/a/">`),
      true,
    );
    assert.equal(isRedirectStub("<!doctype html><title>A page</title>"), false);
  });

  test("every redirect key is lower-case and ends in a slash, as a built path does", () => {
    for (const from of Object.keys(REDIRECTS)) assert.match(from, /^\/([a-z0-9][a-z0-9._-]*\/)*$/, from);
  });

  test("every redirect leads to a page the build writes", () => {
    const built = new Set(builtPagePaths(builtSite()));
    for (const [from, to] of Object.entries(REDIRECTS)) {
      assert.ok(built.has(to), `the redirect from ${from} leads to ${to}, which the build does not write`);
    }
  });

  test("every listed path is built or redirected", () => {
    const lost = lostPaths(listedPaths(), builtPagePaths(builtSite()), REDIRECTS);
    assert.deepEqual(
      lost,
      [],
      `these published paths vanished from the build; add each to src/redirects.ts, or restore the page:\n${lost.join("\n")}`,
    );
  });

  test("a later page of the generated changelog is told from a page we write", () => {
    assert.equal(isGeneratedChangelogPage("/reference/changelog-2/"), true);
    assert.equal(isGeneratedChangelogPage("/reference/changelog-12/"), true);
    assert.equal(isGeneratedChangelogPage("/reference/changelog/"), false);
    assert.equal(isGeneratedChangelogPage("/reference/changelog-policy/"), false);
    assert.equal(isGeneratedChangelogPage("/start/changelog-2/"), false);
  });

  test("the list holds no generated changelog page, whose number changes with each release", () => {
    assert.deepEqual(listedPaths().filter(isGeneratedChangelogPage), []);
  });

  test("every built page is listed, so the list stays complete", () => {
    const listed = new Set(listedPaths());
    const missing = builtPagePaths(builtSite()).filter(
      (path) => !isApiMemberPage(path) && !isGeneratedChangelogPage(path) && !listed.has(path),
    );
    assert.deepEqual(missing, [], `add these new pages to test/published-paths.txt:\n${missing.join("\n")}`);
  });
});
