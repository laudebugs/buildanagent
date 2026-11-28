import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { contrastRatio, NON_TEXT_MINIMUM, roundRatio, TEXT_MINIMUM } from "../src/design/contrast.js";
import {
  COLOR_SETS,
  type ColorSet,
  colorProperty,
  PAGE_SETS,
  readTokens,
  THEMES_CSS_URL,
  TOKENS_CSS_URL,
} from "../src/design/tokens.js";

// The ratios are recomputed from the colours the generated CSS actually ships, not only from the JSON file, so a
// stale or hand-edited tokens.css cannot hide a failing pair.
const tokens = readTokens();
const css = readFileSync(TOKENS_CSS_URL, "utf8");
const themesCss = readFileSync(THEMES_CSS_URL, "utf8");

function block(selector: string, from: string = css): Map<string, string> {
  const start = from.indexOf(`${selector} {`);
  assert.ok(start >= 0, `the generated CSS has a ${selector} block`);
  const body = from.slice(start, from.indexOf("}", start));
  return new Map([...body.matchAll(/(--[a-z-]+): (#[0-9a-f]{6});/g)].map((match) => [match[1] ?? "", match[2] ?? ""]));
}

const shipped = {
  light: block(':root,\n[data-theme="light"]'),
  darkPreferred: block('  :root:not([data-theme="light"])'),
  dark: block('[data-theme="dark"]'),
};

// Each picked theme's page and panel values sit in one block of themes.css.
const themeBlocks = new Map(
  tokens.color.themes.list
    .filter((theme) => theme.id !== "light" && theme.id !== "dark")
    .map((theme) => [theme.id, block(`:root[data-theme="${theme.id}"],\n[data-theme="${theme.id}"]`, themesCss)]),
);

function shippedBlock(set: ColorSet): Map<string, string> {
  const theme = tokens.color.themes.list.find((found) => found.page === set || found.panel === set);
  assert.ok(theme, `${set} belongs to a theme`);
  if (theme.id === "light") return shipped.light;
  if (theme.id === "dark") return shipped.dark;
  const found = themeBlocks.get(theme.id);
  assert.ok(found, `themes.css has a block for ${theme.id}`);
  return found;
}

function shippedColor(set: ColorSet, key: string): string {
  const mode = shippedBlock(set);
  const value = mode.get(colorProperty(set, key));
  assert.ok(value, `tokens.css sets ${colorProperty(set, key)} for ${set}`);
  assert.equal(value, tokens.color[set].values[key]?.toLowerCase(), `${set}.${key} in tokens.css matches the JSON`);
  return value;
}

function qualified(name: string): string {
  const [set, key] = name.split(".") as [ColorSet, string];
  assert.ok(COLOR_SETS.includes(set), `${name} names a colour set`);
  return shippedColor(set, key);
}

test("the dark values under prefers-color-scheme and under [data-theme=dark] are the same", () => {
  assert.deepEqual(shipped.darkPreferred, shipped.dark);
});

test("every theme's page and panel value ships, and no theme leaves a page or panel token unset", () => {
  for (const set of COLOR_SETS) {
    for (const key of Object.keys(tokens.color[set].values)) shippedColor(set, key);
    assert.equal(
      [...shippedBlock(set).keys()].filter((property) =>
        property.startsWith(set.startsWith("panel") ? "--panel-" : "--color-"),
      ).length,
      Object.keys(tokens.color[set].values).length,
      `${set} ships exactly its own values`,
    );
  }
});

test("every text pair on every page and panel meets WCAG AA and matches its recorded ratio", () => {
  let pairs = 0;
  for (const set of COLOR_SETS) {
    for (const pair of tokens.color[set].contrast) {
      const ratio = contrastRatio(shippedColor(set, pair.text), shippedColor(set, pair.on));
      const name = `${set}: ${pair.text} on ${pair.on}`;
      assert.ok(ratio >= TEXT_MINIMUM, `${name} is ${ratio.toFixed(2)}:1, below ${TEXT_MINIMUM}:1`);
      assert.equal(
        roundRatio(ratio),
        pair.ratio,
        `${name} is ${roundRatio(ratio)}:1, but the JSON records ${pair.ratio}`,
      );
      pairs += 1;
    }
  }
  // 21 on each of the ten pages and 5 on each of the ten panels.
  assert.equal(pairs, 260);
});

// The keys the decorative list names (rule, grid, border) and the backgrounds are the only colours that carry no text.
const decorative = new Set([
  "background",
  ...tokens.color.decorativeOnly.contrast.map((pair) => pair.color.split(".")[1]),
  // A note marker's outline is a non-text colour: nonText measures it at 3:1 on the page, and no text uses it.
  ...Object.keys(tokens.color.light.values).filter((key) => key.startsWith("highlightEdge")),
  // An underline's line is a non-text colour too: nonText measures it at 3:1 on the page and on its hover shade.
  ...Object.keys(tokens.color.light.values).filter((key) => /^underline[A-Z]/.test(key) && key !== "underlineHover"),
]);

test("every text colour on a page or panel has a recorded pair against its background", () => {
  for (const set of COLOR_SETS) {
    const measured = new Set(tokens.color[set].contrast.map((pair) => pair.text));
    const text = Object.keys(tokens.color[set].values).filter((key) => !decorative.has(key));
    assert.deepEqual(
      text.filter((key) => !measured.has(key)),
      [],
      `${set} has text colours with no contrast pair`,
    );
  }
});

test("every theme records its focus ring on its page and its panel, and its muted text on its page", () => {
  for (const theme of tokens.color.themes.list) {
    for (const [color, on] of [
      ["accent", `${theme.page}.background`],
      ["accent", `${theme.panel}.background`],
      ["textMuted", `${theme.page}.background`],
    ]) {
      const pair = tokens.color.nonText.contrast.find(
        (found) => found.color === `${theme.page}.${color}` && found.on === on,
      );
      assert.ok(pair, `nonText records ${theme.page}.${color} on ${on}`);
    }
  }
});

test("focus rings, the box's left rule and every underline reach 3:1 in every theme, as recorded", () => {
  for (const pair of tokens.color.nonText.contrast) {
    const ratio = contrastRatio(qualified(pair.color), qualified(pair.on));
    const name = `${pair.color} on ${pair.on}`;
    assert.ok(ratio >= NON_TEXT_MINIMUM, `${name} is ${ratio.toFixed(2)}:1, below ${NON_TEXT_MINIMUM}:1`);
    assert.equal(
      roundRatio(ratio),
      pair.ratio,
      `${name} is ${roundRatio(ratio)}:1, but the JSON records ${pair.ratio}`,
    );
  }
});

test("the decorative colours match their recorded ratios and stay below 3:1", () => {
  assert.ok(tokens.color.decorativeOnly.contrast.length > 0);
  for (const pair of tokens.color.decorativeOnly.contrast) {
    const ratio = contrastRatio(qualified(pair.color), qualified(pair.on));
    const name = `${pair.color} on ${pair.on}`;
    assert.equal(
      roundRatio(ratio),
      pair.ratio,
      `${name} is ${roundRatio(ratio)}:1, but the JSON records ${pair.ratio}`,
    );
    assert.ok(ratio < NON_TEXT_MINIMUM, `${name} reaches 3:1, so it need not be decorative only`);
  }
});

test("the contrast formula gives WCAG's reference values", () => {
  assert.equal(contrastRatio("#000000", "#FFFFFF"), 21);
  assert.equal(contrastRatio("#777777", "#777777"), 1);
  assert.equal(roundRatio(contrastRatio("#767676", "#ffffff")), 4.54);
});

// A box's only boundary must not be a decorative colour: its left rule takes a token whose pairs in nonText reach 3:1
// on the page in both modes (WCAG 1.4.11).
test("a box's left rule uses a colour recorded at 3:1 or more on the page in both modes", () => {
  const components = readFileSync(new URL("../src/styles/components.css", import.meta.url), "utf8");
  const rule = /\n\.box \{([^}]*)\}/.exec(components)?.[1] ?? "";
  const token = /border-left:[^;]*var\(--color-([a-z-]+)\)/.exec(rule)?.[1];
  assert.ok(token, "the .box rule sets a border-left colour from a --color- token");
  const key = token.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
  for (const mode of PAGE_SETS) {
    const pair = tokens.color.nonText.contrast.find((found) => found.color === `${mode}.${key}`);
    assert.ok(pair, `nonText records ${mode}.${key}, the box's left rule`);
    assert.equal(pair.on, `${mode}.background`);
    assert.ok(contrastRatio(qualified(pair.color), qualified(pair.on)) >= NON_TEXT_MINIMUM);
  }
});

// A table's header rule separates the header from the body, so it takes a colour recorded at 3:1 or more on the page in
// both modes (WCAG 1.4.11), while the row lines use the divider colour, which the JSON records as decorative only. The
// patterns tolerate whitespace, so a reformat of the stylesheet does not fail the test.
test("a table's header rule uses a colour recorded at 3:1 or more, and its row lines the decorative divider", () => {
  const components = readFileSync(new URL("../src/styles/components.css", import.meta.url), "utf8");
  const header = /\.table__scroll\s+thead\s+th\s*\{([^}]*)\}/.exec(components)?.[1];
  assert.ok(header, "components.css has a `.table__scroll thead th` rule");
  const headerBorder = /border-bottom:\s*(\d+)px\s+solid\s+var\(--color-([a-z-]+)\)/.exec(header);
  assert.ok(headerBorder, "the header rule sets a border-bottom width and a --color- token");
  const rows = /\.table__scroll\s+th,\s*\.table__scroll\s+td\s*\{([^}]*)\}/.exec(components)?.[1];
  assert.ok(rows, "components.css has a `.table__scroll th, .table__scroll td` rule");
  const rowBorder = /border-bottom:\s*(\d+)px\s+solid\s+var\(--color-rule\)/.exec(rows);
  assert.ok(rowBorder, "the row lines use the divider colour, --color-rule");
  assert.ok(Number(headerBorder[1]) > Number(rowBorder[1]), "the header rule is heavier than a row line");
  const key = (headerBorder[2] ?? "").replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
  for (const mode of PAGE_SETS) {
    const pair = tokens.color.nonText.contrast.find((found) => found.color === `${mode}.${key}`);
    assert.ok(pair, `nonText records ${mode}.${key}, the header rule`);
    assert.equal(pair.on, `${mode}.background`);
    assert.ok(contrastRatio(qualified(pair.color), qualified(pair.on)) >= NON_TEXT_MINIMUM);
    // The row lines are a divider: decorative in every theme but High contrast, whose rule reaches 3:1 by design.
    assert.ok(
      [...tokens.color.decorativeOnly.contrast, ...tokens.color.nonText.contrast].some(
        (found) => found.color === `${mode}.rule`,
      ),
    );
  }
});

// A reader's highlight (public/scripts/notes.js) is drawn over the page in one of seven colours, so its text takes the
// text colour, recorded at 4.5:1 on every colour, and its underline and marker take the accent, recorded at 3:1 or more
// on every colour in every theme. A colour's own background is decorative, below 3:1 on the page, so the underline and
// the marker are what mark a highlight. An underline is a line in one of eight colours, recorded at 3:1 or more on the
// page and on the neutral shade a hovered underline takes.
const HIGHLIGHT_KEYS = [
  ["amber", "highlight", ""],
  ["green", "highlightGreen", "Green"],
  ["blue", "highlightBlue", "Blue"],
  ["pink", "highlightPink", "Pink"],
  ["coral", "highlightCoral", "Coral"],
  ["violet", "highlightViolet", "Violet"],
  ["teal", "highlightTeal", "Teal"],
] as const;
const UNDERLINE_KEYS = ["amber", "green", "blue", "pink", "coral", "violet", "teal", "stone"] as const;
const STYLES = ["solid", "wavy", "dotted", "double"] as const;
const components = readFileSync(new URL("../src/styles/components.css", import.meta.url), "utf8");
const upper = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

test("every highlight colour has its two names, its token, and its pairs recorded in every theme", () => {
  for (const [color, key] of HIGHLIGHT_KEYS) {
    const property = colorProperty("light", key);
    const rule = new RegExp(
      `::highlight\\(manual-hl-${color}\\),\\s*::highlight\\(manual-note-${color}\\)\\s*\\{([^}]*)\\}`,
    ).exec(components)?.[1];
    assert.ok(rule, `components.css gives manual-hl-${color} and manual-note-${color} one rule`);
    assert.match(rule, new RegExp(`background-color:\\s*var\\(${property}\\);`));
    for (const mode of PAGE_SETS) {
      const text = tokens.color[mode].contrast.find((pair) => pair.text === "text" && pair.on === key);
      assert.ok(text && text.ratio >= TEXT_MINIMUM, `${mode}: text on ${key} reaches 4.5:1`);
      const line = tokens.color.nonText.contrast.find(
        (pair) => pair.color === `${mode}.accent` && pair.on === `${mode}.${key}`,
      );
      assert.ok(line, `nonText records ${mode}.accent on ${mode}.${key}`);
      assert.ok(
        contrastRatio(qualified(line.color), qualified(line.on)) >= NON_TEXT_MINIMUM,
        `${mode}.${key} keeps the accent at 3:1`,
      );
      const page = tokens.color.decorativeOnly.contrast.find((pair) => pair.color === `${mode}.${key}`);
      assert.ok(page, `${mode}.${key} is recorded as decorative on the page`);
      assert.ok(
        contrastRatio(qualified(page.color), qualified(page.on)) < NON_TEXT_MINIMUM,
        `${mode}.${key} stays below 3:1 on the page`,
      );
    }
  }
  assert.equal(tokens.color.light.values.highlightStone, undefined, "stone is an underline colour only");
});

test("a highlight draws text in the text colour and an accent underline, and a note's is dashed", () => {
  const names = [
    ...HIGHLIGHT_KEYS.map(([color]) => `manual-hl-${color}`),
    ...HIGHLIGHT_KEYS.map(([color]) => `manual-note-${color}`),
  ];
  const selector = names.map((name) => `::highlight\\(${name}\\)`).join(",\\s*");
  const rule = new RegExp(`${selector}\\s*\\{([^}]*)\\}`).exec(components)?.[1];
  assert.ok(rule, "components.css styles all fourteen highlight names together");
  assert.match(rule, /(?<![-\w])color:\s*var\(--color-text\);/);
  assert.match(rule, /text-decoration-line:\s*underline;/);
  assert.match(rule, /text-decoration-color:\s*var\(--color-accent\);/);
  const notedSelector = HIGHLIGHT_KEYS.map(([color]) => `::highlight\\(manual-note-${color}\\)`).join(",\\s*");
  const bodies = [...components.matchAll(new RegExp(`${notedSelector}\\s*\\{([^}]*)\\}`, "g"))].map(
    (match) => match[1] ?? "",
  );
  assert.ok(
    bodies.some((body) => /text-decoration-style:\s*dashed;/.test(body)),
    "the seven noted names are dashed",
  );
  // A note's marker and dot take the mark's own colour: the edge shade as the outline, which nonText records at 3:1 on
  // the page, and the pale highlight colour as the dot's fill, under the text colour.
  assert.match(components, /\.notes-marker\s*\{[^}]*border:\s*1\.5px solid var\(--notes-edge\);/s);
  assert.match(
    components,
    /\.notes-dot\s*\{[^}]*border:\s*1\.5px solid var\(--notes-edge\);[^}]*color:\s*var\(--color-text\);/s,
  );
  assert.match(components, /\.notes-marker,\s*\.notes-dot\s*\{[^}]*--notes-edge:\s*var\(--mark-edge\);/s);
  const palette = (color: string): string =>
    new RegExp(
      `:is\\(\\[data-notes-ui\\]\\[data-color\\], \\[data-notes-ui\\] \\[data-color\\]\\)\\[data-color="${color}"\\]\\s*\\{([^}]*)\\}`,
    ).exec(components)?.[1] ?? "";
  for (const [color, key, suffix] of HIGHLIGHT_KEYS) {
    if (color === "amber") continue;
    const kebab = colorProperty("light", key);
    assert.match(palette(color), new RegExp(`--mark-fill:\\s*var\\(${kebab}\\);`), `${color}'s fill`);
    assert.match(
      palette(color),
      new RegExp(`--mark-edge:\\s*var\\(${colorProperty("light", `highlightEdge${suffix}`)}\\);`),
      `${color}'s edge`,
    );
    assert.match(
      components,
      new RegExp(
        `::highlight\\(manual-hover-${color}\\)\\s*\\{[^}]*background-color:\\s*var\\(${colorProperty("light", `highlightHover${suffix}`)}\\);`,
        "s",
      ),
    );
  }
  // An underline's edge is its own line colour, which nonText records at 3:1 on the page.
  assert.match(
    components,
    /\[data-kind="underline"\]\s*\{[^}]*--mark-fill:\s*var\(--color-background\);[^}]*--mark-edge:\s*var\(--mark-line\);/s,
  );
  // While hovered, a passage's text stays the text colour, which the recorded pairs on every hover shade cover.
  assert.match(components, /::highlight\(manual-hover-teal\)\s*\{[^}]*color:\s*var\(--color-text\);/s);
  for (const mode of PAGE_SETS) {
    for (const [, , suffix] of HIGHLIGHT_KEYS) {
      const edge = tokens.color.nonText.contrast.find((pair) => pair.color === `${mode}.highlightEdge${suffix}`);
      assert.ok(edge && edge.ratio >= NON_TEXT_MINIMUM, `${mode}: highlightEdge${suffix} is recorded at 3:1 or more`);
      const hover = tokens.color[mode].contrast.find((pair) => pair.on === `highlightHover${suffix}`);
      assert.ok(hover && hover.ratio >= TEXT_MINIMUM, `${mode}: text is recorded at 4.5:1 on highlightHover${suffix}`);
    }
  }
});

