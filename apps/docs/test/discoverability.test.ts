import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
// @ts-expect-error: the CI script is plain JavaScript and ships no types.
import { headersFor } from "../../../scripts/ci/site-stage-dist.mjs";
import { pngHash, RECORD, shareImageHtml, shareImageInputsHash } from "../scripts/share-image-source.js";
import { builtPages, scriptElements } from "../src/csp/policy.js";
import {
  homeJsonLd,
  jsonLdText,
  SHARE_FOOTER,
  SHARE_IMAGE,
  SHARE_TAGLINE,
  SITE_ORIGIN,
} from "../src/discoverability.js";
import { builtSite } from "./built.js";
import { builtPagePaths } from "./site-paths.js";

// What the docs tell crawlers and link previews: robots.txt, the sitemap, the share image and the home page's JSON-LD.
// Most tests read the built site; the CSP side of the JSON-LD is in csp.test.ts.
const APP = fileURLToPath(new URL("..", import.meta.url));
const SITEMAP_INDEX = `${SITE_ORIGIN}/sitemap-index.xml`;
const built = (path: string) => readFileSync(join(builtSite(), path), "utf8");
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1] ?? "");

/** The lines of a robots.txt or a _headers file, with comments and blank lines dropped. */
const directives = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim())
    .filter((line) => line !== "");

describe("robots.txt", () => {
  test("allows crawling, disallows nothing and names the sitemap index", () => {
    assert.deepEqual(directives(built("robots.txt")), ["User-agent: *", "Allow: /", `Sitemap: ${SITEMAP_INDEX}`]);
    assert.ok(locs(built("sitemap-index.xml")).length > 0, "the sitemap index lists no sitemap");
  });

  test("the next. host keeps noindex, which a crawler reads only on a page it may fetch", () => {
    // The deploy for next.docs.buildanagent.fyi serves the same build with --noindex, which adds this header to every
    // path. robots.txt allows crawling, so the crawler fetches the pages and reads the header.
    assert.match(headersFor(APP, { noindex: true }) ?? "", /^\/\*\n {2}X-Robots-Tag: noindex\n/m);
    assert.equal(
      directives(built("robots.txt")).some((line) => /^disallow/i.test(line)),
      false,
    );
    // Production serves main's file as it is, with no noindex.
    assert.doesNotMatch(directives(headersFor(APP) ?? "").join("\n"), /X-Robots-Tag/i);
  });
});

describe("the sitemap", () => {
  test("lists exactly the built pages, so a page cannot be added or dropped without it", () => {
    const files = locs(built("sitemap-index.xml")).map((url) => url.replace(`${SITE_ORIGIN}/`, ""));
    assert.ok(files.length > 0, "the sitemap index lists no sitemap");
    const listed = files.flatMap((file) => locs(built(file)).map((url) => new URL(url).pathname));
    assert.equal(new Set(listed).size, listed.length, "a page appears twice in the sitemap");
    assert.deepEqual([...listed].sort(), builtPagePaths(builtSite()));
  });
});

