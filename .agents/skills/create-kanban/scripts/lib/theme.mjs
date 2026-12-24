// Turns the `theme` section of docs/todos/board.config.json into the CSS variables of the board page: colours for one or two
// modes (light, dark), fonts, type scale, corner radius, density and component tokens. It also checks contrast and corrects a
// pair that fails (the config file is never changed). Returns { css, link, notes, fixes, modes }:
//   css    the text of the page's first <style> block (tokens, @font-face, mode rules, print rules)
//   link   an optional <link> element for theme.fontStylesheet ("" by default; a network font is opt-in)
//   notes  facts for the console (colours filled in by a derived value)
//   fixes  contrast corrections and rejected values; the board shows them in its warnings banner
//   modes  { light: bool, dark: bool, switch: { kind, name, light, dark }, selDark: the dark-mode CSS selector, tabStyle: "pill" | "underline" }
import { existsSync } from "node:fs";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { DEFAULT_THEME } from "./todos.mjs";

const BASE_KEYS = ["primary", "onPrimary", "accent", "success", "error", "surface", "card", "text"];
const SAFE_COLOUR = /^[#a-zA-Z0-9(),.%\s/+-]+$/;
const SAFE_CSS = /^[#a-zA-Z0-9(),.%\s/+*-]+$/; // lengths, numbers, calc(), var(--x); no quotes, braces, semicolons or backslashes
const SAFE_FONT = /^[\w\s,"'.-]+$/;
const kebab = (k) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// ---- colour arithmetic (sRGB, as color-mix(in srgb) does it) -------------------------------------------------------------
const NAMED = { white: [255, 255, 255], black: [0, 0, 0] };
export function parseColour(v) {
  v = String(v).trim().toLowerCase();
  if (NAMED[v]) return [...NAMED[v]];
  let m = v.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (m) return [m[1], m[2], m[3]].map((x) => Math.min(255, Math.round(Number(x))));
  m = v.match(/^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/);
  if (m) {
    const h = (Number(m[1]) % 360) / 360, s = Number(m[2]) / 100, l = Number(m[3]) / 100;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((x) => Math.round(x * 255));
  }
  return null;
}
const hex = (rgb) => "#" + rgb.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");
const lum = (rgb) => { const [r, g, b] = rgb.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const mix = (a, pct, b) => a.map((x, i) => x * (pct / 100) + b[i] * (1 - pct / 100)); // pct percent of a, the rest of b
const BLACK = [0, 0, 0], WHITE = [255, 255, 255];
const LIGHT_BACKGROUND_LUMINANCE = 0.4; // above this average luminance the backgrounds count as light

// Moves `fg` toward black or white (whichever is further from every background) until it reaches `min` against all of them.
function pull(fg, bgs, min) {
  if (bgs.every((b) => contrast(fg, b) >= min)) return fg;
  const backgroundsAreLight = bgs.reduce((s, b) => s + lum(b), 0) / bgs.length > LIGHT_BACKGROUND_LUMINANCE;
  const target = backgroundsAreLight ? BLACK : WHITE;
  for (let p = 95; p >= 0; p -= 5) {
    const c = mix(fg, p, target);
    if (bgs.every((b) => contrast(c, b) >= min)) return c;
  }
  return target;
}

// ---- one colour scheme ------------------------------------------------------------------------------------------------------
// `given` is what the config holds for this mode, `other` the other mode's values (used to derive a missing colour), `name` is
// "light" or "dark". Returns { tokens: { name: css value }, fixes, notes }.
function scheme(name, given, other, fixes, notes) {
  const defaults = DEFAULT_THEME[name];
  const own = {};
  for (const [k, v] of Object.entries(given || {})) {
    if (typeof v === "string" && /^[A-Za-z]+$/.test(k) && SAFE_COLOUR.test(v)) own[k] = v.trim();
    else fixes.push(`board.config.json: theme.${name}.${k} is not a plain colour value, so it is ignored.`);
  }
  const base = {};
  for (const k of BASE_KEYS) {
    if (own[k]) { base[k] = own[k]; continue; }
    base[k] = defaults[k];
    const o = other && other[k] && parseColour(other[k]);
    if (given && o && ["primary", "accent", "success", "error"].includes(k)) { base[k] = other[k]; notes.push(`theme.${name}.${k} is missing, so it is derived from the other mode (${other[k]}) and adjusted for contrast`); }
    else if (given && Object.keys(own).length) notes.push(`theme.${name}.${k} is missing, so the neutral default ${defaults[k]} is used`);
  }
  const t = {};
  const rgb = Object.fromEntries(BASE_KEYS.map((k) => [k, parseColour(base[k])]));
  const checkable = BASE_KEYS.every((k) => rgb[k]);
  if (!checkable) {
    const bad = BASE_KEYS.filter((k) => !rgb[k]).join(", ");
    fixes.push(`theme.${name}: the contrast of ${bad} cannot be checked because the value is not #hex, rgb() or hsl(), so it is used as given.`);
  } else {
    const say = (what, from, to, c, min) => fixes.push(`theme.${name}: ${what} (${hex(from)}) had a contrast of ${c.toFixed(1)}:1, below ${min}:1, so the board uses ${hex(to)}.`);
    const fix = (key, bgs, min, what) => {
      const from = rgb[key], to = pull(from, bgs, min);
      if (to !== from) { say(what, from, to, Math.min(...bgs.map((b) => contrast(from, b))), min); rgb[key] = to; base[key] = hex(to); }
    };
    const containers = () => [mix(rgb.primary, 16, rgb.surface), mix(rgb.accent, 18, rgb.surface), mix(rgb.success, 18, rgb.surface), mix(rgb.error, 18, rgb.surface), mix(rgb.text, 9, rgb.surface), mix(rgb.text, 14, rgb.surface)];
    for (let pass = 0; pass < 2; pass++) {
      fix("text", [rgb.surface, rgb.card, ...containers()], 4.5, "text on its backgrounds");
      fix("primary", [rgb.surface, rgb.card], 4.5, "primary (links) on the surface and cards");
      fix("error", [rgb.surface, rgb.card], 4.5, "error (used as text in the legend)");
      const op = rgb.onPrimary;
      if (contrast(op, rgb.primary) < 4.5) {
        const to = contrast(WHITE, rgb.primary) >= contrast(BLACK, rgb.primary) ? WHITE : BLACK;
        say("text on a primary button", op, to, contrast(op, rgb.primary), 4.5); rgb.onPrimary = to; base.onPrimary = hex(to);
      }
    }
    // UI parts need 3:1: the status marks on their fills, the borders of inputs, and the focus ring (the primary colour).
    fix("primary", [rgb.surface, rgb.card, mix(rgb.primary, 16, rgb.surface)], 3, "primary as a focus ring and mark");
    fix("success", [rgb.card, mix(rgb.success, 18, rgb.surface)], 3, "success as a mark");
    fix("accent", [rgb.card, mix(rgb.accent, 18, rgb.surface)], 3, "accent as a mark and border");
    const muted = mix(rgb.text, 72, rgb.surface);
    if (contrast(muted, rgb.surface) < 4.5 || contrast(muted, rgb.card) < 4.5) {
      const to = pull(muted, [rgb.surface, rgb.card], 4.5);
      t.onSurfaceVariant = hex(to);
      fixes.push(`theme.${name}: muted text had a contrast below 4.5:1, so the board uses ${hex(to)} for it.`);
    }
    const line = mix(rgb.text, 50, rgb.surface);
    if (contrast(line, rgb.surface) < 3 || contrast(line, rgb.card) < 3) {
      const to = pull(line, [rgb.surface, rgb.card], 3);
      t.outline = hex(to);
      fixes.push(`theme.${name}: borders of inputs had a contrast below 3:1, so the board uses ${hex(to)}.`);
    }
  }
  const m = (a, pct) => `color-mix(in srgb, ${a} ${pct}%, var(--surface))`;
  Object.assign(t, {
    primary: base.primary, onPrimary: base.onPrimary, primaryContainer: m("var(--primary)", 16), onPrimaryContainer: "var(--on-surface)",
    secondary: base.accent, secondaryContainer: m("var(--secondary)", 18), onSecondaryContainer: "var(--on-surface)",
    success: base.success, successContainer: m("var(--success)", 18), onSuccessContainer: "var(--on-surface)",
    error: base.error, errorContainer: m("var(--error)", 18), onErrorContainer: "var(--on-surface)",
    surface: base.surface, surfaceLowest: base.card, surfaceLow: m("var(--on-surface)", 4), surfaceHigh: m("var(--on-surface)", 9), surfaceHighest: m("var(--on-surface)", 14),
    onSurface: base.text,
    onSurfaceVariant: t.onSurfaceVariant || m("var(--on-surface)", 72),
    outline: t.outline || m("var(--on-surface)", 50), outlineVariant: m("var(--on-surface)", 22),
  });
  for (const [k, v] of Object.entries(own)) if (!BASE_KEYS.includes(k)) t[k] = v; // an explicit token wins over a derived one
  return Object.entries(t).map(([k, v]) => `--${kebab(k)}:${v}`).join(";");
}

// ---- the rest of the theme ---------------------------------------------------------------------------------------------------
const px = (v) => { const m = String(v).trim().match(/^([\d.]+)(px|rem)$/); return m ? Number(m[1]) * (m[2] === "rem" ? 16 : 1) : null; };

export function buildTheme(theme, { root, outDir }) {
  const fixes = [], notes = [];
  const css = (v, def, label) => {
    if (v === undefined || v === null || v === "") return def;
    if (typeof v === "number") return String(v);
    if (typeof v === "string" && SAFE_CSS.test(v)) return v.trim();
    fixes.push(`board.config.json: ${label} is not a plain CSS value, so the default ${def} is used.`);
    return def;
  };
  const hasLight = theme.light !== null && theme.light !== undefined, hasDark = theme.dark !== null && theme.dark !== undefined;
  const modes = { light: hasLight, dark: hasDark };
  const sw = isObject(theme.modeSwitch) ? theme.modeSwitch : {};
  const kind = sw.kind === "class" ? "class" : "attribute";
  const name = /^[A-Za-z][\w-]*$/.test(sw.name || "") ? sw.name : kind === "class" ? "dark" : "data-board-mode";
  const lightVal = /^[A-Za-z][\w-]*$/.test(sw.light || "") ? sw.light : "light";
  const darkVal = /^[A-Za-z][\w-]*$/.test(sw.dark || "") ? sw.dark : "dark";
  const modeSwitch = { kind, name, dark: darkVal, light: lightVal };
  const selDark = kind === "class" ? `:root.${darkVal}` : `:root[${name}="${darkVal}"]`;
  const selNotLight = kind === "class" ? `:root:not(.${lightVal})` : `:root:not([${name}="${lightVal}"])`;
  const selLight = kind === "class" ? `:root.${lightVal}` : `:root[${name}="${lightVal}"]`;

  const lightCss = hasLight ? scheme("light", theme.light, hasDark ? theme.dark : null, fixes, notes) : "";
  const darkCss = hasDark ? scheme("dark", theme.dark, hasLight ? theme.light : null, fixes, notes) : "";

  // fonts
  const f = isObject(theme.fonts) ? theme.fonts : {};
  const fontStack = (v, def, label) => {
    if (typeof v === "string" && v.trim() && SAFE_FONT.test(v)) return v.trim();
    if (v) fixes.push(`board.config.json: ${label} holds characters that are not allowed in a font stack, so the default is used.`);
    return def;
  };
  const body = fontStack(f.body ?? theme.fontFamily, DEFAULT_THEME.fontFamily, "theme.fonts.body");
  const heading = fontStack(f.heading, "var(--font)", "theme.fonts.heading");
  const mono = fontStack(f.mono ?? theme.monoFontFamily, DEFAULT_THEME.monoFontFamily, "theme.fonts.mono");
  const display = ["swap", "block", "fallback", "optional", "auto"].includes(f.display) ? f.display : "swap";
  const faces = [];
  const FORMAT = { ".woff2": "woff2", ".woff": "woff", ".ttf": "truetype", ".otf": "opentype" };
  for (const [i, file] of (Array.isArray(f.files) ? f.files : []).entries()) {
    const label = `theme.fonts.files[${i}]`;
    if (!isObject(file) || typeof file.family !== "string" || !/^[\w\s-]+$/.test(file.family) || typeof file.path !== "string") { fixes.push(`board.config.json: ${label} needs a family and a path, so it is skipped.`); continue; }
    const abs = resolve(root, file.path), rel = relative(root, abs);
    if (rel.startsWith("..") || isAbsolute(rel)) { fixes.push(`board.config.json: ${label} points outside the project, so it is skipped.`); continue; }
    if (!FORMAT[extname(abs).toLowerCase()] || !existsSync(abs)) { fixes.push(`board.config.json: ${label} (${file.path}) is not an existing .woff2, .woff, .ttf or .otf file, so it is skipped.`); continue; }
    const url = relative(outDir, abs).split(sep).map(encodeURIComponent).join("/");
    faces.push(`@font-face{font-family:"${file.family}";src:url("${url}") format("${FORMAT[extname(abs).toLowerCase()]}");font-weight:${css(file.weight, "400", label + ".weight")};font-style:${file.style === "italic" ? "italic" : "normal"};font-display:${display}}`);
  }
  // type scale and density
  const ty = isObject(theme.type) ? theme.type : {};
  const density = { compact: 0.92, default: 1, comfortable: 1.08 }[theme.density] ?? 1;
  if (theme.density !== undefined && !["compact", "default", "comfortable"].includes(theme.density)) fixes.push('board.config.json: theme.density must be "compact", "default" or "comfortable", so "default" is used.');
  const basePx = px(css(ty.base, "16px", "theme.type.base")) ?? 16;
  const type = {
    "--fs-root": `${(basePx * density).toFixed(2).replace(/\.?0+$/, "")}px`,
    "--lh": css(ty.lineHeight, "1.5", "theme.type.lineHeight"),
    "--fs-small": css(ty.small, ".875rem", "theme.type.small"),
    "--fs-h1": css(ty.h1, "1.75rem", "theme.type.h1"),
    "--fs-h2": css(ty.h2, "1.05rem", "theme.type.h2"),
    "--fs-h3": css(ty.h3, "1rem", "theme.type.h3"),
    "--fw-body": css(ty.weightBody, "400", "theme.type.weightBody"),
    "--fw-strong": css(ty.weightStrong, "600", "theme.type.weightStrong"),
    "--fw-bold": css(ty.weightBold, "700", "theme.type.weightBold"),
    "--fw-heading": css(ty.weightHeading, "700", "theme.type.weightHeading"),
    "--ls": css(ty.letterSpacing, "normal", "theme.type.letterSpacing"),
  };
  // radius and components
  const R = px(css(theme.radius, "12px", "theme.radius")) ?? 12;
  const c = isObject(theme.components) ? theme.components : {};
  const sub = (k) => (isObject(c[k]) ? c[k] : {});
  const b = sub("button"), ch = sub("chip"), cd = sub("card"), inp = sub("input"), tab = sub("tab"), foc = sub("focus"), pan = sub("panel");
  const r = (n) => `${Math.round(n * 10) / 10}px`;
  const MIN_TARGET = 24; // WCAG 2.2 AA 2.5.8; the default is 44, which is also the usual touch size
  const target = (v, def, label) => {
    const value = css(v, def, label), n = px(value);
    if (n !== null && n < MIN_TARGET) { fixes.push(`theme.components: ${label} is ${value}, below the ${MIN_TARGET}px minimum for a click target, so ${MIN_TARGET}px is used.`); return `${MIN_TARGET}px`; }
    return value;
  };
  const comp = {
    "--radius": r(R), "--r-lg": r(R * 4 / 3), "--r": r(R), "--r-sm": r(R * 2 / 3), "--r-xs": r(Math.min(4, R / 3)),
    "--btn-h": target(b.height, "44px", "components.button.height"),
    "--btn-radius": css(b.radius, R >= 10 ? "999px" : r(R), "components.button.radius"),
    "--btn-px": css(b.paddingX, "1.25rem", "components.button.paddingX"),
    "--btn-fs": css(b.fontSize, "1rem", "components.button.fontSize"),
    "--btn-fs-sm": b.fontSize ? css(b.fontSize, "1rem", "components.button.fontSize") : ".875rem",
    "--btn-fw": css(b.weight, "var(--fw-strong)", "components.button.weight"),
    "--btn-bw": css(b.borderWidth, "1px", "components.button.borderWidth"),
    "--chip-radius": css(ch.radius, r(R * 2 / 3), "components.chip.radius"),
    "--chip-px": css(ch.paddingX, ".55rem", "components.chip.paddingX"),
    "--chip-h": css(ch.height, "0px", "components.chip.height"),
    "--chip-fs": css(ch.fontSize, ".8125rem", "components.chip.fontSize"),
    "--chip-fw": css(ch.weight, "var(--fw-strong)", "components.chip.weight"),
    "--card-radius": css(cd.radius, r(R * 4 / 3), "components.card.radius"),
    "--card-border": css(cd.border, "1px solid var(--outline-variant)", "components.card.border"),
    "--card-shadow": css(cd.shadow, "none", "components.card.shadow"),
    "--card-pad": css(cd.padding, ".9rem 1.1rem", "components.card.padding"),
    "--input-h": inp.height === undefined ? "0px" : target(inp.height, "0px", "components.input.height"),
    "--input-fs": css(inp.fontSize, "1rem", "components.input.fontSize"),
    "--input-px": css(inp.paddingX, ".6rem", "components.input.paddingX"),
    "--input-radius": css(inp.radius, r(R * 2 / 3), "components.input.radius"),
    "--input-border": css(inp.border, "1px solid var(--outline)", "components.input.border"),
    "--tab-h": target(tab.height, "44px", "components.tab.height"),
    "--focus-color": css(foc.color, "var(--primary)", "components.focus.color"),
    "--focus-w": css(foc.width, "3px", "components.focus.width"),
    "--focus-offset": css(foc.offset, "2px", "components.focus.offset"),
    "--panel-radius": css(pan.radius, "20px", "components.panel.radius"),
    "--panel-shadow": css(pan.shadow, "-8px 0 32px color-mix(in srgb,var(--on-surface) 25%,transparent)", "components.panel.shadow"),
  };
  const tabStyle = tab.style === "pill" ? "pill" : "underline";
  if (tab.style !== undefined && !["pill", "underline"].includes(tab.style)) fixes.push('board.config.json: components.tab.style must be "underline" or "pill", so "underline" is used.');
  const decl = (o) => Object.entries(o).map(([k, v]) => `${k}:${v}`).join(";");
  const fontDecl = `--font:${body};--font-heading:${heading};--font-mono:${mono}`;
  let out = faces.join("\n") + (faces.length ? "\n" : "");
  const lightFirst = hasLight ? lightCss : darkCss;
  out += `:root{color-scheme:${hasLight && hasDark ? "light dark" : hasLight ? "light" : "dark"};${fontDecl};${decl(type)};${decl(comp)};${lightFirst}}\n`;
  if (hasLight && hasDark) {
    out += `@media (prefers-color-scheme:dark){${selNotLight}{color-scheme:dark;${darkCss}}}\n${selDark}{color-scheme:dark;${darkCss}}\n${selLight}{color-scheme:light}\n`;
  }
  out += `html{font-size:var(--fs-root)}\n`;
  if (tabStyle === "pill") out += `.tab{border-bottom:0;border-radius:var(--btn-radius);margin:.25rem 0}.tab[aria-selected=true]{background:var(--primary-container);color:var(--on-primary-container)}\n`;
  // print: light colours, no controls
  out += `@media print{:root{${hasLight ? lightCss : darkCss}}.time,.modesw,.gzoomctl,.scrim,.sheet,.tabs,.bar,#live-panels .btn{display:none!important}.board{display:block!important}body{background:var(--surface)}}\n`;
  const fontStylesheet = typeof theme.fontStylesheet === "string" && /^https:\/\/[^\s"'<>]+$/.test(theme.fontStylesheet) ? theme.fontStylesheet : "";
  return { css: out, link: fontStylesheet ? `<link rel="stylesheet" href="${fontStylesheet}">` : "", notes, fixes, modes: { ...modes, switch: modeSwitch, selDark, tabStyle } };
}