test("an underline draws each of its eight colours in each of its four styles, every line at 3:1 in every theme", () => {
  for (const color of UNDERLINE_KEYS) {
    const names = STYLES.map((style) => `::highlight\\(manual-ul-${style}-${color}\\)`).join(",\\s*");
    const rule = new RegExp(`${names}\\s*\\{([^}]*)\\}`).exec(components)?.[1];
    assert.ok(rule, `components.css colours the four ${color} underlines together`);
    assert.match(rule, new RegExp(`text-decoration-color:\\s*var\\(--color-underline-${color}\\);`));
    for (const mode of PAGE_SETS) {
      for (const on of ["background", "underlineHover"]) {
        const pair = tokens.color.nonText.contrast.find(
          (found) => found.color === `${mode}.underline${upper(color)}` && found.on === `${mode}.${on}`,
        );
        assert.ok(pair, `nonText records ${mode}.underline${upper(color)} on ${on}`);
        assert.ok(contrastRatio(qualified(pair.color), qualified(pair.on)) >= NON_TEXT_MINIMUM);
      }
    }
  }
  for (const style of STYLES.filter((found) => found !== "solid")) {
    const names = UNDERLINE_KEYS.map((color) => `::highlight\\(manual-ul-${style}-${color}\\)`).join(",\\s*");
    const bodies = [...components.matchAll(new RegExp(`${names}\\s*\\{([^}]*)\\}`, "g"))].map(
      (match) => match[1] ?? "",
    );
    assert.ok(
      bodies.some((body) => new RegExp(`text-decoration-style:\\s*${style};`).test(body)),
      `components.css gives the eight ${style} underlines one rule with their style`,
    );
  }
  // The fallback and the hover shade are the neutral shade, which text keeps 4.5:1 on in every theme.
  assert.match(
    components,
    /::highlight\(manual-ul-fallback\)\s*\{[^}]*background-color:\s*var\(--color-underline-hover\);/s,
  );
  assert.match(
    components,
    /::highlight\(manual-hover-ul\)\s*\{[^}]*background-color:\s*var\(--color-underline-hover\);/s,
  );
  for (const mode of PAGE_SETS) {
    const pair = tokens.color[mode].contrast.find((found) => found.text === "text" && found.on === "underlineHover");
    assert.ok(pair && pair.ratio >= TEXT_MINIMUM, `${mode}: text on underlineHover reaches 4.5:1`);
  }
});

test("themes.css loads right after tokens.css, so a picked theme wins over the dark system rule", () => {
  const layout = readFileSync(new URL("../src/layouts/BaseLayout.astro", import.meta.url), "utf8");
  const imports = [...layout.matchAll(/^import "\.\.\/styles\/([a-z-]+)\.css";$/gm)].map((match) => match[1]);
  assert.deepEqual(imports.slice(0, 2), ["tokens", "themes"]);
  for (const theme of tokens.color.themes.list.filter((found) => found.palette !== "clay")) {
    const head = `:root[data-theme="${theme.id}"],\n[data-theme="${theme.id}"] {\n  color-scheme: ${theme.scheme};`;
    assert.ok(themesCss.includes(head), `themes.css opens ${theme.id} with its ${theme.scheme} scheme`);
  }
});
