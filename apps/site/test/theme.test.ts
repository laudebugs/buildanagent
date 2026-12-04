import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rehypeCodeKinds } from "@buildanagent/manual/markdown/rehype-code-kinds";
import { describe, inject, test } from "vitest";

// The hast types come from the plugin, because the site has no `@types/hast`.
type Root = Parameters<ReturnType<typeof rehypeCodeKinds>>[0];
type Element = Extract<Root["children"][number], { type: "element" }>;

const OUT = inject("siteOut");
const htmlOf = (route: string) => readFileSync(join(OUT, route, "index.html"), "utf8");

/** Every page the build wrote, as the route of its folder (the home page is ""). */
const ROUTES = readdirSync(OUT, { recursive: true, encoding: "utf8" })
  .filter((path) => path === "index.html" || path.endsWith("/index.html"))
  .map((path) => path.slice(0, -"index.html".length).replace(/\/$/, ""));

/** Every stylesheet the build wrote, joined: the pages link them from `_astro/`. */
const css = readdirSync(join(OUT, "_astro"))
  .filter((name) => name.endsWith(".css"))
  .map((name) => readFileSync(join(OUT, "_astro", name), "utf8"))
  .join("\n");

describe("the theme switcher", () => {
  test("is on every page, hidden until the theme script shows it", () => {
    for (const route of ROUTES) {
      const html = htmlOf(route);
      assert.match(html, /<button[^>]*data-theme-picker[^>]*\shidden[\s>]/, `${route} has the picker's button`);
      assert.match(html, /<div[^>]*data-theme-panel[^>]*\shidden[\s>]/, `${route} has the theme list`);
      assert.match(html, /<header class="site-header"[\s\S]*data-theme-picker[\s\S]*<\/header>/, route);
    }
  });

  test("lists every palette of the manual, each as light and dark", () => {
    const html = htmlOf("");
    for (const palette of ["clay", "plum", "amethyst", "ocean", "forest", "contrast"]) {
      assert.match(
        html,
        new RegExp(
          `data-theme-group="palette"[^>]*value="${palette}"|value="${palette}"[^>]*data-theme-group="palette"`,
        ),
        palette,
      );
    }
    for (const theme of ["plum-light", "plum-dark", "contrast-dark"]) {
      assert.match(css, new RegExp(`\\[data-theme=["]?${theme}["]?\\]`), `the stylesheet has the ${theme} theme`);
    }
  });

  test("loads the manual's picker styles and its theme tokens after the site's own", () => {
    assert.match(css, /\.theme-panel\b/);
    assert.match(css, /\.theme-picker\b/);
    assert.ok(
      css.indexOf("[data-theme=plum-dark]") > css.indexOf("[data-theme=dark]"),
      "palettes come after the tokens",
    );
  });
});

describe("the scripts a page loads", () => {
  const headOf = (route: string) => /<head>[\s\S]*<\/head>/.exec(htmlOf(route))?.[0] ?? "";

  test("are files only: no page inlines a script", () => {
    for (const route of ROUTES) {
      const scripts = [...htmlOf(route).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
      assert.ok(scripts.length > 0, `${route} loads scripts`);
      for (const [, attributes, body] of scripts) {
        assert.match(attributes ?? "", /\ssrc="\/_astro\/[^"]+\.js"/, `${route} has a script with no src`);
        assert.equal(body, "", `${route} has a script with a src and code`);
      }
    }
  });

  test("put the theme script first in the head, blocking", () => {
    for (const route of ROUTES) {
      const [first] = headOf(route).match(/<script\b[^>]*>/) ?? [];
      assert.match(
        first ?? "",
        /^<script src="\/_astro\/theme\.[^"]+\.js">$/,
        `${route}: the first script is the theme's`,
      );
    }
  });

  test("load the popover script after the theme script", () => {
    for (const route of ROUTES) {
      const head = headOf(route);
      assert.ok(head.indexOf('src="/_astro/theme.') < head.indexOf('src="/_astro/popover-anchor.'), route);
    }
  });

  test("keeps the manual's storage keys, so a theme behaves the same on both sites", () => {
    const file = readdirSync(join(OUT, "_astro")).find((name) => /^theme\..*\.js$/.test(name));
    assert.ok(file, "the theme script is built");
    const script = readFileSync(join(OUT, "_astro", file), "utf8");
    assert.match(script, /"manual-theme"/);
    assert.match(script, /"manual-palette"/);
  });
});

describe("highlighted code", () => {
  test("takes the manual's token classes and no colour from Shiki", () => {
    for (const route of ["packages/gateway", "packages/sdk"]) {
      const html = htmlOf(route);
      assert.match(html, /<pre><code class="language-[a-z]+">[\s\S]*?<span class="tok-[a-z]+">/, route);
      assert.doesNotMatch(html, /astro-code|style="[^"]*color:/, `${route} keeps no Shiki colours`);
    }
  });

  test("styles every token kind from the panel tokens", () => {
    for (const kind of [
      "keyword",
      "string",
      "comment",
      "function",
      "type",
      "number",
      "constant",
      "property",
      "punctuation",
    ]) {
      assert.match(css, new RegExp(`\\.tok-${kind}\\{color:var\\(--panel-[a-z]+\\)`), kind);
    }
  });

  const fence = (className: string[], text: string): Element => ({
    type: "element",
    tagName: "pre",
    properties: {},
    children: [
      { type: "element", tagName: "code", properties: { className }, children: [{ type: "text", value: text }] },
    ],
  });
  const highlight = async (...fences: Element[]): Promise<Root> => {
    const tree: Root = { type: "root", children: fences };
    await rehypeCodeKinds()(tree);
    return tree;
  };

  test("the plugin turns a TypeScript fence into the book's kinds, one line to a line", async () => {
    const tree = await highlight(
      fence(["language-ts"], 'const answer = 42; // done\nexport function greet(name: string) { return "hi"; }\n'),
    );
    const html = JSON.stringify(tree);
    for (const kind of ["keyword", "number", "comment", "function", "string", "punctuation"]) {
      assert.match(html, new RegExp(`tok-${kind}`), kind);
    }
    const code = (tree.children[0] as Element).children[0] as Element;
    assert.ok(
      code.children.some((node) => node.type === "text" && node.value === "\n"),
      "lines stay on their own lines",
    );
  });

  test("the plugin leaves a fence without a language alone", async () => {
    const tree = await highlight(fence([], "plain text"));
    const code = (tree.children[0] as Element).children[0] as Element;
    assert.deepEqual(code.children, [{ type: "text", value: "plain text" }]);
  });
});
