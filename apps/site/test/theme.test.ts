import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rehypeCodeKinds } from "@buildanagent/manual/markdown/rehype-code-kinds";
import { describe, inject, test } from "vitest";

// The hast types come from the plugin, because the site has no `@types/hast`.
type Root = Parameters<ReturnType<typeof rehypeCodeKinds>>[0];
type Element = Extract<Root["children"][number], { type: "element" }>;

const OUT = inject("siteOut");
const ROUTES = ["", "blog", "packages/gateway", "packages/sdk"];
const htmlOf = (route: string) => readFileSync(join(OUT, route, "index.html"), "utf8");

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
  test("are files only, with the theme script first and blocking in the head", () => {
    for (const route of ROUTES) {
      const html = htmlOf(route);
      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
      assert.ok(scripts.length > 0, route);
      for (const [, attributes, body] of scripts) {
        assert.match(attributes ?? "", /\ssrc="\/_astro\/[^"]+\.js"/, `${route} has an inline script`);
        assert.equal(body, "", `${route}: a script with a src holds no code`);
      }
      const head = /<head>[\s\S]*<\/head>/.exec(html)?.[0] ?? "";
      assert.match(
        head,
        /^[\s\S]*?<script src="\/_astro\/theme\.[^"]+\.js"><\/script>/,
        `${route}: theme script blocks`,
      );
      assert.ok(!/<script[^>]*(async|defer|type="module")[^>]*theme\./.test(head), route);
      assert.ok(head.indexOf("theme.") < head.indexOf("popover-anchor."), route);
      assert.ok(head.indexOf("theme.") < head.indexOf("</head>"), route);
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

  test("the plugin turns a TypeScript fence into the book's kinds and leaves a fence without a language alone", async () => {
    const fence = (className: string[], text: string): Element => ({
      type: "element",
      tagName: "pre",
      properties: {},
      children: [
        { type: "element", tagName: "code", properties: { className }, children: [{ type: "text", value: text }] },
      ],
    });
    const tree: Root = {
      type: "root",
      children: [
        fence(["language-ts"], 'const answer = 42; // done\nexport function greet(name: string) { return "hi"; }\n'),
        fence([], "plain text"),
      ],
    };
    await rehypeCodeKinds()(tree);
    const html = JSON.stringify(tree);
    for (const kind of ["keyword", "number", "comment", "function", "string", "punctuation"]) {
      assert.match(html, new RegExp(`tok-${kind}`), kind);
    }
    const [typed, plain] = tree.children as [Element, Element];
    const code = typed.children[0] as Element;
    assert.ok(
      code.children.some((node) => node.type === "text" && node.value === "\n"),
      "lines stay on their own lines",
    );
    assert.deepEqual((plain.children[0] as Element).children, [{ type: "text", value: "plain text" }]);
  });
});
