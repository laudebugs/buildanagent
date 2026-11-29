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
  // 27 on each of the twelve pages and 10 on each of the twelve panels (five syntax kinds joined on 2026-11-29).
  assert.equal(pairs, 444);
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

// A table's rules above and below it and under its header row mark its edges and its header, so they take a colour
// recorded at 3:1 or more on the page in every theme (WCAG 1.4.11). Its column lines use the divider colour and its
// banded rows the band shade, which the JSON records as decorative only, and body text and links are recorded at 4.5:1
// on the band. No rule runs under each body row on screen; a printed table gets one, because a printer drops the band.
// The patterns tolerate whitespace, so a reformat of the stylesheet does not fail the test.
test("a table has heavy rules above and below and a header rule at 3:1, divider column lines and a banded body", () => {
  const css = readFileSync(new URL("../src/styles/components.css", import.meta.url), "utf8");
  const body = (selector: string, from = css): string => {
    const found = new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`).exec(from)?.[1];
    assert.ok(found, `components.css has a \`${selector.replaceAll("\\", "")}\` rule`);
    return found;
  };
  const table = body("\\.table__scroll table");
  const edge = /border-block:\s*(\d+)px\s+solid\s+var\(--color-([a-z-]+)\)/.exec(table);
  assert.ok(edge, "the table sets a border-block width and a --color- token");
  assert.doesNotMatch(table, /border(-inline|-left|-right)?:/, "the table has no side edges");
  const header = /border-bottom:\s*(\d+)px\s+solid\s+var\(--color-([a-z-]+)\)/.exec(body("\\.table__scroll thead th"));
  assert.ok(header, "the header row sets a border-bottom width and a --color- token");
  assert.ok(Number(edge[1]) > Number(header[1]), "the rules above and below are heavier than the header rule");
  const cells = body("\\.table__scroll th,\\s*\\.table__scroll td");
  assert.doesNotMatch(cells, /border/, "a body row has no rule of its own on screen");
  assert.match(
    body("\\.table__scroll :is\\(th, td\\) \\+ :is\\(th, td\\)"),
    /border-inline-start:\s*1px\s+solid\s+var\(--color-rule\)/,
    "the column lines use the divider colour",
  );
  assert.match(
    body("\\.table__scroll tbody tr:nth-child\\(even\\)"),
    /background-color:\s*var\(--color-table-band\)/,
    "every other body row takes the band shade",
  );
  const print = css.slice(css.indexOf("@media print", css.indexOf(".table__scroll tbody tr:nth-child(even)")));
  assert.match(
    print,
    /^@media print \{\s*\.table__scroll tbody tr \+ tr :is\(th, td\) \{\s*border-top:\s*1px solid var\(--color-rule\);/,
    "a printed table rules each body row, since the band does not print",
  );
  for (const token of [edge[2], header[2]]) {
    const key = (token ?? "").replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    for (const mode of PAGE_SETS) {
      const pair = tokens.color.nonText.contrast.find((found) => found.color === `${mode}.${key}`);
      assert.ok(pair, `nonText records ${mode}.${key}, the table's rule`);
      assert.equal(pair.on, `${mode}.background`);
      assert.ok(contrastRatio(qualified(pair.color), qualified(pair.on)) >= NON_TEXT_MINIMUM);
    }
  }
  for (const mode of PAGE_SETS) {
    // The column lines are a divider: decorative in every theme but High contrast, whose rule reaches 3:1 by design.
    assert.ok(
      [...tokens.color.decorativeOnly.contrast, ...tokens.color.nonText.contrast].some(
        (found) => found.color === `${mode}.rule`,
      ),
    );
    assert.ok(
      tokens.color.decorativeOnly.contrast.some((found) => found.color === `${mode}.tableBand`),
      `${mode}.tableBand is recorded as decorative on the page`,
    );
    for (const text of ["text", "link"]) {
      const pair = tokens.color[mode].contrast.find((found) => found.text === text && found.on === "tableBand");
      assert.ok(pair && pair.ratio >= TEXT_MINIMUM, `${mode}: ${text} on tableBand reaches 4.5:1`);
    }
  }
});

// Inline code sits on a chip (src/styles/base.css), so every text colour that can hold code, body, soft and muted text
// and links, is recorded at 4.5:1 on it, and so is every underline colour at 3:1, since a reader may underline code. The
// chip is decorative on the page. Code on a panel keeps the panel's look, because the chip is a page colour.
test("inline code takes the chip, every text colour reads on it, and every underline keeps 3:1 on it", () => {
  const base = readFileSync(new URL("../src/styles/base.css", import.meta.url), "utf8");
  const chip = /\n:not\(pre\) > code \{([^}]*)\}/.exec(base)?.[1] ?? "";
  assert.match(chip, /background-color:\s*var\(--color-code-chip\);/);
  assert.match(chip, /padding:\s*0\.1em 0\.35em;/);
  assert.match(chip, /border-radius:\s*3px;/);
  assert.match(chip, /-webkit-box-decoration-break:\s*clone;/);
  assert.match(chip, /(?<!-)box-decoration-break:\s*clone;/);
  assert.match(
    base,
    /:is\(\.panel, \.figure__stage, h1, h2, h3, h4, h5, h6\) :not\(pre\) > code \{[^}]*background-color:\s*transparent;/,
  );
  for (const mode of PAGE_SETS) {
    for (const text of ["text", "textSoft", "textMuted", "link"]) {
      const pair = tokens.color[mode].contrast.find((found) => found.text === text && found.on === "codeChip");
      assert.ok(pair && pair.ratio >= TEXT_MINIMUM, `${mode}: ${text} on codeChip reaches 4.5:1`);
    }
    assert.ok(
      tokens.color.decorativeOnly.contrast.some((found) => found.color === `${mode}.codeChip`),
      `${mode}.codeChip is recorded as decorative on the page`,
    );
    for (const color of UNDERLINE_KEYS) {
      const pair = tokens.color.nonText.contrast.find(
        (found) => found.color === `${mode}.underline${upper(color)}` && found.on === `${mode}.codeChip`,
      );
      assert.ok(pair, `nonText records ${mode}.underline${upper(color)} on codeChip`);
      // The band sits between the page and the chip, so a line that clears both clears the band too; checked anyway.
      for (const on of ["codeChip", "tableBand"])
        assert.ok(
          contrastRatio(qualified(`${mode}.underline${upper(color)}`), qualified(`${mode}.${on}`)) >= NON_TEXT_MINIMUM,
          `${mode}: the ${color} underline keeps 3:1 on ${on}`,
        );
    }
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