describe("the share image", () => {
  const png = readFileSync(join(APP, "public", SHARE_IMAGE.path));

  test("is a PNG of the stated size", () => {
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [SHARE_IMAGE.width, SHARE_IMAGE.height]);
  });

  test("stays small enough for a link preview", () => {
    assert.ok(
      png.length < 300_000,
      `the image is ${png.length} bytes, over the 300,000 a link preview should stay under`,
    );
  });

  test("ships with the build, byte for byte", () => {
    assert.ok(readFileSync(join(builtSite(), SHARE_IMAGE.path)).equals(png));
  });

  test("was rendered from the current tokens, fonts, mark, wording and Chrome switches", () => {
    const recorded = JSON.parse(readFileSync(RECORD, "utf8")) as { inputsSha256: string };
    assert.equal(
      recorded.inputsSha256,
      shareImageInputsHash(),
      "an input of the share image changed: run `pnpm --filter @buildanagent/docs share-image` and commit the result",
    );
  });

  test("is the PNG that render produced, so a hand edit fails", () => {
    const recorded = JSON.parse(readFileSync(RECORD, "utf8")) as { pngSha256: string };
    assert.equal(
      recorded.pngSha256,
      pngHash(png),
      "public/share.png differs from the recorded render: run `pnpm --filter @buildanagent/docs share-image`",
    );
  });

  test("has alt text that holds the words the picture prints", () => {
    const page = shareImageHtml();
    for (const text of [SHARE_TAGLINE, SHARE_FOOTER]) {
      assert.ok(page.includes(text), `the rendered page lacks "${text}"`);
      assert.ok(SHARE_IMAGE.alt.includes(text), `the alt text lacks "${text}"`);
    }
  });

  test("prints the first sentence of the home page's tagline", () => {
    const home = readFileSync(join(APP, "src", "content", "docs", "index.mdx"), "utf8");
    const tagline = /^ {2}tagline: (.+)$/m.exec(home)?.[1] ?? "";
    // The home page adds a second sentence that the image has no room for.
    assert.ok(tagline.startsWith(SHARE_TAGLINE), `the home page's tagline is "${tagline}"`);
  });

  test("every page names it, with alt text, in og:image and twitter:image", () => {
    const url = `${SITE_ORIGIN}${SHARE_IMAGE.path}`;
    const pages = builtPages(builtSite());
    assert.ok(pages.length > 0);
    for (const { path, html } of pages) {
      const tag = (attribute: string, key: string) =>
        [...html.matchAll(new RegExp(`<meta ${attribute}="${key}" content="([^"]*)"`, "g"))].map((m) => m[1]);
      assert.deepEqual(tag("property", "og:image"), [url], `${path}: og:image`);
      assert.deepEqual(tag("name", "twitter:image"), [url], `${path}: twitter:image`);
      assert.equal(tag("property", "og:image:alt").length, 1, `${path}: og:image:alt`);
      assert.equal(tag("name", "twitter:image:alt").length, 1, `${path}: twitter:image:alt`);
      assert.deepEqual(tag("property", "og:image:width"), [String(SHARE_IMAGE.width)], `${path}: og:image:width`);
      assert.deepEqual(tag("property", "og:image:height"), [String(SHARE_IMAGE.height)], `${path}: og:image:height`);
    }
    assert.ok(SHARE_IMAGE.alt.length >= 40, "the alt text should describe the image");
  });
});

describe("the home page's JSON-LD", () => {
  /** The JSON-LD blocks of a page, parsed. */
  const blocks = (html: string) =>
    scriptElements(html)
      .filter((script) => script.attributes.get("type") === "application/ld+json")
      .map((script) => JSON.parse(script.text) as { "@graph": { "@type": string; codeRepository?: string }[] });

  // It parses every built page, which can take longer than Vitest's 5-second default on a busy CI runner.
  test("describes the project and its repository on the home page and on no other page", { timeout: 60_000 }, () => {
    let home = 0;
    for (const { path, html } of builtPages(builtSite())) {
      const found = blocks(html);
      if (path !== "index.html") {
        assert.equal(found.length, 0, `${path} has JSON-LD`);
        continue;
      }
      home++;
      assert.equal(found.length, 1);
      const graph = found[0]?.["@graph"] ?? [];
      assert.deepEqual(
        graph.map((node) => node["@type"]),
        ["WebSite", "SoftwareSourceCode"],
      );
      assert.equal(graph[1]?.codeRepository, "https://github.com/laudebugs/buildanagent");
    }
    assert.equal(home, 1, "the home page is missing from the build");
  });

  test("escapes every < so the text can never end its script early", () => {
    const text = jsonLdText({ note: "</script><!--" });
    assert.ok(!text.includes("<"));
    assert.deepEqual(JSON.parse(text), { note: "</script><!--" });
    assert.ok(!jsonLdText(homeJsonLd("a < b")).includes("<"));
  });
});
