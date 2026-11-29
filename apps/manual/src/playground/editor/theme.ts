// The editor's surfaces in the book's panel colours (book plan BK25), after Lamina PDF's runner theme: every
// colour is a --panel-* or --color-* custom property, so the editor follows the reader's theme, light or dark, with no
// code of its own. CodeMirror's own light theme would otherwise outrank a stylesheet and leave a light gutter and light
// tooltips on a dark panel. Syntax colours are the book's token classes (editor.ts, editor.css).
import { EditorView } from "@codemirror/view";

const v = (name: string) => `var(--${name})`;

export const panelTheme = EditorView.theme({
  "&": {
    color: v("panel-text"),
    backgroundColor: v("panel-background"),
    maxHeight: "26rem",
    fontSize: "0.9rem",
  },
  // CodeMirror's base theme draws a dotted outline on a focused editor; the host draws the ring (playground.css).
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { overflow: "auto", fontFamily: v("font-code"), lineHeight: "1.6" },
  ".cm-content": { caretColor: v("panel-text") },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: v("panel-text") },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: `color-mix(in srgb, ${v("color-accent")} 28%, transparent)`,
  },
  ".cm-gutters": {
    color: v("panel-comment"),
    backgroundColor: v("panel-background"),
    borderRight: `1px solid ${v("panel-border")}`,
  },
  // The current line is marked by its number, not a fill, so no token loses contrast on it.
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-activeLineGutter": { color: v("panel-text"), backgroundColor: "transparent", fontWeight: "600" },
  "&.cm-focused .cm-matchingBracket": { outline: `1px solid ${v("color-accent")}`, backgroundColor: "transparent" },
  ".cm-tooltip": {
    fontFamily: v("font-code"),
    fontSize: "0.85rem",
    color: v("panel-text"),
    backgroundColor: v("panel-background"),
    border: `1px solid ${v("panel-comment")}`,
  },
  ".cm-tooltip-autocomplete > ul > li": { color: v("panel-text") },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    color: v("panel-text"),
    backgroundColor: v("panel-grid"),
    outline: `2px solid ${v("color-accent")}`,
    outlineOffset: "-2px",
  },
  ".cm-completionDetail": { color: v("panel-comment") },
  ".cm-tooltip-hover, .cm-tooltip-lint": { padding: "0.3rem 0.5rem" },
  // codemirror-ts draws a hover's parts as quick-info-<kind> spans; they inherit the tooltip's text colour.
  ".cm-tooltip-hover *": { color: "inherit" },
  ".cm-diagnostic-error": { borderLeftColor: v("panel-terracotta") },
  ".cm-diagnostic-warning": { borderLeftColor: v("panel-amber") },
});
