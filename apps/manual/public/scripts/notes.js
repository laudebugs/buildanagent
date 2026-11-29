// A reader's highlights and notes on a chapter. The reader selects text in the chapter's article, then highlights it or
// attaches a short note. Each highlight is stored as a text-quote anchor: the selected text, up to 32 characters on
// each side, the section heading it sits under and its offset in that section. On the next visit the script finds the
// quote again, so a highlight survives small edits to the chapter, and one it cannot place stays listed in the notes
// panel with its text. The CSS Custom Highlight API draws the highlights, so the chapter's markup is never wrapped or
// changed. Everything stays in this browser's localStorage: the script makes no request, and it writes stored text into
// the page only as text. Each highlight has one of seven colours. A selection opens a popover under the passage that
// picks the mark and takes an optional note, and Save stores both in one press. A click on a mark or its note marker
// opens the same popover with the mark's kind, colour and style, Share and Remove. On a desktop the popover's grip
// moves it aside, where it stays while the reader scrolls and reads elsewhere, until Escape or one of its buttons
// closes it; on a narrow window the popover is a bottom sheet. A reader can also underline a passage: a line in one of
// four styles and eight colours instead of a background. A mark with a note gets a marker, because Firefox 140 to 145
// draws no underline from a CSS highlight: a speech bubble in the margin where the window leaves room beside the
// article, and a numbered dot after the passage's last word where it does not. The Notes button opens the notes panel
// on the window's right, below the sticky header: one card per highlight, which goes to its passage, and one menu per
// card with Edit, Share, the colours and Delete. Without JavaScript, without CSS.highlights or with storage blocked,
// nothing appears. The file is served as-is from public/, not bundled, like reading.js; the tests import its exported
// functions.

/** The localStorage key that holds every chapter's highlights. */
export const KEY = "manual-notes";

/** The most highlights the script keeps for one chapter. */
export const MAX_HIGHLIGHTS = 200;

/** The longest note, in characters. */
export const MAX_NOTE = 500;

/** The longest passage one highlight can mark, in characters. */
export const MAX_QUOTE = 1000;

/** How many characters of the chapter's text an anchor keeps on each side of its quote. */
export const CONTEXT = 32;

/**
 * The seven colours a highlight can take, in the order their highlights register, and the one a new mark takes. Stone
 * is an underline colour only.
 */
export const COLORS = ["amber", "green", "blue", "pink", "coral", "violet", "teal"];
export const DEFAULT_COLOR = "amber";

/** The eight colours an underline can take: the highlight colours and stone. */
export const UNDERLINE_COLORS = [...COLORS, "stone"];

/**
 * What each colour is called to a reader, in the popover and the panel, so colour is never the only cue.
 */
export const COLOR_LABELS = {
  amber: "Amber",
  green: "Green",
  blue: "Blue",
  pink: "Pink",
  coral: "Coral",
  violet: "Violet",
  teal: "Teal",
  stone: "Stone",
};

/** The two kinds of mark: a highlight paints a background, an underline draws a line under the text. */
export const KINDS = ["highlight", "underline"];
export const DEFAULT_KIND = "highlight";
export const KIND_LABELS = { highlight: "Highlight", underline: "Underline" };

/** The four line styles an underline can take, and the one a new underline takes. */
export const STYLES = ["solid", "wavy", "dotted", "double"];
export const DEFAULT_STYLE = "solid";
export const STYLE_LABELS = { solid: "Solid", wavy: "Wavy", dotted: "Dotted", double: "Double" };

/**
 * The version of the stored value this script writes; it also reads version 1, which had no colours. Underlines did not
 * change the version: an underline is a version 2 highlight with `kind: "underline"` and a `style`, and a highlight is
 * stored with the same fields as one written before underlines. An older copy of this script keeps reading and writing
 * the value; it draws an underline as a highlight of its colour and, when it saves, drops the two fields it does not
 * know.
 */
export const STORE_VERSION = 2;

/**
 * The name a highlight takes in `CSS.highlights`, which the stylesheet's `::highlight()` rules use. Each range carries
 * one name, because the specification advises one name per highlight. A colour this script does not know draws amber.
 * @param {string} color
 * @param {boolean} noted
 * @returns {string}
 */
export function highlightName(color, noted) {
  return `manual-${noted ? "note" : "hl"}-${colorKey(color)}`;
}

/**
 * The name an underline takes in `CSS.highlights`: one for each style and colour. A note does not change an
 * underline's line, since the margin marker shows the note, so a noted underline shares the plain one's name.
 * @param {string} color
 * @param {string} style
 * @returns {string}
 */
export function underlineName(color, style) {
  return `manual-ul-${styleKey(style)}-${underlineColorKey(color)}`;
}

/** The name an underline takes where the browser cannot draw a line from a highlight: a neutral shade instead. */
export const UNDERLINE_FALLBACK = "manual-ul-fallback";

/**
 * The name the passage of a hovered marker takes: its highlight colour's stronger shade, or the underline's neutral
 * shade. Where the browser draws no line, an underline already shows that neutral shade, so its hover takes the
 * stronger shade of its colour instead, amber for stone, and the hover still shows.
 * @param {{ kind?: string, color: string }} item
 * @param {boolean} [lines] false where the browser draws no underline from a highlight
 */
export const hoverName = (item, lines = true) =>
  markOf(item).kind === "underline" && lines ? "manual-hover-ul" : `manual-hover-${colorKey(item.color)}`;

/** Every name a hovered passage can take. */
export const HOVER_NAMES = [...COLORS.map((color) => `manual-hover-${color}`), "manual-hover-ul"];

/** The colours a kind of mark offers: seven for a highlight, eight with stone for an underline. */
export const colorsFor = (kind) => (kind === "underline" ? UNDERLINE_COLORS : COLORS);

/** A stored colour as one of the seven highlight colours this script draws; an unknown one reads as the default. */
function colorKey(color) {
  return COLORS.includes(color) ? color : DEFAULT_COLOR;
}

/** A stored colour as one of the eight underline colours; an unknown one reads as the default. */
function underlineColorKey(color) {
  return UNDERLINE_COLORS.includes(color) ? color : DEFAULT_COLOR;
}

/** A stored style as one of the four; an unknown one reads as solid. */
function styleKey(style) {
  return STYLES.includes(style) ? style : DEFAULT_STYLE;
}

/**
 * The mark a stored item draws: its kind, its colour among that kind's colours and, for an underline, its style. A kind
 * this script does not know, written by a later one, draws as a highlight.
 * @param {{ kind?: string, color: string, style?: string }} item
 * @returns {{ kind: "highlight" | "underline", color: string, style: string }}
 */
export function markOf(item) {
  if (item.kind === "underline") {
    return { kind: "underline", color: underlineColorKey(item.color), style: styleKey(item.style) };
  }
  return { kind: "highlight", color: colorKey(item.color), style: DEFAULT_STYLE };
}

/**
 * The name a stored item draws under, with the browser's ability to draw a line from a highlight.
 * @param {{ kind?: string, color: string, style?: string, note: string }} item
 * @param {boolean} [lines] false where the browser draws no underline from a highlight
 */
export function markName(item, lines = true) {
  const mark = markOf(item);
  if (mark.kind === "highlight") return highlightName(mark.color, item.note !== "");
  return lines ? underlineName(mark.color, mark.style) : UNDERLINE_FALLBACK;
}

/**
 * Every name, in registration order: the plain highlights, the underlines and their fallback, then the noted
 * highlights, which paint above them.
 */
export const HIGHLIGHT_NAMES = [
  ...COLORS.map((color) => highlightName(color, false)),
  ...STYLES.flatMap((style) => UNDERLINE_COLORS.map((color) => underlineName(color, style))),
  UNDERLINE_FALLBACK,
  ...COLORS.map((color) => highlightName(color, true)),
];

/**
 * Whether the browser draws a `text-decoration` from a CSS highlight. Firefox 140 to 145 draws a highlight's background
 * but no line (MDN's compatibility data, bug 1845446), and no feature query can tell, so its version is read from the
 * user agent. Every other browser with `CSS.highlights` draws the line.
 * @param {string} userAgent
 * @returns {boolean}
 */
export function drawsUnderline(userAgent) {
  const firefox = /\bFirefox\/(\d+)/.exec(String(userAgent));
  return !firefox || Number(firefox[1]) >= 146;
}

/** Describes a mark in words, such as "wavy coral underline" or "amber highlight", for the panel and the export. */
export function describeMark(item) {
  const mark = markOf(item);
  const color = COLOR_LABELS[mark.color].toLowerCase();
  return mark.kind === "underline"
    ? `${STYLE_LABELS[mark.style].toLowerCase()} ${color} underline`
    : `${color} highlight`;
}

/** The mark in words with a capital, such as "Wavy coral underline", as the popover names the mark it will save. */
export const markLabel = (item) => {
  const words = describeMark(item);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The keys that save the popover's note from inside its field, as `aria-keyshortcuts` writes them. */
export const SAVE_SHORTCUT = "Control+Enter Meta+Enter";

/** The keyboard shortcut that acts on the selection or opens the notes panel, as `aria-keyshortcuts` writes it. */
export const SHORTCUT = "Alt+Shift+N";

/** How long the article's text must stay unchanged before the script draws the highlights again, in milliseconds. */
export const REPAINT_MS = 100;

/**
 * How long a finger's selection must stay unchanged before the sheet opens on it, in milliseconds. A finger drags the
 * selection's handles without sending the page any pointer events, so the pause stands in for a pointer's release.
 */
export const TOUCH_SETTLE_MS = 600;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ITEM_ID = /^[a-z0-9]{1,40}$/;
// A stored colour, kind or style this version does not know, written by a later one, is kept as stored and drawn as
// the default.
const STORED_WORD = /^[a-z0-9-]{1,32}$/i;
const MAX_HEADING_ID = 200;
// Text inside these elements is not part of the chapter's prose: figures and listings, replays, controls that scripts
// add or relabel, hidden glossary cards and this script's own panel. Leaving them out keeps the text the script
// searches the same before and after the page's other scripts run.
const NOT_TEXT = [
  "figure",
  ".replay",
  ".listing-replay",
  "button",
  "[role='tablist']",
  "[aria-live]",
  "[role='status']",
  "[aria-hidden='true']",
  "[data-pagefind-ignore]",
  "script",
  "style",
  "template",
  "svg",
  "textarea",
  "input",
  "select",
].join(", ");
// The same rule as reading.js: these headings name a tab, a listing, a replay or a figure, not a section.
const NOT_A_SECTION = ".tabs, .listing, .replay, .figure, [data-pagefind-ignore]";

const isHeadingId = (value) =>
  typeof value === "string" && value.length <= MAX_HEADING_ID && !/[\s\p{Cc}]/u.test(value);

/**
 * @typedef {{ quote: string, prefix: string, suffix: string, section: string, offset: number }} Anchor
 * @typedef {Anchor & { id: string, note: string, at: number, color: string, kind?: string, style?: string }} Item
 * @typedef {{ id: string, start: number }} Section
 * @typedef {{ text: string, before: number[][], seg: number[], off: number[] }} TextIndex
 * @typedef {{ start: number, end: number, status: "found" | "moved" } | { status: "lost" }} Located
 */

/** Versions 1 and 2 are the shapes this script reads; any other version belongs to another script and is never touched. */
const isOurVersion = (version) => version === 1 || version === STORE_VERSION;

function parseItem(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { id, quote, prefix, suffix, section, offset, note, at, color, kind, style } = value;
  if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
  if (typeof quote !== "string" || quote.length === 0 || quote.length > MAX_QUOTE) return undefined;
  if (typeof prefix !== "string" || typeof suffix !== "string" || typeof note !== "string") return undefined;
  if (!isHeadingId(section) || !Number.isSafeInteger(offset) || offset < 0 || !Number.isFinite(at)) return undefined;
  return {
    id,
    quote,
    prefix: prefix.slice(-CONTEXT),
    suffix: suffix.slice(0, CONTEXT),
    section,
    offset,
    note: note.slice(0, MAX_NOTE),
    at,
    color: typeof color === "string" && STORED_WORD.test(color) ? color : DEFAULT_COLOR,
    // A version 2 highlight written before underlines has neither field, so it reads as a highlight.
    kind: typeof kind === "string" && STORED_WORD.test(kind) ? kind : DEFAULT_KIND,
    style: typeof style === "string" && STORED_WORD.test(style) ? style : DEFAULT_STYLE,
  };
}

/**
 * An item as stored. A highlight leaves out its kind and a solid style, the defaults parseItem fills in, so a highlight
 * is stored with the same fields as one written before underlines. Any other style, such as one a later version gives
 * a highlight, is kept.
 */
function storedItem(item) {
  const { kind, style, ...rest } = item;
  if (kind !== DEFAULT_KIND) return { ...rest, kind, style };
  return style === undefined || style === DEFAULT_STYLE ? rest : { ...rest, style };
}

/** Whether two marks draw the same: the same kind, colour and, for an underline, style. */
function sameMark(a, b) {
  const [x, y] = [markOf(a), markOf(b)];
  return [x.kind, x.color, x.style].join() === [y.kind, y.color, y.style].join();
}

/** What a note's marker and dot are called: its number and its mark, such as "Note 2, wavy coral underline". */
function noteLabel(number, item) {
  return `Note ${number}, ${describeMark(item)}`;
}

/**
 * Reads the stored value into a map from chapter slug to its highlights, in the order they were stored. Anything that
 * is not the shape this script writes, a damaged or hand-edited value included, gives an empty map or drops that one
 * chapter or highlight. A chapter keeps at most `MAX_HIGHLIGHTS`, and a repeated id keeps its first highlight.
 * @param {unknown} raw
 * @returns {Map<string, Item[]>}
 */
export function parseStored(raw) {
  const chapters = new Map();
  if (typeof raw !== "string") return chapters;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return chapters;
  }
  const stored = isOurVersion(value?.v) ? value.chapters : undefined;
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return chapters;
  for (const [slug, list] of Object.entries(stored)) {
    if (!SLUG.test(slug) || !Array.isArray(list)) continue;
    const seen = new Set();
    const items = [];
    for (const entry of list) {
      const item = parseItem(entry);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
      if (items.length === MAX_HIGHLIGHTS) break;
    }
    if (items.length > 0) chapters.set(slug, items);
  }
  return chapters;
}

/**
 * Writes the map back as the JSON string `parseStored` reads, leaving out chapters with no highlights.
 * @param {Map<string, Item[]>} chapters
 * @returns {string}
 */
export function serializeStored(chapters) {
  const out = {};
  for (const [slug, items] of chapters) if (items.length > 0) out[slug] = items.map(storedItem);
  return JSON.stringify({ v: STORE_VERSION, chapters: out });
}

/**
 * Joins the chapter's text nodes into one string with every run of white space collapsed to a single space, the way
 * a reader sees the text, and records where each character came from. `before[s][o]` is the number of characters the
 * joined text holds before offset `o` of text `s`; `seg[i]` and `off[i]` give the text and offset of character `i`.
 * @param {readonly string[]} texts
 * @returns {TextIndex}
 */
export function buildIndex(texts) {
  const parts = [];
  const before = [];
  const seg = [];
  const off = [];
  let length = 0;
  // Starting as if after a space drops the white space at the start of the article.
  let space = true;
  texts.forEach((raw, s) => {
    const marks = [];
    for (let o = 0; o < raw.length; o += 1) {
      marks.push(length);
      const char = raw[o] ?? "";
      const isSpace = /\s/.test(char);
      if (isSpace && space) continue;
      parts.push(isSpace ? " " : char);
      space = isSpace;
      seg.push(s);
      off.push(o);
      length += 1;
    }
    marks.push(length);
    before.push(marks);
  });
  return { text: parts.join(""), before, seg, off };
}

/**
 * The offset in the joined text of a point in text `s`, at raw offset `o`.
 * @param {TextIndex} index
 * @param {number} s
 * @param {number} o
 * @returns {number}
 */
export function textOffset(index, s, o) {
  const marks = index.before[s] ?? [];
  return marks[Math.max(0, Math.min(o, marks.length - 1))] ?? 0;
}

/**
 * The point in the original texts where joined offset `i` falls: the start of character `i` for a range's start, or
 * just after character `i - 1` for its end. Gives undefined when the texts hold no characters.
 * @param {TextIndex} index
 * @param {number} i
 * @param {"start" | "end"} edge
 * @returns {{ seg: number, off: number } | undefined}
 */
export function rawPoint(index, i, edge) {
  const last = index.seg.length - 1;
  if (last < 0) return undefined;
  if (edge === "start" && i <= last) {
    const at = Math.max(0, i);
    return { seg: index.seg[at] ?? 0, off: index.off[at] ?? 0 };
  }
  const at = Math.max(0, Math.min(i - 1, last));
  if (edge === "end" && i <= 0) return { seg: index.seg[0] ?? 0, off: index.off[0] ?? 0 };
  return { seg: index.seg[at] ?? 0, off: (index.off[at] ?? 0) + 1 };
}

/**
 * The index of the section a joined offset falls in: the last section that starts at or before it, or -1 before the
 * first heading.
 * @param {readonly Section[]} sections
 * @param {number} position
 * @returns {number}
 */
export function sectionAt(sections, position) {
  let found = -1;
  sections.forEach((section, i) => {
    if (section.start <= position) found = i;
  });
  return found;
}

/**
 * Builds the anchor for the passage between joined offsets `start` and `end`, after trimming the spaces at its ends.
 * Gives a reason instead when the passage is empty or longer than `MAX_QUOTE`.
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @param {readonly Section[]} sections
 * @returns {{ anchor: Anchor, start: number, end: number } | { reason: "empty" | "long" }}
 */
export function buildAnchor(text, start, end, sections) {
  let from = Math.max(0, Math.min(start, end));
  let to = Math.min(text.length, Math.max(start, end));
  while (from < to && text[from] === " ") from += 1;
  while (to > from && text[to - 1] === " ") to -= 1;
  if (from >= to) return { reason: "empty" };
  if (to - from > MAX_QUOTE) return { reason: "long" };
  const at = sectionAt(sections, from);
  const section = at < 0 ? undefined : sections[at];
  return {
    anchor: {
      quote: text.slice(from, to),
      prefix: text.slice(Math.max(0, from - CONTEXT), from),
      suffix: text.slice(to, to + CONTEXT),
      section: section?.id ?? "",
      offset: from - (section?.start ?? 0),
    },
    start: from,
    end: to,
  };
}

function occurrences(text, quote, from, to) {
  const found = [];
  let at = text.indexOf(quote, from);
  while (at !== -1 && at < to) {
    found.push(at);
    at = text.indexOf(quote, at + 1);
  }
  return found;
}

function sharedEnd(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
}

