import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, inject, test } from "vitest";
import { ROOT } from "./build.js";

const OUT = inject("siteOut");
const htmlOf = (route: string) => readFileSync(join(OUT, route, "index.html"), "utf8");
const assetNames = readdirSync(join(OUT, "_astro"));
const readAsset = (name: string) => readFileSync(join(OUT, "_astro", name), "utf8");

/** Every page the build wrote, as the route of its folder (the home page is ""). */
const ROUTES = readdirSync(OUT, { recursive: true, encoding: "utf8" })
  .filter((path) => path === "index.html" || path.endsWith("/index.html"))
  .map((path) => path.slice(0, -"index.html".length).replace(/\/$/, ""));

const css = assetNames
  .filter((name) => name.endsWith(".css"))
  .map(readAsset)
  .join("\n");

const PAIRINGS = ["book", "readable", "sans", "slab"];
const SIZES = ["90", "100", "115", "130", "150"];

describe("the reading settings", () => {
  test("are in the header of every page, hidden until the panel script shows them", () => {
    for (const route of ROUTES) {
      const html = htmlOf(route);
      assert.match(html, /<button[^>]*data-reading-button[^>]*\shidden[\s>]/, `${route} has the "Aa" button`);
      assert.match(html, /<div[^>]*data-reading-panel[^>]*\shidden[\s>]/, `${route} has the panel`);
      assert.match(html, /<header class="site-header"[\s\S]*data-reading-button[\s\S]*<\/header>/, route);
    }
  });

  test("list the manual's pairings and text sizes", () => {
    const html = htmlOf("");
    for (const id of PAIRINGS) assert.match(html, new RegExp(`name="reading-font"[^>]*value="${id}"`), id);
    for (const size of SIZES) assert.match(html, new RegExp(`name="reading-size"[^>]*value="${size}"`), size);
  });

  test("map every pairing and size onto the site's own type tokens", () => {
    for (const id of PAIRINGS.filter((each) => each !== "book")) {
      assert.match(css, new RegExp(`:root\\[data-reading-font="?${id}"?\\]\\{[^}]*--font-body:`), id);
      assert.match(css, new RegExp(`:root\\[data-reading-font="?${id}"?\\]\\{[^}]*--font-display:`), id);
    }
    for (const size of SIZES.filter((each) => each !== "100")) {
      assert.match(css, new RegExp(`:root\\[data-reading-size="?${size}"?\\]`), size);
    }
    // The reading rules come after the site's tokens, or the default faces would win.
    assert.ok(css.indexOf("data-reading-font") > css.indexOf("--font-body"), "reading.css follows tokens.css");
  });

  test("leave the code font and the headings' weight to the tokens", () => {
    assert.doesNotMatch(css, /data-reading-font[^}]*--font-code/);
    // The build minifies the CSS, so a heading's `font` shorthand has no space after the colon.
    assert.doesNotMatch(css, /font:400 [^;}]*var\(--font-display\)/, "a heading keeps a fixed weight");
    assert.match(css, /var\(--weight-display\)[^;}]*var\(--font-display\)/);
  });
});

describe("the reading scripts", () => {
  const headOf = (route: string) => /<head>[\s\S]*<\/head>/.exec(htmlOf(route))?.[0] ?? "";

  test("apply the stored choice before paint: a plain script in the head, after the theme script, before any style", () => {
    for (const route of ROUTES) {
      const head = headOf(route);
      const scripts = [...head.matchAll(/<script\b[^>]*>/g)].map((match) => match[0]);
      assert.match(scripts[0] ?? "", /^<script src="\/_astro\/theme\.[^"]+\.js">$/, route);
      assert.match(
        scripts[1] ?? "",
        /^<script src="\/_astro\/reading-settings\.[^"]+\.js">$/,
        `${route}: second script`,
      );
      const at = head.indexOf('src="/_astro/reading-settings.');
      assert.doesNotMatch(head.slice(0, at), /<link rel="stylesheet"|<style/, route);
    }
  });

  test("serve the early script and the panel script as files, with the manual's keys", () => {
    const early = assetNames.find((name) => /^reading-settings\..*\.js$/.test(name));
    assert.ok(early, "the early script is built");
    const script = readAsset(early);
    assert.match(script, /"manual-reading-font"/);
    assert.match(script, /"manual-reading-size"/);
    // Astro bundles the panel script with its imports into one file; the popover script is a module too, so find the
    // panel's by its content and look for that file on every page.
    const bundle = assetNames
      .filter((name) => name.endsWith(".js"))
      .find((name) => readAsset(name).includes("data-reading-panel"));
    assert.ok(bundle, "the panel script is built");
    for (const route of ROUTES) {
      assert.ok(htmlOf(route).includes(`src="/_astro/${bundle}"`), `${route} loads the panel script`);
    }
  });
});

describe("the font files", () => {
  test("are in the build for every face the stylesheets name, each pairing's licence beside them", () => {
    const urls = [...css.matchAll(/url\(["']?(\/fonts\/[^)"']+\.woff2)["']?\)/g)].map((match) => match[1] ?? "");
    for (const family of ["atkinson-hyperlegible", "space-grotesk", "inter", "bitter"]) {
      assert.ok(
        urls.some((url) => url.includes(`/${family}/`)),
        `${family} is named in the CSS`,
      );
      assert.ok(existsSync(join(ROOT, "public/fonts", family, "OFL.txt")), `${family} has its licence`);
    }
    for (const url of urls) assert.ok(existsSync(join(OUT, url)), `${url} is missing from the build`);
  });
});