function sharedStart(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

/**
 * Picks the occurrence of the anchor's quote whose surrounding text matches the anchor's prefix and suffix best.
 * Among equals it prefers one for which `preferred(start)` holds, the anchor's own section, then the one nearest the
 * anchor's offset in its section. Gives the occurrence's start, whether its context matches in full and whether it
 * is preferred.
 * @param {string} text
 * @param {readonly number[]} starts
 * @param {Anchor} anchor
 * @param {number} sectionStart
 * @param {(start: number) => boolean} [preferred]
 * @returns {{ start: number, exact: boolean, preferred: boolean } | undefined}
 */
export function bestMatch(text, starts, anchor, sectionStart, preferred = () => true) {
  let best;
  for (const start of starts) {
    const end = start + anchor.quote.length;
    const context =
      sharedEnd(text.slice(Math.max(0, start - anchor.prefix.length), start), anchor.prefix) +
      sharedStart(text.slice(end, end + anchor.suffix.length), anchor.suffix);
    const home = preferred(start);
    const distance = Math.abs(start - sectionStart - anchor.offset);
    const better =
      !best ||
      context > best.context ||
      (context === best.context && home && !best.home) ||
      (context === best.context && home === best.home && distance < best.distance);
    if (better) best = { start, context, home, distance };
  }
  if (!best) return undefined;
  return {
    start: best.start,
    exact: best.context === anchor.prefix.length + anchor.suffix.length,
    preferred: best.home,
  };
}

// A passage whose own words were edited is found by its context: the prefix, then the suffix a similar length later.
function byContext(text, anchor) {
  if (anchor.prefix.length < 8 || anchor.suffix.length < 8) return undefined;
  const longest = Math.min(MAX_QUOTE, anchor.quote.length * 2);
  const shortest = Math.ceil(anchor.quote.length / 2);
  for (const at of occurrences(text, anchor.prefix, 0, text.length)) {
    const start = at + anchor.prefix.length;
    const end = text.indexOf(anchor.suffix, start);
    if (end === -1 || end - start > longest) continue;
    if (end - start < shortest) continue;
    const found = buildAnchor(text, start, end, []);
    if ("anchor" in found) return { start: found.start, end: found.end };
  }
  return undefined;
}

/**
 * Finds an anchor in the chapter's joined text. Every repeat of the quote in the article is scored with `bestMatch`:
 * the best match of the stored context wins wherever it sits, and the anchor's own section wins only a tie. A quote
 * found in its section with its context intact is "found"; one found in another section, with changed context, or
 * by its context alone after its own words changed is "moved"; one the chapter no longer holds is "lost".
 * @param {string} text
 * @param {Anchor} anchor
 * @param {readonly Section[]} sections
 * @returns {Located}
 */
export function locate(text, anchor, sections) {
  if (typeof anchor.quote !== "string" || anchor.quote.length === 0) return { status: "lost" };
  const at = anchor.section === "" ? -1 : sections.findIndex((section) => section.id === anchor.section);
  const known = anchor.section === "" || at >= 0;
  const sectionStart = at >= 0 ? (sections[at]?.start ?? 0) : 0;
  const sectionEnd = at >= 0 ? (sections[at + 1]?.start ?? text.length) : (sections[0]?.start ?? text.length);
  const home = (start) => known && start >= sectionStart && start < sectionEnd;
  const match = bestMatch(text, occurrences(text, anchor.quote, 0, text.length), anchor, sectionStart, home);
  if (match) {
    const status = match.preferred && match.exact ? "found" : "moved";
    return { start: match.start, end: match.start + anchor.quote.length, status };
  }
  const moved = byContext(text, anchor);
  return moved ? { ...moved, status: "moved" } : { status: "lost" };
}

/**
 * Cuts a note to `MAX_NOTE` characters after trimming the white space at its ends.
 * @param {string} note
 * @returns {string}
 */
export function cleanNote(note) {
  return String(note).trim().slice(0, MAX_NOTE);
}

/**
 * Escapes one line of a reader's text for a Markdown blockquote, so it stays a line of plain text. Leading spaces go.
 * Everywhere in the line a backslash escapes `\`, `` ` ``, `*`, `_`, `[`, `]`, `!`, `&`, `<`, `~` and `|`, so no code,
 * emphasis, link, image, reference, entity, HTML, strikethrough or table is read. At the line's start it also escapes
 * `#`, `>`, `+`, `=` and `-`, and the `.` or `)` after a number, so no heading, quote, list or rule begins.
 * @param {string} line
 * @returns {string}
 */
export function markdownLine(line) {
  const text = line.replace(/^\s+/, "").replace(/[\\`*_[\]!&<~|]/g, (char) => `\\${char}`);
  if (/^\d+[.)]/.test(text)) return text.replace(/^(\d+)([.)])/, "$1\\$2");
  return /^[#>+=-]/.test(text) ? `\\${text}` : text;
}

/**
 * Writes a chapter's highlights and underlines as Markdown: a heading with the chapter's title, its address, then each
 * passage as a quotation, a line that names its mark, such as "Mark: wavy coral underline.", and its note as a second
 * quotation under a "Note:" line, with every line of both quotations escaped by `markdownLine`. A passage the chapter
 * no longer holds says so.
 * @param {string} title
 * @param {string} url
 * @param {readonly (Partial<Item> & { quote: string, note: string, status: string })[]} items
 * @returns {string}
 */
export function toMarkdown(title, url, items) {
  const oneLine = (value) => value.replace(/\s+/g, " ").trim();
  const quote = (text) => text.split(/\r?\n/).map((line) => (line.trim() ? `> ${markdownLine(line)}` : ">"));
  const lines = [`# Notes on ${markdownLine(oneLine(title))}`, "", `From <${url}>, exported from this browser.`, ""];
  if (items.length === 0) lines.push("No highlights or underlines yet.", "");
  for (const item of items) {
    lines.push(...quote(oneLine(item.quote)), "");
    lines.push(`Mark: ${describeMark({ color: DEFAULT_COLOR, ...item })}.`, "");
    if (item.note.trim()) lines.push("Note:", "", ...quote(item.note.trim()), "");
    if (item.status === "lost") lines.push("_This passage is no longer in the chapter._", "");
    lines.push("---", "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

const WORD = /[\p{L}\p{N}_]/u;

/** The longest passage a share link carries whole, and the length of each end when it carries only the ends. */
export const WHOLE_QUOTE = 120;
export const END_TERM = 40;

/** How much text before and after the passage a link may add to tell a repeated passage from the others. */
export const LINK_CONTEXT = 32;

const squash = (text) => text.replace(/\s+/g, " ").trim();

/**
 * Splits off the word a passage starts in the middle of, because a text directive matches whole words. `lost` is that
 * word's fragment, which belongs to the context before the passage.
 */
function splitStart(text, before) {
  const mid = WORD.test(text[0] ?? "") && WORD.test(before.slice(-1));
  const word = mid ? (text.match(/^[\p{L}\p{N}_]+\s*/u)?.[0] ?? "") : "";
  return { lost: word.trim(), kept: squash(text.slice(word.length)) };
}

/** Splits off the word a passage ends in the middle of; `lost` belongs to the context after the passage. */
function splitEnd(text, after) {
  const mid = WORD.test(text.slice(-1)) && WORD.test(after[0] ?? "");
  const word = mid ? (text.match(/\s*[\p{L}\p{N}_]+$/u)?.[0] ?? "") : "";
  return { lost: word.trim(), kept: squash(text.slice(0, text.length - word.length)) };
}

/** The first or last `max` characters of a text, cut back to a whole word when the cut falls inside one. */
function edgeTerm(text, max, fromEnd) {
  if (text.length <= max) return text;
  if (!fromEnd) {
    const cut = text.slice(0, max);
    if (!WORD.test(text[max] ?? "")) return cut.trim();
    const space = cut.search(/\s\S*$/);
    return space > 0 ? cut.slice(0, space).trim() : "";
  }
  const cut = text.slice(-max);
  if (!WORD.test(text[text.length - max - 1] ?? "")) return cut.trim();
  const space = cut.search(/\s/);
  return space >= 0 ? cut.slice(space).trim() : "";
}

/** The last `LINK_CONTEXT` characters of a text, without a word the cut starts in the middle of. */
function contextTail(text) {
  const clean = squash(text);
  const tail = clean.slice(-LINK_CONTEXT);
  const cutInWord = clean.length > LINK_CONTEXT && WORD.test(clean[clean.length - LINK_CONTEXT - 1] ?? "");
  return (cutInWord ? tail.replace(/^\S*\s+/, "") : tail).trim();
}

/** The first `LINK_CONTEXT` characters of a text, without a word the cut ends in the middle of. */
function contextHead(text) {
  const clean = squash(text);
  const head = clean.slice(0, LINK_CONTEXT);
  const cutInWord = clean.length > LINK_CONTEXT && WORD.test(clean[LINK_CONTEXT] ?? "");
  return (cutInWord ? head.replace(/\s+\S*$/, "") : head).trim();
}

const encodeTerm = (term) => encodeURIComponent(term).replaceAll("-", "%2D");

function countOf(text, needle) {
  let count = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) count += 1;
  return count;
}

/**
 * The text directive that scrolls to a highlighted passage, as `text=...`, or "" when the passage leaves no whole word
 * to match. Each term must sit inside one block, so a passage over `WHOLE_QUOTE` characters or across blocks goes in
 * as its first and last `END_TERM` characters, cut at words. Context from the passage's own block joins only when the
 * passage's first term occurs more than once in the page's text, which a directive searches whole.
 * @param {{ quote: string, before: string, after: string, first: string, last: string, spans: boolean }} parts
 *   `first` and `last` are the passage's text in its first and last block, the whole passage when it has one block;
 *   `before` and `after` are the text of those blocks around the passage.
 * @param {string} pageText The page's rendered text.
 * @returns {string}
 */
export function textDirective(parts, pageText) {
  const { spans } = parts;
  const start = splitStart(parts.first, parts.before);
  const end = splitEnd(spans ? parts.last : start.kept, parts.after);
  // A fragment of a word the term had to drop stays in the context, so the context still meets the term.
  const before = parts.before + start.lost;
  const after = end.lost + parts.after;
  const terms =
    !spans && end.kept.length <= WHOLE_QUOTE
      ? [end.kept]
      : [edgeTerm(spans ? start.kept : end.kept, END_TERM, false), edgeTerm(end.kept, END_TERM, true)];
  if (terms.some((term) => term === "")) return "";
  const repeated = countOf(squash(pageText).toLowerCase(), (terms[0] ?? "").toLowerCase()) > 1;
  const prefix = repeated ? contextTail(before) : "";
  const suffix = repeated ? contextHead(after) : "";
  const pieces = [
    ...(prefix ? [`${encodeTerm(prefix)}-`] : []),
    ...terms.map(encodeTerm),
    ...(suffix ? [`-${encodeTerm(suffix)}`] : []),
  ];
  return `text=${pieces.join(",")}`;
}

/**
 * The link a Share copies: the page's address without any fragment, the passage's section heading as the fallback
 * and the text directive after it.
 * @param {string} base The page's origin, path and query.
 * @param {string} section The id of the heading above the passage, or "".
 * @param {string} directive
 * @returns {string}
 */
export function shareLink(base, section, directive) {
  return `${base.split("#")[0]}#${section}${directive ? `:~:${directive}` : ""}`;
}

/**
 * The text Share copies: the passage in quotation marks, the chapter's title and the link. The note is never part of it.
 * @param {string} quote
 * @param {string} title
 * @param {string} link
 * @returns {string}
 */
export function shareText(quote, title, link) {
  return `“${quote}”\n— ${title}\n${link}`;
}

/**
 * A new highlight id: the time and a random part, in base 36.
 * @param {number} now
 * @param {number} random
 * @returns {string}
 */
export function newId(now, random) {
  return `${Math.max(0, Math.floor(now)).toString(36)}${Math.floor(random * 36 ** 6).toString(36)}`.slice(0, 40);
}

/**
 * Whether the browser can draw highlights: it has `CSS.highlights` and the `Highlight` constructor.
 * @param {Window} win
 * @returns {boolean}
 */
export function supportsHighlights(win) {
  const css = win.CSS;
  return (
    typeof css === "object" && css !== null && typeof css.highlights === "object" && typeof win.Highlight === "function"
  );
}

/**
 * Collects the article's prose text nodes in document order, leaving out the text inside `NOT_TEXT`.
 * @param {Element} article
 * @returns {Text[]}
 */
export function proseNodes(article) {
  const doc = article.ownerDocument;
  const walker = doc.createTreeWalker(article, 4);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(NOT_TEXT)) continue;
    nodes.push(node);
  }
  return nodes;
}

function sectionHeadings(article) {
  return [...article.querySelectorAll("h2[id], h3[id]")].filter(
    (heading) => !heading.id.startsWith("lst-") && heading.closest(NOT_A_SECTION) === null,
  );
}

/**
 * The chapter's text model: its prose nodes, their joined text and its sections, each starting where its heading's
 * text starts.
 * @param {Element} article
 */
export function readChapter(article) {
  const nodes = proseNodes(article);
  const index = buildIndex(nodes.map((node) => node.data));
  const position = (container, offset) => pointOffset(index, nodes, container, offset);
  const sections = sectionHeadings(article).map((heading) => ({ id: heading.id, start: position(heading, 0) }));
  return { nodes, index, sections, position };
}

/**
 * The joined offset of a DOM point, such as a selection's start. A point in a prose text node maps directly; a point
 * in an element or in left-out text maps to the start of the next prose text after it.
 * @param {TextIndex} index
 * @param {readonly Text[]} nodes
 * @param {Node} container
 * @param {number} offset
 * @returns {number}
 */
export function pointOffset(index, nodes, container, offset) {
  const s = nodes.indexOf(container);
  if (s >= 0) return textOffset(index, s, offset);
  const doc = container.ownerDocument ?? container;
  const point = doc.createRange();
  point.setStart(container, offset);
  // The first prose node at or after the point, by binary search over nodes in document order.
  let low = 0;
  let high = nodes.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const node = nodes[mid];
    if (node && point.comparePoint(node, 0) < 0) low = mid + 1;
    else high = mid;
  }
  return low < nodes.length ? textOffset(index, low, 0) : index.text.length;
}

/**
 * Names what the stored value is: "empty" when nothing is stored, "ours" when it is this script's version 1 or 2 shape,
 * and "foreign" for anything else, such as a later version's value or damaged text, which the script reads as no
 * notes but never overwrites.
 * @param {unknown} raw
 * @returns {"empty" | "ours" | "foreign"}
 */
export function storedKind(raw) {
  if (raw === null || raw === undefined || raw === "") return "empty";
  if (typeof raw !== "string") return "foreign";
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return "foreign";
  }
  const chapters = isOurVersion(value?.v) ? value.chapters : undefined;
  return typeof chapters === "object" && chapters !== null && !Array.isArray(chapters) ? "ours" : "foreign";
}

/** Reads the store: its chapters, its kind and its raw text, or undefined when storage throws. */
function readStore(storage) {
  try {
    const raw = storage.getItem(KEY);
    return { chapters: parseStored(raw), kind: storedKind(raw), raw: raw ?? "" };
  } catch {
    return undefined;
  }
}

function writeAll(storage, chapters) {
  try {
    storage.setItem(KEY, serializeStored(chapters));
    return true;
  } catch {
    return false;
  }
}

function element(doc, tag, props = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === "text") node.textContent = value;
    else if (name === "className") node.className = value;
    else if (value === true) node.setAttribute(name, "");
    else if (value !== false && value !== undefined) node.setAttribute(name, String(value));
  }
  node.append(...children);
  return node;
}

const MESSAGES = {
  long: `Select a shorter passage to highlight it: one highlight holds up to ${MAX_QUOTE.toLocaleString("en")} characters.`,
  full: `This chapter already holds ${MAX_HIGHLIGHTS} highlights, the most this browser keeps for one chapter. Delete one in Notes to add another.`,
  storage: "This browser would not save the change: its storage is full or turned off.",
  foreign:
    "Nothing was changed: this browser holds notes in a form this page cannot read, saved by a newer or damaged version of the book. Export shows them as stored.",
  gone: "That highlight was deleted in another tab or window. Press Save note to add it back with this note.",
  markGone:
    "That highlight or underline was deleted in another tab or window. Choose a colour to mark the passage again.",
  markGoneSave:
    "That highlight or underline was deleted in another tab or window. Press Save to mark the passage again.",
};

/** What the notes panel says while the chapter has no highlights. */
const EMPTY = "No notes yet. Select text in the chapter to highlight or underline it and add a note.";
/** The rest of the panel footer's sentence on storage, which its tooltip and the panel's description carry. */
const STORAGE_MORE = "Clearing this site's data deletes your notes, so export them to keep a copy.";
const STORAGE_NOTE = `Your notes stay in this browser only. ${STORAGE_MORE}`;

/**
 * Starts the script on a chapter page: draws the stored highlights, offers the popover on a selection inside the
 * article, and adds the Notes button and its panel. Does nothing on another page, without `CSS.highlights` or with
 * storage blocked.
 * @param {Window} win
 */
export function start(win) {
  const doc = win.document;
  const article = doc.querySelector("article[data-reading-chapter]");
  const slug = article?.getAttribute("data-reading-chapter") ?? "";
  if (!article || !SLUG.test(slug) || !supportsHighlights(win)) return;
  let storage;
  try {
    storage = win.localStorage;
    storage.getItem(KEY);
  } catch {
    return;
  }
  if (!storage) return;
  new Notes(win, article, slug, storage);
}

class Notes {
  constructor(win, article, slug, storage) {
    this.win = win;
    this.doc = win.document;
    this.article = article;
    this.slug = slug;
    this.storage = storage;
    this.items = [];
    this.foreign = false;
    /**
     * The mark the next selection takes: the kind, colour and style the reader picked last, an amber highlight until
     * then.
     */
    this.color = DEFAULT_COLOR;
    this.kind = DEFAULT_KIND;
    this.lineStyle = DEFAULT_STYLE;
    /** Whether this browser draws an underline's line; where it does not, an underline is drawn as a neutral shade. */
    this.lines = drawsUnderline(win.navigator?.userAgent ?? "");
    /** The highlights as drawn, each with its range and its paint order, for the click test and the note dots. */
    this.drawn = [];
    this.canPop = typeof win.HTMLElement?.prototype?.showPopover === "function";
    /**
     * Whether a selection opened the popover. Such a popover takes the selection over as it opens (`hold`), with focus
     * in it. A press waits for its release, a selection extended with Shift and an arrow key for Shift's release, and a
     * finger's selection for a pause (TOUCH_SETTLE_MS).
     */
    this.popFromSelection = false;
    this.pointerDown = false;
    this.shiftDown = false;
    /** How the reader last pressed: a pointer's type ("mouse", "pen", "touch") or "key". */
    this.lastInput = undefined;
    /** The selection the popover opened on, as positions in the chapter's text, for Escape and Cancel to give back. */
    this.popSelection = undefined;
    /** The passage of a selection given back that way, which opens no popover again until the selection changes. */
    this.restored = undefined;
    /** Whether the reader has moved the note box aside, and the drag in progress, if any. */
    this.popFree = false;
    this.move = undefined;
    /** True while the popover's attribute changes between auto and manual, which hides and shows it at once. */
    this.switching = false;
    this.reload();
    // The chapter's text model is built once and rebuilt only after the article's text or the attributes that decide
    // which text counts have changed.
    this.model = undefined;
    this.observer = new win.MutationObserver(() => {
      this.model = undefined;
      // Another script changed the article's text, so the ranges and offsets are redrawn once it settles.
      win.clearTimeout(this.repaintTimer);
      this.repaintTimer = win.setTimeout(() => {
        this.paint();
        if (this.dialog.open) this.rerender();
      }, REPAINT_MS);
    });
    this.observer.observe(article, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-hidden", "aria-live", "role", "data-pagefind-ignore", "id"],
    });
    /** @type {{ anchor: Anchor, start: number, end: number } | undefined} */
    this.pending = undefined;
    this.placed = new Map();
    this.build();
    this.margin = false;
    this.hoverSources = { pointer: undefined, focus: undefined };
    this.paint();
    this.listen();
    // A margin marker follows its passage when the article reflows, so it is placed again when the article's size
    // changes and when fonts finish loading, and the layout switches when the window crosses the gutter's width.
    if (typeof win.ResizeObserver === "function") {
      this.resizer = new win.ResizeObserver(() => this.refit());
      this.resizer.observe(article);
    }
    whenFontsLoad(this.doc, () => this.refit());
    // The header's script slides a phone header away and back a frame after the scroll that decided it, so the popover
    // is placed again whenever it does: its top limit moved.
    this.headerWatch = new win.MutationObserver(() => {
      this.placePop();
      this.placePanel();
    });
    this.headerWatch.observe(this.doc.documentElement, { attributes: true, attributeFilter: ["data-header-hidden"] });
  }

  /** Reads this chapter's highlights from storage, and whether the stored value is one this page must not overwrite. */
  reload() {
    const store = readStore(this.storage);
    if (!store) return;
    this.items = store.chapters.get(this.slug) ?? [];
    this.foreign = store.kind === "foreign";
    if (this.warning) this.warning.hidden = !this.foreign;
  }

  /** The chapter's text model, rebuilt only when the article changed since it was last built. */
  chapter() {
    if (this.observer.takeRecords().length > 0) this.model = undefined;
    if (!this.model) this.model = readChapter(this.article);
    return this.model;
  }

  build() {
    const doc = this.doc;
    const ui = { "data-pagefind-ignore": true, "data-notes-ui": true };
    this.live = element(doc, "div", { ...ui, className: "visually-hidden", role: "status" });
    this.count = element(doc, "span", { className: "notes-open__count" });
    this.openButton = element(
      doc,
      "button",
      {
        ...ui,
        type: "button",
        className: "control notes-open notes-ui",
        "aria-haspopup": "dialog",
        "aria-keyshortcuts": SHORTCUT,
        title: `Notes (${SHORTCUT.replaceAll("+", " ")})`,
      },
      [element(doc, "span", { text: "Notes" }), this.count],
    );
    this.buildDialog(ui);
    this.buildPopover(ui);
    this.markers = element(doc, "div", {
      "data-pagefind-ignore": true,
      "data-notes-ui": true,
      className: "notes-markers notes-ui",
    });
    doc.body.append(this.live, this.openButton, this.dialog, this.pop, this.markers);
    // On a phone the toolbar at the window's foot holds the Notes button (src/components/SiteHeader.astro), and the
    // stylesheet hides the corner one; both open the same panel and show the same count.
    this.toolButton = doc.querySelector("[data-tool-notes]");
    this.toolCount = this.toolButton?.querySelector("[data-tool-notes-count]") ?? null;
    if (this.toolButton) {
      this.toolButton.setAttribute("data-notes-ui", "");
      this.toolButton.hidden = false;
    }
    this.updateCount();
  }

  /**
   * A colour button: a swatch beside the colour's name, so colour is never the only cue. An underline's swatch draws a
   * line in the colour instead of a fill.
   */
  swatch(color, kind = DEFAULT_KIND) {
    return element(this.doc, "button", {
      type: "button",
      className: `control notes-swatch notes-swatch--${color}`,
      "data-color": color,
      "data-kind": kind,
      "data-action": `color-${color}`,
      text: COLOR_LABELS[color],
    });
  }

  /** The mark the next selection takes, with a colour the kind has: stone reads as amber for a highlight. */
  currentMark() {
    const color = this.kind === "highlight" && !COLORS.includes(this.color) ? DEFAULT_COLOR : this.color;
    return { kind: this.kind, color, style: this.lineStyle };
  }

  /**
   * The popover a selection opens to mark the passage and write its note, and a click on a highlight, an underline or a
   * note marker opens to change one. It holds, in order, the kind of mark beside the mark named in words, its colours
   * as chips that show each colour's dot and name and, for an underline, its styles; then the passage as a small
   * quotation for a stored mark, the note as the main text (or a field to write one), a line with the keys and the
   * count, and a row of actions. As a bottom sheet it puts the field first (`arrangePop`).
   */
  buildPopover(ui) {
    const doc = this.doc;
    const action = (name, text, extra = "") =>
      element(doc, "button", {
        type: "button",
        className: `notes-pop__act${extra}`,
        "data-action": name,
        text,
      });
    // The header strip holds the swipe handle, which is decoration, and the Close button, which is not.
    this.popClose = element(
      doc,
      "button",
      {
        type: "button",
        className: "notes-pop__close",
        "aria-label": "Close note",
      },
      [cross(doc)],
    );
    // On a desktop the grip across the top moves the box aside, so the reader can read elsewhere while writing.
    this.popGrip = element(
      doc,
      "button",
      {
        type: "button",
        className: "notes-pop__grip",
        "aria-label": "Move note",
        title: "Drag to move the note. Arrow keys move it, Home puts it back.",
      },
      [gripIcon(doc)],
    );
    this.popGrab = element(doc, "div", { className: "notes-pop__grab" }, [
      element(doc, "span", { "aria-hidden": "true" }),
      this.popClose,
    ]);
    // The kind, the colours and the styles are three radio groups: each is one stop in the tab order, the arrow keys
    // move between its radios, and the checked one is the mark's own.
    this.popKinds = element(doc, "div", { className: "notes-kinds", role: "radiogroup", "aria-label": "Mark" });
    this.popColors = element(doc, "div", {
      className: "notes-colors",
      role: "radiogroup",
      "aria-label": "Highlight colour",
    });
    this.popStyles = element(doc, "div", {
      className: "notes-styles",
      role: "radiogroup",
      "aria-label": "Underline style",
    });
    // The mark the popover shows, in words, so neither the colour nor the line is the only cue.
    this.popMark = element(doc, "p", { id: "notes-pop-mark", className: "notes-pop__mark" });
    this.popHead = element(doc, "div", { className: "notes-pop__head" }, [
      element(doc, "div", { className: "notes-pop__kindrow" }, [this.popKinds, this.popMark]),
      this.popColors,
      this.popStyles,
    ]);
    this.popQuote = element(doc, "p", { className: "notes-pop__quote" });
    this.popNote = element(doc, "p", { className: "notes-pop__note" });
    this.popField = element(doc, "textarea", {
      id: "notes-pop-field",
      className: "notes-pop__field",
      rows: 2,
      maxlength: MAX_NOTE,
      placeholder: "Add a note…",
      "aria-label": "Note",
      "aria-describedby": "notes-pop-count",
      hidden: true,
    });
    this.popHint = element(doc, "span", {
      className: "notes-pop__hint",
      text: "Ctrl+Enter or Cmd+Enter to save, Esc to cancel",
    });
    this.popCount = element(doc, "span", { id: "notes-pop-count", className: "notes-pop__count" });
    this.popMeta = element(doc, "p", { className: "notes-pop__meta", hidden: true }, [this.popHint, this.popCount]);
    this.popEdit = action("edit", "Edit");
    this.popSave = action("save", "Save note", " notes-pop__act--primary");
    this.popSave.setAttribute("aria-keyshortcuts", SAVE_SHORTCUT);
    this.popCancel = action("cancel", "Cancel");
    this.popShare = action("share", "Share");
    this.popRemove = action("delete", "Remove", " notes-pop__act--remove");
    this.popCopy = element(doc, "textarea", {
      className: "notes-dialog__field",
      rows: 5,
      readonly: true,
      hidden: true,
      "aria-label": "Text to copy",
    });
    this.popMessage = element(doc, "p", { className: "notes-pop__message", role: "status" });
    this.popActions = element(doc, "div", { className: "notes-pop__actions" }, [
      this.popEdit,
      this.popSave,
      this.popCancel,
      this.popShare,
      this.popRemove,
    ]);
    this.pop = element(doc, "div", {
      ...ui,
      className: "notes-pop notes-ui",
      popover: "auto",
      role: "dialog",
      "aria-label": "Highlight",
    });
    this.arrangePop(false);
  }

  /**
   * Puts the popover's parts in their order, which is also their reading and tab order. Under the passage the mark comes
   * first and the note after it. As a bottom sheet the field comes first, right under the handle and above the
   * on-screen keyboard, then the colours, which scroll with the sheet, and the actions at its foot.
   */
  arrangePop(sheet) {
    const text = [this.popQuote, this.popNote, this.popField, this.popMeta];
    const foot = [this.popActions, this.popCopy, this.popMessage];
    // The grip comes first in both orders; a sheet hides it, since a sheet never moves.
    const order = sheet
      ? [this.popGrip, this.popGrab, ...text, this.popHead, ...foot]
      : [this.popGrip, this.popGrab, this.popHead, ...text, ...foot];
    // Moving a part blurs whatever has focus inside it, so parts already in order stay where they are.
    if (order.every((part, at) => this.pop.children[at] === part)) return;
    this.pop.append(...order);
  }

  buildDialog(ui) {
    const doc = this.doc;
    this.selectionQuote = element(doc, "blockquote", { className: "notes-dialog__quote" });
    this.selectionHighlight = element(doc, "button", { type: "button", className: "control", text: "Highlight" });
    this.selectionUnderline = element(doc, "button", { type: "button", className: "control", text: "Underline" });
    this.selectionNote = element(doc, "button", { type: "button", className: "control", text: "Add note" });
    this.selectionBlock = element(
      doc,
      "section",
      { className: "notes-dialog__selection", "aria-label": "Selected text", hidden: true },
      [
        element(doc, "p", { className: "label", text: "Selected text" }),
        this.selectionQuote,
        element(doc, "div", { className: "notes-dialog__actions" }, [
          this.selectionHighlight,
          this.selectionUnderline,
          this.selectionNote,
        ]),
      ],
    );
    this.formQuote = element(doc, "blockquote", { className: "notes-dialog__quote" });
    this.noteField = element(doc, "textarea", {
      id: "notes-field",
      className: "notes-dialog__field",
      rows: 4,
      maxlength: MAX_NOTE,
      "aria-describedby": "notes-field-count",
    });
    this.noteCount = element(doc, "p", { id: "notes-field-count", className: "notes-dialog__hint" });
    this.saveButton = element(doc, "button", { type: "submit", className: "control", text: "Save note" });
    this.cancelButton = element(doc, "button", { type: "button", className: "control", text: "Cancel" });
    this.form = element(doc, "form", { className: "notes-dialog__form", hidden: true }, [
      this.formQuote,
      element(doc, "label", { for: "notes-field", className: "label", text: "Note" }),
      this.noteField,
      this.noteCount,
      element(doc, "div", { className: "notes-dialog__actions" }, [this.saveButton, this.cancelButton]),
    ]);
    this.status = element(doc, "p", { className: "notes-dialog__status", role: "status" });
    this.shareField = element(doc, "textarea", {
      className: "notes-dialog__field",
      rows: 5,
      readonly: true,
      hidden: true,
      "aria-label": "Text to copy",
    });
    this.warning = element(doc, "p", {
      className: "notes-dialog__flag",
      text: MESSAGES.foreign,
      hidden: !this.foreign,
    });
    this.list = element(doc, "ol", { className: "notes-panel__list" });
    this.empty = element(doc, "p", { className: "notes-panel__empty", text: EMPTY });
    this.hint = element(doc, "p", { className: "notes-panel__hint", text: "Click a note to go to its passage." });
    this.total = element(doc, "span", { className: "notes-panel__count" });
    // The header's two tools are icons, each named by its label and its tooltip.
    const icon = (label, glyph) =>
      element(doc, "button", { type: "button", className: "notes-panel__icon", "aria-label": label, title: label }, [
        glyph,
      ]);
    this.exportButton = icon("Export as Markdown", downloadIcon(doc));
    this.closeButton = icon("Close", cross(doc));
    this.exportField = element(doc, "textarea", {
      id: "notes-export",
      className: "notes-dialog__field",
      rows: 6,
      readonly: true,
    });
    this.exportMessage = element(doc, "p", { className: "notes-dialog__hint" });
    this.download = element(doc, "a", {
      className: "control notes-dialog__download",
      download: `notes-${this.slug}.md`,
      text: "Download .md",
    });
    this.exportBlock = element(
      doc,
      "section",
      { className: "notes-dialog__export", "aria-label": "Markdown export", hidden: true },
      [
        this.exportMessage,
        element(doc, "label", { for: "notes-export", className: "label", text: "Your notes as Markdown" }),
        this.exportField,
        this.download,
      ],
    );
    // The panel on the window's right, below the sticky header: a header with the title, the count, Export and Close; a
    // body that scrolls, with the hint, the cards and whatever an action shows; and a one-line footer. The footer's full
    // sentence about storage is its tooltip and the panel's description.
    this.dialog = element(
      doc,
      "dialog",
      {
        ...ui,
        className: "notes-dialog notes-ui",
        "aria-labelledby": "notes-title",
        "aria-describedby": "notes-storage",
      },
      [
        element(doc, "div", { className: "notes-dialog__head" }, [
          element(doc, "div", { className: "notes-panel__heading" }, [
            element(doc, "h2", { id: "notes-title", className: "notes-dialog__title", text: "Notes" }),
            this.total,
          ]),
          element(doc, "div", { className: "notes-panel__tools" }, [this.exportButton, this.closeButton]),
        ]),
        element(doc, "div", { className: "notes-panel__body" }, [
          this.warning,
          this.selectionBlock,
          this.form,
          this.status,
          this.shareField,
          this.exportBlock,
          this.hint,
          this.empty,
          this.list,
        ]),
        element(doc, "p", { id: "notes-storage", className: "notes-panel__foot", title: STORAGE_NOTE }, [
          element(doc, "span", { text: "Saved in this browser only." }),
          element(doc, "span", { className: "visually-hidden", text: ` ${STORAGE_MORE}` }),
        ]),
      ],
    );
  }

  listen() {
    const { win, doc } = this;
    let frame;
    const later = () => {
      if (frame !== undefined) return;
      frame = win.requestAnimationFrame(() => {
        frame = undefined;
        this.onSelection();
      });
    };
    doc.addEventListener("selectionchange", later);
    // A popover shown while a pointer is down closes again on its release, since the browser's light dismiss reads a
    // press and a release outside it as a click outside. So a selection made by dragging opens the popover once the
    // pointer is up, and a press anywhere waits for its release.
    // Only the primary button's press counts: a right-click's menu can swallow its release, which would leave the
    // popover waiting for a release that never comes. A window that loses focus mid-press gives up the wait too.
    doc.addEventListener(
      "pointerdown",
      (event) => {
        this.lastInput = event.pointerType || "mouse";
        // A Shift whose release the page never heard, such as one the system kept for a shortcut, stops the wait here.
        if (!event.shiftKey) this.shiftDown = false;
        // A press starts a new selection, even one of the same passage that Escape or Cancel gave back.
        if (!event.target?.closest?.(".notes-pop")) this.restored = undefined;
        if (event.isPrimary !== false && (event.button ?? 0) === 0) this.pointerDown = true;
      },
      { capture: true },
    );
    win.addEventListener("blur", () => {
      this.pointerDown = false;
      this.shiftDown = false;
    });
    // A selection extended from the keyboard, Shift with an arrow key, Home or End, opens the popover once Shift is
    // let go, as a drag does once the pointer is up: focus moves into the popover, which would end the extending.
    doc.addEventListener(
      "keydown",
      (event) => {
        this.lastInput = "key";
        this.shiftDown = event.key === "Shift" || (this.shiftDown && event.shiftKey);
      },
      { capture: true },
    );
    doc.addEventListener(
      "keyup",
      (event) => {
        if (event.key !== "Shift" || !this.shiftDown) return;
        this.shiftDown = false;
        later();
      },
      { capture: true },
    );
    for (const type of ["pointerup", "pointercancel"]) {
      win.addEventListener(
        type,
        () => {
          if (!this.pointerDown) return;
          this.pointerDown = false;
          later();
        },
        { capture: true },
      );
    }
    // The popover stays with its passage while the page scrolls or the window changes size.
    win.addEventListener("scroll", () => this.placePop(), { passive: true });
    win.addEventListener("resize", () => {
      this.refit();
      this.placePop();
      this.placePanel();
      this.placeMenu();
    });
    // On iOS Safari a tap fires a click only when an element below the body listens, so the article listens itself.
    this.article.addEventListener("click", (event) => this.onClick(event));
    this.article.addEventListener("keydown", (event) => this.onDotKey(event));
    this.article.addEventListener("keyup", (event) => this.onDotKey(event));
    this.markers.addEventListener("click", (event) => this.onClick(event));
    // A marker brightens its passage while it is hovered or has focus.
    // The pointer and the keyboard focus are tracked apart, so the shade stays while either one is on a marker.
    for (const [type, source, on] of [
      ["mouseover", "pointer", true],
      ["focusin", "focus", true],
      ["mouseout", "pointer", false],
      ["focusout", "focus", false],
    ]) {
      this.markers.addEventListener(type, (event) => {
        const marker = event.target?.closest?.(".notes-marker");
        if (!marker || (type === "mouseout" && marker.contains(event.relatedTarget))) return;
        this.hoverSources[source] = on ? marker.getAttribute("data-id") : undefined;
        this.hover(this.hoverSources.pointer ?? this.hoverSources.focus);
      });
    }
    // A click outside closes the popover in the browser (its light dismiss). beforetoggle runs synchronously, so the
    // popover's state, an unsaved new highlight included, is cleared before the click that follows can open it again;
    // the toggle event, which comes later, then finishes the close through closeEditor. A popover opened again in the
    // meantime is left alone.
    // Freeing the box or putting it back changes its popover attribute, which hides it for a moment; `switching` keeps
    // that from counting as a close.
    this.pop.addEventListener("beforetoggle", (event) => {
      if (event.newState === "closed" && !this.switching) this.endPop();
    });
    this.pop.addEventListener("toggle", (event) => {
      if (event.newState === "closed" && !this.popOpen && this.closedPop) this.closeEditor("outside");
    });
    // The popover itself takes focus only when a finger's selection opens it, and gives up its tabindex once focus
    // moves to one of its controls. A blur would be too soon: a popover hidden with its passage loses focus, and takes
    // it back when the passage returns (setOffscreen).
    this.pop.addEventListener("focusin", (event) => {
      if (event.target !== this.pop) this.pop.removeAttribute("tabindex");
    });
    // Ctrl+Enter, or Cmd+Enter on a Mac, saves from inside the field; an input method's Enter stays with the field.
    this.popField.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.isComposing) return;
      event.preventDefault();
      if (!this.popSave.hidden && !this.popSave.disabled) this.savePopped();
    });
    this.popShare.addEventListener("click", () => this.sharePopped());
    this.popRemove.addEventListener("click", () => this.removePopped());
    this.popHead.addEventListener("keydown", (event) => this.onRadioKey(event));
    this.popField.addEventListener("input", () => this.updatePopCount());
    // A rotation or a resize across the sheet's width while the popover is open lays it out again in the other mode,
    // a popover under the passage or a full-width sheet, keeping what it holds: a new note, the typed text and focus.
    const sheetQuery = typeof win.matchMedia === "function" ? win.matchMedia(SHEET_QUERY) : undefined;
    sheetQuery?.addEventListener?.("change", () => {
      if (this.popOpen && this.pop.hasAttribute("data-sheet") !== sheetQuery.matches)
        this.relayoutPop(sheetQuery.matches);
    });
    // The on-screen keyboard shrinks the visual viewport, and on iOS it leaves the layout viewport alone, so the sheet
    // follows the visual one: it sits on its bottom edge and takes at most half its height.
    const visual = win.visualViewport;
    visual?.addEventListener?.("resize", () => {
      this.layoutSheet();
      this.showField();
    });
    visual?.addEventListener?.("scroll", () => this.layoutSheet());
    win.addEventListener("resize", () => this.layoutSheet());
    this.popEdit.addEventListener("click", () => this.editPopped());
    this.popSave.addEventListener("click", () => this.savePopped());
    this.popCancel.addEventListener("click", () => this.closeEditor("cancel"));
    this.popGrab.addEventListener("pointerdown", (event) => {
      if (!event.target?.closest?.(".notes-pop__close")) this.startSwipe(event);
    });
    this.popClose.addEventListener("click", () => this.closeEditor("close"));
    this.popGrip.addEventListener("pointerdown", (event) => this.startMove(event));
    this.popGrip.addEventListener("pointermove", (event) => this.onMove(event));
    this.popGrip.addEventListener("pointerup", (event) => this.endMove(event));
    this.popGrip.addEventListener("pointercancel", (event) => this.endMove(event));
    // Losing the capture ends the drag, unless the grip took it again, as it does when freeing the box shows the
    // popover again.
    this.popGrip.addEventListener("lostpointercapture", (event) => {
      if (!this.popGrip.hasPointerCapture?.(event.pointerId)) this.endMove(event);
    });
    this.popGrip.addEventListener("dblclick", () => this.dockPop());
    this.popGrip.addEventListener("keydown", (event) => this.onGripKey(event));
    this.openButton.addEventListener("pointerdown", () => this.onSelection());
    doc.addEventListener(
      "pointerdown",
      (event) => {
        if (!event.target?.closest?.("[data-notes-ui]")) this.pending = undefined;
      },
      { capture: true },
    );
    this.openButton.addEventListener("click", () => this.open(this.openButton));
    this.toolButton?.addEventListener("pointerdown", () => this.onSelection());
    this.toolButton?.addEventListener("click", () => this.open(this.toolButton));
    this.selectionHighlight.addEventListener("click", () =>
      this.addPending(false, { ...this.currentMark(), kind: "highlight", color: colorKey(this.color) }),
    );
    this.selectionUnderline.addEventListener("click", () =>
      this.addPending(false, { ...this.currentMark(), kind: "underline" }),
    );
    this.selectionNote.addEventListener("click", () => this.addPending(true));
    this.closeButton.addEventListener("click", () => this.dialog.close());
    this.dialog.addEventListener("close", () => this.onClose());
    // A click outside the panel, on its backdrop, closes it. The backdrop's events reach the dialog itself, so a press
    // and its release must both land outside the panel's box: a drag that starts inside, such as a text selection,
    // closes nothing.
    const outside = (event) => {
      if (event.target !== this.dialog) return false;
      const box = this.dialog.getBoundingClientRect();
      const { clientX: x, clientY: y } = event;
      return x < box.left || x > box.right || y < box.top || y > box.bottom;
    };
    let pressedOutside = false;
    this.dialog.addEventListener("pointerdown", (event) => {
      pressedOutside = outside(event);
      // A press anywhere but the open menu and its button closes the menu.
      const card = this.menuId === undefined ? undefined : this.cardOf(this.menuId);
      const target = event.target;
      if (
        card &&
        !card.querySelector(".notes-menu")?.contains(target) &&
        !card.querySelector(".notes-card__more")?.contains(target)
      )
        this.closeMenu(false);
    });
    this.dialog.addEventListener("click", (event) => {
      const close = pressedOutside && outside(event);
      pressedOutside = false;
      if (close) this.dialog.close();
    });
    // Focus that leaves the open menu, by Tab or a click elsewhere, closes it.
    this.dialog.addEventListener("focusout", (event) => {
      if (this.menuId === undefined) return;
      const menu = this.cardOf(this.menuId)?.querySelector(".notes-menu");
      const next = event.relatedTarget;
      if (menu && next && !menu.contains(next) && !menu.previousElementSibling?.contains(next)) this.closeMenu(false);
    });
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.saveNote();
    });
    this.cancelButton.addEventListener("click", () => this.closeForm());
    this.noteField.addEventListener("input", () => this.updateNoteCount());
    this.exportButton.addEventListener("click", () => this.exportMarkdown());
    doc.addEventListener("keydown", (event) => this.onKey(event));
    // Another tab of this book may change the notes; this page then shows the stored ones.
    win.addEventListener("storage", (event) => {
      if (event.key !== KEY && event.key !== null) return;
      this.reload();
      this.paint();
      this.keepFormText();
      if (this.dialog.open) this.rerender();
      this.refreshPop();
    });
  }

  onKey(event) {
    const { doc } = this;
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === "KeyN") {
      if (this.dialog.open) return;
      const active = doc.activeElement;
      if (active && active !== doc.body && active.matches("textarea, input, select, [contenteditable]")) return;
      event.preventDefault();
      this.onSelection(true);
      // A box the reader moved aside keeps its draft, so the shortcut opens the panel over it instead.
      if (this.popOpen && this.popFromSelection && !this.popFree) {
        // The shortcut opens the popover on the selection at once, even on one Escape gave back, and focus goes where
        // a selection's popover puts it, as from the keyboard. A passage out of the window is scrolled into view.
        this.popFromKey = true;
        if (!this.pop.hasAttribute("data-sheet") && this.popRange) {
          this.showPassage(this.popRange, true);
          this.placePop();
        }
        this.focusTarget(false)?.focus({ preventScroll: true });
        if (this.doc.activeElement === this.popField) this.focusField();
      } else {
        this.open(active);
      }
      return;
    }
    // Escape on an open popover, wherever focus is, closes it through closeEditor before the browser's own light
    // dismiss can, so a new mark that was never saved is dropped and focus goes back to the passage.
    // An Escape that ends an input method's composition belongs to the field, not to the popover.
    // A moved box stays open while the reader uses the page, so an Escape meant for something else closes only that:
    // the notes panel, the reading panel, the theme list, the header's menu or search panel, or the header's search box,
    // which the header's own script answers. The box closes only when the Escape comes from inside it or nothing else
    // is open.
    const forOther =
      this.popFree &&
      !this.pop.contains(event.target) &&
      (this.otherLayerOpen() || this.headerOverlayOpen() || Boolean(event.target?.closest?.(HEADER)));
    if (event.key === "Escape" && this.popOpen && !forOther && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      this.closeEditor("escape");
    }
  }

  /**
   * Reads the current selection and opens the popover on prose in the article: a draft of a new mark, or the stored
   * mark drawn over exactly that passage. While a pointer or Shift is down the popover waits for its release, and a
   * finger's selection waits for a pause. A selection that Escape or Cancel gave back opens nothing until it changes,
   * unless `fromShortcut`, which Alt+Shift+N passes. `settled` says a finger's selection has paused.
   */
  onSelection(fromShortcut = false, settled = false) {
    const { win, article } = this;
    // Every reading ends a finger's wait; the one that still has to wait starts it again below.
    win.clearTimeout(this.settleTimer);
    if (this.dialog.open) return;
    if (this.popOpen && this.pop.contains(this.doc.activeElement)) return;
    // A note typed in a popover that has lost focus, as after Tab out of it, is never replaced by a new selection,
    // and the live region says why nothing opens, once for each new selection.
    if (this.popOpen && !this.popField.hidden && this.popField.value !== (this.popItem?.note ?? "")) {
      const text = win.getSelection()?.toString() ?? "";
      if (text.trim() && text !== this.keptFor) this.say("Save or cancel the open note first.");
      this.keptFor = text;
      return;
    }
    // While a moved note box is open the reader may select text to read or copy it, but no popover is offered: it
    // would replace the draft being written, so a new mark waits until the box is closed or put back.
    if (this.popFree) {
      this.pending = undefined;
      return;
    }
    const selection = win.getSelection();
    const range = selection && selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0) : undefined;
    const offered = this.popOpen && this.popFromSelection;
    if (!range || !article.contains(range.commonAncestorContainer)) {
      // giveBack sets the selection after any change that collapses it, and the browser reports both in one
      // selectionchange that comes later, so the selection given back is what this reads, never the collapse.
      this.restored = undefined;
      // A selection that collapses as focus moves, such as on the way to the Notes button, stays pending; a pointer
      // press elsewhere or a selection outside the article replaces it.
      if (range) this.pending = undefined;
      return;
    }
    const chapter = this.chapter();
    const start = chapter.position(range.startContainer, range.startOffset);
    const end = chapter.position(range.endContainer, range.endOffset);
    const built = buildAnchor(chapter.index.text, start, end, chapter.sections);
    if ("reason" in built && built.reason === "empty") {
      this.pending = undefined;
      if (offered) this.closePop();
      return;
    }
    this.pending = "anchor" in built ? built : undefined;
    if (this.restored && (this.restored.start !== start || this.restored.end !== end)) this.restored = undefined;
    // Shift held with a mouse extends the selection by a click, which its release already ends.
    const extending = this.shiftDown && this.lastInput === "key";
    if (!fromShortcut && (this.pointerDown || extending || this.restored)) return;
    if (!this.canPop) return;
    if (!fromShortcut && !settled && this.byTouch()) {
      this.settleTimer = win.setTimeout(() => this.onSelection(false, true), TOUCH_SETTLE_MS);
      return;
    }
    // At the cap a passage already marked can still take a note; only a new mark is refused.
    const existing = this.pending === undefined ? undefined : this.existing(this.pending);
    const full = this.pending !== undefined && existing === undefined && this.items.length >= MAX_HIGHLIGHTS;
    const problem = "reason" in built ? MESSAGES.long : full ? MESSAGES.full : "";
    this.offer(range.cloneRange(), existing, problem, { start, end });
  }

  /** Whether a finger made the selection: the last press was a touch, or, before any press, the pointer is coarse. */
  byTouch() {
    if (this.lastInput !== undefined) return this.lastInput === "touch";
    return typeof this.win.matchMedia === "function" && this.win.matchMedia("(pointer: coarse)").matches;
  }

  /** The stored highlight drawn over exactly the pending passage, if any. */
  existing(pending) {
    return this.items.find((item) => {
      const place = this.placed.get(item.id);
      return place?.status !== "lost" && place?.start === pending.start && place?.end === pending.end;
    });
  }

  /**
   * Marks the pending selection from the panel's Selected text, or opens the panel's form to write its note; only the
   * open panel calls it. A change that fails says why in the panel.
   */
  addPending(withNote, mark = this.currentMark()) {
    const pending = this.pending;
    if (!pending) return;
    const existing = this.existing(pending);
    if (!existing && this.items.length >= MAX_HIGHLIGHTS) {
      this.notice(MESSAGES.full);
      return;
    }
    // A passage holds one mark, so a different mark on a marked passage changes it, as a colour in the popover does.
    if (!withNote && existing) {
      if (!sameMark(existing, mark)) {
        // A change the browser refuses keeps the selection, with the reason in view.
        const problem = this.setMark(existing.id, mark);
        if (problem) {
          this.notice(problem);
          return;
        }
        this.pending = undefined;
        this.clearSelection();
        this.selectionBlock.hidden = true;
        return;
      }
      this.notice(
        markOf(existing).kind === "underline"
          ? "That passage is already underlined."
          : "That passage is already highlighted.",
      );
      return;
    }
    if (withNote) {
      this.formTarget = existing ? { id: existing.id, anchor: anchorOf(existing) } : { anchor: pending.anchor };
      this.selectionBlock.hidden = true;
      this.openForm(existing?.note ?? "", pending.anchor.quote);
      this.clearSelection();
      return;
    }
    const item = this.makeItem(pending.anchor, "", mark);
    const problem = this.commit([...this.items, item]);
    if (problem) {
      this.notice(problem);
      return;
    }
    this.remember(item);
    this.say(markedMessage(item));
    this.pending = undefined;
    this.clearSelection();
    this.selectionBlock.hidden = true;
    this.renderList();
    this.list.querySelector("button")?.focus();
  }

  /** A new stored item: the anchor, the note and the mark, given as `{ kind, color, style }` or as another item. */
  makeItem(anchor, note, mark = this.currentMark()) {
    const { kind, color, style } = markOf(mark);
    return {
      id: newId(Date.now(), Math.random()),
      ...anchor,
      note: cleanNote(note),
      at: Date.now(),
      color,
      kind,
      style,
    };
  }

  /** Makes a mark's kind, colour and style the ones the next selection takes. */
  remember(mark) {
    const { kind, color, style } = markOf(mark);
    this.kind = kind;
    this.color = color;
    this.lineStyle = style;
  }

  clearSelection() {
    try {
      this.win.getSelection()?.removeAllRanges();
    } catch {
      // A browser without a selection to clear has nothing to do here.
    }
  }

  /**
   * Stores the chapter's new list, keeping the other chapters as they are stored now. Gives "" when it was saved, or
   * the message that says why not. A stored value this page cannot read is never overwritten.
   */
  commit(items) {
    const store = readStore(this.storage);
    if (!store) return MESSAGES.storage;
    if (store.kind === "foreign") {
      this.foreign = true;
      this.warning.hidden = false;
      return MESSAGES.foreign;
    }
    store.chapters.set(this.slug, items);
    if (!writeAll(this.storage, store.chapters)) return MESSAGES.storage;
    this.items = items;
    this.paint();
    return "";
  }

  say(message) {
    this.live.textContent = "";
    this.live.textContent = message;
    if (this.dialog.open) this.status.textContent = message;
  }

  /** Says why an action failed where the reader is looking: the popover while it is open, and the panel. */
  notice(message) {
    this.say(message);
    if (this.popOpen) this.popMessage.textContent = message;
  }

  paint() {
    const { win, doc } = this;
    const focusedId = this.focusedNoteId();
    // The dots from the last paint split the article's text nodes, so they go and the nodes are joined again before the
    // chapter's text is read.
    this.clearDots();
    const chapter = this.chapter();
    const groups = new Map(HIGHLIGHT_NAMES.map((name) => [name, []]));
    this.placed = new Map();
    this.drawn = [];
    for (const item of this.items) {
      const located = locate(chapter.index.text, item, chapter.sections);
      this.placed.set(item.id, located);
      if (located.status === "lost") continue;
      const range = rangeIn(doc, chapter, located);
      if (!range) continue;
      const name = markName(item, this.lines);
      groups.get(name)?.push(range);
      // A noted name has priority 1 and registers after the plain ones, so it paints above them: the order a click
      // follows when highlights overlap.
      this.drawn.push({ item, range, rank: (item.note ? 1000 : 0) + HIGHLIGHT_NAMES.indexOf(name) });
    }
    // A new note's draft is drawn as a plain mark in its kind, colour and style while the popover is open, but it is
    // not stored, so it takes no marker and no click opens it.
    // A draft is drawn only once the popover has cleared the selection (`draft.held`), since drawing would change the
    // article's nodes under a live selection.
    this.draftRange = this.draft?.held
      ? rangeIn(doc, chapter, locate(chapter.index.text, this.draft.anchor, chapter.sections))
      : undefined;
    if (this.draftRange) groups.get(markName({ ...this.draft, note: "" }, this.lines))?.push(this.draftRange);
    // Deleting before setting keeps the registration order the same on every paint, which breaks priority ties.
    for (const [name, ranges] of groups) {
      const highlight = new win.Highlight(...ranges);
      highlight.priority = name.startsWith("manual-note-") ? 1 : 0;
      win.CSS.highlights.delete(name);
      win.CSS.highlights.set(name, highlight);
    }
    this.margin = this.hasGutter();
    if (this.margin) {
      this.layoutMarkers();
    } else {
      this.markers.replaceChildren();
      this.placeDots();
    }
    // A marker that is gone, as when the window narrows to dots, can no longer send its mouseout or focusout, so a
    // hover or focus source that names one is cleared here.
    for (const source of ["pointer", "focus"]) {
      const id = this.hoverSources[source];
      if (![...this.markers.children].some((marker) => marker.getAttribute("data-id") === id)) {
        this.hoverSources[source] = undefined;
      }
    }
    this.hover(this.hoverSources.pointer ?? this.hoverSources.focus);
    if (focusedId !== undefined) this.noteControl(focusedId)?.focus({ preventScroll: true });
    this.updateCount();
    // An open popover follows its passage's new range, since a redraw builds every range afresh.
    if (this.popOpen) {
      const range =
        this.popId === undefined ? this.draftRange : this.drawn.find((entry) => entry.item.id === this.popId)?.range;
      if (range) this.popRange = range;
      this.placePop();
    }
  }

  /** The right edge of the chapter's text column: its first paragraph, which the article's box is wider than. */
  columnRight() {
    return (this.article.querySelector("p") ?? this.article).getBoundingClientRect().right;
  }

  /**
   * Whether the window leaves room for a margin marker beside the text column, and beside every noted passage's own
   * block, which runs past the column in a table or a quote. When any block is too wide, every note gets a dot.
   */
  hasGutter() {
    const { win, doc } = this;
    let edge = this.columnRight();
    for (const { item, range } of this.drawn) {
      if (!item.note) continue;
      const node = range.startContainer;
      const block = (node.nodeType === 1 ? node : node.parentElement)?.closest(BLOCK);
      if (block) edge = Math.max(edge, block.getBoundingClientRect().right);
    }
    return (doc.documentElement.clientWidth || win.innerWidth) - edge >= GUTTER_MIN;
  }

  /** Places the margin markers again, or switches between markers and dots when the window crossed the gutter's width. */
  refit() {
    if (this.hasGutter() !== this.margin) this.paint();
    else if (this.margin) this.layoutMarkers();
  }

  /** The id of the note whose dot or marker has keyboard focus, so a redraw can give the focus back. */
  focusedNoteId() {
    const active = this.doc.activeElement;
    const control = active?.closest?.(".notes-dot, .notes-marker");
    return control?.getAttribute("data-id") ?? undefined;
  }

  /** The dot or the marker of a note. */
  noteControl(id) {
    for (const control of this.doc.querySelectorAll(".notes-dot, .notes-marker")) {
      if (control.getAttribute("data-id") === id) return control;
    }
    return undefined;
  }

  /**
   * Brightens a note's passage while its marker is hovered or focused: a highlight takes one stronger shade of its own
   * colour, and an underline a neutral shade under its line.
   */
  hover(id) {
    const { win } = this;
    this.hovered = id;
    for (const name of HOVER_NAMES) win.CSS.highlights.delete(name);
    const entry = id === undefined ? undefined : this.drawn.find((drawn) => drawn.item.id === id);
    if (!entry) return;
    const highlight = new win.Highlight(entry.range);
    highlight.priority = 2;
    win.CSS.highlights.set(hoverName(entry.item, this.lines), highlight);
  }

  /** The number of each noted highlight the page draws, in the order the notes panel lists them, from 1. */
  noteNumbers() {
    const numbers = new Map();
    for (const item of this.ordered()) {
      const place = this.placed.get(item.id);
      if (item.note && place && place.status !== "lost" && this.drawn.some((entry) => entry.item.id === item.id)) {
        numbers.set(item.id, numbers.size + 1);
      }
    }
    return numbers;
  }

  /**
   * Takes every dot out of the article and joins the text nodes each one split. The article's own mutation records are
   * dropped, because the change is this script's, and the chapter's text model is read again.
   */
  clearDots() {
    let removed = false;
    for (const dot of this.article.querySelectorAll(".notes-dot")) {
      const before = dot.previousSibling;
      const after = dot.nextSibling;
      dot.remove();
      removed = true;
      // Only the two text nodes the dot split are joined again, never any other text node in the parent.
      if (before?.nodeType === 3 && after?.nodeType === 3) {
        before.appendData(after.data);
        after.remove();
      }
    }
    // A paint reads the DOM as it is now, so records a script left before it are covered by this paint, and records
    // from the changes above are this script's own.
    const pending = this.observer.takeRecords().length > 0;
    if (removed || pending) this.model = undefined;
  }

  /**
   * Draws one speech-bubble marker in the margin for each noted highlight, level with the passage's first line, in the
   * gutter beside the article. Nothing is added to the article. The markers live in their own container, in page
   * coordinates; two that begin close together are stacked so they never overlap.
   */
  layoutMarkers() {
    const { win, doc } = this;
    const numbers = this.noteNumbers();
    const column = this.columnRight();
    const width = doc.documentElement.clientWidth || win.innerWidth;
    const placed = [];
    for (const { item, range } of this.drawn) {
      const number = numbers.get(item.id);
      const first = [...range.getClientRects()][0];
      if (number === undefined || !first) continue;
      // Beside the passage's own block when that runs past the column, such as a table, and never off the window.
      const startNode = range.startContainer;
      const block = (startNode.nodeType === 1 ? startNode : startNode.parentElement)?.closest(BLOCK);
      const edge = Math.max(column, block ? block.getBoundingClientRect().right : 0);
      const left = Math.min(edge + MARKER_GAP, width - MARKER_SIZE - 4);
      placed.push({ item, number, left, top: first.top + first.height / 2 - MARKER_SIZE / 2 });
    }
    placed.sort((a, b) => a.top - b.top || a.number - b.number);
    // A marker that is already in place is moved, not replaced, so one that has focus or the pointer keeps it.
    const existing = new Map([...this.markers.children].map((marker) => [marker.getAttribute("data-id"), marker]));
    const markers = [];
    let floor = Number.NEGATIVE_INFINITY;
    for (const { item, number, left, top } of placed) {
      const y = Math.max(top, floor);
      floor = y + MARKER_SIZE + 4;
      let marker = existing.get(item.id);
      if (!marker) {
        marker = element(doc, "button", {
          type: "button",
          className: "notes-marker",
          "data-id": item.id,
          "data-notes-ui": true,
        });
        marker.append(bubble(doc));
      }
      marker.setAttribute("aria-label", noteLabel(number, item));
      marker.setAttribute("data-n", String(number));
      marker.setAttribute("data-color", markOf(item).color);
      marker.setAttribute("data-kind", markOf(item).kind);
      // Set through the CSSOM, which the content security policy allows where a style attribute would be blocked.
      marker.style.left = `${Math.round(left + win.scrollX)}px`;
      marker.style.top = `${Math.round(y + win.scrollY)}px`;
      markers.push(marker);
    }
    // Only a change in the set of markers or their order touches the container, which keeps the focus where it is.
    const same =
      markers.length === this.markers.children.length &&
      markers.every((marker, i) => marker === this.markers.children[i]);
    if (!same) {
      const focusedId = this.focusedNoteId();
      this.markers.replaceChildren(...markers);
      if (focusedId !== undefined) this.noteControl(focusedId)?.focus({ preventScroll: true });
    }
  }

  /**
   * Puts a numbered dot right after the last word of each noted passage, as an inline element the line reserves room
   * for, so it never sits on a character. The dot holds no text (its number is generated content), is skipped by the
   * chapter's text model, and stays out of Pagefind's index, copy and paste and every stored anchor. It goes after an
   * inline element the passage ends in, such as a link, never inside it.
   */
  placeDots() {
    const { doc } = this;
    const numbers = this.noteNumbers();
    let placed = false;
    // Highest number first, so two dots that land at one point read in number order after the later ones are inserted.
    const noted = this.drawn.filter(({ item }) => numbers.has(item.id));
    noted.sort((a, b) => (numbers.get(b.item.id) ?? 0) - (numbers.get(a.item.id) ?? 0));
    for (const { item, range } of noted) {
      const number = numbers.get(item.id);
      const dot = element(doc, "span", {
        className: "notes-dot",
        role: "button",
        tabindex: "0",
        "aria-label": noteLabel(number, item),
        "data-id": item.id,
        "data-n": String(number),
        "data-color": markOf(item).color,
        "data-kind": markOf(item).kind,
        "data-notes-ui": true,
        "data-pagefind-ignore": true,
      });
      const point = range.cloneRange();
      point.collapse(false);
      this.outOfInline(point);
      point.insertNode(dot);
      placed = true;
    }
    // The dots split text nodes, so the model's node list is stale; the text it joins is the same.
    const others = this.observer.takeRecords().length > 0;
    if (placed || others) this.model = undefined;
  }

  /**
   * Moves a collapsed point out of every inline element the passage ends at the end of, so a dot never lands in a link
   * or in code. Trailing text that is white space only, or that the text model skips (a glossary card), is no content.
   */
  outOfInline(point) {
    let node = point.endContainer;
    const length = node.nodeType === 3 ? node.data.length : node.childNodes.length;
    if (point.endOffset < length) return;
    while (node !== this.article) {
      const parent = node.parentElement;
      if (!parent || parent === this.article || parent.matches(BLOCK) || !parent.matches(INLINE)) break;
      let more = false;
      for (let next = node.nextSibling; next && !more; next = next.nextSibling) {
        more = next.nodeType === 3 ? next.data.trim() !== "" : next.nodeType === 1 && !next.matches(NOT_TEXT);
      }
      if (more) return;
      node = parent;
      point.setStartAfter(node);
      point.collapse(true);
    }
    // A button inside a heading would become part of its accessible name, so a dot goes after the heading.
    const heading = (node.nodeType === 1 ? node : node.parentElement)?.closest("h2, h3, h4");
    if (heading && this.article.contains(heading)) {
      point.setStartAfter(heading);
      point.collapse(true);
    }
  }

  /** The highlight that paints on top where the point falls inside a range's rectangles, within two pixels. */
  hit(x, y) {
    const slack = 2;
    let best;
    for (const entry of this.drawn) {
      const inside = [...entry.range.getClientRects()].some(
        (rect) =>
          x >= rect.left - slack && x <= rect.right + slack && y >= rect.top - slack && y <= rect.bottom + slack,
      );
      if (inside && (!best || entry.rank >= best.rank)) best = entry;
    }
    return best;
  }

  /** A click on a highlight or a note dot opens the popover; a click on a link, a control or a drag does not. */
  onClick(event) {
    const { win } = this;
    const target = event.target;
    if (!this.canPop || this.dialog.open || event.defaultPrevented || event.button > 0) return;
    // A moved box stays open with its draft while the reader clicks around the page, so a click opens no other mark.
    if (this.popFree) return;
    if (typeof target?.closest !== "function") return;
    const marker = target.closest(".notes-dot, .notes-marker");
    if (!marker && target.closest("[data-notes-ui]")) return;
    if (!marker) {
      if (!this.article.contains(target)) return;
      if (target.closest("a[href], button, input, textarea, select, summary, label, [role='button']")) return;
      if (win.getSelection()?.isCollapsed === false) return;
    }
    const entry = marker
      ? this.drawn.find((drawn) => drawn.item.id === marker.getAttribute("data-id"))
      : this.hit(event.clientX, event.clientY);
    if (!entry) return;
    // A marker is a button, so Enter and Space reach it as a click with no pointer detail.
    this.popFromKey = marker !== null && event.detail === 0;
    this.openPop(entry);
  }

  /**
   * Enter or Space on a focused note dot opens the popover, as a click does. Enter acts on keydown and Space on keyup,
   * like a button, so the keyup of a Space that opened the popover never lands on a colour button inside it.
   */
  onDotKey(event) {
    const target = event.target;
    if (typeof target?.closest !== "function") return;
    const dot = target.closest(".notes-dot");
    const down = event.type === "keydown";
    if (!dot || !this.canPop || this.dialog.open || this.popFree) return;
    if (event.key === " " && down) event.preventDefault();
    if (!(down ? event.key === "Enter" : event.key === " ")) return;
    const entry = this.drawn.find((drawn) => drawn.item.id === dot.getAttribute("data-id"));
    if (!entry) return;
    event.preventDefault();
    this.popFromKey = true;
    this.openPop(entry);
  }

  /** Whether the window is narrow enough that the popover is a bottom sheet. */
  isSheet() {
    return typeof this.win.matchMedia === "function" && this.win.matchMedia(SHEET_QUERY).matches;
  }

  /**
   * Opens the popover on a selection and moves focus into it (`focusOffer`). A passage already marked offers its own
   * mark, whose choices change it at once, as a click on it does.
   * A new passage gets a draft: a mark in the kind, colour and style the reader picked last, which is never stored
   * until Save. Save stores it with the note, or as a plain mark when the field is empty, and every other way of
   * closing drops it. Storing nothing until Save means Cancel, Escape and a click outside have nothing to undo, and
   * another tab never sees a mark the reader has not kept. `problem` says why the passage cannot be marked, such as a
   * selection past the length limit, and the popover then offers only Cancel.
   */
  offer(range, existing, problem, selected) {
    const pending = this.pending;
    const entry = existing ? this.drawn.find((drawn) => drawn.item.id === existing.id) : undefined;
    if (entry) {
      // The popover already open on this mark, which focus had left, takes the selection over again.
      if (this.popOpen && this.popFromSelection && this.popId === entry.item.id) {
        this.popRange = range;
        this.popSelection = selected;
        this.placePop();
        this.focusOffer();
        return;
      }
      this.openPop(entry, false, { offer: true, range, selected });
      return;
    }
    // A draft the popover already shows, which focus had left, follows a new selection, keeping its mark.
    const before = this.popOpen && this.popFromSelection ? this.draft : undefined;
    const mark = before ? markOf(before) : this.currentMark();
    this.draft = { anchor: pending?.anchor, ...mark, picked: before?.picked === true, problem };
    // A draft drawn before, which a new selection replaces, is taken off the page.
    if (before?.held) this.paint();
    this.openPop(undefined, false, { offer: true, range, selected });
  }

  /**
   * Takes the selection over as a selection's popover opens: the selection is cleared, so the draft shows in the text
   * in its own colour and style and follows every choice from then on. `draft.held` means a draft is drawn on the page;
   * `paint`, `offer` and `endPop` read it before the popover's own state resets.
   */
  hold() {
    if (!this.popOpen || !this.popFromSelection) return;
    // The selection is cleared only while it is still in the article: once the field has focus it holds the caret.
    const selection = this.win.getSelection();
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined;
    if (range && this.article.contains(range.commonAncestorContainer)) this.clearSelection();
    if (this.popId === undefined && this.draft?.anchor && !this.draft.held) {
      this.draft.held = true;
      this.paint();
    }
  }

  /**
   * Opens the popover for a highlight, or for the draft when `entry` is undefined: under the passage on a wide window,
   * as a bottom sheet on a narrow one. Focus goes to the note field when the popover is for writing, and otherwise to
   * the checked colour. `editing` opens a saved note's field at once, as Edit in the panel does. With `offer` the
   * selection opened it on `range`: the page does not scroll, and `focusOffer` decides where focus goes.
   */
  openPop(target, editing = false, options = {}) {
    const { win } = this;
    const offer = options.offer === true;
    let entry = target;
    // A moved box gives way, as Cancel would, to a highlight opened from the notes panel. Dropping its draft redraws
    // the highlights, so the entry is found again among the new ones.
    if (this.popFree) {
      this.closePop();
      entry = target && this.drawn.find((drawn) => drawn.item.id === target.item.id);
      if (target && !entry) return;
    }
    // A highlight opened while a new mark is being made replaces the new mark, which is dropped as Cancel drops it.
    if (entry && this.draft) {
      const drawn = this.draft.held === true;
      this.draft = undefined;
      if (drawn) {
        this.paint();
        entry = this.drawn.find((other) => other.item.id === target.item.id);
        if (!entry) return;
      }
    }
    const item = entry?.item;
    const range = options.range ?? (entry ? entry.range : this.draftRange);
    if ((!item && !this.draft) || !range) return;
    this.closedPop = undefined;
    this.popId = item?.id;
    this.popReturnId = item?.id;
    this.popFromSelection = offer;
    if (offer) this.restored = undefined;
    // A copy of the highlight as it was when the popover opened, so a Save after another tab deleted it can add it back.
    this.popItem = item ? { ...item } : undefined;
    this.popMessage.textContent = "";
    this.popCopy.hidden = true;
    this.popEditing = editing && item !== undefined && item.note !== "";
    this.popField.value = item?.note ?? "";
    const sheet = this.isSheet();
    this.pop.toggleAttribute("data-sheet", sheet);
    this.arrangePop(sheet);
    this.pop.style.transform = "";
    this.renderPop();
    if (!this.popOpen) this.resetPopoverMode();
    try {
      if (!this.popOpen) this.pop.showPopover();
    } catch {
      return;
    }
    this.popOpen = true;
    this.popRange = range;
    this.popBlock = blockAround(range.startContainer);
    this.popSelection = offer ? options.selected : undefined;
    this.sheetKey = undefined;
    if (sheet) {
      this.pop.style.top = "";
      this.pop.style.left = "";
      this.layoutSheet();
      // Fonts or the note's text may still change the sheet's height after the first frame.
      win.requestAnimationFrame?.(() => {
        if (this.popOpen && this.popRange === range) this.revealPassage();
      });
    } else {
      // A passage the reader cannot see, such as one scrolled away before Edit in the panel, is brought into view
      // first, so the popover opens beside it rather than hidden. The passage itself is scrolled to, not its block,
      // which can be taller than the window, and it lands below the sticky header.
      if (!offer) this.showPassage(range, true);
      this.placePop();
    }
    if (offer) {
      this.focusOffer();
      return;
    }
    // iOS Safari opens the keyboard only for a focus() made inside the tap that asked for it, so the field takes focus
    // here, synchronously, and never after a timer or a transition. A keyboard reader who opened a plain highlight from
    // its marker starts on the colours, as before; Edit always starts in the field.
    const writing = this.popEditing || item === undefined || item.note === "";
    if (writing && (!this.popFromKey || editing)) this.focusField();
    else this.focusPick();
  }

  /** Switches an open popover between the sheet and the popover under the passage, leaving its content alone. */
  relayoutPop(sheet) {
    // A sheet is never free: it sits on the bottom edge and closes on a tap outside, as on a phone.
    if (sheet && this.popFree) this.unfree();
    // Moving the parts would blur the one with focus, so it gets focus back after.
    const active = this.doc.activeElement;
    this.pop.toggleAttribute("data-sheet", sheet);
    this.arrangePop(sheet);
    if (active && active !== this.doc.activeElement && this.pop.contains(active)) active.focus({ preventScroll: true });
    this.pop.style.transform = "";
    this.sheetKey = undefined;
    if (sheet) {
      this.pop.removeAttribute("data-side");
      // A sheet always shows, so a popover hidden with its passage shows again, with the focus it had.
      this.setOffscreen(false);
      this.pop.style.top = "";
      this.pop.style.left = "";
      this.layoutSheet();
    } else {
      this.pop.removeAttribute("data-compact");
      this.pop.style.removeProperty("--notes-sheet-bottom");
      this.pop.style.removeProperty("--notes-sheet-max");
      this.placePop();
    }
  }

  /**
   * Places the popover under the passage's last line, or above its first when the window has no room below. It is
   * clamped to the reading column and to the window, and placed again whenever the page scrolls or the window resizes,
   * so it stays with its passage. The sheet lays itself out instead.
   */
  placePop() {
    if (!this.popOpen || this.pop.hasAttribute("data-sheet")) return;
    // A free box stays where the reader put it, whatever the page does; only a smaller window moves it, to stay inside.
    if (this.popFree) {
      const box = this.pop.getBoundingClientRect();
      this.placeFree(box.left, box.top);
      return;
    }
    const { win, doc } = this;
    const rects = [...(this.popRange?.getClientRects?.() ?? [])];
    const first = rects[0];
    const last = rects[rects.length - 1];
    if (!first || !last) return;
    // The phone toolbar covers the window's foot while it shows, so the popover stops above it.
    const height = win.innerHeight - this.toolbarClear();
    const gap = 8;
    // The sticky header covers the window's top while it shows, so it is the top limit, and a passage under it is away.
    const clear = this.headerClear();
    const limit = gap + clear;
    // While the passage is scrolled out of the window the popover is hidden, still open and holding what the reader
    // wrote, so it never sits over unrelated text; it shows again, with focus back in it, when the passage returns.
    const away = last.bottom < clear || first.top > height;
    this.setOffscreen(away);
    if (away) return;
    const box = this.pop.getBoundingClientRect();
    const width = doc.documentElement.clientWidth || win.innerWidth;
    const below = last.bottom + gap;
    const above = first.top - gap - box.height;
    const fitsBelow = below + box.height <= height - gap;
    const fitsAbove = above >= limit;
    // With room on neither side, the side with more room wins and the window's edge clamps it.
    const side = fitsBelow || (!fitsAbove && height - last.bottom >= first.top) ? "below" : "above";
    const top = Math.max(limit, Math.min(side === "below" ? below : above, height - box.height - gap));
    const column = (this.article.querySelector("p") ?? this.article).getBoundingClientRect();
    const inColumn = Math.max(column.left, Math.min(last.left, column.right - box.width));
    const left = Math.max(gap, Math.min(inColumn, width - box.width - gap));
    this.pop.setAttribute("data-side", side);
    // Set through the CSSOM, which the content security policy allows; a style attribute in markup it would block.
    this.pop.style.top = `${Math.round(top)}px`;
    this.pop.style.left = `${Math.round(left)}px`;
  }

  /**
   * A press on the grip starts a drag with a mouse or a pen; a finger never moves the box, since a touch screen shows
   * the sheet. The press is cancelled, so focus stays where it was, in the field for a draft, and no text is selected.
   * The box moves once the pointer has travelled a few pixels, so a click or a double-click on the grip moves nothing.
   */
  startMove(event) {
    if (event.button !== 0 || event.pointerType === "touch" || !this.popOpen || this.pop.hasAttribute("data-sheet"))
      return;
    event.preventDefault();
    const box = this.pop.getBoundingClientRect();
    this.move = { id: event.pointerId, x: event.clientX, y: event.clientY, left: box.left, top: box.top, moved: false };
    try {
      this.popGrip.setPointerCapture?.(event.pointerId);
    } catch {
      // A pointer the browser no longer tracks cannot be captured; its moves still reach the grip while over it.
    }
  }

  /** Moves the box with the pointer, freeing it on the first move past the threshold. */
  onMove(event) {
    const move = this.move;
    if (!move || event.pointerId !== move.id) return;
    // A button let go where the grip never heard it, such as outside the window, ends the drag.
    if (event.buttons === 0) {
      this.endMove();
      return;
    }
    const dx = event.clientX - move.x;
    const dy = event.clientY - move.y;
    if (!move.moved) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      move.moved = true;
      this.freePop();
      this.pop.toggleAttribute("data-dragging", true);
      try {
        // Freeing the box shows it again as a manual popover, which can drop the capture; it is taken again here.
        this.popGrip.setPointerCapture?.(event.pointerId);
      } catch {
        // As in startMove.
      }
    }
    this.placeFree(move.left + dx, move.top + dy);
  }

  /** Ends a drag, wherever the pointer is let go. */
  endMove(event) {
    if (!this.move || (event && event.pointerId !== this.move.id)) return;
    this.move = undefined;
    this.pop.removeAttribute("data-dragging");
  }

  /** The arrow keys on the grip move the box 16px at a time, and Home puts it back under its passage. */
  onGripKey(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || this.pop.hasAttribute("data-sheet")) return;
    if (event.key === "Home") {
      event.preventDefault();
      this.dockPop();
      return;
    }
    const step = GRIP_STEP;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!by) return;
    event.preventDefault();
    const box = this.pop.getBoundingClientRect();
    this.freePop();
    this.placeFree(box.left + by[0], box.top + by[1]);
  }

  /**
   * Frees the box: it stays where the reader puts it while the page scrolls, never hides with its passage, and closes
   * only through closeEditor, on Escape, Cancel, Save note or Remove. A popover="auto" closes on any click outside and
   * no event can stop that, so a free box becomes popover="manual"; the browser hides a popover whose attribute changes,
   * so it is shown again at once, keeping its content, and focus goes back where it was. The live region says so once.
   */
  freePop() {
    if (this.popFree || !this.popOpen) return;
    this.popFree = true;
    this.pop.toggleAttribute("data-free", true);
    this.pop.removeAttribute("data-side");
    this.setOffscreen(false);
    this.setPopoverMode("manual");
    this.say("Note moved. It stays here until you close it. Home puts it back under its passage.");
  }

  /**
   * Puts a free box back under its passage, as a popover that closes on a click outside again. A passage scrolled
   * away meanwhile is brought back into view first, so the box shows beside it rather than hiding with it.
   */
  dockPop() {
    if (!this.popFree) return;
    this.unfree();
    if (this.popRange) this.showPassage(this.popRange, true);
    this.placePop();
    this.say("Note back under its passage.");
  }

  /**
   * Ends a free box's freedom, without placing it: the caller puts it under its passage or lays out the sheet. The box
   * becomes popover="auto" again, so a click outside closes it, unless another popover or the notes panel is open:
   * showing an auto popover closes every other auto popover, such as the reading panel the reader is using. Then it
   * stays manual, closing only on Escape and its buttons, until it closes, when resetPopoverMode makes it auto.
   */
  unfree() {
    this.clearFree();
    if (!this.otherLayerOpen()) this.setPopoverMode("auto");
  }

  /** Clears what makes a box free and any drag in progress, leaving its popover attribute to the caller. */
  clearFree() {
    this.popFree = false;
    this.move = undefined;
    this.pop.removeAttribute("data-free");
    this.pop.removeAttribute("data-dragging");
  }

  /** Whether another popover, such as the reading panel or the theme list, or the notes panel is open on the page. */
  otherLayerOpen() {
    if (this.dialog.open) return true;
    try {
      return [...this.doc.querySelectorAll(":popover-open")].some((other) => other !== this.pop);
    } catch {
      // A browser that cannot match :popover-open has no popover open but this one's.
      return false;
    }
  }

  /**
   * Whether the sticky header's menu or search panel is open. Neither is a popover: src/scripts/header.ts opens each
   * from its button and marks it open with the button's aria-expanded, which it also reads to answer Escape, so this
   * reads the same state.
   */
  headerOverlayOpen() {
    return this.doc.querySelector(HEADER_OVERLAY_OPEN) !== null;
  }

  /** A closed popover is always `popover="auto"` again, so the next one opens light-dismissable, as before. */
  resetPopoverMode() {
    if (!this.popOpen && this.pop.getAttribute("popover") !== "auto") this.pop.setAttribute("popover", "auto");
  }

  /**
   * Changes the popover's kind while it is open. The browser hides it as the attribute changes, firing beforetoggle,
   * which `switching` tells the listeners to ignore, and the popover is shown again in the same task, so nothing is
   * painted in between and nothing in it is cleared.
   */
  setPopoverMode(mode) {
    if (this.pop.getAttribute("popover") === mode) return;
    const active = this.doc.activeElement;
    const inside = active && this.pop.contains(active) ? active : undefined;
    this.switching = true;
    try {
      this.pop.setAttribute("popover", mode);
      if (this.popOpen && !this.pop.matches?.(":popover-open")) this.pop.showPopover();
    } catch {
      // A browser that cannot show it again leaves it as it is; closeEditor still closes it.
    } finally {
      this.switching = false;
    }
    if (inside?.isConnected && this.doc.activeElement !== inside) inside.focus({ preventScroll: true });
  }

  /** Sets a free box's place, kept 8px inside the window, so its grip can always be reached. */
  placeFree(left, top) {
    const { win, doc } = this;
    const box = this.pop.getBoundingClientRect();
    const gap = 8;
    const width = doc.documentElement.clientWidth || win.innerWidth;
    const x = Math.max(gap, Math.min(left, width - box.width - gap));
    const y = Math.max(gap, Math.min(top, win.innerHeight - box.height - gap));
    this.pop.style.left = `${Math.round(x)}px`;
    this.pop.style.top = `${Math.round(y)}px`;
  }

  /**
   * Hides the popover while its passage is away, or shows it again. Hiding remembers what had focus in it, since a
   * browser drops focus from a hidden element, and showing gives that focus back when nothing else has taken it.
   */
  setOffscreen(away) {
    if (away === this.pop.hasAttribute("data-offscreen")) return;
    if (away) {
      const active = this.doc.activeElement;
      this.hiddenFocus = this.pop.contains(active) ? active : undefined;
    }
    this.pop.toggleAttribute("data-offscreen", away);
    if (away) return;
    const back = this.hiddenFocus;
    this.hiddenFocus = undefined;
    if (back?.isConnected && this.pop.contains(back) && this.isFocusOnPage()) back.focus({ preventScroll: true });
  }

  /**
   * How much of the window's top the sticky header covers: its height (`--header-height`) while it shows, and 0 while
   * a phone's header is slid away (`data-header-hidden` on the root) or on a page without one.
   */
  headerClear() {
    return this.doc.documentElement.hasAttribute("data-header-hidden") ? 0 : this.headerHeight();
  }

  /**
   * How much of the window's foot the phone toolbar covers (src/components/SiteHeader.astro): its height while it
   * shows, and 0 while it is slid away with the header, stepped aside for a field or the sheet, or not drawn at all.
   */
  toolbarClear() {
    const bar = this.doc.querySelector("[data-tool-bar]");
    if (!bar || this.doc.documentElement.hasAttribute("data-header-hidden")) return 0;
    const style = this.win.getComputedStyle?.(bar);
    if (!style || style.display === "none" || style.visibility === "hidden") return 0;
    return bar.getBoundingClientRect().height;
  }

  /** The sticky header's height, `--header-height`, whether it shows or not, or 0 on a page without one. */
  headerHeight() {
    const root = this.doc.documentElement;
    const value = Number.parseFloat(this.win.getComputedStyle?.(root)?.getPropertyValue("--header-height") ?? "");
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  /** Whether focus rests on the page itself rather than on a control. */
  isFocusOnPage() {
    const active = this.doc.activeElement;
    return !active || active === this.doc.body || active === this.doc.documentElement;
  }

  /**
   * Gives focus to a radio in the popover's head, named as `<group>:<value>` such as "color:teal" or "kind:underline",
   * or with no name to the checked colour, the one stop the colour group has in the tab order.
   */
  focusPick(pick) {
    const target = pick
      ? this.popHead.querySelector(`[data-pick="${pick}"]`)
      : this.popColors.querySelector("[aria-checked='true']");
    (target ?? this.popColors.querySelector("button"))?.focus({ preventScroll: true });
  }

  /**
   * Takes the selection over as a selection's popover opens (`hold`) and moves focus into the popover, so the passage
   * shows its draft mark in place of the selection. After a mouse, pen or keyboard selection focus goes to the field,
   * so the reader can type the note at once. After a finger's it goes to the popover itself, the sheet on a phone: the
   * field could raise the on-screen keyboard over half the screen for a reader who may want only a highlight, and a tap
   * in the field raises it when they want to write. Keeping the selection was no option there, since WebKit clears it
   * when the popover takes focus.
   */
  focusOffer() {
    this.popFromKey = this.lastInput === "key";
    this.hold();
    const touch = this.byTouch();
    // The popover takes focus only for this, so a later press on its padding cannot take focus from the field.
    if (touch) this.pop.setAttribute("tabindex", "-1");
    const target = this.focusTarget(touch);
    // A popover hidden with a passage out of the window takes focus when the passage comes back (setOffscreen).
    if (this.pop.hasAttribute("data-offscreen")) this.hiddenFocus = target;
    else if (target === this.popField) this.focusField();
    else target?.focus({ preventScroll: true });
  }

  /**
   * Where focus goes in a selection's popover: the popover itself for a finger, otherwise the field, Cancel when the
   * passage cannot be marked, or the checked colour on a mark whose note shows.
   */
  focusTarget(touch) {
    if (touch) return this.pop;
    if (!this.popField.hidden && !this.popField.disabled) return this.popField;
    if (this.popSave.hidden && !this.popCancel.hidden) return this.popCancel;
    return this.popColors.querySelector("[aria-checked='true']") ?? this.popColors.querySelector("button") ?? undefined;
  }

  /** Puts focus in the note field with the caret after its text, without scrolling the page. */
  focusField() {
    this.popField.focus({ preventScroll: true });
    const end = this.popField.value.length;
    this.popField.setSelectionRange?.(end, end);
  }

  /**
   * Keeps the field in view inside the sheet. The on-screen keyboard shrinks the visual viewport after the field took
   * focus, so this runs on that resize, not at the tap. It scrolls the sheet, never the page.
   */
  showField() {
    if (!this.popOpen || !this.pop.hasAttribute("data-sheet") || this.doc.activeElement !== this.popField) return;
    this.popField.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  /**
   * Sizes the bottom sheet to the visual viewport: its bottom edge is the viewport's, its height at most half of the
   * viewport's (a little more when the viewport is as short as a phone with its keyboard open, where the quotation is
   * hidden to make room), and it scrolls inside itself past that.
   */
  layoutSheet() {
    const { win } = this;
    if (!this.popOpen || !this.pop.hasAttribute("data-sheet")) return;
    const visual = win.visualViewport;
    const usable = visual && visual.height > 0;
    const height = usable ? visual.height : win.innerHeight;
    const lifted = usable ? Math.max(0, win.innerHeight - visual.height - visual.offsetTop) : 0;
    const compact = height < COMPACT_HEIGHT;
    this.pop.toggleAttribute("data-compact", compact);
    this.pop.style.setProperty("--notes-sheet-bottom", `${Math.round(lifted)}px`);
    this.pop.style.setProperty("--notes-sheet-max", `${Math.floor(height * (compact ? 0.55 : 0.5))}px`);
    // A keyboard that opens or closes changes the viewport's height, and the passage is brought back above the sheet.
    // The key leaves out the lift: it includes the visual viewport's offset, which iOS changes while it pans for the
    // keyboard, and a reveal that scrolled the page would then change it and scroll again.
    const key = `${Math.round(height)}/${compact}`;
    if (key !== this.sheetKey) {
      this.sheetKey = key;
      this.revealPassage();
    }
  }

  /**
   * Scrolls the page, when the sheet covers the highlighted passage, so the passage shows above the sheet. A passage of
   * several lines is judged by its last line, and the scroll stops short of pushing its first line off the window.
   */
  revealPassage() {
    const { win } = this;
    const rects = [...(this.popRange?.getClientRects?.() ?? [])];
    if (rects.length === 0 || typeof win.scrollBy !== "function") return;
    const first = rects[0];
    const last = rects[rects.length - 1];
    const sheetTop = this.pop.getBoundingClientRect().top;
    const gap = 16;
    const needed = last.bottom - (sheetTop - gap);
    if (needed <= 0) return;
    // The passage's first line stays below the sticky header while it shows.
    win.scrollBy(0, Math.max(0, Math.min(needed, first.top - gap - this.headerClear())));
  }

  /**
   * What the popover is open on: the stored highlight, or the draft of a new one, which has no note and is not stored.
   */
  popSubject() {
    if (this.popId === undefined) {
      const draft = this.draft;
      return draft ? { ...draft, quote: draft.anchor?.quote ?? "", note: "", stored: false } : undefined;
    }
    const item = this.items.find((other) => other.id === this.popId);
    return item ? { ...item, stored: true, lost: this.placed.get(item.id)?.status === "lost" } : undefined;
  }

  /**
   * The popover's kind, the mark in words, colours, styles, quotation, note or note field, and actions for the mark it
   * is open on. The colours are the kind's own, so stone shows only for an underline, and the styles show only for one.
   * All text is set as text, never as HTML. A new mark, a plain highlight and a note being edited show the field, the keys
   * and the count of characters, with Save and Cancel; a stored mark adds Share and Remove and shows its passage as a
   * quotation, which a new mark leaves out because its passage is the selection beside it. A new mark that cannot be
   * made, past the length limit or the cap, says why and offers only Cancel.
   */
  renderPop() {
    const subject = this.popSubject();
    if (!subject) return;
    const writing = !subject.stored || this.popEditing || subject.note === "";
    const blocked = !subject.stored && Boolean(subject.problem);
    const mark = markOf(subject);
    this.pop.setAttribute("aria-label", subject.stored ? KIND_LABELS[mark.kind] : "Mark the selection");
    this.pop.setAttribute("aria-describedby", "notes-pop-mark");
    this.popMark.textContent = markLabel(mark);
    this.popQuote.hidden = !subject.stored;
    this.popQuote.textContent = subject.quote;
    // The full passage is the tooltip, since the quotation is clamped to a few lines.
    this.popQuote.setAttribute("title", subject.quote);
    this.popQuote.setAttribute("data-color", mark.color);
    this.popQuote.setAttribute("data-kind", mark.kind);
    this.popNote.textContent = subject.note;
    this.popNote.hidden = writing;
    this.popField.hidden = !writing || blocked;
    this.popField.setAttribute("placeholder", subject.stored ? "Add a note…" : "Add a note (optional)");
    this.popField.setAttribute("aria-label", subject.stored ? "Note" : "Note (optional)");
    this.popMeta.hidden = !writing || blocked;
    this.updatePopCount();
    this.popKinds.replaceChildren(...KINDS.map((kind) => this.radio("kind", kind, mark.kind === kind)));
    const colors = colorsFor(mark.kind);
    this.popColors.setAttribute("aria-label", `${KIND_LABELS[mark.kind]} colour`);
    this.popColors.replaceChildren(
      ...colors.map((color) => this.radio("color", color, mark.color === color, mark.kind)),
    );
    this.popStyles.hidden = mark.kind !== "underline";
    this.popStyles.replaceChildren(...STYLES.map((style) => this.radio("style", style, style === mark.style)));
    for (const radio of this.popHead.querySelectorAll("[role='radio']")) radio.disabled = blocked;
    this.popEdit.hidden = writing;
    this.popSave.hidden = !writing || blocked;
    this.popSave.textContent = subject.stored ? "Save note" : "Save";
    this.popCancel.hidden = !writing;
    this.popShare.hidden = !subject.stored || subject.lost;
    this.popRemove.hidden = !subject.stored;
    if (blocked) this.popMessage.textContent = subject.problem;
    // The styles row comes and goes with the kind, so a popover flipped above its passage is placed again and never
    // grows over it.
    this.placePop();
  }

  /** The count under the field, such as "45 / 500", which the field names as its description. */
  updatePopCount() {
    this.popCount.textContent = `${this.popField.value.length} / ${MAX_NOTE}`;
  }

  /** Edit turns the note into a field with the note's text in it. */
  editPopped() {
    const item = this.items.find((other) => other.id === this.popId);
    if (!item) return;
    this.popEditing = true;
    this.popField.value = item.note;
    this.renderPop();
    this.focusField();
  }

  /**
   * Save writes the field's text as the highlight's note, from the stored list, so another tab's changes are kept. If
   * the highlight was deleted in another tab, Save adds it back with the note, as the panel's form does. A new note
   * stores its highlight here for the first time, in the colour the reader left checked.
   */
  savePopped() {
    this.reload();
    if (this.foreign) {
      this.showForeign();
      return;
    }
    if (this.popId === undefined && this.draft) {
      this.saveDraft();
      return;
    }
    const note = cleanNote(this.popField.value);
    let item = this.items.find((other) => other.id === this.popId);
    let items;
    if (item) {
      // Nothing changes when the text is the same, so nothing is written or announced.
      if (note === item.note) {
        this.closeEditor("save");
        return;
      }
      const current = item;
      items = this.items.map((other) => (other.id === current.id ? { ...other, note, at: Date.now() } : other));
    } else if (this.popItem) {
      item = this.makeItem(anchorOf(this.popItem), note, this.popItem);
      items = [...this.items, item];
    } else {
      this.say(MESSAGES.gone);
      this.popMessage.textContent = MESSAGES.gone;
      return;
    }
    const before = this.items.find((other) => other.id === this.popId)?.note ?? "";
    const problem = this.commit(items);
    if (problem) {
      this.say(problem);
      this.popMessage.textContent = problem;
      return;
    }
    this.popId = item.id;
    this.popReturnId = item.id;
    this.popMessage.textContent = "";
    if (this.popFromSelection) this.pending = undefined;
    this.closeEditor("save");
    this.say(note === "" && before !== "" ? "Note removed." : "Note saved.");
  }

  /**
   * Stores the draft as a highlight with the field's note. A passage another tab highlighted meanwhile takes the note
   * and the colour instead of a second highlight. A save that fails keeps the popover open with the reason.
   */
  saveDraft() {
    const draft = this.draft;
    if (!draft?.anchor || draft.problem) return;
    const note = cleanNote(this.popField.value);
    const same = this.items.find((other) => sameAnchor(other, draft.anchor));
    let items;
    let id;
    if (same) {
      // An empty field never wipes the other tab's note, and its mark stays unless the reader picked one here.
      id = same.id;
      const picked = draft.picked ? markOf(draft) : { kind: same.kind, color: same.color, style: same.style };
      const kept = { note: note || same.note, ...picked };
      items = this.items.map((other) => (other.id === same.id ? { ...other, ...kept, at: Date.now() } : other));
    } else if (this.items.length >= MAX_HIGHLIGHTS) {
      this.say(MESSAGES.full);
      this.popMessage.textContent = MESSAGES.full;
      return;
    } else {
      const item = this.makeItem(draft.anchor, note, draft);
      id = item.id;
      items = [...this.items, item];
    }
    // The draft is stored from here on, so it is no longer drawn apart from the stored highlights.
    this.draft = undefined;
    const problem = this.commit(items);
    if (problem) {
      this.draft = draft;
      this.paint();
      this.say(problem);
      this.popMessage.textContent = problem;
      return;
    }
    const saved = items.find((other) => other.id === id);
    // The selection is marked, so the panel no longer offers it as Selected text.
    this.pending = undefined;
    this.remember(saved ?? draft);
    this.popReturnId = id;
    this.popMessage.textContent = "";
    this.closeEditor("save");
    this.say(saved?.note ? "Note saved." : markedMessage(saved ?? { ...draft, quote: draft.anchor.quote }));
  }

  /**
   * Brings an open popover up to date after another tab changed the stored notes: the highlight, its colour and its
   * note are read again, a highlight that is gone closes the popover, and text the reader is typing is kept.
   */
  refreshPop() {
    // A draft is not stored, so another tab's change leaves it as it is; its Save looks at the stored list again.
    if (!this.popOpen || this.popId === undefined) return;
    const item = this.items.find((other) => other.id === this.popId);
    if (!item) {
      // A reader who is writing a note keeps the popover, and Save adds the highlight back.
      if (this.popField.value !== (this.popItem?.note ?? "")) return;
      this.closePop();
      return;
    }
    // The field is the reader's while a note is being written or edited, which a plain highlight always is.
    const writing = this.popEditing || (this.popItem?.note ?? "") === "";
    if (!writing) this.popField.value = item.note;
    // Typed text on a highlight that gained a note in another tab stays in the field as an edit, not dropped.
    else if (!this.popEditing && item.note !== "" && this.popField.value.trim() !== "") this.popEditing = true;
    this.popItem = { ...item };
    const active = this.doc.activeElement;
    const pick = this.pop.contains(active) ? active?.getAttribute?.("data-pick") : null;
    this.renderPop();
    // The radios are rebuilt, so one that had focus gets it back.
    if (pick) this.focusPick(pick);
  }

  /**
   * Starts a swipe on the sheet's handle. The sheet follows the finger down; on release it closes if the finger moved
   * more than `SWIPE_CLOSE` pixels and springs back if it moved less. Only the pointer that grabbed the handle counts.
   */
  startSwipe(event) {
    const { win } = this;
    if (!this.pop.hasAttribute("data-sheet")) return;
    // A press on the handle is a swipe, never the start of a text selection or a drag of the text under the sheet,
    // either of which makes the browser cancel the pointer before the sheet has moved.
    event.preventDefault();
    const start = event.clientY;
    const pointer = event.pointerId;
    let distance = 0;
    // Only the pointer that grabbed the handle drives the sheet; another finger's moves and release are ignored.
    const move = (next) => {
      if (next.pointerId !== pointer) return;
      distance = Math.max(0, next.clientY - start);
      this.pop.style.transform = `translateY(${Math.round(distance)}px)`;
    };
    const end = (last) => {
      if (last?.pointerId !== pointer) return;
      win.removeEventListener("pointermove", move);
      win.removeEventListener("pointerup", end);
      win.removeEventListener("pointercancel", end);
      this.pop.style.transform = "";
      if (distance > SWIPE_CLOSE) this.closeEditor("swipe");
    };
    win.addEventListener("pointermove", move);
    win.addEventListener("pointerup", end);
    win.addEventListener("pointercancel", end);
  }

  /**
   * A radio in the popover's head: a kind, a colour or a style, named in text, checked for the mark's own, and in the
   * tab order only when checked, since the arrow keys move between the radios of its group.
   */
  radio(group, value, checked, kind = DEFAULT_KIND) {
    const radio =
      group === "color"
        ? this.swatch(value, kind)
        : element(this.doc, "button", {
            type: "button",
            className: `notes-pop__choice notes-${group}`,
            [`data-${group}`]: value,
            text: group === "kind" ? KIND_LABELS[value] : STYLE_LABELS[value],
          });
    radio.setAttribute("data-pick", `${group}:${value}`);
    radio.setAttribute("role", "radio");
    radio.setAttribute("aria-checked", String(checked));
    radio.setAttribute("tabindex", checked ? "0" : "-1");
    radio.addEventListener("click", () => this.pickMark({ [group]: value }, `${group}:${value}`));
    return radio;
  }

  /**
   * Changes the mark the popover is open on: its kind, colour or style. A draft is redrawn on the page and nothing is
   * stored; a stored mark is stored at once. Choosing what the mark already has changes nothing. A
   * highlight turned stone, which only an underline has, takes amber.
   */
  pickMark(change, pick) {
    const subject = this.popSubject();
    if (!subject) return;
    const before = markOf(subject);
    const next = markOf({ ...before, ...change });
    if (sameMark(next, before)) {
      this.focusPick(pick);
      return;
    }
    if (this.popId !== undefined) {
      const problem = this.setMark(this.popId, next, pick);
      // A passage the selection offered whose mark another tab deleted becomes a new mark again, which Save stores.
      if (problem === MESSAGES.markGone && this.popFromSelection && this.popItem) {
        this.draft = { anchor: anchorOf(this.popItem), ...next, picked: true, held: true };
        this.popId = undefined;
        this.popReturnId = undefined;
        this.popItem = undefined;
        this.paint();
        this.renderPop();
        this.popMessage.textContent = MESSAGES.markGoneSave;
        this.focusPick(pick);
      }
      return;
    }
    if (!this.draft) return;
    this.draft = { ...this.draft, ...next, picked: true };
    this.paint();
    this.renderPop();
    this.focusPick(pick);
  }

  /**
   * The arrow keys, Home and End move between the radios of one group in the popover's head and choose the one they
   * move to.
   */
  onRadioKey(event) {
    const radio = event.target?.closest?.("[role='radio']");
    const group = radio?.closest("[role='radiogroup']");
    if (!radio || !group) return;
    const radios = [...group.querySelectorAll("[role='radio']")];
    const at = radios.indexOf(radio);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    let next;
    if (step !== undefined) next = radios[(at + step + radios.length) % radios.length];
    else if (event.key === "Home") next = radios[0];
    else if (event.key === "End") next = radios[radios.length - 1];
    if (next === undefined) return;
    event.preventDefault();
    next.click();
  }

  /**
   * Gives a stored mark another kind, colour or style, and announces the change. A colour, kind or style this script
   * did not write stays as stored until the reader picks one. `pick` names the radio that keeps focus in the popover.
   * Gives "" when the change is stored, or the message that says why not.
   */
  setMark(id, mark, pick) {
    this.reload();
    if (this.foreign) {
      this.showForeign();
      return MESSAGES.foreign;
    }
    const target = this.items.find((item) => item.id === id);
    if (!target) {
      // Another tab deleted it; the page drops its drawing, so the next pick marks the passage afresh.
      this.paint();
      return MESSAGES.markGone;
    }
    const before = markOf(target);
    const next = markOf(mark);
    // Only what changed is written, so a kind, colour or style a later version stored survives a change to another.
    const patch = Object.fromEntries(
      ["kind", "color", "style"].filter((key) => next[key] !== before[key]).map((key) => [key, next[key]]),
    );
    const problem = this.commit(this.items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    if (problem) {
      this.say(problem);
      this.popMessage.textContent = problem;
      return problem;
    }
    this.remember(next);
    this.say(changeMessage(before, next));
    this.renderPop();
    // The panel redraws its cards with the menu open and focus on the same item, which is now the checked one.
    if (this.dialog.open) this.rerender();
    else if (this.popOpen) this.focusPick(pick ?? `color:${next.color}`);
    return "";
  }

  /** Removes the highlight the popover is open on, and closes the popover. */
  removePopped() {
    this.reload();
    if (this.foreign) {
      this.showForeign();
      return;
    }
    const item = this.items.find((other) => other.id === this.popId);
    if (!item) {
      this.closePop();
      return;
    }
    const problem = this.commit(this.items.filter((other) => other.id !== item.id));
    if (problem) {
      this.say(problem);
      this.popMessage.textContent = problem;
      return;
    }
    this.popReturnId = item.id;
    this.closeEditor("remove");
    const kind = markOf(item).kind === "underline" ? "Underline" : "Highlight";
    this.say(item.note === "" ? `${kind} removed.` : "Note removed.");
  }

  /**
   * The one way the popover closes when the reader closes it: Save, Cancel, Remove, the Close button, a swipe down,
   * Escape and a click outside (`how` names which). It blurs the field, so the on-screen keyboard goes, hides the
   * popover and clears its state, which drops a draft that was never saved and anything typed and not saved. Focus then
   * goes to the note's marker when the popover was opened from the keyboard, is a sheet or was closed with Escape. When
   * no marker is left, after Remove or a new note dropped, a keyboard reader's focus goes to the passage's block. After
   * a mouse close it stays on the page, since a focused margin marker would keep its passage brightened, and after a
   * click outside it stays where the reader clicked. Escape and Cancel on a popover a selection opened give that
   * selection back instead (`giveBack`); a click outside does not, since the click makes a selection of its own. It
   * never scrolls.
   */
  closeEditor(how = "close") {
    if (this.popOpen) {
      // The field gives up focus first, so an on-screen keyboard goes.
      const typing = this.doc.activeElement;
      if (typing && this.pop.contains(typing)) typing.blur?.();
      try {
        this.pop.hidePopover();
      } catch {
        // A popover that is already closed has nothing to do here.
      }
      this.endPop();
      this.resetPopoverMode();
    }
    const closed = this.closedPop;
    this.closedPop = undefined;
    if (!closed) return;
    // Focus never stays in the closed popover, a light dismiss included.
    const inside = this.doc.activeElement;
    if (inside && this.pop.contains(inside)) inside.blur?.();
    const keyboard = closed.fromKey || how === "escape";
    if ((how === "escape" || how === "cancel") && this.giveBack(closed, keyboard)) return;
    const active = this.doc.activeElement;
    const onPage = !active || active === this.doc.body || active === this.doc.documentElement;
    const outside = how === "outside";
    const toMarker = outside ? keyboard && onPage : keyboard || closed.sheet;
    const control = closed.id === undefined ? undefined : this.noteControl(closed.id);
    if (toMarker && control) {
      control.focus({ preventScroll: true });
      return;
    }
    if (toMarker && keyboard && closed.block?.isConnected) this.focusBlock(closed.block);
    // A pointer close leaves no marker focused, so no passage stays brightened by a focus that is gone.
    this.hoverSources.focus = undefined;
    this.hover(this.hoverSources.pointer);
  }

  /**
   * Gives back the selection a popover opened on, after Escape or Cancel, so the reader can extend or copy it as if the
   * popover had never opened. Focus goes back to the page: to the passage's block after a keyboard close, so the
   * keyboard continues from there, and nowhere after a click. The selection given back opens no popover again until it
   * changes, or until the reader presses Alt+Shift+N. Gives false when the passage is no longer in the page.
   */
  giveBack(closed, keyboard) {
    const selected = closed.selection;
    // The positions survive a redraw, which splits and joins the article's text nodes around a note's dot.
    const range = selected && rangeIn(this.doc, this.chapter(), { status: "found", ...selected });
    if (!range) return false;
    this.restored = { ...selected };
    // Focus moves first: giving focus to the block after the selection could move the selection.
    if (keyboard && closed.block?.isConnected) this.focusBlock(closed.block);
    try {
      const selection = this.win.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    } catch {
      // A browser that refuses the range leaves the page without a selection, as a close without one would.
    }
    this.hoverSources.focus = undefined;
    this.hover(this.hoverSources.pointer);
    return true;
  }

  /**
   * Clears the popover's state as it closes, however it closes: the browser's light dismiss reaches it through
   * beforetoggle, and closeEditor and closePop call it. What closeEditor needs to move focus is kept in `closedPop`.
   * A draft that was never saved goes with it, so cancelling a new note leaves no highlight. Calling it twice is safe.
   */
  endPop() {
    if (this.popOpen) {
      this.closedPop = {
        id: this.popReturnId ?? this.popId,
        fromKey: this.popFromKey,
        sheet: this.pop.hasAttribute("data-sheet"),
        block: this.popBlock,
        selection: this.popFromSelection ? this.popSelection : undefined,
      };
    }
    this.popOpen = false;
    this.popId = undefined;
    this.popReturnId = undefined;
    this.popFromKey = false;
    this.popEditing = false;
    this.popFromSelection = false;
    this.popRange = undefined;
    this.popBlock = undefined;
    this.popSelection = undefined;
    this.pop.removeAttribute("tabindex");
    this.clearFree();
    // The sheet attributes are cleared as the popover closes, so a closed popover keeps no sheet or compact layout
    // and nothing of it can cover the page; opening it sets them again.
    this.pop.removeAttribute("data-sheet");
    this.pop.removeAttribute("data-compact");
    this.pop.removeAttribute("data-offscreen");
    this.hiddenFocus = undefined;
    if (this.draft) {
      const drawn = this.draft.held === true;
      this.draft = undefined;
      if (drawn) this.paint();
    }
  }

  /** Closes the popover without moving focus, as when the panel opens over it or its highlight is gone. */
  closePop() {
    try {
      if (this.popOpen) this.pop.hidePopover();
    } catch {
      // A popover that is already closed has nothing to do here.
    }
    this.endPop();
    this.resetPopoverMode();
    this.closedPop = undefined;
  }

  /** Copies what Share offers for the highlight the popover is open on. */
  sharePopped() {
    this.reload();
    const item = this.items.find((other) => other.id === this.popId);
    if (!item) return;
    this.share(item, {
      say: (message) => {
        this.popMessage.textContent = message;
        this.say(message);
      },
      field: this.popCopy,
    });
  }

  /**
   * The text Share copies for a highlight: the passage, the chapter's title and a link that scrolls to the passage.
   * Never the note. Gives "" when the passage is not on the page.
   */
  shareFor(item) {
    const entry = this.drawn.find((drawn) => drawn.item.id === item.id);
    const place = this.placed.get(item.id);
    if (!entry || !place || place.status === "lost") return "";
    const { doc, win } = this;
    const chapter = this.chapter();
    const range = entry.range;
    const blockOf = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest(BLOCK) ?? this.article;
    const startBlock = blockOf(range.startContainer);
    const endBlock = blockOf(range.endContainer);
    // Only the prose the reader sees: text the chapter model leaves out, such as a glossary card, is never rendered.
    const part = (from, to) => {
      const piece = doc.createRange();
      piece.setStart(from.node, from.offset);
      piece.setEnd(to.node, to.offset);
      return chapter.nodes
        .filter((node) => piece.intersectsNode(node))
        .map((node) => {
          const begin = node === piece.startContainer ? piece.startOffset : 0;
          const finish = node === piece.endContainer ? piece.endOffset : node.data.length;
          return node.data.slice(begin, finish);
        })
        .join("");
    };
    const blockStart = { node: startBlock, offset: 0 };
    const blockEnd = (block) => ({ node: block, offset: block.childNodes.length });
    const here = { node: range.startContainer, offset: range.startOffset };
    const there = { node: range.endContainer, offset: range.endOffset };
    const spans = startBlock !== endBlock;
    // The passage as drawn now, which differs from the stored words when the highlight has moved.
    const quote = chapter.index.text.slice(place.start, place.end).trim();
    const section = chapter.sections[sectionAt(chapter.sections, place.start)]?.id ?? "";
    const parts = {
      quote,
      before: part(blockStart, here),
      after: part(there, blockEnd(endBlock)),
      first: spans ? part(here, blockEnd(startBlock)) : quote,
      last: spans ? part({ node: endBlock, offset: 0 }, there) : quote,
      spans,
    };
    const pageText = pageTextOutsideNotes(doc);
    const base = `${win.location.origin}${win.location.pathname}${win.location.search}`;
    const title = doc.querySelector("h1")?.textContent ?? doc.title;
    return shareText(quote, title, shareLink(base, section, textDirective(parts, pageText)));
  }

  /**
   * Copies Share's text to the clipboard. When the browser refuses, the text appears in a field with its text selected
   * to copy by hand. Nothing is sent anywhere.
   */
  share(item, surface) {
    const text = this.shareFor(item);
    if (text === "") return;
    surface.field.value = text;
    const fallback = () => {
      surface.field.hidden = false;
      surface.say("Select the text below and copy it.");
      surface.field.focus();
      surface.field.select();
    };
    const clipboard = this.win.navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      fallback();
      return;
    }
    clipboard.writeText(text).then(() => {
      surface.field.hidden = true;
      surface.say("Copied the passage and its link to the clipboard.");
    }, fallback);
  }

  updateCount() {
    const count = this.items.length > 0 ? String(this.items.length) : "";
    const label = this.items.length > 0 ? `Notes, ${this.items.length} saved` : "Notes";
    this.count.textContent = count;
    this.openButton.setAttribute("aria-label", label);
    if (this.toolCount) this.toolCount.textContent = count;
    this.toolButton?.setAttribute("aria-label", label);
  }

  /** The Notes button the reader can see: the toolbar's on a phone, the corner one elsewhere. */
  launcher() {
    // The toolbar's button counts only while it can take focus: drawn, and not stepped aside (visibility: hidden) for a
    // focused field or the selection's sheet.
    const tool = this.toolButton;
    const usable =
      tool && tool.getClientRects().length > 0 && this.win.getComputedStyle?.(tool).visibility !== "hidden";
    return usable ? tool : this.openButton;
  }

  ordered() {
    const position = (item) => {
      const place = this.placed.get(item.id);
      return place && place.status !== "lost" ? place.start : Number.POSITIVE_INFINITY;
    };
    return [...this.items].sort((a, b) => position(a) - position(b) || a.at - b.at);
  }

  open(opener) {
    this.opener = opener && opener !== this.doc.body ? opener : this.launcher();
    this.toolButton?.setAttribute("aria-expanded", "true");
    // A box the reader moved aside is a manual popover, so it can stay open under the panel with its draft; any other
    // popover closes, as the panel covers its passage.
    if (!this.popFree) this.closePop();
    this.status.textContent = "";
    this.shareField.hidden = true;
    this.exportBlock.hidden = true;
    this.form.hidden = true;
    const pending = this.pending;
    this.selectionBlock.hidden = !pending;
    if (pending) this.selectionQuote.textContent = shorten(pending.anchor.quote, 300);
    this.renderList();
    if (!this.dialog.open) this.dialog.showModal();
    this.placePanel();
    (pending ? this.selectionHighlight : this.closeButton).focus();
  }

  onClose() {
    this.toolButton?.setAttribute("aria-expanded", "false");
    this.closeMenu(false);
    this.form.hidden = true;
    this.formTarget = undefined;
    this.pending = undefined;
    this.revokeDownload();
    const opener = this.opener;
    this.opener = undefined;
    if (this.jumping && opener) {
      this.jumping = false;
      this.reveal(opener);
      return;
    }
    // The browser has already returned focus to the element focused before the panel opened. Only when that element
    // is gone or hidden, as the closed popover is, does focus need a new place.
    const active = this.doc.activeElement;
    if (active && active !== this.doc.body && !this.dialog.contains(active)) return;
    if (opener?.isConnected && typeof opener.focus === "function") opener.focus();
    else this.launcher().focus();
  }

  /**
   * Renders the cards again and puts focus back on the same control of the same card, if both are still there. A card
   * whose menu was open opens it again, so a colour picked in the menu, or a change from another tab, leaves the reader
   * where they were.
   */
  rerender() {
    const active = this.doc.activeElement;
    const card = this.list.contains(active) ? active.closest("[data-id]") : null;
    const id = card?.getAttribute("data-id");
    const action = active?.getAttribute?.("data-action");
    const menuOf = this.menuId;
    this.renderList();
    const again = id === undefined ? undefined : this.cardOf(id);
    if (menuOf !== undefined && this.cardOf(menuOf)) this.openMenu(menuOf, undefined);
    if (!card) return;
    const target =
      [...(again?.querySelectorAll("button") ?? [])].find(
        (button) => button.getAttribute("data-action") === action && button.closest("[hidden]") === null,
      ) ?? again?.querySelector(".notes-card__more");
    (target ?? this.closeButton).focus();
  }

  /** The card of a highlight in the panel, if it is listed. */
  cardOf(id) {
    return [...this.list.children].find((child) => child.getAttribute("data-id") === id);
  }

  /**
   * Draws one card per highlight. A card is its passage and its note, a button that goes to the passage, and one "More
   * actions" button whose menu holds Edit, Share, the kind, the colours, an underline's styles and Delete. A passage
   * the chapter lost has no button to go to and no Share, since there is nothing to go to or link.
   */
  renderList() {
    const doc = this.doc;
    const items = this.ordered();
    const numbers = this.noteNumbers();
    this.menuId = undefined;
    this.empty.hidden = items.length > 0;
    this.hint.hidden = items.length === 0;
    this.total.textContent = items.length > 0 ? `${items.length} in this chapter` : "";
    this.list.replaceChildren(
      ...items.map((item) => {
        const place = this.placed.get(item.id) ?? { status: "lost" };
        const lost = place.status === "lost";
        const parts = [];
        const number = numbers.get(item.id);
        // The number on the note's marker, so a marker and its card can be matched.
        if (number !== undefined)
          parts.push(element(doc, "span", { className: "notes-card__label label", text: `Note ${number}` }));
        parts.push(element(doc, "span", { className: "notes-card__quote", text: item.quote }));
        // The mark is named in text, so neither its colour nor its line is the only cue.
        const described = describeMark(item);
        parts.push(
          element(doc, "span", {
            className: "notes-card__mark label",
            text: described.charAt(0).toUpperCase() + described.slice(1),
          }),
        );
        if (item.note) parts.push(element(doc, "span", { className: "notes-card__note", text: item.note }));
        if (place.status === "moved") {
          parts.push(
            element(doc, "span", {
              className: "notes-dialog__flag label",
              text: "Moved: the text around this passage changed since you saved it",
            }),
          );
        } else if (lost) {
          parts.push(
            element(doc, "span", {
              className: "notes-dialog__flag label",
              text: "Not found: the chapter no longer holds this passage",
            }),
          );
        }
        // The passage and the note are one button that goes to the passage; a lost passage's text is not a button.
        const body = element(
          doc,
          lost ? "div" : "button",
          lost
            ? { className: "notes-card__go" }
            : { type: "button", className: "notes-card__go", "data-action": "go", title: "Go to the passage" },
          parts,
        );
        if (!lost) body.addEventListener("click", () => this.jump(item));
        const menuId = `notes-menu-${item.id}`;
        const more = element(
          doc,
          "button",
          {
            type: "button",
            className: "notes-card__more",
            "data-action": "more",
            "aria-label": "More actions",
            title: "More actions",
            "aria-haspopup": "menu",
            "aria-expanded": "false",
            "aria-controls": menuId,
          },
          [moreIcon(doc)],
        );
        more.addEventListener("click", () => {
          if (this.menuId === item.id) this.closeMenu(false);
          else this.openMenu(item.id, "first");
        });
        more.addEventListener("keydown", (event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          this.openMenu(item.id, event.key === "ArrowDown" ? "first" : "last");
        });
        const menu = this.buildMenu(item, lost, menuId);
        const mark = markOf(item);
        const attributes = {
          className: "notes-card",
          "data-id": item.id,
          "data-color": mark.color,
          "data-kind": mark.kind,
        };
        return element(doc, "li", attributes, [body, more, menu]);
      }),
    );
  }

  /**
   * A card's menu: Edit, Share, the kind, the colours that kind has and, for an underline, the styles, each a group of
   * radio items with the mark's own checked, then Delete. Every item is out of the tab order; the arrow keys move
   * between them, as in any menu.
   */
  buildMenu(item, lost, id) {
    const doc = this.doc;
    const entry = (action, text, extra = "") =>
      element(doc, "button", {
        type: "button",
        role: "menuitem",
        tabindex: "-1",
        className: `notes-menu__item${extra}`,
        "data-action": action,
        text,
      });
    const edit = entry("edit", item.note ? "Edit" : "Add note");
    edit.addEventListener("click", (event) => this.editFromPanel(item.id, event.detail === 0));
    const share = entry("share", "Share");
    share.addEventListener("click", () => {
      this.closeMenu(true);
      this.share(item, { say: (message) => this.say(message), field: this.shareField });
    });
    const remove = entry("delete", "Delete", " notes-menu__item--delete");
    remove.addEventListener("click", () => this.remove(item));
    const mark = markOf(item);
    const choice = (group, value, button) => {
      button.setAttribute("role", "menuitemradio");
      button.setAttribute("tabindex", "-1");
      button.setAttribute("data-action", `${group}-${value}`);
      button.setAttribute("aria-checked", String(mark[group] === value));
      button.addEventListener("click", () => this.setMark(item.id, { ...mark, [group]: value }));
      return button;
    };
    const plain = (group, value, text) =>
      element(doc, "button", {
        type: "button",
        className: `notes-menu__choice notes-${group}`,
        [`data-${group}`]: value,
        text,
      });
    const row = (className, label, items) =>
      element(doc, "div", { className, role: "group", "aria-label": label }, [
        element(doc, "span", { className: "notes-menu__label", "aria-hidden": "true", text: label }),
        ...items,
      ]);
    const kinds = row(
      "notes-menu__kinds",
      "Mark",
      KINDS.map((kind) => choice("kind", kind, plain("kind", kind, KIND_LABELS[kind]))),
    );
    const palette = colorsFor(mark.kind);
    const colors = row(
      "notes-menu__colors",
      "Colour",
      palette.map((color) => choice("color", color, this.swatch(color, mark.kind))),
    );
    const styles = row(
      "notes-menu__styles",
      "Style",
      STYLES.map((style) => choice("style", style, plain("style", style, STYLE_LABELS[style]))),
    );
    const menu = element(
      doc,
      "div",
      { id, className: "notes-menu", role: "menu", "aria-label": "Note actions", hidden: true },
      [edit, ...(lost ? [] : [share]), kinds, colors, ...(mark.kind === "underline" ? [styles] : []), remove],
    );
    menu.addEventListener("keydown", (event) => this.onMenuKey(event));
    return menu;
  }

  /** The items of the open menu, in the order the arrow keys visit them. */
  menuItems(menu) {
    return [...menu.querySelectorAll("[role='menuitem'], [role='menuitemradio']")];
  }

  /**
   * Opens a card's menu and closes any other, so one menu is open at a time. `focus` names the item that takes focus:
   * the first, the last, or none when a redraw opens it again.
   */
  openMenu(id, focus) {
    this.closeMenu(false);
    const card = this.cardOf(id);
    const menu = card?.querySelector(".notes-menu");
    const more = card?.querySelector(".notes-card__more");
    if (!menu || !more) return;
    this.menuId = id;
    menu.hidden = false;
    more.setAttribute("aria-expanded", "true");
    this.placeMenu();
    const items = this.menuItems(menu);
    if (focus === "first") items[0]?.focus();
    else if (focus === "last") items[items.length - 1]?.focus();
  }

  /**
   * Hangs the open menu from its button's own box, 4px clear of it: under the button, or above it when the panel's body
   * has no room below and room above. Both offsets are measured within the card, the menu's containing block, from the
   * button, so the room checked is the room the menu takes. A menu that fits neither way is scrolled into view. It runs
   * when the menu opens and again on every resize, since a card that rewraps moves its button.
   */
  placeMenu() {
    if (this.menuId === undefined) return;
    const card = this.cardOf(this.menuId);
    const menu = card?.querySelector(".notes-menu");
    const more = card?.querySelector(".notes-card__more");
    if (!card || !menu || !more) return;
    const gap = 4;
    menu.removeAttribute("data-above");
    menu.style.setProperty("--notes-menu-top", `${more.offsetTop + more.offsetHeight + gap}px`);
    menu.style.setProperty("--notes-menu-bottom", `${card.clientHeight - more.offsetTop + gap}px`);
    const body = menu.closest(".notes-panel__body");
    const room = body?.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const button = more.getBoundingClientRect();
    if (room && box.bottom > room.bottom && button.top - gap - box.height >= room.top)
      menu.setAttribute("data-above", "");
    menu.scrollIntoView?.({ block: "nearest" });
  }

  /**
   * Reports a stored value this page cannot read, which a reload just found. This page reads such a value as no notes,
   * so it redraws the page and the panel to match: no highlight and no card stay drawn, and the panel shows its warning.
   * Focus that was on a card, which is gone, goes to the panel's Close button. Focus elsewhere stays: in the popover,
   * which stays open with its message and the reader's text, or in the panel's form.
   */
  showForeign() {
    const active = this.doc.activeElement;
    const fromCard = this.dialog.open && this.list.contains(active);
    this.say(MESSAGES.foreign);
    this.popMessage.textContent = MESSAGES.foreign;
    this.closeMenu(false);
    this.paint();
    if (this.dialog.open) this.renderList();
    if (fromCard) this.closeButton.focus();
  }

  /** Closes the open menu; `refocus` gives focus back to its "More actions" button. */
  closeMenu(refocus) {
    const id = this.menuId;
    this.menuId = undefined;
    if (id === undefined) return;
    const card = this.cardOf(id);
    const menu = card?.querySelector(".notes-menu");
    const more = card?.querySelector(".notes-card__more");
    if (menu) menu.hidden = true;
    more?.setAttribute("aria-expanded", "false");
    if (refocus) more?.focus();
  }

  /**
   * The keys of an open menu: Up and Down move through every item and wrap, Left and Right move between the colours,
   * Home and End go to the first and last item, Escape closes the menu and gives focus back to its button, and Tab
   * closes it and moves on.
   */
  onMenuKey(event) {
    const menu = event.currentTarget;
    const items = this.menuItems(menu);
    const at = items.indexOf(this.doc.activeElement);
    const inRow = this.doc.activeElement?.getAttribute?.("role") === "menuitemradio";
    let next;
    if (event.key === "ArrowDown") next = items[(at + 1) % items.length];
    else if (event.key === "ArrowUp") next = items[(at - 1 + items.length) % items.length];
    else if (event.key === "Home") next = items[0];
    else if (event.key === "End") next = items[items.length - 1];
    else if (inRow && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      // Left and Right stay inside the active item's own row: the kinds, the colours or the styles.
      const row = this.doc.activeElement.closest("[role='group']");
      const choices = items.filter((item) => item.getAttribute("role") === "menuitemradio" && row?.contains(item));
      const here = choices.indexOf(this.doc.activeElement);
      const step = event.key === "ArrowRight" ? 1 : -1;
      next = choices[(here + step + choices.length) % choices.length];
    } else if (event.key === "Escape") {
      // Escape closes the menu only; the panel stays open.
      event.preventDefault();
      event.stopPropagation();
      this.closeMenu(true);
      return;
    } else if (event.key === "Tab") {
      this.closeMenu(false);
      return;
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  /**
   * Edit opens the note popover for the card's highlight, ready to write: the panel closes, whether it is the panel on
   * a wide window or the full-width sheet on a phone, the passage is scrolled into view below the header, and the
   * popover opens at it (the bottom sheet on a phone). A passage the chapter lost has nowhere to open the popover, so
   * it is edited in the panel's own form, as it is where popovers are missing.
   */
  editFromPanel(id, byKeyboard) {
    const item = this.items.find((other) => other.id === id);
    if (!item) return;
    const entry = this.drawn.find((drawn) => drawn.item.id === id);
    if (!this.canPop || !entry || this.placed.get(id)?.status === "lost") {
      const more = this.cardOf(id)?.querySelector(".notes-card__more");
      this.closeMenu(false);
      this.formTarget = { id, anchor: anchorOf(item) };
      this.selectionBlock.hidden = true;
      this.openForm(item.note, item.quote, more);
      return;
    }
    this.closeMenu(false);
    this.dialog.close();
    this.showPassage(entry.range);
    this.popFromKey = byKeyboard;
    this.openPop(entry, true);
  }

  /**
   * Scrolls a passage that is not fully in the window, or with `onlyWhenAway` one wholly out of it, so its first line
   * sits 16 pixels below the sticky header. A scroll up makes room for the header's full height, since a phone header
   * slid away comes back on any upward scroll.
   */
  showPassage(range, onlyWhenAway = false) {
    const { win } = this;
    const lines = [...range.getClientRects()];
    if (lines.length === 0 || typeof win.scrollBy !== "function") return;
    const clear = this.headerClear();
    const top = lines[0].top;
    const bottom = lines[lines.length - 1].bottom;
    const away = bottom < clear || top > win.innerHeight;
    const partly = top < clear || bottom > win.innerHeight;
    if (!(onlyWhenAway ? away : partly)) return;
    const up = top < clear;
    win.scrollBy(0, Math.round(top - (up ? this.headerHeight() : clear) - 16));
  }

  /**
   * Places the panel below the sticky header, as the popover does: its top is the header's height while the header
   * shows, and the window's top while a phone's header is slid away. A resize and the header's slide call it again.
   */
  placePanel() {
    if (!this.dialog.open) return;
    this.dialog.style.setProperty("--notes-panel-top", `${Math.round(this.headerClear())}px`);
    // On a window as narrow as a phone's the panel takes the whole width, as the popover becomes a sheet there.
    this.dialog.toggleAttribute("data-sheet", this.isSheet());
  }

  openForm(note, quote, returnTo) {
    this.formReturn = returnTo;
    this.formQuote.textContent = shorten(quote, 300);
    this.noteField.value = note;
    this.updateNoteCount();
    this.empty.hidden = true;
    this.form.hidden = false;
    this.noteField.focus();
  }

  closeForm() {
    this.form.hidden = true;
    const target = this.formReturn;
    const id = this.formTarget && "id" in this.formTarget ? this.formTarget.id : undefined;
    this.formReturn = undefined;
    this.formTarget = undefined;
    this.empty.hidden = this.items.length > 0;
    if (target?.isConnected) target.focus();
    else if (id !== undefined) this.focusItem(id);
    else this.closeButton.focus();
  }

  updateNoteCount() {
    this.noteCount.textContent = `${this.noteField.value.length} of ${MAX_NOTE} characters`;
  }

  saveNote() {
    const target = this.formTarget;
    if (!target) return;
    const note = cleanNote(this.noteField.value);
    // Another tab may have changed this chapter's highlights since the form opened.
    this.reload();
    if (this.foreign) {
      // The form keeps the reader's text and focus; the page and the panel are redrawn as no notes.
      this.showForeign();
      return;
    }
    if ("id" in target && !this.items.some((item) => item.id === target.id)) {
      this.keepFormText();
      this.say(MESSAGES.gone);
      return;
    }
    // A passage another tab highlighted meanwhile takes the note instead of a second highlight.
    const same = "anchor" in target ? this.items.find((item) => sameAnchor(item, target.anchor)) : undefined;
    const id = "id" in target ? target.id : same?.id;
    let items;
    if (id === undefined) {
      if (this.items.length >= MAX_HIGHLIGHTS) {
        this.say(MESSAGES.full);
        return;
      }
      const item = this.makeItem(target.anchor, note);
      items = [...this.items, item];
    } else {
      // A new note with an empty field, on a passage another tab highlighted and noted meanwhile, keeps that note.
      const keep = !("id" in target) && note === "";
      items = this.items.map((item) =>
        item.id === id ? { ...item, note: keep ? item.note : note, at: Date.now() } : item,
      );
    }
    const problem = this.commit(items);
    if (problem) {
      this.say(problem);
      return;
    }
    const savedId = id ?? items[items.length - 1]?.id;
    this.formTarget = undefined;
    this.formReturn = undefined;
    this.form.hidden = true;
    this.selectionBlock.hidden = true;
    this.pending = undefined;
    this.renderList();
    this.say(items.find((item) => item.id === savedId)?.note ? "Note saved." : "Highlight saved without a note.");
    this.focusItem(savedId);
  }

  /**
   * Keeps the note form usable when the highlight it edits is gone: the form stays open with the reader's text, and
   * its next save adds the highlight back from the anchor it had.
   */
  keepFormText() {
    const target = this.formTarget;
    if (!target || !("id" in target) || this.items.some((item) => item.id === target.id)) return;
    this.formTarget = { anchor: target.anchor };
    if (!this.form.hidden) this.say(MESSAGES.gone);
  }

  /** Gives focus to a card's "More actions" button, where its Edit and Delete live, or to Close without the card. */
  focusItem(id) {
    const button = this.cardOf(id)?.querySelector(".notes-card__more");
    (button ?? this.closeButton).focus();
  }

  /**
   * Delete in a card's menu deletes the highlight at once, from the stored list so another tab's changes are kept, and
   * says so. Focus moves to the next card's menu button, the previous one's after the last card, or Export when none is
   * left. A Delete the browser refuses to store leaves the card and gives focus back to its menu button.
   */
  remove(item) {
    const rows = [...this.list.children];
    const index = rows.findIndex((row) => row.getAttribute("data-id") === item.id);
    this.reload();
    if (this.foreign) {
      this.showForeign();
      return;
    }
    const problem = this.commit(this.items.filter((other) => other.id !== item.id));
    if (problem) {
      // Nothing was deleted, so the menu closes and focus goes back to its button, never staying on a hidden item.
      this.closeMenu(true);
      this.say(problem);
      return;
    }
    // A note form open on the deleted highlight closes with it; the reader chose to delete it.
    if (this.formTarget && "id" in this.formTarget && this.formTarget.id === item.id) {
      this.form.hidden = true;
      this.formTarget = undefined;
      this.formReturn = undefined;
    }
    this.renderList();
    this.say(`Deleted the highlight on “${shorten(item.quote)}”.`);
    const next = this.list.children[Math.min(index, this.list.children.length - 1)];
    (next?.querySelector(".notes-card__more") ?? this.exportButton).focus();
  }

  jump(item) {
    const chapter = this.chapter();
    const located = locate(chapter.index.text, item, chapter.sections);
    if (located.status === "lost") return;
    const from = rawPoint(chapter.index, located.start, "start");
    const node = from && chapter.nodes[from.seg];
    const block = node?.parentElement?.closest("p, li, blockquote, td, th, dd, dt, h2, h3, h4, figcaption, aside");
    // The dialog's close event runs after the browser has returned focus to the opener, so the move happens there.
    if (block) {
      this.opener = block;
      this.jumping = true;
    }
    this.dialog.close();
  }

  /** Scrolls a passage's block into view and gives it focus, so the keyboard continues from the passage. */
  reveal(block) {
    const { win } = this;
    const still = win.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true;
    block.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    this.focusBlock(block);
  }

  /** Gives a passage's block focus without scrolling, so the keyboard continues from the passage. */
  focusBlock(block) {
    // The block then gives up the tabindex it took for this.
    if (!block.hasAttribute("tabindex")) {
      block.setAttribute("tabindex", "-1");
      block.addEventListener("blur", () => block.removeAttribute("tabindex"), { once: true });
    }
    block.focus({ preventScroll: true });
  }

  exportMarkdown() {
    const { doc, win } = this;
    const title = doc.querySelector("h1")?.textContent ?? doc.title;
    const url = `${win.location.origin}${win.location.pathname}`;
    const items = this.ordered().map((item) => ({ ...item, status: this.placed.get(item.id)?.status ?? "lost" }));
    // Notes this page cannot read are exported exactly as stored, so the reader keeps them.
    const raw = this.foreign ? (readStore(this.storage)?.raw ?? "") : "";
    const markdown = this.foreign ? raw : toMarkdown(title, url, items);
    this.download.setAttribute("download", this.foreign ? "notes-as-stored.txt" : `notes-${this.slug}.md`);
    this.exportField.value = markdown;
    this.exportBlock.hidden = false;
    this.exportBlock.scrollIntoView?.({ block: "nearest" });
    this.revokeDownload();
    try {
      this.blobUrl = win.URL.createObjectURL(new win.Blob([markdown], { type: "text/markdown" }));
      this.download.href = this.blobUrl;
      this.download.hidden = false;
    } catch {
      this.download.hidden = true;
    }
    const fallback = () => {
      this.exportMessage.textContent = "Select the Markdown below and copy it.";
      this.exportField.focus();
      this.exportField.select();
    };
    const clipboard = win.navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      fallback();
      return;
    }
    clipboard.writeText(markdown).then(() => {
      this.exportMessage.textContent = "Copied to the clipboard. The same Markdown is below.";
      this.say("Notes copied to the clipboard as Markdown.");
    }, fallback);
  }

  revokeDownload() {
    if (!this.blobUrl) return;
    try {
      this.win.URL.revokeObjectURL(this.blobUrl);
    } catch {
      // Nothing to release.
    }
    this.blobUrl = undefined;
    this.download.removeAttribute("href");
  }
}

/**
 * What the live region says when a mark changes: its new kind, colour or style, such as "Underline colour changed to
 * teal." or "Changed to a wavy coral underline."
 * @param {{ kind: string, color: string, style: string }} before
 * @param {{ kind: string, color: string, style: string }} after
 * @returns {string}
 */
export function changeMessage(before, after) {
  if (before.kind !== after.kind)
    return `Changed to ${/^[aeiou]/.test(describeMark(after)) ? "an" : "a"} ${describeMark(after)}.`;
  if (before.style !== after.style) return `Underline style changed to ${STYLE_LABELS[after.style].toLowerCase()}.`;
  return `${KIND_LABELS[after.kind]} colour changed to ${COLOR_LABELS[after.color].toLowerCase()}.`;
}

/**
 * The page's text without this script's own interface, which quotes the passage and would count as a repeat of it. A
 * text directive searches the whole page, so hidden text, such as a closed glossary card, counts too: over-counting
 * only adds context to a link, which does no harm.
 * @param {Document} doc
 * @returns {string}
 */
export function pageTextOutsideNotes(doc) {
  const walker = doc.createTreeWalker(doc.body, 4);
  const parts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("[data-notes-ui], script, style, template")) continue;
    parts.push(node.data);
  }
  return parts.join(" ");
}

// The blocks a text directive's terms must each sit inside.
const BLOCK = "p, li, blockquote, td, th, dd, dt, h2, h3, h4, figcaption, aside";

// The inline elements a note dot is kept out of, so it never lands inside a link or a run of code.
const INLINE =
  "a, em, strong, code, b, i, u, s, mark, abbr, cite, kbd, sub, sup, span, small, del, ins, q, time, var, samp, dfn, bdi, bdo, ruby";

// The popover is a bottom sheet in a window this narrow, and a swipe down of this many pixels closes it.
const SHEET_QUERY = "(max-width: 40rem)";
/** A visual viewport shorter than this, in pixels, is a phone with its keyboard open. */
const COMPACT_HEIGHT = 520;
const SWIPE_CLOSE = 80;
// A drag on the note's grip starts once the pointer has moved this many pixels, and an arrow key moves the box this far.
const DRAG_START = 4;
// The sticky header, and its menu or search panel while open: the selectors and the state src/scripts/header.ts uses.
const HEADER = "[data-site-header]";
const HEADER_OVERLAY_OPEN = `${HEADER} :is([data-menu-button], [data-search-toggle])[aria-expanded="true"]`;
const GRIP_STEP = 16;

// A margin marker is 28 pixels across and sits 8 pixels from the text column, so it needs this much free room beside the
// column; a narrower window gets the inline dot instead.
const MARKER_SIZE = 28;
const MARKER_GAP = 8;
const GUTTER_MIN = 44;
const SVG_NS = "http://www.w3.org/2000/svg";

/** Calls back when the page's fonts finish loading, since they change where a line ends. */
function whenFontsLoad(doc, callback) {
  try {
    doc.fonts?.ready?.then(callback);
    doc.fonts?.addEventListener?.("loadingdone", callback);
  } catch {
    // A browser without font events keeps the markers where the layout placed them.
  }
}

/** The cross of the sheet's Close button, built as DOM nodes so the script writes no markup. */
function cross(doc) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M4 4l8 8M12 4l-8 8");
  svg.append(path);
  return svg;
}

/** The grip's two rows of dots, built as DOM nodes so the script writes no markup. */
function gripIcon(doc) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 22 6");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const y of [1, 5]) {
    for (const x of [3, 7, 11, 15, 19]) {
      const dot = doc.createElementNS(SVG_NS, "circle");
      dot.setAttribute("cx", String(x));
      dot.setAttribute("cy", String(y));
      dot.setAttribute("r", "1");
      svg.append(dot);
    }
  }
  return svg;
}

/** The download arrow of the notes panel's Export button, built as DOM nodes so the script writes no markup. */
function downloadIcon(doc) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M12 4v11M8 11l4 4 4-4M5 19h14");
  svg.append(path);
  return svg;
}

/** The three dots of a card's "More actions" button. */
function moreIcon(doc) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", "notes-card__dots");
  for (const x of ["5", "12", "19"]) {
    const dot = doc.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", x);
    dot.setAttribute("cy", "12");
    dot.setAttribute("r", "2");
    svg.append(dot);
  }
  return svg;
}

/** The speech-bubble icon of a margin marker, built as DOM nodes so the script writes no markup. */
function bubble(doc) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M2 3.5h12v7H8.5L5 13.5v-3H2z");
  svg.append(path);
  return svg;
}

/** The DOM range of a located passage in the chapter's text model, or undefined when it is lost. */
function rangeIn(doc, chapter, located) {
  if (located.status === "lost") return undefined;
  const from = rawPoint(chapter.index, located.start, "start");
  const to = rawPoint(chapter.index, located.end, "end");
  const startNode = from && chapter.nodes[from.seg];
  const endNode = to && chapter.nodes[to.seg];
  if (!startNode || !endNode) return undefined;
  const range = doc.createRange();
  range.setStart(startNode, from.off);
  range.setEnd(endNode, to.off);
  return range;
}

/** The block of prose a node sits in, such as its paragraph or list item. */
const blockAround = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest(BLOCK) ?? undefined;

const anchorOf = (item) => ({
  quote: item.quote,
  prefix: item.prefix,
  suffix: item.suffix,
  section: item.section,
  offset: item.offset,
});

const sameAnchor = (item, anchor) =>
  item.quote === anchor.quote &&
  item.prefix === anchor.prefix &&
  item.suffix === anchor.suffix &&
  item.section === anchor.section;

/** What the live region says after a mark without a note is stored, such as "Underlined “a failed call”.". */
function markedMessage(item) {
  return `${markOf(item).kind === "underline" ? "Underlined" : "Highlighted"} “${shorten(item.quote)}”.`;
}

function shorten(text, max = 60) {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

if (typeof window !== "undefined" && typeof document !== "undefined") start(window);
