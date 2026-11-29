import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { afterEach, test, vi } from "vitest";
import {
  bestMatch,
  buildAnchor,
  buildIndex,
  CONTEXT,
  changeMessage,
  cleanNote,
  describeMark,
  drawsUnderline,
  HIGHLIGHT_NAMES,
  HOVER_NAMES,
  highlightName,
  hoverName,
  KEY,
  locate,
  MAX_HIGHLIGHTS,
  MAX_NOTE,
  MAX_QUOTE,
  markName,
  markOf,
  newId,
  parseStored,
  pointOffset,
  proseNodes,
  REPAINT_MS,
  rawPoint,
  readChapter,
  sectionAt,
  serializeStored,
  shareLink,
  shareText,
  start,
  storedKind,
  supportsHighlights,
  TOUCH_SETTLE_MS,
  textDirective,
  textOffset,
  toMarkdown,
  UNDERLINE_COLORS,
  UNDERLINE_FALLBACK,
  underlineName,
} from "../public/scripts/notes.js";

// public/scripts/notes.js keeps a reader's highlights and notes on a chapter. Its pure functions (the stored value, the
// joined text, anchors and re-anchoring, the Markdown export) are tested on plain strings, then on happy-dom's DOM for
// a selection across inline elements, then start() runs in a happy-dom window with a stand-in for CSS.highlights, with
// storage working, blocked and throwing, and with every network API set to fail the test.

type Anchor = { quote: string; prefix: string; suffix: string; section: string; offset: number };
type Item = Anchor & { id: string; note: string; at: number; color: string; kind?: string; style?: string };

/** The names an amber highlight takes, with and without a note: the colour a highlight has before a reader picks one. */
const PLAIN = highlightName("amber", false);
const NOTED = highlightName("amber", true);

const stored = (chapters: Record<string, unknown>, v = 2) => JSON.stringify({ v, chapters });
const item = (fields: Partial<Item> = {}): Item => ({
  id: "abc",
  quote: "a passage",
  prefix: "",
  suffix: "",
  section: "",
  offset: 0,
  note: "",
  at: 1,
  color: "amber",
  ...fields,
});

test("a stored value that is missing, damaged or of another shape reads as no highlights at all", () => {
  for (const raw of [
    null,
    undefined,
    42,
    "",
    "{",
    "null",
    "[]",
    '"text"',
    '{"v":3,"chapters":{"tools":[]}}',
    '{"v":0,"chapters":{}}',
    '{"chapters":{"tools":[]}}',
    '{"v":1,"chapters":[]}',
    '{"v":1,"chapters":null}',
  ]) {
    assert.equal(parseStored(raw).size, 0, String(raw));
  }
});

test("each malformed chapter or highlight is dropped and the well-formed ones are kept", () => {
  const good = item();
  const chapters = parseStored(
    stored({
      tools: [
        good,
        null,
        "text",
        [],
        { ...good, id: "Bad Id" },
        { ...good, id: "x".repeat(41) },
        { ...good, id: "other", quote: "" },
        { ...good, id: "other", quote: "q".repeat(MAX_QUOTE + 1) },
        { ...good, id: "other", quote: 7 },
        { ...good, id: "other", prefix: null },
        { ...good, id: "other", note: { text: "x" } },
        { ...good, id: "other", section: "has space" },
        { ...good, id: "other", offset: -1 },
        { ...good, id: "other", offset: 1.5 },
        { ...good, id: "other", at: "1" },
        { ...good, quote: "the same id again" },
      ],
      "Not-A-Slug": [good],
      "../evil": [good],
      "memory-and-sessions": { 0: good },
      "call-workflow-loop": [],
    }),
  );
  assert.deepEqual([...chapters.keys()], ["tools"]);
  assert.deepEqual(chapters.get("tools"), [{ ...good, kind: "highlight", style: "solid" }], "a highlight by default");
  const proto = parseStored(stored({ ["__proto__"]: [good] }));
  assert.equal(parseStored('{"v":1,"chapters":{"__proto__":[{"id":"a"}]}}').size, 0, "a __proto__ key is no chapter");
  assert.equal(proto.size, 0);
  assert.equal(({} as Record<string, unknown>).quote, undefined, "and it changes no prototype");
});

test("a stored note, prefix and suffix are cut to their limits, and serializing reads back the same highlights", () => {
  const long = item({
    note: "n".repeat(MAX_NOTE + 50),
    prefix: `${"p".repeat(40)}END`,
    suffix: `START${"s".repeat(40)}`,
  });
  const chapters = parseStored(stored({ tools: [long] }));
  const kept = chapters.get("tools")?.[0];
  assert.equal(kept?.note.length, MAX_NOTE);
  assert.equal(kept?.prefix.length, CONTEXT);
  assert.ok(kept?.prefix.endsWith("END"), "the prefix keeps the characters next to the quote");
  assert.ok(kept?.suffix.startsWith("START"), "the suffix keeps the characters next to the quote");
  assert.deepEqual([...parseStored(serializeStored(chapters))], [...chapters]);
  assert.equal(serializeStored(new Map([["tools", []]])), '{"v":2,"chapters":{}}', "an empty chapter is not written");
});

test("a chapter keeps at most 200 highlights when read", () => {
  const many = Array.from({ length: MAX_HIGHLIGHTS + 5 }, (_, n) => item({ id: `h${n}` }));
  const kept = parseStored(stored({ tools: many })).get("tools") ?? [];
  assert.equal(kept.length, MAX_HIGHLIGHTS);
  assert.equal(kept.at(-1)?.id, `h${MAX_HIGHLIGHTS - 1}`);
});

test("the joined text collapses white space across text nodes and maps every point back", () => {
  const index = buildIndex(["  Tools  ", "\n are ", "contracts.\n", "", "   ", "End"]);
  assert.equal(index.text, "Tools are contracts. End");
  assert.equal(textOffset(index, 0, 0), 0, "leading white space is dropped");
  assert.equal(textOffset(index, 0, 2), 0);
  assert.equal(textOffset(index, 1, 2), 6, "'are' starts after one space");
  assert.equal(textOffset(index, 2, 10), 20);
  assert.equal(textOffset(index, 5, 3), index.text.length);
  assert.equal(textOffset(index, 5, 99), index.text.length, "an offset past a text's end is its end");
  assert.deepEqual(rawPoint(index, 6, "start"), { seg: 1, off: 2 });
  assert.deepEqual(rawPoint(index, 9, "end"), { seg: 1, off: 5 });
  assert.deepEqual(rawPoint(index, index.text.length, "end"), { seg: 5, off: 3 });
  assert.deepEqual(rawPoint(index, index.text.length, "start"), { seg: 5, off: 3 }, "the end of the text");
  assert.deepEqual(rawPoint(index, 0, "end"), { seg: 0, off: 2 });
  assert.equal(rawPoint(buildIndex(["  ", ""]), 0, "start"), undefined);
  assert.equal(buildIndex([]).text, "");
});

const TEXT =
  "Opening words. A tool is a contract. The model reads it. " +
  "Schemas section text: a tool is a contract between your code and a model. " +
  "Errors section text: a tool is a contract, again, said at the end.";
const SECTIONS = [
  { id: "schemas", start: TEXT.indexOf("Schemas") },
  { id: "errors", start: TEXT.indexOf("Errors") },
];

test("a section is the last one starting at or before a position, and none comes before the first heading", () => {
  assert.equal(sectionAt(SECTIONS, 0), -1);
  assert.equal(sectionAt(SECTIONS, SECTIONS[0]?.start ?? 0), 0);
  assert.equal(sectionAt(SECTIONS, TEXT.length), 1);
  assert.equal(sectionAt([], 10), -1);
});

test("an anchor holds the trimmed quote, 32 characters each side, its section and its offset there", () => {
  const start = TEXT.indexOf("a tool is a contract between") - 1;
  const end = TEXT.indexOf(" between") + 1;
  const built = buildAnchor(TEXT, start, end, SECTIONS);
  assert.ok("anchor" in built);
  assert.equal(built.anchor.quote, "a tool is a contract");
  assert.equal(built.anchor.prefix, TEXT.slice(built.start - CONTEXT, built.start));
  assert.equal(built.anchor.suffix, TEXT.slice(built.end, built.end + CONTEXT));
  assert.equal(built.anchor.section, "schemas");
  assert.equal(built.anchor.offset, built.start - (SECTIONS[0]?.start ?? 0));
  const first = buildAnchor(TEXT, 0, 7, SECTIONS);
  assert.ok("anchor" in first);
  assert.deepEqual(first.anchor, { quote: "Opening", prefix: "", suffix: TEXT.slice(7, 39), section: "", offset: 0 });
  assert.deepEqual(buildAnchor(TEXT, 9, 9, SECTIONS), { reason: "empty" });
  assert.deepEqual(buildAnchor("a    b", 1, 5, []), { reason: "empty" }, "a selection of spaces is empty");
  assert.deepEqual(buildAnchor("x".repeat(MAX_QUOTE + 1), 0, MAX_QUOTE + 1, []), { reason: "long" });
  const reversed = buildAnchor(TEXT, 7, 0, SECTIONS);
  assert.ok("anchor" in reversed && reversed.anchor.quote === "Opening", "a backwards selection reads forwards");
});

function anchorAt(text: string, quote: string, from: number, sections = SECTIONS): Anchor {
  const start = text.indexOf(quote, from);
  const built = buildAnchor(text, start, start + quote.length, sections);
  assert.ok("anchor" in built, quote);
  return built.anchor;
}

test("an unchanged chapter finds each repeat of a quote where it was made, by its context", () => {
  const quote = "a tool is a contract";
  for (const from of [0, SECTIONS[0]?.start ?? 0, SECTIONS[1]?.start ?? 0]) {
    const anchor = anchorAt(TEXT, quote, from);
    const found = locate(TEXT, anchor, SECTIONS);
    assert.deepEqual(found, {
      start: TEXT.indexOf(quote, from),
      end: TEXT.indexOf(quote, from) + quote.length,
      status: "found",
    });
  }
  // "A tool" at the start differs in case, so the first repeat of the lower-case quote is in the schemas section.
  assert.notEqual(TEXT.indexOf(quote), TEXT.indexOf("A tool"));
});

test("among repeats with the same context, the one nearest the stored offset wins", () => {
  const text = "x. same same same. y";
  const anchor = { quote: "same", prefix: "", suffix: "", section: "", offset: 8 };
  assert.deepEqual(bestMatch(text, [3, 8, 13], anchor, 0), { start: 8, exact: true, preferred: true });
  assert.deepEqual(
    bestMatch(text, [3, 8, 13], anchor, 0, (start) => start === 13),
    { start: 13, exact: true, preferred: true },
    "on equal context the preferred section wins before the offset",
  );
  assert.equal(bestMatch(text, [], anchor, 0), undefined);
});

test("a paragraph moved to another section is found there by its context, though a similar sentence stays behind", () => {
  const quote = "the model reads it";
  const before =
    "Intro. Schemas: first the model reads it slowly and then acts. Errors: nothing here yet about the topic.";
  const sectionsBefore = [
    { id: "schemas", start: before.indexOf("Schemas") },
    { id: "errors", start: before.indexOf("Errors") },
  ];
  const anchor = anchorAt(before, quote, 0, sectionsBefore);
  assert.equal(anchor.section, "schemas");
  // The paragraph moved under Errors; Schemas keeps a sentence with the same words in other context.
  const after =
    "Intro. Schemas: here too the model reads it, briefly. Errors: first the model reads it slowly and then acts.";
  const sectionsAfter = [
    { id: "schemas", start: after.indexOf("Schemas") },
    { id: "errors", start: after.indexOf("Errors") },
  ];
  const found = locate(after, anchor, sectionsAfter);
  assert.equal(found.status, "moved", "the winner sits outside the stored section");
  assert.equal(found.start, after.lastIndexOf(quote), "the exact context in Errors beats the repeat in Schemas");
  const unchanged = locate(before, anchor, sectionsBefore);
  assert.deepEqual(unchanged, {
    start: before.indexOf(quote),
    end: before.indexOf(quote) + quote.length,
    status: "found",
  });
});

test("text edited around a quote, in front of its section or across sections marks the highlight moved", () => {
  const quote = "a tool is a contract between your code";
  const anchor = anchorAt(TEXT, quote, 0);
  const edited = TEXT.replace("Schemas section text:", "The schemas section, reworded:");
  const sections = [
    { id: "schemas", start: edited.indexOf("The schemas") },
    { id: "errors", start: edited.indexOf("Errors") },
  ];
  const moved = locate(edited, anchor, sections);
  assert.equal(moved.status, "moved");
  assert.ok("start" in moved && edited.slice(moved.start, moved.end) === quote);
  const added = `A new opening paragraph. ${TEXT}`;
  const shifted = locate(
    added,
    anchor,
    SECTIONS.map((section) => ({ ...section, start: section.start + 25 })),
  );
  assert.equal(shifted.status, "found", "text added before the section leaves the anchor intact");
  const renamed = locate(TEXT, { ...anchor, section: "a-renamed-heading" }, [{ id: "other", start: 0 }]);
  assert.equal(renamed.status, "moved", "a heading id the chapter lost sends the search to the whole article");
  assert.ok("start" in renamed && TEXT.slice(renamed.start, renamed.end) === quote);
});

test("a quote whose own words changed is found by its context, and one the chapter lost is lost", () => {
  const quote = "between your code and a model";
  const anchor = anchorAt(TEXT, quote, 0);
  const reworded = TEXT.replace("between your code and a model", "between your program and a model");
  const found = locate(reworded, anchor, SECTIONS);
  assert.equal(found.status, "moved");
  assert.equal(reworded.slice(found.start, found.end), "between your program and a model");
  const removed = TEXT.replace("Schemas section text: a tool is a contract between your code and a model. ", "");
  assert.deepEqual(locate(removed, anchor, SECTIONS), { status: "lost" });
  assert.deepEqual(locate("", anchor, []), { status: "lost" });
});

test("hostile anchors and text are searched as plain text and never throw", () => {
  const text = "Use .*+?^$" + "{}()|[]\\ literally, and <img src=x onerror=alert(1)> as text.";
  const quote = ".*+?^$" + "{}()|[]\\";
  const anchor = anchorAt(text, quote, 0, []);
  assert.equal(locate(text, anchor, []).status, "found");
  assert.deepEqual(locate(text, { ...anchor, quote: "" }, []), { status: "lost" });
  assert.deepEqual(locate(text, { ...anchor, quote: "not here at all" }, []), { status: "lost" });
  const huge = "word ".repeat(40_000);
  const repeated = { quote: "word", prefix: "word ".repeat(7), suffix: " word", section: "", offset: 100_000 };
  assert.equal(locate(huge, repeated, []).status, "found", "a quote repeated 40,000 times is still placed");
});

test("a note is trimmed and cut to 500 characters, and a new id is short, lower-case and base 36", () => {
  assert.equal(cleanNote("  hello \n"), "hello");
  assert.equal(cleanNote("x".repeat(600)).length, MAX_NOTE);
  const id = newId(1_795_337_471_468, 0.123456);
  assert.match(id, /^[a-z0-9]{1,40}$/);
  assert.notEqual(newId(1, 0.1), newId(1, 0.2));
});

test("the Markdown export quotes each passage with its note and says which passages the chapter lost", () => {
  const markdown = toMarkdown("Tools:\n schemas", "https://manual.buildanagent.fyi/tools/", [
    { quote: "a tool\nis a contract", note: "Remember this.\nTwo lines.", status: "found" },
    { quote: "an old sentence", note: "", status: "lost", color: "teal", kind: "underline", style: "wavy" },
  ]);
  assert.equal(
    markdown,
    [
      "# Notes on Tools: schemas",
      "",
      "From <https://manual.buildanagent.fyi/tools/>, exported from this browser.",
      "",
      "> a tool is a contract",
      "",
      "Mark: amber highlight.",
      "",
      "Note:",
      "",
      "> Remember this.",
      "> Two lines.",
      "",
      "---",
      "",
      "> an old sentence",
      "",
      "Mark: wavy teal underline.",
      "",
      "_This passage is no longer in the chapter._",
      "",
      "---",
      "",
    ].join("\n"),
  );
  assert.match(toMarkdown("T", "u", []), /No highlights or underlines yet\.\n$/);
});

test("a note's lines stay text in the export: every marker that could start a block or an inline is escaped", () => {
  const note = [
    "# not a heading",
    "---",
    "===",
    "- not a list",
    "+ nor this",
    "* nor this",
    "1. nor this",
    "2) nor this",
    "> not a quote",
    "```js",
    "~~~",
    "| a | b |",
    "<img src=x onerror=alert(1)>",
    "    indented code",
    "",
    "back\\slash, *stars*, _under_, `code`, [t](u), ![i](u), &amp; and a-b stay",
    "[ref]: http://example.com",
  ].join("\n");
  const markdown = toMarkdown("T", "u", [{ quote: "# a quote", note, status: "found" }]);
  const body = markdown.split("Note:\n\n")[1]?.split("\n\n---")[0];
  assert.equal(
    body,
    [
      "> \\# not a heading",
      "> \\---",
      "> \\===",
      "> \\- not a list",
      "> \\+ nor this",
      "> \\* nor this",
      "> 1\\. nor this",
      "> 2\\) nor this",
      "> \\> not a quote",
      "> \\`\\`\\`js",
      "> \\~\\~\\~",
      "> \\| a \\| b \\|",
      "> \\<img src=x onerror=alert(1)>",
      "> indented code",
      ">",
      "> back\\\\slash, \\*stars\\*, \\_under\\_, \\`code\\`, \\[t\\](u), \\!\\[i\\](u), \\&amp; and a-b stay",
      "> \\[ref\\]: http://example.com",
    ].join("\n"),
  );
  assert.match(markdown, /\n> \\# a quote\n/, "the quote is escaped the same way");
});

test("a CommonMark parser reads a hostile note as plain text inside one quotation, with no link, code or emphasis", () => {
  const note = [
    "# h",
    "---",
    "- l",
    "1. n",
    "> q",
    "```",
    "<b>x</b>",
    "| a | b |",
    "[t](http://x) ![i](http://x) <http://x> `c` *e* **s** _u_ &amp; &#65;",
    "[ref]: http://example.com",
    "[ref]",
    "",
    "after the blank line",
  ].join("\n");
  const tree = unified()
    .use(remarkParse)
    .parse(toMarkdown("T", "u", [{ quote: "q", note, status: "found" }]));
  const types = (node: { type: string; children?: unknown[] }): string[] => [
    node.type,
    ...((node.children ?? []) as { type: string; children?: unknown[] }[]).flatMap(types),
  ];
  const quotes = (tree.children as { type: string; children?: unknown[] }[]).filter(
    (node) => node.type === "blockquote",
  );
  assert.equal(quotes.length, 2, "the passage and the note");
  const noteQuote = quotes[1] as { type: string; children: { type: string }[] };
  assert.deepEqual(
    noteQuote.children.map((child) => child.type),
    ["paragraph", "paragraph"],
  );
  assert.deepEqual(
    types(noteQuote).filter((type) => !["blockquote", "paragraph", "text"].includes(type)),
    [],
    "no heading, list, rule, code, HTML, link, image, definition, emphasis or strong",
  );
  assert.deepEqual(
    (tree.children as { type: string }[]).filter((node) => node.type === "definition"),
    [],
  );
  const text = JSON.stringify(noteQuote);
  assert.match(text, /&amp; &#65;/, "entities stay as written");
});

const CHAPTER = `
  <h1>Tools</h1>
  <article class="article" data-pagefind-body data-reading-chapter="tools">
    <p>Opening paragraph.</p>
    <h2 id="schemas">Schemas</h2>
    <p>A tool <em>is</em> a <code>contract</code> with a
       <span class="glossary-term"><a href="/glossary/#tool">model</a><span class="glossary-card" aria-hidden="true" data-pagefind-ignore>A hidden definition.</span></span>
       that reads <a href="/x/">the schema</a> only.</p>
    <figure class="listing"><pre><code>const tool = 1;</code></pre></figure>
    <div class="tabs"><div role="tablist"><button>pi</button></div><h3 class="tabs__heading" id="lst-a-heading">pi</h3></div>
    <h2 id="errors">Errors</h2>
    <p>A failed call comes back as a message. A failed call comes back again.</p>
  </article>`;

test("the chapter's prose leaves out figures, controls and hidden glossary cards, and sections start at headings", () => {
  const win = track(new Window());
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = CHAPTER;
  const article = doc.querySelector("article") as Element;
  const text = buildIndex(proseNodes(article).map((node) => node.data)).text;
  assert.equal(
    text,
    "Opening paragraph. Schemas A tool is a contract with a model that reads the schema only. pi Errors A failed call comes back as a message. A failed call comes back again. ",
    "white space collapses to one space, the last one included",
  );
  const chapter = readChapter(article);
  assert.deepEqual(chapter.sections, [
    { id: "schemas", start: text.indexOf("Schemas") },
    { id: "errors", start: text.indexOf("Errors") },
  ]);
});

test("a selection across em, code and links maps to the text a reader sees, and element points map to the next text", () => {
  const win = track(new Window());
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = CHAPTER;
  const article = doc.querySelector("article") as Element;
  const chapter = readChapter(article);
  const em = doc.querySelector("em")?.firstChild as Node;
  const link = doc.querySelector('a[href="/x/"]')?.firstChild as Node;
  const start = chapter.position(em, 0);
  const end = chapter.position(link, 3);
  const built = buildAnchor(chapter.index.text, start, end, chapter.sections);
  assert.ok("anchor" in built);
  assert.equal(built.anchor.quote, "is a contract with a model that reads the");
  assert.equal(built.anchor.section, "schemas");
  const paragraph = doc.querySelectorAll("article p")[1] as Element;
  assert.equal(pointOffset(chapter.index, chapter.nodes, paragraph, 0), chapter.index.text.indexOf("A tool"));
  const card = doc.querySelector(".glossary-card")?.firstChild as Node;
  assert.equal(chapter.position(card, 4), chapter.index.text.indexOf(" that reads"), "a point in a hidden card");
  assert.equal(chapter.position(article, article.childNodes.length), chapter.index.text.length);
  const range = doc.createRange();
  const from = rawPoint(chapter.index, built.start, "start");
  const to = rawPoint(chapter.index, built.end, "end");
  assert.ok(from && to);
  range.setStart(chapter.nodes[from.seg] as Node, from.off);
  range.setEnd(chapter.nodes[to.seg] as Node, to.off);
  assert.equal(range.startContainer, em);
  assert.equal(range.endContainer, link);
  assert.equal(range.endOffset, 3);
});

let requests: string[] = [];
const windows: Window[] = [];

/** A happy-dom window that afterEach closes, whichever test made it. */
function track(win: Window): Window {
  windows.push(win);
  return win;
}

afterEach(async () => {
  // happy-dom shares element classes between windows, so a popover method defined for one test must go.
  for (const win of popoverWindows.splice(0)) {
    for (const name of ["showPopover", "hidePopover"]) {
      Reflect.deleteProperty(win.HTMLElement.prototype, name);
    }
  }
  await Promise.all(windows.splice(0).map((win) => win.happyDOM.close()));
  vi.restoreAllMocks();
});

class FakeHighlight {
  readonly ranges: Range[];
  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}

function page(
  options: { highlights?: boolean; storage?: "blocked"; items?: unknown[]; popover?: boolean } = {},
): Window {
  requests = [];
  const win = track(new Window({ url: "https://manual.buildanagent.fyi/tools/" }));
  if (options.popover !== false) withPopover(win);
  win.document.body.innerHTML = CHAPTER;
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      requests.push(`${name} ${String(args[0])}`);
      throw new Error(`${name} is not allowed`);
    };
  for (const name of ["fetch", "WebSocket", "EventSource"]) {
    Object.defineProperty(win, name, { configurable: true, value: record(name) });
  }
  Object.defineProperty(win.navigator, "sendBeacon", { configurable: true, value: record("sendBeacon") });
  vi.spyOn(win.XMLHttpRequest.prototype, "open").mockImplementation(record("XMLHttpRequest"));
  if (options.highlights !== false) {
    Object.defineProperty(win, "CSS", { configurable: true, value: { highlights: new Map() } });
    Object.defineProperty(win, "Highlight", { configurable: true, value: FakeHighlight });
  }
  if (options.items) win.localStorage.setItem(KEY, stored({ tools: options.items }));
  if (options.storage === "blocked") {
    Object.defineProperty(win, "localStorage", {
      configurable: true,
      get() {
        throw new win.DOMException("The operation is insecure.", "SecurityError");
      },
    });
  }
  return win;
}

const q = <T extends Element>(win: Window, selector: string) =>
  (win.document as unknown as Document).querySelector<T>(selector);

/** The notes panel's cards, in the order it lists them. */
const cards = (win: Window) => [...(win.document as unknown as Document).querySelectorAll<HTMLElement>(".notes-card")];

/** Opens a card's "More actions" menu and gives back the item that does `action` (edit, share, delete, color-green). */
function menuAction(win: Window, id: string, action: string): HTMLButtonElement {
  const card = q<HTMLElement>(win, `.notes-card[data-id="${id}"]`);
  const menu = card?.querySelector<HTMLElement>(".notes-menu");
  if (menu?.hidden) card?.querySelector<HTMLButtonElement>(".notes-card__more")?.click();
  return card?.querySelector<HTMLButtonElement>(`.notes-menu [data-action="${action}"]`) as HTMLButtonElement;
}
const painted = (win: Window, name: string) =>
  ((win as unknown as { CSS: { highlights: Map<string, FakeHighlight> } }).CSS.highlights.get(name)?.ranges ?? []).map(
    (range) => range.toString().replace(/\s+/g, " "),
  );

test("without CSS.highlights or with storage blocked, the page gains nothing and nothing throws", () => {
  for (const win of [page({ highlights: false }), page({ storage: "blocked" })]) {
    const before = win.document.body.innerHTML;
    assert.doesNotThrow(() => start(win as unknown as globalThis.Window));
    assert.equal(win.document.body.innerHTML, before);
  }
  assert.equal(supportsHighlights(page({ highlights: false }) as unknown as globalThis.Window), false);
  assert.equal(supportsHighlights(page() as unknown as globalThis.Window), true);
  const other = page();
  other.document.querySelector("article")?.removeAttribute("data-reading-chapter");
  const before = other.document.body.innerHTML;
  start(other as unknown as globalThis.Window);
  assert.equal(other.document.body.innerHTML, before, "a page that is no chapter gains nothing");
});

const ITEMS = [
  item({ id: "one", quote: "a contract with a model", section: "schemas", offset: 13 }),
  item({
    id: "two",
    quote: "A failed call comes back again",
    section: "errors",
    note: '<img src=x onerror="alert(1)">',
  }),
  item({ id: "gone", quote: "a sentence the chapter lost", note: "Still mine." }),
];

test("a chapter draws its stored highlights and lists every one, a lost one with its text, writing notes as text", () => {
  const win = page({ items: ITEMS });
  start(win as unknown as globalThis.Window);
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model"]);
  assert.deepEqual(painted(win, NOTED), ["A failed call comes back again"]);
  const open = q<HTMLButtonElement>(win, ".notes-open");
  assert.equal(open?.getAttribute("aria-label"), "Notes, 3 saved");
  assert.ok(open?.closest("[data-pagefind-ignore]"), "the button is outside the search index");
  assert.equal(
    q(win, "article [data-notes-ui]:not(.notes-dot)"),
    null,
    "only a note\u2019s dot is added inside the article",
  );
  open?.click();
  const rows = cards(win);
  assert.deepEqual(
    rows.map((row) => row.getAttribute("data-id")),
    ["one", "two", "gone"],
    "in chapter order, the lost one last",
  );
  assert.equal(q(win, ".notes-dialog img"), null, "a note's markup stays text");
  assert.equal(rows[1]?.querySelector(".notes-card__note")?.textContent, '<img src=x onerror="alert(1)">');
  assert.match(rows[2]?.textContent ?? "", /a sentence the chapter lost.*Still mine\..*Not found/s);
  assert.equal(rows[2]?.querySelector("[data-action='go']"), null, "a lost passage has nothing to go to");
  assert.equal(q(win, ".notes-panel__count")?.textContent, "3 in this chapter");
  assert.deepEqual(requests, []);
});

test("deleting and editing in the panel write the chapter's list and keep other chapters", () => {
  const win = page();
  win.localStorage.setItem(KEY, stored({ tools: ITEMS, "call-workflow-loop": [item({ id: "kept" })] }));
  start(win as unknown as globalThis.Window);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  menuAction(win, "one", "delete").click();
  const afterDelete = parseStored(win.localStorage.getItem(KEY));
  assert.deepEqual(
    afterDelete.get("tools")?.map((found) => found.id),
    ["two", "gone"],
  );
  assert.equal(afterDelete.get("call-workflow-loop")?.[0]?.id, "kept");
  assert.deepEqual(painted(win, PLAIN), []);
  menuAction(win, "gone", "edit").click();
  const field = q<HTMLTextAreaElement>(win, ".notes-dialog__form textarea");
  assert.ok(field);
  field.value = `  A new note.\n${"y".repeat(400)}  `;
  q<HTMLButtonElement>(win, ".notes-dialog__form button[type='submit']")?.click();
  assert.equal(parseStored(win.localStorage.getItem(KEY)).get("tools")?.[1]?.note, `A new note.\n${"y".repeat(400)}`);
  assert.ok(
    win.document.activeElement === (q(win, '.notes-card[data-id="gone"] .notes-card__more') as unknown),
    "focus returns to the edited note's menu button",
  );
  assert.deepEqual(requests, []);
});

test("export writes the chapter's Markdown into a visible field when the clipboard is missing", () => {
  const win = page({ items: ITEMS });
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: undefined });
  start(win as unknown as globalThis.Window);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const exportButton = q<HTMLButtonElement>(
    win,
    ".notes-dialog [aria-label='Export as Markdown']",
  ) as HTMLButtonElement;
  exportButton.click();
  const field = q<HTMLTextAreaElement>(win, "#notes-export");
  assert.equal(field?.closest("[hidden]"), null);
  assert.match(field?.value ?? "", /^# Notes on Tools\n\nFrom <https:\/\/manual\.buildanagent\.fyi\/tools\/>/);
  assert.match(field?.value ?? "", /> a contract with a model\n/);
  assert.match(q(win, ".notes-dialog__export")?.textContent ?? "", /Select the Markdown below and copy it\./);
  assert.deepEqual(requests, []);
});

function select(win: Window, from: Node, fromOffset: number, to: Node, toOffset: number) {
  const doc = win.document as unknown as Document;
  const range = doc.createRange();
  range.setStart(from, fromOffset);
  range.setEnd(to, toOffset);
  const selection = (win as unknown as globalThis.Window).getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

test("the shortcut opens the popover on a selection with focus in its field, and Save stores and draws a highlight", () => {
  const win = page();
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  assert.equal(popIsOpen(win), true);
  assert.ok(
    win.document.activeElement === (q(win, ".notes-pop__field") as unknown),
    "the shortcut moves focus to the field",
  );
  assert.equal(q(win, ".notes-pop__mark")?.textContent, "Amber highlight", "the mark is named in words");
  popAction(win, "save").click();
  const items = parseStored(win.localStorage.getItem(KEY)).get("tools") ?? [];
  assert.equal(items[0]?.quote, "failed call");
  assert.equal(items[0]?.section, "errors");
  assert.equal(items[0]?.note, "", "an empty field saves a plain highlight");
  assert.deepEqual(painted(win, PLAIN), ["failed call"]);
  assert.equal(popIsOpen(win), false);
  assert.equal(liveText(win), "Highlighted “failed call”.");
  assert.deepEqual(requests, []);
});

test("a full chapter and a selection past 1,000 characters say why the popover cannot mark them, and offer only Cancel", () => {
  const full = Array.from({ length: MAX_HIGHLIGHTS }, (_, n) => item({ id: `h${n}` }));
  const win = page({ items: full });
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  assert.match(visibleMessage(win), /already holds 200 highlights/);
  assert.deepEqual(visibleActions(win), ["Cancel"]);
  assert.equal(q<HTMLTextAreaElement>(win, ".notes-pop__field")?.hidden, true, "no field to write in");
  assert.equal(q<HTMLButtonElement>(win, ".notes-pop [role='radio']")?.disabled, true, "and no mark to choose");
  assert.ok(win.document.activeElement === (popAction(win, "cancel") as unknown), "focus goes to Cancel");
  const long = page();
  const article = q(long, "article");
  const p = long.document.createElement("p");
  p.textContent = "word ".repeat(300);
  article?.append(p as unknown as Node);
  start(long as unknown as globalThis.Window);
  select(long, p.firstChild as unknown as Node, 0, p.firstChild as unknown as Node, 1400);
  shortcut(long);
  assert.match(visibleMessage(long), /Select a shorter passage/);
});

test("a chapter page reads as usual when storage throws on every write, and says the note was not kept", () => {
  const win = page();
  vi.spyOn(win.localStorage, "setItem").mockImplementation(() => {
    throw new win.DOMException("full", "QuotaExceededError");
  });
  assert.doesNotThrow(() => start(win as unknown as globalThis.Window));
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  win.document.dispatchEvent(
    new win.KeyboardEvent("keydown", { key: "N", code: "KeyN", altKey: true, shiftKey: true, bubbles: true }),
  );
  assert.doesNotThrow(() => popAction(win, "save").click());
  assert.match(q(win, "[role='status'].visually-hidden")?.textContent ?? "", /would not save the change/);
  assert.equal(popIsOpen(win), true, "the popover stays open");
  assert.match(visibleMessage(win), /would not save the change/, "and shows why");
  assert.equal(win.localStorage.getItem(KEY), null, "nothing was stored");
});

/** The popover's message, while the popover is open. */
function visibleMessage(win: Window): string {
  return popIsOpen(win) ? (q(win, ".notes-pop__message")?.textContent ?? "") : "";
}

/** Whether the popover is open, as the stand-in popover methods record it. */
const popIsOpen = (win: Window) => q(win, ".notes-pop")?.hasAttribute("data-test-open") === true;

function shortcut(win: Window) {
  win.document.dispatchEvent(
    new win.KeyboardEvent("keydown", { key: "N", code: "KeyN", altKey: true, shiftKey: true, bubbles: true }),
  );
}

/** Picks a kind, colour or style in the open popover by its label, then presses Save: the one-press mark. */
function markAs(win: Window, ...labels: string[]) {
  for (const label of labels) popButton(win, label).click();
  popAction(win, "save").click();
}

test("a colour on a passage already highlighted recolours it and adds no second highlight", () => {
  const win = page();
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  markAs(win, "Amber");
  assert.equal(popIsOpen(win), false, "a saved highlight closes the popover");
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  assert.equal(q(win, ".notes-pop")?.getAttribute("aria-label"), "Highlight", "the passage offers its own mark");
  popButton(win, "Green").click();
  const saved = parseStored(win.localStorage.getItem(KEY)).get("tools");
  assert.equal(saved?.length, 1);
  assert.equal(saved?.[0]?.color, "green", "a stored mark changes at once");
});

test("at the cap a passage already highlighted still takes a note, and only a new highlight is refused", () => {
  const first = page();
  start(first as unknown as globalThis.Window);
  const firstParagraph = q(first, "article p:last-of-type")?.firstChild as Node;
  select(first, firstParagraph, 2, firstParagraph, 13);
  shortcut(first);
  markAs(first, "Amber");
  const made = parseStored(first.localStorage.getItem(KEY)).get("tools")?.[0];
  assert.ok(made);
  const fillers = Array.from({ length: MAX_HIGHLIGHTS - 1 }, (_, n) => item({ id: `f${n}`, quote: `gone ${n}` }));
  const win = page({ items: [made, ...fillers] });
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  assert.equal(visibleMessage(win), "", "the highlighted passage can take a note");
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "A note at the cap.";
  popAction(win, "save").click();
  const items = parseStored(win.localStorage.getItem(KEY)).get("tools") ?? [];
  assert.equal(items.length, MAX_HIGHLIGHTS);
  assert.equal(items.find((found) => found.id === made.id)?.note, "A note at the cap.");
  // The note's dot split the paragraph's text after offset 13, so the later words are in the node after the dot.
  const rest = q(win, "article p:last-of-type")?.lastChild as Node;
  select(win, rest, 27, rest, 38);
  shortcut(win);
  assert.equal(popAction(win, "save").hidden, true, "a new passage is refused");
  assert.match(visibleMessage(win), /already holds 200 highlights/);
});

test("the chapter's text model is built once per page state and again after the article changes", () => {
  const win = page({ items: ITEMS });
  const walkers = vi.spyOn(win.document, "createTreeWalker");
  start(win as unknown as globalThis.Window);
  assert.equal(walkers.mock.calls.length, 1, "drawing the stored highlights builds it");
  // A wide window draws margin markers and changes no node, so the model stays as it was read.
  const afterStart = walkers.mock.calls.length;
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  for (const end of [13, 20, 30]) {
    select(win, paragraph, 2, paragraph, end);
    shortcut(win);
    (win.document.activeElement as unknown as HTMLElement | null)?.blur?.();
  }
  assert.equal(walkers.mock.calls.length, afterStart, "selections reuse the reading of the article");
  const beforeEdit = walkers.mock.calls.length;
  q(win, "article p")?.append(win.document.createTextNode(" More words.") as unknown as Node);
  select(win, paragraph, 2, paragraph, 9);
  shortcut(win);
  assert.equal(walkers.mock.calls.length, beforeEdit + 1, "a changed article is read again");
  assert.equal(popIsOpen(win), true);
});

test("a change from another tab redraws the panel and keeps focus on the same control of the same row", () => {
  const win = page({ items: ITEMS });
  start(win as unknown as globalThis.Window);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const greenOf = (id: string) =>
    (win.document as unknown as Document).querySelector<HTMLButtonElement>(
      `.notes-card[data-id="${id}"] [data-action="color-green"]`,
    );
  menuAction(win, "two", "color-green").focus();
  const before = greenOf("two");
  // Another tab deleted "one".
  win.localStorage.setItem(KEY, stored({ tools: ITEMS.filter((found) => found.id !== "one") }));
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: KEY });
  win.dispatchEvent(event);
  assert.equal(q(win, '.notes-card[data-id="one"]'), null, "the list shows the stored notes");
  assert.notEqual(greenOf("two"), before, "the card was rendered again");
  assert.equal(q<HTMLElement>(win, '.notes-card[data-id="two"] .notes-menu')?.hidden, false, "its menu is open again");
  assert.ok(win.document.activeElement === (greenOf("two") as unknown), "with focus on the same colour");
});

test("the script names no API that can reach the network and writes no markup", () => {
  const source = readFileSync(new URL("../public/scripts/notes.js", import.meta.url), "utf8");
  assert.doesNotMatch(
    source,
    /\bfetch\b|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\bimport\(|new Image|\.src\s*=|document\.cookie|analytics/,
  );
  assert.ok(
    (source.match(/navigator\.\w+/g) ?? []).every((found) => found === "navigator.clipboard"),
    "the clipboard is its only navigator API",
  );
  assert.doesNotMatch(
    source,
    /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\.style\s*=|setAttribute\("style"/,
  );
});

/** Tells the page another tab changed the stored notes, as a browser's storage event does. */
function fromAnotherTab(win: Window, chapters: Record<string, unknown>) {
  win.localStorage.setItem(KEY, stored(chapters));
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: KEY });
  win.dispatchEvent(event);
}

const noteForm = (win: Window) => ({
  field: q<HTMLTextAreaElement>(win, "#notes-field") as HTMLTextAreaElement,
  save: () => q<HTMLButtonElement>(win, ".notes-dialog__form button[type='submit']")?.click(),
  open: () => q<HTMLElement>(win, ".notes-dialog__form")?.hidden === false,
});
const panelStatus = (win: Window) => q(win, ".notes-dialog__status")?.textContent ?? "";
const rowButton = (win: Window, id: string, action: string) => menuAction(win, id, action);

test("a note on a highlight another tab deleted keeps the typed text, says so, and the next save adds it back", () => {
  const win = page({ items: ITEMS, popover: false });
  start(win as unknown as globalThis.Window);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  rowButton(win, "two", "edit").click();
  const form = noteForm(win);
  form.field.value = "Typed before the other tab deleted it.";
  fromAnotherTab(win, { tools: ITEMS.filter((found) => found.id !== "two") });
  assert.equal(form.open(), true, "the form stays open");
  assert.match(panelStatus(win), /That highlight was deleted/);
  assert.equal(form.field.value, "Typed before the other tab deleted it.");
  form.save();
  const items = parseStored(win.localStorage.getItem(KEY)).get("tools") ?? [];
  const back = items.find((found) => found.quote === "A failed call comes back again");
  assert.equal(back?.note, "Typed before the other tab deleted it.", "the second save adds the highlight back");
  assert.notEqual(back?.id, "two");
  assert.equal(form.open(), false);
});

test("a note saved while the stored value is one this script cannot read says so, not that the highlight was deleted", () => {
  const win = page({ items: ITEMS, popover: false });
  start(win as unknown as globalThis.Window);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  rowButton(win, "two", "edit").click();
  noteForm(win).field.value = "Mine.";
  const newer = '{"v":3,"chapters":{"tools":{"new":"shape"}}}';
  win.localStorage.setItem(KEY, newer);
  noteForm(win).save();
  assert.match(panelStatus(win), /Nothing was changed/);
  assert.doesNotMatch(panelStatus(win), /deleted/);
  assert.equal(win.localStorage.getItem(KEY), newer);
});

test("a note on a highlight deleted without a storage event is caught at save, and deleting the edited row closes the form", () => {
  const win = page({ items: ITEMS, popover: false });
  start(win as unknown as globalThis.Window);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  rowButton(win, "two", "edit").click();
  noteForm(win).field.value = "Mine.";
  // The other tab's write has landed in storage, but its event has not reached this page yet.
  win.localStorage.setItem(KEY, stored({ tools: ITEMS.filter((found) => found.id !== "two") }));
  noteForm(win).save();
  assert.match(panelStatus(win), /That highlight was deleted/);
  assert.equal(noteForm(win).field.value, "Mine.");
  const again = page({ items: ITEMS, popover: false });
  start(again as unknown as globalThis.Window);
  q<HTMLButtonElement>(again, ".notes-open")?.click();
  rowButton(again, "two", "edit").click();
  rowButton(again, "two", "delete").click();
  assert.equal(noteForm(again).open(), false, "the reader deleted what the form edited");
});

test("a new note on a passage another tab highlighted meanwhile goes on that highlight, not a second one", () => {
  const first = page();
  start(first as unknown as globalThis.Window);
  const paragraph = q(first, "article p:last-of-type")?.firstChild as Node;
  select(first, paragraph, 2, paragraph, 13);
  shortcut(first);
  (q(first, ".notes-pop__field") as HTMLTextAreaElement).value = "From this tab.";
  // Another tab highlights the same passage, with the same anchor, before this tab saves.
  const otherTab = page();
  start(otherTab as unknown as globalThis.Window);
  const otherParagraph = q(otherTab, "article p:last-of-type")?.firstChild as Node;
  select(otherTab, otherParagraph, 2, otherParagraph, 13);
  shortcut(otherTab);
  markAs(otherTab, "Amber");
  const theirs = parseStored(otherTab.localStorage.getItem(KEY)).get("tools") ?? [];
  assert.equal(theirs.length, 1);
  first.localStorage.setItem(KEY, stored({ tools: theirs }));
  popAction(first, "save").click();
  const items = parseStored(first.localStorage.getItem(KEY)).get("tools") ?? [];
  assert.equal(items.length, 1, "no second highlight on the same passage");
  assert.equal(items[0]?.id, theirs[0]?.id);
  assert.equal(items[0]?.note, "From this tab.");
});

test("a stored value from a newer version or damaged text is never overwritten, and export gives it back as stored", () => {
  for (const raw of ['{"v":3,"chapters":{"tools":{"new":"shape"}}}', "{not json"]) {
    const win = page();
    win.localStorage.setItem(KEY, raw);
    Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: undefined });
    start(win as unknown as globalThis.Window);
    assert.deepEqual(painted(win, PLAIN), [], "reads tolerate it as no notes");
    const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
    select(win, paragraph, 2, paragraph, 13);
    shortcut(win);
    markAs(win, "Amber");
    assert.equal(win.localStorage.getItem(KEY), raw, `${raw} is left as it was`);
    assert.match(visibleMessage(win), /Nothing was changed/);
    q<HTMLButtonElement>(win, ".notes-open")?.click();
    assert.equal(q<HTMLElement>(win, ".notes-dialog__flag")?.hidden, false, "the panel says why");
    const exportButton = q<HTMLButtonElement>(
      win,
      ".notes-dialog [aria-label='Export as Markdown']",
    ) as HTMLButtonElement;
    exportButton.click();
    assert.equal(q<HTMLTextAreaElement>(win, "#notes-export")?.value, raw);
    assert.equal(q(win, ".notes-dialog__download")?.getAttribute("download"), "notes-as-stored.txt");
  }
  assert.equal(storedKind(null), "empty");
  assert.equal(storedKind(""), "empty");
  assert.equal(storedKind(stored({})), "ours");
  assert.equal(storedKind('{"v":1,"chapters":[]}'), "foreign");
  assert.equal(storedKind("[]"), "foreign");
});

test("when another script changes the article's text, the highlights are found and drawn again", async () => {
  const win = page({ items: ITEMS });
  start(win as unknown as globalThis.Window);
  const before = painted(win, NOTED);
  assert.deepEqual(before, ["A failed call comes back again"]);
  const paragraph = q(win, "article p:last-of-type") as Element;
  paragraph.prepend(win.document.createTextNode("Inserted by a script. ") as unknown as Node);
  const last = paragraph.lastChild as unknown as Text;
  last.data = last.data.replace("comes back again", "comes back again, reworded");
  await new Promise((resolve) => setTimeout(resolve, REPAINT_MS + 50));
  const ranges = (win as unknown as { CSS: { highlights: Map<string, FakeHighlight> } }).CSS.highlights.get(
    NOTED,
  )?.ranges;
  assert.equal(ranges?.[0]?.toString(), "A failed call comes back again", "the range covers the passage again");
  assert.notEqual(ranges?.[0]?.startOffset, 0);
});

// Colours, the popover, the note markers and Share (BK24, designed in docs/research/book/). happy-dom has no layout, so
// each test gives the ranges rectangles by the text they cover, as a browser's layout would.
type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };
const rect = (left: number, top: number, right: number, bottom: number): Rect => ({
  left,
  top,
  right,
  bottom,
  width: right - left,
  height: bottom - top,
});

function layout(win: Window, rects: Record<string, Rect[]>) {
  vi.spyOn(win.Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    return (rects[this.toString().replace(/\s+/g, " ")] ?? []) as never;
  } as never);
  const article = q(win, "article");
  vi.spyOn(article as Element, "getBoundingClientRect").mockReturnValue(rect(0, 0, 400, 2000) as unknown as DOMRect);
  // The text column is the first paragraph, which ends at 400 here, so the page leaves a wide gutter beside it.
  vi.spyOn(q(win, "article p") as Element, "getBoundingClientRect").mockReturnValue(
    rect(0, 0, 400, 100) as unknown as DOMRect,
  );
}

/** The browser's light dismiss of the popover: beforetoggle as it closes, then the toggle event a task later. */
function lightDismiss(win: Window) {
  for (const type of ["beforetoggle", "toggle"]) {
    const event = new win.Event(type) as unknown as Event & { newState: string };
    event.newState = "closed";
    (q(win, ".notes-pop") as Element).dispatchEvent(event);
  }
}

const popoverWindows: Window[] = [];

/** Gives the page the native popover methods, which happy-dom lacks, and records which element was shown or hidden. */
function withPopover(win: Window) {
  const calls: string[] = [];
  popoverWindows.push(win);
  Object.defineProperty(win.HTMLElement.prototype, "showPopover", {
    configurable: true,
    value(this: HTMLElement) {
      calls.push("show");
      this.setAttribute("data-test-open", "");
    },
  });
  Object.defineProperty(win.HTMLElement.prototype, "hidePopover", {
    configurable: true,
    value(this: HTMLElement) {
      calls.push("hide");
      this.removeAttribute("data-test-open");
    },
  });
  return calls;
}

function click(win: Window, target: Element | null, x: number, y: number) {
  target?.dispatchEvent(
    new win.MouseEvent("click", { clientX: x, clientY: y, bubbles: true, cancelable: true }) as unknown as Event,
  );
}

const CONTRACT = item({ id: "one", quote: "a contract with a model", section: "schemas", offset: 13 });
const FAILED = item({
  id: "two",
  quote: "A failed call comes back again",
  section: "errors",
  note: "Remember the retry.",
});
const RECTS = {
  "a contract with a model": [rect(10, 100, 200, 120)],
  "A failed call comes back again": [rect(10, 300, 150, 320), rect(10, 320, 250, 340)],
};
/** A window with no free gutter beside the article, so a note gets its inline dot and not a margin marker. */
function narrow(win: Window) {
  Object.defineProperty(win.document.documentElement, "clientWidth", { configurable: true, value: 420 });
  vi.spyOn(q(win, "article p") as Element, "getBoundingClientRect").mockReturnValue(
    rect(0, 0, 400, 100) as unknown as DOMRect,
  );
}

const stage = (items: Item[], options: { popover?: boolean; narrow?: boolean } = {}) => {
  const win = page({ items });
  layout(win, RECTS);
  if (options.narrow) narrow(win);
  if (options.popover === false) {
    for (const name of ["showPopover", "hidePopover"]) Reflect.deleteProperty(win.HTMLElement.prototype, name);
  }
  const calls = options.popover === false ? [] : withPopover(win);
  start(win as unknown as globalThis.Window);
  return { win, calls };
};
const popButton = (win: Window, label: string) =>
  [...(win.document as unknown as Document).querySelectorAll<HTMLButtonElement>(".notes-pop button")].find(
    (button) => button.textContent === label,
  ) as HTMLButtonElement;
const storedItems = (win: Window) => parseStored(win.localStorage.getItem(KEY)).get("tools") ?? [];

test("a version 1 value loads as amber, stays as stored until the first change, and is written as version 2 then", () => {
  const win = page();
  const one = { ...CONTRACT } as Partial<Item>;
  delete one.color;
  const v1 = JSON.stringify({ v: 1, chapters: { tools: [one] } });
  win.localStorage.setItem(KEY, v1);
  start(win as unknown as globalThis.Window);
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model"], "a highlight without a colour is amber");
  assert.equal(win.localStorage.getItem(KEY), v1, "a visit that only reads writes nothing");
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  markAs(win, "Green");
  const written = JSON.parse(win.localStorage.getItem(KEY) ?? "{}") as { v: number; chapters: { tools: Item[] } };
  assert.equal(written.v, 2, "the first change writes version 2");
  assert.deepEqual(
    written.chapters.tools.map((found) => [found.id, found.color]),
    [
      ["one", "amber"],
      [written.chapters.tools[1]?.id, "green"],
    ],
  );
});

test("a colour this script does not know is kept as stored, drawn amber, and replaced only when the reader picks one", () => {
  const kept = parseStored(stored({ tools: [CONTRACT, { ...FAILED, color: "ochre" }] })).get("tools");
  assert.equal(kept?.[1]?.color, "ochre", "the colour is read as stored");
  assert.equal(parseStored(serializeStored(new Map([["tools", kept ?? []]]))).get("tools")?.[1]?.color, "ochre");
  assert.equal(highlightName("ochre", true), highlightName("amber", true), "an unknown colour draws amber");
  const { win } = stage([{ ...CONTRACT, color: "ochre" }]);
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model"]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  assert.equal(storedItems(win)[0]?.color, "ochre", "opening the popover changes nothing");
  popButton(win, "Blue").click();
  assert.equal(storedItems(win)[0]?.color, "blue");
});

test("the highlight, underline and fallback names register in a fixed order, and noted highlights come last with priority 1", () => {
  const { win } = stage([CONTRACT, FAILED]);
  const registry = (win as unknown as { CSS: { highlights: Map<string, FakeHighlight & { priority: number }> } }).CSS
    .highlights;
  assert.deepEqual([...registry.keys()], HIGHLIGHT_NAMES);
  assert.deepEqual(
    [...registry.values()].map((highlight) => highlight.priority),
    HIGHLIGHT_NAMES.map((name) => (name.startsWith("manual-note-") ? 1 : 0)),
  );
  assert.equal(
    HIGHLIGHT_NAMES.length,
    7 + 32 + 1 + 7,
    "seven colours twice, four styles in eight colours, one fallback",
  );
  assert.deepEqual(
    HIGHLIGHT_NAMES.slice(-7),
    ["amber", "green", "blue", "pink", "coral", "violet", "teal"].map((color) => `manual-note-${color}`),
  );
  assert.deepEqual(painted(win, highlightName("amber", false)), ["a contract with a model"]);
  assert.deepEqual(painted(win, highlightName("amber", true)), ["A failed call comes back again"]);
  // A repaint keeps the order, so a priority tie always breaks the same way.
  win.dispatchEvent(new win.Event("resize"));
  const again = new win.Event("storage");
  Object.defineProperty(again, "key", { value: KEY });
  win.dispatchEvent(again);
  assert.deepEqual([...registry.keys()], HIGHLIGHT_NAMES);
});

test("a colour chip highlights in its colour, and the mark a reader saved last is the one the next selection takes", () => {
  const win = page();
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  markAs(win, "Blue");
  assert.equal(storedItems(win)[0]?.color, "blue");
  assert.deepEqual(painted(win, highlightName("blue", false)), ["failed call"]);
  select(win, paragraph, 40, paragraph, 51);
  shortcut(win);
  assert.equal(q(win, ".notes-pop .notes-colors [aria-checked='true']")?.textContent, "Blue");
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "In blue too.";
  popAction(win, "save").click();
  const made = storedItems(win).find((found) => found.note === "In blue too.");
  assert.equal(made?.color, "blue", "the note's highlight takes the last colour");
  assert.deepEqual(painted(win, highlightName("blue", true)).length, 1);
});

test("a click on a highlight opens the popover with its passage and colours, and a colour button recolours it", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  assert.deepEqual(calls, ["show"]);
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "a contract with a model");
  const checked = [
    ...(win.document as unknown as Document).querySelectorAll(".notes-pop .notes-colors [aria-checked='true']"),
  ];
  assert.deepEqual(
    checked.map((button) => button.textContent),
    ["Amber"],
  );
  assert.equal(
    [...(win.document as unknown as Document).querySelectorAll(".notes-pop .notes-colors button")].length,
    7,
    "seven colour buttons, each named in text",
  );
  popButton(win, "Pink").click();
  assert.equal(storedItems(win).find((found) => found.id === "one")?.color, "pink");
  assert.deepEqual(painted(win, PLAIN), [], "the amber highlight moved to the pink name");
  assert.deepEqual(painted(win, highlightName("pink", false)), ["a contract with a model"]);
  assert.equal(popButton(win, "Pink").getAttribute("aria-checked"), "true");
  assert.equal(win.document.activeElement?.textContent, "Pink", "focus stays on the colour that was chosen");
  assert.match(q(win, "[role='status'].visually-hidden")?.textContent ?? "", /colour changed to pink/);
  assert.deepEqual(requests, []);
});

const popChildren = (win: Window) =>
  [...(q(win, ".notes-pop") as Element).children]
    .filter((node) => !(node as HTMLElement).hidden)
    .map((node) => node.className);
const popAction = (win: Window, name: string) =>
  q<HTMLButtonElement>(win, `.notes-pop__act[data-action="${name}"]`) as HTMLButtonElement;

test("the popover shows the colours, the passage as a quotation, the note as the main text, then the actions", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  assert.deepEqual(popChildren(win), [
    "notes-pop__grip",
    "notes-pop__grab",
    "notes-pop__head",
    "notes-pop__quote",
    "notes-pop__note",
    "notes-pop__actions",
    "notes-pop__message",
  ]);
  assert.equal(q<HTMLElement>(win, ".notes-pop__meta")?.hidden, true, "a saved note's view has no keys and no count");
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "A failed call comes back again", "no quotation marks");
  assert.equal(q(win, ".notes-pop__quote")?.getAttribute("title"), "A failed call comes back again", "the tooltip");
  assert.equal(q(win, ".notes-pop__quote")?.getAttribute("data-color"), "amber");
  assert.equal(q(win, ".notes-pop__note")?.textContent, "Remember the retry.");
  const labels = [...(win.document as unknown as Document).querySelectorAll(".notes-pop__act")]
    .filter((button) => !(button as HTMLElement).hidden)
    .map((button) => button.textContent);
  assert.deepEqual(labels, ["Edit", "Share", "Remove"]);
  assert.equal(popAction(win, "delete").className.includes("notes-pop__act--remove"), true);
  assert.equal(
    [...(win.document as unknown as Document).querySelectorAll(".notes-pop .notes-colors button")].length,
    7,
    "seven highlight colours, each named for assistive technology",
  );
});

test("a note and the passage are text, never markup, and a long passage keeps its full text for the tooltip", () => {
  const long = "A failed call comes back again";
  const hostile = item({ id: "h", quote: long, section: "errors", note: '<img src=x onerror="alert(1)"><b>bold</b>' });
  const { win } = stage([hostile]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  assert.equal(q(win, ".notes-pop img"), null);
  assert.equal(q(win, ".notes-pop b"), null);
  assert.equal(q(win, ".notes-pop__note")?.textContent, '<img src=x onerror="alert(1)"><b>bold</b>');
});

test("a plain highlight shows the quotation and an Add-a-note field, and Save writes the note", () => {
  const { win, calls } = stage([CONTRACT]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  assert.deepEqual(popChildren(win), [
    "notes-pop__grip",
    "notes-pop__grab",
    "notes-pop__head",
    "notes-pop__quote",
    "notes-pop__field",
    "notes-pop__meta",
    "notes-pop__actions",
    "notes-pop__message",
  ]);
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  assert.equal(field.getAttribute("placeholder"), "Add a note…");
  const labels = [...(win.document as unknown as Document).querySelectorAll(".notes-pop__act")]
    .filter((button) => !(button as HTMLElement).hidden)
    .map((button) => button.textContent);
  assert.deepEqual(labels, ["Save note", "Cancel", "Share", "Remove"]);
  field.value = "  Mine, <i>not</i> markup.  ";
  popAction(win, "save").click();
  assert.equal(storedItems(win).find((found) => found.id === "one")?.note, "Mine, <i>not</i> markup.");
  assert.deepEqual(calls, ["show", "hide"], "Save closes the popover");
  assert.equal(q(win, ".notes-pop i"), null);
  assert.equal(q(win, "[role='status'].visually-hidden")?.textContent, "Note saved.", "and says so in the live region");
  const active = win.document.activeElement;
  assert.equal(active?.closest(".notes-pop") ?? null, null, "focus is not left in the closed popover");
  // Opening it again shows the saved note with its Edit.
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  assert.equal(q(win, ".notes-pop__note")?.textContent, "Mine, <i>not</i> markup.");
  assert.equal(popAction(win, "edit").hidden, false, "now it has an Edit");
});

test("Edit turns the note into a field, Cancel closes it and drops the change, and Save keeps the typed text", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popAction(win, "edit").click();
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  assert.equal(field.hidden, false);
  assert.equal(field.value, "Remember the retry.");
  assert.ok((win.document.activeElement as unknown) === field);
  field.value = "Changed my mind";
  popAction(win, "cancel").click();
  assert.deepEqual(calls, ["show", "hide"], "Cancel closes the editor");
  assert.equal(storedItems(win).find((found) => found.id === "two")?.note, "Remember the retry.");
  click(win, q(win, "article p:last-of-type"), 50, 310);
  assert.equal(q(win, ".notes-pop__note")?.textContent, "Remember the retry.", "Cancel kept the stored note");
  popAction(win, "edit").click();
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "Changed my mind";
  popAction(win, "save").click();
  assert.equal(storedItems(win).find((found) => found.id === "two")?.note, "Changed my mind");
  click(win, q(win, "article p:last-of-type"), 50, 310);
  assert.equal(q(win, ".notes-pop__note")?.textContent, "Changed my mind");
});

// Marking a passage and writing its note in one popover (BK24): a selection opens the popover at the passage. The
// new mark is a draft, drawn once the reader takes the popover up but not stored, until Save.
const SELECTED = "failed call";

/** Selects "failed call" in the last paragraph and presses Alt+Shift+N, which puts focus in the popover's field. */
function selectAndTakeUp(win: Window) {
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
}
const visibleActions = (win: Window) =>
  [...(win.document as unknown as Document).querySelectorAll(".notes-pop__act")]
    .filter((button) => !(button as HTMLElement).hidden)
    .map((button) => button.textContent);
const radios = (win: Window) => [
  ...(win.document as unknown as Document).querySelectorAll<HTMLButtonElement>(
    ".notes-pop .notes-colors [role='radio']",
  ),
];
const liveText = (win: Window) => q(win, "[role='status'].visually-hidden")?.textContent ?? "";

test("a selection opens only the popover at the passage, with the mark, the colours, an optional note, Save and Cancel", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  selectAndTakeUp(win);
  assert.deepEqual(calls, ["show"], "the popover opens");
  assert.equal(q<HTMLDialogElement>(win, ".notes-dialog")?.open, false, "the notes panel stays closed");
  const pop = q(win, ".notes-pop") as Element;
  assert.equal(pop.getAttribute("aria-label"), "Mark the selection");
  assert.equal(pop.getAttribute("aria-describedby"), "notes-pop-mark", "described by the mark in words");
  assert.doesNotMatch(pop.textContent ?? "", /Your notes on this chapter|Export|this browser only/);
  assert.equal(pop.querySelector(".notes-dialog__list, ol, h2"), null, "no list and no title");
  assert.equal(q<HTMLElement>(win, ".notes-pop__quote")?.hidden, true, "no quotation: the passage is beside it");
  assert.deepEqual(popChildren(win), [
    "notes-pop__grip",
    "notes-pop__grab",
    "notes-pop__head",
    "notes-pop__field",
    "notes-pop__meta",
    "notes-pop__actions",
    "notes-pop__message",
  ]);
  assert.deepEqual(
    [...pop.querySelectorAll(".notes-pop__head [role='radiogroup']")].map((group) => group.getAttribute("aria-label")),
    ["Mark", "Highlight colour", "Underline style"],
  );
  assert.equal(q(win, ".notes-pop__mark")?.textContent, "Amber highlight");
  assert.ok((win.document.activeElement as unknown) === q(win, ".notes-pop__field"), "the field has focus");
  assert.equal(q(win, ".notes-pop__field")?.getAttribute("placeholder"), "Add a note (optional)");
  assert.equal(q(win, ".notes-pop__field")?.getAttribute("aria-label"), "Note (optional)");
  assert.equal(q(win, ".notes-pop__hint")?.textContent, "Ctrl+Enter or Cmd+Enter to save, Esc to cancel");
  assert.equal(q(win, ".notes-pop__count")?.textContent, `0 / ${MAX_NOTE}`);
  assert.equal(q(win, ".notes-pop__field")?.getAttribute("aria-describedby"), "notes-pop-count");
  assert.equal(q(win, ".notes-pop__field")?.getAttribute("maxlength"), String(MAX_NOTE));
  assert.deepEqual(visibleActions(win), ["Save", "Cancel"], "a new mark has no Share, Remove or Edit");
  assert.equal(popAction(win, "save").getAttribute("aria-keyshortcuts"), "Control+Enter Meta+Enter");
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model", SELECTED], "the new highlight is drawn");
  assert.deepEqual(
    storedItems(win).map((found) => found.id),
    ["one", "two"],
    "and not stored",
  );
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "Check this against the cost cap in chapter 4.";
  field.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event);
  assert.equal(q(win, ".notes-pop__count")?.textContent, `45 / ${MAX_NOTE}`);
});

test("the colours are a radio group: arrows, Home, End and a click recolour the new highlight live and store nothing", () => {
  const { win } = stage([CONTRACT]);
  selectAndTakeUp(win);
  const before = win.localStorage.getItem(KEY);
  assert.equal(q(win, ".notes-pop .notes-colors")?.getAttribute("role"), "radiogroup");
  assert.equal(q(win, ".notes-pop .notes-colors")?.getAttribute("aria-label"), "Highlight colour");
  assert.deepEqual(
    radios(win).map((radio) => [radio.textContent, radio.getAttribute("aria-checked"), radio.getAttribute("tabindex")]),
    [
      ["Amber", "true", "0"],
      ["Green", "false", "-1"],
      ["Blue", "false", "-1"],
      ["Pink", "false", "-1"],
      ["Coral", "false", "-1"],
      ["Violet", "false", "-1"],
      ["Teal", "false", "-1"],
    ],
    "one tab stop, on the checked colour, and no stone, which only an underline takes",
  );
  const press = (key: string) => {
    const event = new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    (win.document.activeElement as unknown as Element).dispatchEvent(event as unknown as Event);
    return event;
  };
  radios(win)[0]?.focus();
  assert.equal(press("ArrowRight").defaultPrevented, true);
  assert.deepEqual(painted(win, highlightName("green", false)), [SELECTED], "the highlight is green at once");
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model"]);
  assert.equal(win.document.activeElement?.textContent, "Green", "focus moves with the arrow");
  assert.equal(radios(win)[1]?.getAttribute("aria-checked"), "true");
  assert.equal(q(win, ".notes-pop__quote")?.getAttribute("data-color"), "green", "the quotation's bar follows");
  press("ArrowDown");
  assert.deepEqual(painted(win, highlightName("blue", false)), [SELECTED]);
  press("ArrowLeft");
  press("ArrowUp");
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model", SELECTED], "back to amber");
  press("ArrowLeft");
  assert.deepEqual(painted(win, highlightName("teal", false)), [SELECTED], "the arrows wrap around");
  press("Home");
  assert.equal(win.document.activeElement?.textContent, "Amber");
  press("End");
  assert.equal(win.document.activeElement?.textContent, "Teal");
  popButton(win, "Green").click();
  assert.deepEqual(painted(win, highlightName("green", false)), [SELECTED], "a click recolours it too");
  assert.deepEqual(painted(win, highlightName("teal", false)), []);
  assert.equal(win.localStorage.getItem(KEY), before, "no colour change of a new note is stored");
});

test("Save stores the new highlight in the checked colour with its note, closes the popover and says so", () => {
  const { win, calls } = stage([CONTRACT]);
  selectAndTakeUp(win);
  popButton(win, "Blue").click();
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "  A note on the cost.  ";
  popAction(win, "save").click();
  assert.deepEqual(calls, ["show", "hide"]);
  const made = storedItems(win).find((found) => found.quote === SELECTED);
  assert.equal(made?.note, "A note on the cost.", "the mark and its note in one press");
  assert.equal(made?.color, "blue");
  assert.equal(liveText(win), "Note saved.");
  assert.deepEqual(painted(win, highlightName("blue", true)), [SELECTED], "drawn once, now as a noted highlight");
  assert.deepEqual(painted(win, highlightName("blue", false)), [], "with no draft left over");
  assert.ok(!win.document.activeElement?.closest(".notes-pop"));
  // The colour the reader saved with is the one the next new note starts in.
  const paragraph = q(win, "article p:last-of-type")?.lastChild as Node;
  select(win, paragraph, 30, paragraph, 38);
  shortcut(win);
  assert.equal(q(win, ".notes-pop .notes-colors [aria-checked='true']")?.textContent, "Blue");
});

/**
 * Selects "failed call" as a mouse or a finger would: the press and its release, then the page hears selectionchange
 * and opens the popover a frame later.
 */
async function offerSelection(win: Window, from = 2, to = 13, pointerType = "mouse") {
  win.document.dispatchEvent(new win.PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerType }));
  win.dispatchEvent(new win.PointerEvent("pointerup", { bubbles: true, pointerType }));
  await selectOnly(win, from, to);
  // A finger's selection opens the sheet once it has stayed the same for a pause.
  if (pointerType === "touch") await settle(win);
}
const settle = (win: Window) => new Promise((resolve) => win.setTimeout(resolve, TOUCH_SETTLE_MS + 20));
/** Selects "failed call" with no press or release around it, as a drag still in progress leaves it. */
async function selectOnly(win: Window, from = 2, to = 13) {
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, from, paragraph, to);
  win.document.dispatchEvent(new win.Event("selectionchange"));
  await frame(win);
}
const frame = (win: Window) => new Promise((resolve) => win.requestAnimationFrame(resolve));
const selectedText = (win: Window) => (win as unknown as globalThis.Window).getSelection()?.toString() ?? "";
const pressEscape = (win: Window, target: Element | Document = win.document as unknown as Document) =>
  target.dispatchEvent(
    new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as unknown as Event,
  );

test("a mouse selection opens the popover with focus in its field and the passage previewed, and Save marks it", async () => {
  const { win, calls } = stage([CONTRACT]);
  await offerSelection(win);
  assert.deepEqual(calls, ["show"], "the popover opens on the selection");
  assert.equal(q(win, ".notes-pop")?.getAttribute("aria-label"), "Mark the selection");
  assert.ok((win.document.activeElement as unknown) === q(win, ".notes-pop__field"), "focus is in the note field");
  assert.equal(selectedText(win), "", "the field holds the caret, so the selection goes");
  assert.deepEqual(
    painted(win, PLAIN).sort(),
    ["a contract with a model", SELECTED].sort(),
    "and the draft marks the passage in its place",
  );
  assert.equal(win.localStorage.getItem(KEY), stored({ tools: [CONTRACT] }), "nothing is stored before Save");
  // The selection the field took leaves the popover open.
  win.document.dispatchEvent(new win.Event("selectionchange"));
  await frame(win);
  assert.deepEqual(calls, ["show"]);
  popAction(win, "save").click();
  assert.deepEqual(
    storedItems(win).map((found) => [found.quote, found.color, found.note]),
    [
      ["a contract with a model", "amber", ""],
      [SELECTED, "amber", ""],
    ],
    "one press stores the plain highlight",
  );
  assert.deepEqual(calls, ["show", "hide"]);
  assert.equal(liveText(win), "Highlighted “failed call”.");
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  assert.equal(
    q<HTMLElement>(win, ".notes-dialog__selection")?.hidden,
    true,
    "the panel offers no marked passage again",
  );
});

test("Escape and Cancel give the selection back, with focus on the page, and it opens nothing until it changes", async () => {
  for (const how of ["escape", "cancel"] as const) {
    const { win, calls } = stage([CONTRACT]);
    await offerSelection(win);
    if (how === "escape") pressEscape(win, q(win, ".notes-pop__field") as Element);
    else popAction(win, "cancel").click();
    assert.deepEqual(calls, ["show", "hide"], `${how} closes the popover`);
    assert.equal(selectedText(win), SELECTED, `${how} gives the selection back, to extend or copy`);
    assert.deepEqual(painted(win, PLAIN), ["a contract with a model"], `${how} leaves no draft`);
    assert.ok(!win.document.activeElement?.closest(".notes-pop"), `${how}: focus is back on the page`);
    if (how === "escape") {
      assert.ok(
        (win.document.activeElement as unknown) === q(win, "article p:last-of-type"),
        "a keyboard close puts focus on the passage's block",
      );
    }
    win.document.dispatchEvent(new win.Event("selectionchange"));
    await frame(win);
    assert.deepEqual(calls, ["show", "hide"], `${how}: the selection given back opens nothing`);
    // A changed selection opens the popover again.
    await offerSelection(win, 2, 9);
    assert.deepEqual(calls, ["show", "hide", "show"], `${how}: a new selection opens it again`);
  }
});

test("Alt+Shift+N opens the popover again on a selection that Escape gave back", async () => {
  const { win, calls } = stage([CONTRACT]);
  await offerSelection(win);
  pressEscape(win);
  shortcut(win);
  assert.deepEqual(calls, ["show", "hide", "show"]);
  assert.ok((win.document.activeElement as unknown) === q(win, ".notes-pop__field"));
});

test("a finger's selection opens the sheet with focus on the sheet, not the field, and the passage previewed", async () => {
  const { win, calls } = stage([CONTRACT], { narrow: true });
  await offerSelection(win, 2, 13, "touch");
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  assert.deepEqual(calls, ["show"]);
  assert.ok((win.document.activeElement as unknown) === pop, "focus is on the sheet, so no keyboard rises");
  assert.equal(pop.getAttribute("tabindex"), "-1", "which takes focus only for this");
  assert.deepEqual(
    painted(win, PLAIN).sort(),
    ["a contract with a model", SELECTED].sort(),
    "the draft marks the passage",
  );
  popButton(win, "Underline").click();
  assert.deepEqual(painted(win, "manual-ul-solid-amber"), [SELECTED], "and every choice previews at once");
  popAction(win, "cancel").click();
  assert.equal(pop.hasAttribute("tabindex"), false, "the sheet gives up its tabindex as it closes");
  assert.equal(selectedText(win), SELECTED, "Cancel gives the selection and its handles back, for the system's Copy");
});

test("a finger's selection opens the sheet only after a pause, so the handles can still extend it", async () => {
  const { win, calls } = stage([CONTRACT], { narrow: true });
  win.document.dispatchEvent(
    new win.PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerType: "touch" }),
  );
  win.dispatchEvent(new win.PointerEvent("pointercancel", { bubbles: true, pointerType: "touch" }));
  await selectOnly(win, 2, 8);
  assert.deepEqual(calls, [], "nothing opens while the handles may still move");
  // A handle drag sends no pointer events, only selection changes, and each one starts the wait again.
  await new Promise((resolve) => win.setTimeout(resolve, TOUCH_SETTLE_MS / 2));
  await selectOnly(win, 2, 13);
  await new Promise((resolve) => win.setTimeout(resolve, TOUCH_SETTLE_MS / 2 + 20));
  assert.deepEqual(calls, [], "the drag restarted the wait");
  await settle(win);
  assert.deepEqual(calls, ["show"], "the pause opens the sheet");
  assert.deepEqual(painted(win, PLAIN).sort(), ["a contract with a model", SELECTED].sort(), "on the extended passage");
  // After Cancel the handles extend the selection given back, and the sheet opens again on the new passage.
  popAction(win, "cancel").click();
  await selectOnly(win, 2, 19);
  await settle(win);
  assert.deepEqual(calls, ["show", "hide", "show"]);
  assert.deepEqual(painted(win, PLAIN).sort(), ["a contract with a model", "failed call comes"].sort());
});

test("a Shift-click with a mouse opens the popover on the click's release, with Shift still held", async () => {
  const { win, calls } = stage([CONTRACT]);
  win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true }));
  win.document.dispatchEvent(
    new win.PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerType: "mouse", shiftKey: true }),
  );
  win.dispatchEvent(new win.PointerEvent("pointerup", { bubbles: true, pointerType: "mouse", shiftKey: true }));
  await selectOnly(win);
  assert.deepEqual(calls, ["show"]);
});

test("a press without Shift ends a wait for a Shift release the page never heard", async () => {
  const { win, calls } = stage([CONTRACT]);
  win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true }));
  await offerSelection(win);
  assert.deepEqual(calls, ["show"]);
});

test("a new selection never replaces a draft whose note was typed, even once focus has left the popover", async () => {
  const { win, calls } = stage([CONTRACT]);
  await offerSelection(win);
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "Keep me.";
  field.blur();
  await offerSelection(win, 2, 9);
  assert.deepEqual(calls, ["show"], "the popover stays as it was");
  assert.equal(liveText(win), "Save or cancel the open note first.", "and the live region says why");
  assert.equal(field.value, "Keep me.");
  assert.deepEqual(painted(win, PLAIN).sort(), ["a contract with a model", SELECTED].sort(), "on its own passage");
});

test("a selection extended with Shift opens the popover once Shift is let go", async () => {
  const { win, calls } = stage([CONTRACT]);
  const key = (type: string) =>
    win.document.dispatchEvent(
      new win.KeyboardEvent(type, { key: "Shift", shiftKey: type === "keydown", bubbles: true }),
    );
  key("keydown");
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  win.document.dispatchEvent(new win.Event("selectionchange"));
  await frame(win);
  assert.deepEqual(calls, [], "nothing opens while the selection is being extended");
  key("keyup");
  await frame(win);
  assert.deepEqual(calls, ["show"], "Shift's release opens it");
  assert.ok((win.document.activeElement as unknown) === q(win, ".notes-pop__field"));
  // A keyboard selection closes as the keyboard does: Cancel puts focus on the passage's block.
  popAction(win, "cancel").click();
  assert.ok((win.document.activeElement as unknown) === q(win, "article p:last-of-type"));
  assert.equal(selectedText(win), SELECTED);
});

test("a selection made while a pointer is down opens the popover once the pointer is up", async () => {
  const { win, calls } = stage([CONTRACT]);
  win.document.dispatchEvent(new win.PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
  await selectOnly(win);
  assert.deepEqual(calls, [], "nothing opens during the drag, which the release would close");
  win.dispatchEvent(new win.PointerEvent("pointerup", { bubbles: true }));
  await new Promise((resolve) => win.requestAnimationFrame(resolve));
  assert.deepEqual(calls, ["show"], "the release opens it");
});

test("a right-button press never leaves the popover waiting for a release", async () => {
  const { win, calls } = stage([CONTRACT]);
  win.document.dispatchEvent(new win.PointerEvent("pointerdown", { bubbles: true, isPrimary: true, button: 2 }));
  await selectOnly(win);
  assert.deepEqual(calls, ["show"], "a right-click's menu can swallow its release");
});

test("a window that loses focus mid-press stops waiting for the release", async () => {
  const { win, calls } = stage([CONTRACT]);
  win.document.dispatchEvent(new win.PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
  win.dispatchEvent(new win.Event("blur"));
  await selectOnly(win);
  assert.deepEqual(calls, ["show"]);
});

test("Ctrl+Enter or Cmd+Enter in the field saves the mark with its note, and Enter alone writes a new line", () => {
  for (const modifier of ["ctrlKey", "metaKey"] as const) {
    const { win, calls } = stage([CONTRACT]);
    selectAndTakeUp(win);
    const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
    field.value = "Saved from the keyboard.";
    const plain = new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    field.dispatchEvent(plain as unknown as Event);
    assert.equal(plain.defaultPrevented, false, "Enter alone stays with the field");
    const save = new win.KeyboardEvent("keydown", { key: "Enter", [modifier]: true, bubbles: true, cancelable: true });
    field.dispatchEvent(save as unknown as Event);
    assert.equal(save.defaultPrevented, true);
    assert.deepEqual(calls, ["show", "hide"], `${modifier} with Enter saves and closes`);
    assert.equal(storedItems(win).find((found) => found.quote === SELECTED)?.note, "Saved from the keyboard.");
    assert.equal(liveText(win), "Note saved.");
  }
});

test("Cancel, Escape and a click outside drop a new note: nothing is stored and no highlight is left", () => {
  for (const close of ["cancel", "escape", "outside"] as const) {
    const { win, calls } = stage([CONTRACT]);
    const before = win.localStorage.getItem(KEY);
    selectAndTakeUp(win);
    popButton(win, "Pink").click();
    (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "Not kept.";
    if (close === "cancel") popAction(win, "cancel").click();
    if (close === "escape") {
      (q(win, ".notes-pop__field") as Element).dispatchEvent(
        new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as unknown as Event,
      );
    }
    if (close === "outside") lightDismiss(win);
    if (close !== "outside") assert.deepEqual(calls, ["show", "hide"], `${close} closes the popover`);
    assert.equal(win.localStorage.getItem(KEY), before, `${close} stores nothing`);
    assert.deepEqual(painted(win, highlightName("pink", false)), [], `${close} leaves no new highlight`);
    assert.deepEqual(painted(win, PLAIN), ["a contract with a model"], `${close} keeps the stored one`);
    assert.ok(!win.document.activeElement?.closest(".notes-pop"), `${close}: focus is not left in the popover`);
    // The popover opens again as new, with nothing kept from the dropped note.
    selectAndTakeUp(win);
    assert.equal((q(win, ".notes-pop__field") as HTMLTextAreaElement).value, "", `${close}: the field starts empty`);
    assert.equal(
      q(win, ".notes-pop .notes-colors [aria-checked='true']")?.textContent,
      "Amber",
      `${close}: the colour was not kept`,
    );
  }
});

test("a keyboard reader's focus goes to the new note's marker after Save, and to the passage after Cancel", () => {
  const saved = stage([CONTRACT]);
  layout(saved.win, { ...RECTS, [SELECTED]: [rect(20, 400, 120, 420)] });
  selectAndTakeUp(saved.win);
  assert.ok((saved.win.document.activeElement as unknown) === q(saved.win, ".notes-pop__field"), "the field has focus");
  (q(saved.win, ".notes-pop__field") as HTMLTextAreaElement).value = "Mine.";
  popAction(saved.win, "save").click();
  const marker = markers(saved.win).find((found) => found.getAttribute("aria-label")?.startsWith("Note 1,"));
  assert.ok(marker && (saved.win.document.activeElement as unknown) === marker, "focus is on the new note's marker");
  const dropped = stage([CONTRACT]);
  selectAndTakeUp(dropped.win);
  popAction(dropped.win, "cancel").click();
  const paragraph = q<HTMLElement>(dropped.win, "article p:last-of-type");
  assert.ok((dropped.win.document.activeElement as unknown) === paragraph, "focus is on the passage's paragraph");
  assert.equal(paragraph?.getAttribute("tabindex"), "-1", "which takes focus only for this");
  (paragraph as unknown as HTMLElement).blur();
  assert.equal(paragraph?.hasAttribute("tabindex"), false, "and gives it up after");
});

test("a selection of a passage already highlighted offers that highlight's own popover with the field ready", () => {
  const { win } = stage([]);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  markAs(win, "Green");
  const id = storedItems(win)[0]?.id;
  selectAndTakeUp(win);
  assert.equal(q(win, ".notes-pop")?.getAttribute("aria-label"), "Highlight");
  assert.deepEqual(visibleActions(win), ["Save note", "Cancel", "Share", "Remove"]);
  assert.equal(q(win, ".notes-pop .notes-colors [aria-checked='true']")?.textContent, "Green");
  assert.ok((win.document.activeElement as unknown) === q(win, ".notes-pop__field"));
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "On the green one.";
  popAction(win, "save").click();
  assert.deepEqual(
    storedItems(win).map((found) => [found.id, found.note, found.color]),
    [[id, "On the green one.", "green"]],
    "the note goes on the same highlight",
  );
});

/** Stores, as "another tab" would, a highlight on the same passage as `selectAndTakeUp` with the given note and colour. */
function otherTabNotes(win: Window, note: string, color: string) {
  const other = page();
  start(other as unknown as globalThis.Window);
  const paragraph = q(other, "article p:last-of-type")?.firstChild as Node;
  select(other, paragraph, 2, paragraph, 13);
  shortcut(other);
  markAs(other, "Amber");
  const theirs = parseStored(other.localStorage.getItem(KEY)).get("tools") ?? [];
  const mine = parseStored(win.localStorage.getItem(KEY)).get("tools") ?? [];
  const added = theirs.map((found) => ({ ...found, note, color }));
  win.localStorage.setItem(KEY, stored({ tools: [...mine, ...added] }));
  return added[0]?.id;
}

test("a new note saved on a passage another tab noted meanwhile keeps that note, and its colour unless one was picked", () => {
  for (const [typed, pick, note, color] of [
    ["", undefined, "important", "green"],
    ["", "Pink", "important", "pink"],
    ["Mine instead.", undefined, "Mine instead.", "green"],
  ] as const) {
    const { win } = stage([CONTRACT]);
    selectAndTakeUp(win);
    if (pick) popButton(win, pick).click();
    (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = typed;
    const id = otherTabNotes(win, "important", "green");
    popAction(win, "save").click();
    const saved = storedItems(win).filter((found) => found.quote === SELECTED);
    assert.deepEqual(
      saved.map((found) => [found.id, found.note, found.color]),
      [[id, note, color]],
      `typed "${typed}", picked ${pick ?? "nothing"}: one highlight, the other tab's note kept unless replaced`,
    );
    assert.equal(liveText(win), "Note saved.");
  }
});

test("the panel's form saving an empty note on a passage another tab noted meanwhile keeps that note", () => {
  const win = page({ popover: false });
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  assert.equal(
    q<HTMLDialogElement>(win, ".notes-dialog")?.open,
    true,
    "without the Popover API the shortcut opens the panel",
  );
  [...(win.document as unknown as Document).querySelectorAll<HTMLButtonElement>(".notes-dialog__selection button")]
    .find((button) => button.textContent === "Add note")
    ?.click();
  assert.equal(noteForm(win).open(), true, "and its Add note opens the panel's form");
  const id = otherTabNotes(win, "important", "green");
  noteForm(win).save();
  assert.deepEqual(
    storedItems(win).map((found) => [found.id, found.note, found.color]),
    [[id, "important", "green"]],
  );
});

test("a new note whose save the browser refuses stays open with the draft, the text and the reason", () => {
  const { win, calls } = stage([CONTRACT]);
  selectAndTakeUp(win);
  popButton(win, "Green").click();
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "Keep me.";
  const before = win.localStorage.getItem(KEY);
  const refuse = vi.spyOn(win.localStorage, "setItem").mockImplementation(() => {
    throw new win.DOMException("full", "QuotaExceededError");
  });
  popAction(win, "save").click();
  assert.deepEqual(calls, ["show"], "the popover stays open");
  assert.match(q(win, ".notes-pop__message")?.textContent ?? "", /would not save the change/);
  assert.equal((q(win, ".notes-pop__field") as HTMLTextAreaElement).value, "Keep me.");
  assert.deepEqual(painted(win, highlightName("green", false)), [SELECTED], "the draft is still drawn");
  assert.equal(win.localStorage.getItem(KEY), before);
  refuse.mockRestore();
  popAction(win, "save").click();
  assert.equal(storedItems(win).find((found) => found.quote === SELECTED)?.note, "Keep me.", "a retry saves it");
});

test("on a phone a new note opens in the sheet, and crossing the sheet's width keeps the draft, the text and focus", () => {
  const win = page({ items: [CONTRACT] });
  layout(win, { ...RECTS, [SELECTED]: [rect(20, 300, 120, 320)] });
  const calls = withPopover(win);
  const listeners: ((event: unknown) => void)[] = [];
  const query = {
    matches: true,
    media: "(max-width: 40rem)",
    addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.push(listener),
  };
  Object.defineProperty(win, "matchMedia", { configurable: true, value: () => query });
  start(win as unknown as globalThis.Window);
  selectAndTakeUp(win);
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  assert.equal(pop.hasAttribute("data-sheet"), true, "a sheet");
  assert.equal(pop.getAttribute("aria-label"), "Mark the selection");
  assert.deepEqual(
    popChildren(win),
    [
      "notes-pop__grip",
      "notes-pop__grab",
      "notes-pop__field",
      "notes-pop__meta",
      "notes-pop__head",
      "notes-pop__actions",
      "notes-pop__message",
    ],
    "the field comes first in the sheet",
  );
  assert.equal(radios(win).length, 7, "with the colour dots");
  assert.ok((win.document.activeElement as unknown) === field, "and focus in the field");
  field.value = "Typed on the phone.";
  popButton(win, "Blue").click();
  field.focus();
  for (const wide of [true, false]) {
    query.matches = !wide;
    for (const listener of listeners) listener({});
    assert.deepEqual(calls, ["show"], "the popover never closes");
    assert.equal(pop.hasAttribute("data-sheet"), !wide, wide ? "now under the passage" : "a sheet again");
    assert.equal(field.value, "Typed on the phone.", "the text is kept");
    assert.ok((win.document.activeElement as unknown) === field, "and focus with it");
    assert.deepEqual(painted(win, highlightName("blue", false)), [SELECTED], "and the blue draft");
    assert.equal(popChildren(win)[2], wide ? "notes-pop__head" : "notes-pop__field", "in the layout's own order");
  }
  assert.equal(win.localStorage.getItem(KEY), stored({ tools: [CONTRACT] }), "nothing was stored");
});

// A note box the reader moves aside on a desktop (the owner's pick C1, 2026-11-28). happy-dom has no layout, so the box
// is given a rectangle that follows the left and top the script sets, as a browser's would.
function movable(win: Window) {
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  vi.spyOn(pop, "getBoundingClientRect").mockImplementation(() => {
    const left = Number.parseFloat(pop.style.left) || 0;
    const top = Number.parseFloat(pop.style.top) || 0;
    return rect(left, top, left + 372, top + 200) as unknown as DOMRect;
  });
  return pop;
}

function pointer(
  win: Window,
  type: string,
  x: number,
  y: number,
  options: { pointerType?: string; buttons?: number } = {},
) {
  const grip = q(win, ".notes-pop__grip") as Element;
  const event = new win.PointerEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    // The primary button is held from the press until it is let go.
    buttons: options.buttons ?? (type === "pointerup" ? 0 : 1),
    pointerId: 1,
    pointerType: options.pointerType ?? "mouse",
    bubbles: true,
    cancelable: true,
  });
  grip.dispatchEvent(event as unknown as Event);
  return event;
}

function gripKey(win: Window, key: string) {
  const event = new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  (q(win, ".notes-pop__grip") as Element).dispatchEvent(event as unknown as Event);
  return event;
}

/** Opens a new note under its passage, types a draft and drags the grip by (dx, dy) from (100, 400). */
function freeNote(win: Window, dx: number, dy: number) {
  selectAndTakeUp(win);
  const pop = movable(win);
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "A draft that must survive every move.";
  pop.style.left = "100px";
  pop.style.top = "400px";
  const down = pointer(win, "pointerdown", 110, 404);
  pointer(win, "pointermove", 110 + dx, 404 + dy);
  pointer(win, "pointerup", 110 + dx, 404 + dy);
  return { pop, field, down };
}

test("the draft of a popover a selection opened moves with the box, and a drag keeps focus in the field", async () => {
  const { win } = stage([CONTRACT]);
  await offerSelection(win);
  const pop = movable(win);
  pop.style.left = "100px";
  pop.style.top = "400px";
  pointer(win, "pointerdown", 110, 404);
  pointer(win, "pointermove", 310, 254);
  pointer(win, "pointerup", 310, 254);
  assert.equal(pop.hasAttribute("data-free"), true);
  assert.ok((win.document.activeElement as unknown) === q(win, ".notes-pop__field"), "focus stays in the field");
  assert.deepEqual(
    painted(win, PLAIN).sort(),
    ["a contract with a model", SELECTED].sort(),
    "the draft shows in the text",
  );
  popAction(win, "save").click();
  assert.equal(storedItems(win).find((found) => found.quote === SELECTED)?.note, "", "Save still stores the mark");
});

test("Alt+Shift+N with a free box open opens the notes panel over it and keeps its draft", () => {
  const { win, calls } = stage([CONTRACT]);
  const { pop, field } = freeNote(win, 200, -150);
  field.blur();
  shortcut(win);
  assert.equal(q<HTMLDialogElement>(win, ".notes-dialog")?.open, true, "the panel opens");
  assert.equal(pop.hasAttribute("data-free"), true, "the box stays free");
  assert.equal(field.value, "A draft that must survive every move.");
  assert.equal(calls.includes("hide"), false, "the box never closed");
});

test("the note box has a grip named Move note, and a drag past a few pixels moves and frees it, keeping the draft", () => {
  const { win, calls } = stage([CONTRACT]);
  selectAndTakeUp(win);
  const pop = movable(win);
  const grip = q<HTMLButtonElement>(win, ".notes-pop__grip") as HTMLButtonElement;
  assert.equal(grip.tagName, "BUTTON");
  assert.equal(grip.getAttribute("aria-label"), "Move note");
  assert.equal(grip.getAttribute("type"), "button");
  assert.equal(pop.firstElementChild, grip, "the grip is the box's top row");
  assert.equal(pop.getAttribute("popover"), "auto", "a box under its passage closes on a click outside");
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "A draft.";
  pop.style.left = "100px";
  pop.style.top = "400px";
  const down = pointer(win, "pointerdown", 110, 404);
  assert.equal(down.defaultPrevented, true, "the press keeps focus where it was and selects no text");
  assert.ok((win.document.activeElement as unknown) === field, "focus stays in the field");
  pointer(win, "pointermove", 112, 405);
  assert.equal(pop.hasAttribute("data-free"), false, "a move of two pixels moves nothing");
  pointer(win, "pointermove", 310, 254);
  assert.equal(pop.hasAttribute("data-free"), true, "past the threshold the box is free");
  assert.equal(pop.hasAttribute("data-dragging"), true);
  assert.equal(pop.getAttribute("popover"), "manual", "a free box closes only on its own buttons and Escape");
  assert.deepEqual([pop.style.left, pop.style.top], ["300px", "250px"], "the box follows the pointer");
  pointer(win, "pointermove", 2000, -50);
  assert.deepEqual([pop.style.left, pop.style.top], [`${1024 - 372 - 8}px`, "8px"], "and stays 8px inside the window");
  pointer(win, "pointerup", 2000, -50);
  assert.equal(pop.hasAttribute("data-dragging"), false);
  assert.equal(field.value, "A draft.", "the draft survives the drag");
  assert.ok((win.document.activeElement as unknown) === field, "and focus with it");
  assert.match(liveText(win), /^Note moved\./);
  assert.equal(calls.includes("hide"), false, "the box never closed");
  assert.equal(win.localStorage.getItem(KEY), stored({ tools: [CONTRACT] }), "nothing was stored");
});

test("a finger, a right button or a sheet never drags the box", () => {
  const { win } = stage([CONTRACT]);
  selectAndTakeUp(win);
  const pop = movable(win);
  pointer(win, "pointerdown", 110, 404, { pointerType: "touch" });
  pointer(win, "pointermove", 310, 254, { pointerType: "touch" });
  assert.equal(pop.hasAttribute("data-free"), false, "a finger moves nothing");
  const right = new win.PointerEvent("pointerdown", { button: 2, pointerId: 1, pointerType: "mouse", bubbles: true });
  (q(win, ".notes-pop__grip") as Element).dispatchEvent(right as unknown as Event);
  pointer(win, "pointermove", 310, 254);
  assert.equal(pop.hasAttribute("data-free"), false, "nor does the right button");
  pop.toggleAttribute("data-sheet", true);
  pointer(win, "pointerdown", 110, 404);
  pointer(win, "pointermove", 310, 254);
  assert.equal(gripKey(win, "ArrowRight").defaultPrevented, false, "nor an arrow key on a sheet");
  assert.equal(pop.hasAttribute("data-free"), false, "a sheet stays on the bottom edge");
});

test("with the grip focused the arrow keys move the box 16px, and Home puts it back under its passage", () => {
  const { win } = stage([CONTRACT]);
  layout(win, { ...RECTS, [SELECTED]: [rect(20, 300, 120, 320)] });
  selectAndTakeUp(win);
  const pop = movable(win);
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "Typed, then moved by key.";
  const home = [pop.style.left, pop.style.top];
  assert.deepEqual(home, ["20px", "328px"], "it opened under its passage");
  pop.style.left = "100px";
  pop.style.top = "400px";
  (q<HTMLButtonElement>(win, ".notes-pop__grip") as HTMLButtonElement).focus();
  for (const [key, left, top] of [
    ["ArrowRight", 116, 400],
    ["ArrowRight", 132, 400],
    ["ArrowDown", 132, 416],
    ["ArrowUp", 132, 400],
    ["ArrowLeft", 116, 400],
  ] as const) {
    assert.equal(gripKey(win, key).defaultPrevented, true, `${key} is the grip's`);
    assert.deepEqual([pop.style.left, pop.style.top], [`${left}px`, `${top}px`], `${key} moves 16px`);
  }
  assert.equal(pop.hasAttribute("data-free"), true);
  assert.equal(gripKey(win, "Tab").defaultPrevented, false, "Tab still leaves the grip");
  assert.equal(gripKey(win, "Home").defaultPrevented, true);
  assert.equal(pop.hasAttribute("data-free"), false, "Home puts it back");
  assert.equal(pop.getAttribute("popover"), "auto", "where a click outside closes it again");
  assert.deepEqual([pop.style.left, pop.style.top], home, "under its passage, where it opened");
  assert.equal(liveText(win), "Note back under its passage.");
  assert.equal(field.value, "Typed, then moved by key.");
  assert.ok(
    (win.document.activeElement as unknown) === q(win, ".notes-pop__grip"),
    "focus stays on the grip after Home",
  );
});

test("a double-click on the grip puts a free box back", () => {
  const { win } = stage([CONTRACT]);
  const { pop, field } = freeNote(win, 200, -150);
  assert.equal(pop.hasAttribute("data-free"), true);
  (q(win, ".notes-pop__grip") as Element).dispatchEvent(
    new win.MouseEvent("dblclick", { bubbles: true, cancelable: true }) as unknown as Event,
  );
  assert.equal(pop.hasAttribute("data-free"), false);
  assert.equal(pop.getAttribute("popover"), "auto");
  assert.equal(field.value, "A draft that must survive every move.");
});

test("a free box stays where it was put while the page scrolls, and never hides with its passage", () => {
  const { win } = stage([CONTRACT]);
  const { pop } = freeNote(win, 200, -150);
  const at = [pop.style.left, pop.style.top];
  // The passage scrolls far above the window.
  vi.spyOn(win.Range.prototype, "getClientRects").mockReturnValue([rect(10, -900, 200, -880)] as never);
  win.dispatchEvent(new win.Event("scroll"));
  assert.deepEqual([pop.style.left, pop.style.top], at, "it stays put");
  assert.equal(pop.hasAttribute("data-offscreen"), false, "and shows");
  assert.equal(pop.hasAttribute("data-side"), false, "with no side of a passage");
});

test("a click on a mark and a selection elsewhere leave a free box open with its draft, and offer no popover", async () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  const { pop, field } = freeNote(win, 200, -150);
  // A click on another highlight opens nothing while the box is free.
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  assert.equal(pop.getAttribute("aria-label"), "Mark the selection", "the box is still the new mark");
  assert.equal(field.value, "A draft that must survive every move.");
  assert.deepEqual(painted(win, PLAIN).sort(), ["a contract with a model", SELECTED].sort(), "and its draft is drawn");
  // A selection in the article, which would otherwise offer the popover, offers nothing: it would replace the draft.
  const paragraph = q(win, "article p:last-of-type")?.lastChild as Node;
  select(win, paragraph, 30, paragraph, 38);
  win.document.dispatchEvent(new win.Event("selectionchange"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(pop.hasAttribute("data-free"), true);
  assert.equal(field.value, "A draft that must survive every move.");
  assert.deepEqual(calls, ["show", "show"], "never closed: shown, then shown again as a manual popover");
  // Once the box is closed a selection offers the popover again, on the new passage.
  popAction(win, "cancel").click();
  select(win, paragraph, 30, paragraph, 38);
  win.document.dispatchEvent(new win.Event("selectionchange"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(pop.hasAttribute("data-test-open"), true, "the popover is offered again");
  assert.equal(pop.hasAttribute("data-free"), false);
});

test("Escape, Cancel and Save note close a free box as before, and the next box opens under its passage again", () => {
  for (const how of ["escape", "cancel", "save"] as const) {
    const { win, calls } = stage([CONTRACT]);
    const { pop } = freeNote(win, 200, -150);
    if (how === "escape") {
      (q(win, ".notes-pop__field") as HTMLElement).focus();
      win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    } else popAction(win, how).click();
    assert.equal(calls.at(-1), "hide", `${how} closes the box`);
    assert.equal(pop.hasAttribute("data-free"), false, `${how}: no longer free`);
    assert.equal(pop.getAttribute("popover"), "auto", `${how}: the next box closes on a click outside again`);
    assert.ok(!win.document.activeElement?.closest(".notes-pop"), `${how}: focus is not left in it`);
    const notes = storedItems(win).filter((found) => found.note !== "");
    assert.deepEqual(
      notes.map((found) => found.note),
      how === "save" ? ["A draft that must survive every move."] : [],
      `${how}: only Save note stores the draft`,
    );
  }
});

test("a drag ends when the grip loses its pointer capture or the button is found let go", () => {
  const { win } = stage([CONTRACT]);
  selectAndTakeUp(win);
  const pop = movable(win);
  pop.style.left = "100px";
  pop.style.top = "400px";
  pointer(win, "pointerdown", 110, 404);
  pointer(win, "pointermove", 310, 254);
  assert.equal(pop.hasAttribute("data-dragging"), true);
  // The browser takes the capture away, as when the grip is hidden, and then says so.
  const grip = q(win, ".notes-pop__grip") as Element & { releasePointerCapture?: (id: number) => void };
  grip.releasePointerCapture?.(1);
  pointer(win, "lostpointercapture", 310, 254);
  assert.equal(pop.hasAttribute("data-dragging"), false, "a lost capture ends the drag");
  pointer(win, "pointermove", 400, 300);
  assert.deepEqual([pop.style.left, pop.style.top], ["300px", "250px"], "and the box no longer follows the pointer");
  pointer(win, "pointerdown", 310, 254);
  pointer(win, "pointermove", 360, 300);
  assert.equal(pop.hasAttribute("data-dragging"), true);
  pointer(win, "pointermove", 420, 320, { buttons: 0 });
  assert.equal(pop.hasAttribute("data-dragging"), false, "a move with no button held ends the drag");
  pointer(win, "pointermove", 500, 400);
  assert.deepEqual([pop.style.left, pop.style.top], ["350px", "296px"], "where the last held move left it");
});

test("the Notes button opens the panel over a free box without closing it, and Escape in the panel leaves the box", () => {
  const { win, calls } = stage([CONTRACT]);
  const { pop, field } = freeNote(win, 200, -150);
  (q<HTMLButtonElement>(win, ".notes-open") as HTMLButtonElement).click();
  assert.equal(q<HTMLDialogElement>(win, ".notes-dialog")?.open, true, "the panel opens");
  assert.equal(calls.includes("hide"), false, "the free box stays open");
  assert.equal(pop.hasAttribute("data-free"), true);
  assert.equal(field.value, "A draft that must survive every move.");
  assert.deepEqual(painted(win, PLAIN).sort(), ["a contract with a model", SELECTED].sort(), "with its draft drawn");
  // An Escape from inside the panel is the panel's; the box stays.
  (q(win, ".notes-dialog") as Element).dispatchEvent(
    new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as unknown as Event,
  );
  assert.equal(calls.includes("hide"), false, "Escape meant for the panel leaves the box open");
  assert.equal(field.value, "A draft that must survive every move.");
  // Home with the panel open puts the box back, but keeps it manual, so showing it as auto closes nothing else.
  gripKey(win, "Home");
  assert.equal(pop.hasAttribute("data-free"), false);
  assert.equal(pop.getAttribute("popover"), "manual", "it stays manual while the panel is open");
  (q<HTMLDialogElement>(win, ".notes-dialog") as HTMLDialogElement).close();
  // With nothing else open, an Escape anywhere closes the box, and it is auto again for the next one.
  win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.equal(calls.at(-1), "hide", "Escape closes it once the panel is gone");
  assert.equal(pop.getAttribute("popover"), "auto");
});

test("an Escape for the header's search or menu, or from the header's search box, leaves a free box open", () => {
  const { win, calls } = stage([CONTRACT]);
  const { field } = freeNote(win, 200, -150);
  // The sticky header as SiteHeader.astro draws it, reduced to what src/scripts/header.ts reads.
  const doc = win.document as unknown as Document;
  const header = doc.createElement("header");
  header.setAttribute("data-site-header", "");
  const input = doc.createElement("input");
  const search = doc.createElement("button");
  search.setAttribute("data-search-toggle", "");
  search.setAttribute("aria-expanded", "true");
  const menu = doc.createElement("button");
  menu.setAttribute("data-menu-button", "");
  menu.setAttribute("aria-expanded", "false");
  header.append(input, search, menu);
  doc.body.prepend(header);
  const pressEscape = (target: EventTarget) =>
    target.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as never);
  pressEscape(doc.body);
  assert.equal(calls.includes("hide"), false, "an Escape while the search panel is open is the header's");
  search.setAttribute("aria-expanded", "false");
  menu.setAttribute("aria-expanded", "true");
  pressEscape(doc.body);
  assert.equal(calls.includes("hide"), false, "and so is one while the menu is open");
  menu.setAttribute("aria-expanded", "false");
  pressEscape(input);
  assert.equal(calls.includes("hide"), false, "and one from the header's search box");
  assert.equal(field.value, "A draft that must survive every move.");
  pressEscape(doc.body);
  assert.equal(calls.at(-1), "hide", "with nothing else open, Escape closes the box");
});

test("Escape from inside a free box closes it even while the notes panel is open", () => {
  const { win, calls } = stage([CONTRACT]);
  const { field } = freeNote(win, 200, -150);
  (q<HTMLButtonElement>(win, ".notes-open") as HTMLButtonElement).click();
  field.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as never);
  assert.equal(calls.at(-1), "hide");
});

test("a free box that crosses into the sheet's width stops being free and keeps its draft", () => {
  const win = page({ items: [CONTRACT] });
  layout(win, { ...RECTS, [SELECTED]: [rect(20, 300, 120, 320)] });
  const calls = withPopover(win);
  const listeners: ((event: unknown) => void)[] = [];
  const query = {
    matches: false,
    media: "(max-width: 40rem)",
    addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.push(listener),
  };
  Object.defineProperty(win, "matchMedia", { configurable: true, value: () => query });
  start(win as unknown as globalThis.Window);
  const { pop, field } = freeNote(win, 200, -150);
  assert.equal(pop.getAttribute("popover"), "manual");
  query.matches = true;
  for (const listener of listeners) listener({});
  assert.equal(pop.hasAttribute("data-sheet"), true, "now a sheet");
  assert.equal(pop.hasAttribute("data-free"), false, "and not free");
  assert.equal(pop.getAttribute("popover"), "auto", "so a tap outside closes it, as on a phone");
  assert.equal(field.value, "A draft that must survive every move.");
  assert.equal(calls.includes("hide"), false, "it never closed");
});

test("opening a highlight's marker while a new note is open drops the new note", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  selectAndTakeUp(win);
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "Typed, then left.";
  (markers(win)[0] as HTMLElement).dispatchEvent(
    new win.MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }) as unknown as Event,
  );
  assert.deepEqual(calls, ["show"], "one popover, now on the highlight");
  assert.equal(q(win, ".notes-pop")?.getAttribute("aria-label"), "Highlight");
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "A failed call comes back again");
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model"], "the new note's draft is gone");
  assert.notEqual((q(win, ".notes-pop__field") as HTMLTextAreaElement).value, "Typed, then left.");
});

test("an Escape that ends an input method's composition leaves the new note open", () => {
  const { win, calls } = stage([CONTRACT]);
  selectAndTakeUp(win);
  const composing = new win.KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    isComposing: true,
  });
  (q(win, ".notes-pop__field") as Element).dispatchEvent(composing as unknown as Event);
  assert.equal(composing.defaultPrevented, false);
  assert.deepEqual(calls, ["show"], "still open");
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model", SELECTED]);
});

test("the shortcut on a passage below the window scrolls the passage itself into view, just below the header", () => {
  for (const header of [0, 56]) {
    const { win } = stage([CONTRACT]);
    layout(win, { ...RECTS, [SELECTED]: [rect(20, 1300, 120, 1320)] });
    if (header) win.document.documentElement.style.setProperty("--header-height", `${header}px`);
    Object.defineProperty(win, "innerHeight", { configurable: true, value: 800 });
    const scrolls: number[] = [];
    Object.defineProperty(win, "scrollBy", { configurable: true, value: (_x: number, y: number) => scrolls.push(y) });
    const paragraph = q<HTMLElement>(win, "article p:last-of-type") as HTMLElement;
    const block = vi.fn();
    Object.defineProperty(paragraph, "scrollIntoView", { configurable: true, value: block });
    selectAndTakeUp(win);
    // The passage's first line at 1300 lands 16px below the header: 1300 - header - 16.
    assert.deepEqual(scrolls, [1300 - header - 16], `with a ${header}px header`);
    assert.equal(block.mock.calls.length, 0, "its block, which can be taller than the window, is not what scrolls");
  }
});

test("the shortcut on a passage above the window, with a phone header slid away, scrolls up past the header's full height", () => {
  const { win } = stage([CONTRACT]);
  layout(win, { ...RECTS, [SELECTED]: [rect(20, -300, 120, -280)] });
  const root = win.document.documentElement;
  root.style.setProperty("--header-height", "52px");
  root.setAttribute("data-header-hidden", "");
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 800 });
  const scrolls: number[] = [];
  Object.defineProperty(win, "scrollBy", { configurable: true, value: (_x: number, y: number) => scrolls.push(y) });
  selectAndTakeUp(win);
  // An upward scroll brings the header back, so the line lands 16px below where it will be: -300 - 52 - 16.
  assert.deepEqual(scrolls, [-368]);
});

test("the popover is placed again when the phone header slides back or away", async () => {
  const { win } = stage([CONTRACT]);
  const at: { rects: Rect[] } = { rects: [rect(20, 30, 120, 50)] };
  vi.spyOn(win.Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const text = this.toString().replace(/\s+/g, " ");
    return (text === SELECTED ? at.rects : ((RECTS as Record<string, Rect[]>)[text] ?? [])) as never;
  } as never);
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 800 });
  const root = win.document.documentElement;
  root.style.setProperty("--header-height", "52px");
  root.setAttribute("data-header-hidden", "");
  selectAndTakeUp(win);
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  assert.equal(pop.style.top, "58px", "under the passage, with the header away");
  assert.equal(pop.hasAttribute("data-offscreen"), false);
  // The header's script shows it again a frame later: the passage is now under it.
  root.removeAttribute("data-header-hidden");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(pop.hasAttribute("data-offscreen"), true, "the passage under the header counts as away");
  root.setAttribute("data-header-hidden", "");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(pop.hasAttribute("data-offscreen"), false, "and it shows again when the header slides away");
});

test("the popover stays below the sticky header, and a passage under the header counts as away", () => {
  const { win } = stage([CONTRACT]);
  const at: { rects: Rect[] } = { rects: [rect(120, 60, 220, 80)] };
  vi.spyOn(win.Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const text = this.toString().replace(/\s+/g, " ");
    return (text === SELECTED ? at.rects : ((RECTS as Record<string, Rect[]>)[text] ?? [])) as never;
  } as never);
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 420 });
  const root = win.document.documentElement;
  root.style.setProperty("--header-height", "56px");
  // A passage just under the header puts the popover below, never over the header.
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  vi.spyOn(pop, "getBoundingClientRect").mockReturnValue(rect(0, 0, 372, 300) as unknown as DOMRect);
  selectAndTakeUp(win);
  win.dispatchEvent(new win.Event("scroll"));
  assert.equal(pop.style.top, "88px", "under the passage");
  // Near the foot of a short window it would flip above, but the header leaves no room there, so it stays below.
  at.rects = [rect(120, 200, 220, 220)];
  win.dispatchEvent(new win.Event("scroll"));
  assert.equal(pop.getAttribute("data-side"), "below");
  assert.equal(pop.style.top, "112px", "clamped to the window's foot, 420 - 300 - 8");
  at.rects = [rect(120, 300, 220, 320)];
  win.dispatchEvent(new win.Event("scroll"));
  assert.equal(pop.getAttribute("data-side"), "above");
  assert.equal(pop.style.top, "64px", "the flipped popover stops at the header's edge, not under it");
  // A passage scrolled under the header is away, so the popover hides.
  at.rects = [rect(120, 20, 220, 40)];
  win.dispatchEvent(new win.Event("scroll"));
  assert.equal(pop.hasAttribute("data-offscreen"), true);
  root.setAttribute("data-header-hidden", "");
  win.dispatchEvent(new win.Event("scroll"));
  assert.equal(pop.hasAttribute("data-offscreen"), false, "unless the header has slid away");
});

test("a popover hidden with its passage that crosses into a sheet shows again with focus back in its field", () => {
  const win = page({ items: [CONTRACT] });
  const at: { rects: Rect[] } = { rects: [rect(20, 300, 120, 320)] };
  layout(win, RECTS);
  vi.spyOn(win.Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const text = this.toString().replace(/\s+/g, " ");
    return (text === SELECTED ? at.rects : ((RECTS as Record<string, Rect[]>)[text] ?? [])) as never;
  } as never);
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 800 });
  withPopover(win);
  const listeners: ((event: unknown) => void)[] = [];
  const query = {
    matches: false,
    media: "(max-width: 40rem)",
    addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.push(listener),
  };
  Object.defineProperty(win, "matchMedia", { configurable: true, value: () => query });
  start(win as unknown as globalThis.Window);
  selectAndTakeUp(win);
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "Still mine.";
  at.rects = [rect(20, -500, 120, -480)];
  win.dispatchEvent(new win.Event("scroll"));
  assert.equal(pop.hasAttribute("data-offscreen"), true);
  // A browser drops focus from the hidden popover.
  field.blur();
  query.matches = true;
  for (const listener of listeners) listener({});
  assert.equal(pop.hasAttribute("data-sheet"), true);
  assert.equal(pop.hasAttribute("data-offscreen"), false, "a sheet always shows");
  assert.ok((win.document.activeElement as unknown) === field, "and focus is back in the field");
  assert.equal(field.value, "Still mine.");
});

test("the sheet's reveal keeps the passage's first line below the header while it shows", () => {
  for (const [hidden, expected] of [
    [false, 228],
    [true, 284],
  ] as const) {
    const capped = sheetWindow(40);
    const root = capped.win.document.documentElement;
    root.style.setProperty("--header-height", "56px");
    if (hidden) root.setAttribute("data-header-hidden", "");
    click(capped.win, q(capped.win, "article p:last-of-type"), 50, 310);
    // The first line's top at 300 allows 284px of scroll, less the 56px header while it shows.
    assert.deepEqual(
      capped.scrolls,
      [expected],
      hidden ? "a hidden header leaves the whole window" : "with the header",
    );
  }
});

test("a popover whose passage scrolls out of the window hides, still open, and comes back with focus in its field", () => {
  const { win, calls } = stage([CONTRACT]);
  const at: { rects: Rect[] } = { rects: [rect(20, 300, 120, 320)] };
  vi.spyOn(win.Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const text = this.toString().replace(/\s+/g, " ");
    return (text === SELECTED ? at.rects : ((RECTS as Record<string, Rect[]>)[text] ?? [])) as never;
  } as never);
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 800 });
  selectAndTakeUp(win);
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "Half written.";
  assert.equal(pop.hasAttribute("data-offscreen"), false);
  for (const away of [rect(20, -400, 120, -380), rect(20, 1200, 120, 1220)]) {
    at.rects = [away];
    win.dispatchEvent(new win.Event("scroll"));
    assert.equal(pop.hasAttribute("data-offscreen"), true, "hidden while the passage is away");
    assert.deepEqual(calls, ["show"], "but still open");
    field.blur();
    at.rects = [rect(20, 300, 120, 320)];
    win.dispatchEvent(new win.Event("scroll"));
    assert.equal(pop.hasAttribute("data-offscreen"), false, "shown when the passage returns");
    assert.ok((win.document.activeElement as unknown) === field, "with focus back in the field");
    assert.equal(field.value, "Half written.");
  }
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model", SELECTED], "the draft stays drawn throughout");
});

test("a new note's popover sits under the passage, flips above near the window's foot, and stays within the column", () => {
  const { win } = stage([CONTRACT]);
  const at: { rects: Rect[] } = { rects: [rect(120, 300, 220, 320)] };
  vi.spyOn(win.Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const text = this.toString().replace(/\s+/g, " ");
    return (text === SELECTED ? at.rects : ((RECTS as Record<string, Rect[]>)[text] ?? [])) as never;
  } as never);
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 800 });
  Object.defineProperty(win.document.documentElement, "clientWidth", { configurable: true, value: 1024 });
  const pop = q(win, ".notes-pop") as HTMLElement;
  vi.spyOn(pop, "getBoundingClientRect").mockReturnValue(rect(0, 0, 372, 200) as unknown as DOMRect);
  // The column is the first paragraph, from 0 to 400 here.
  vi.spyOn(q(win, "article p") as Element, "getBoundingClientRect").mockReturnValue(
    rect(20, 0, 600, 100) as unknown as DOMRect,
  );
  selectAndTakeUp(win);
  const place = () => [pop.style.top, pop.style.left, pop.getAttribute("data-side")];
  assert.deepEqual(place(), ["328px", "120px", "below"], "under the passage's last line, from where it starts");
  // The page scrolls the passage near the window's foot: the popover follows it and flips above.
  at.rects = [rect(120, 700, 220, 720)];
  win.dispatchEvent(new win.Event("scroll"));
  assert.deepEqual(place(), ["492px", "120px", "above"]);
  // A passage near the column's right edge keeps the popover inside the column.
  at.rects = [rect(500, 300, 580, 320)];
  win.dispatchEvent(new win.Event("resize"));
  assert.deepEqual(place(), ["328px", "228px", "below"], "its right edge meets the column's");
  // A narrow window clamps it to the window's edge, 8 pixels in.
  Object.defineProperty(win.document.documentElement, "clientWidth", { configurable: true, value: 500 });
  win.dispatchEvent(new win.Event("resize"));
  assert.deepEqual(place(), ["328px", "120px", "below"]);
  at.rects = [rect(10, 10, 60, 30)];
  vi.spyOn(q(win, "article p") as Element, "getBoundingClientRect").mockReturnValue(
    rect(0, 0, 900, 100) as unknown as DOMRect,
  );
  win.dispatchEvent(new win.Event("scroll"));
  assert.deepEqual(place(), ["38px", "10px", "below"]);
  at.rects = [rect(700, 10, 760, 30)];
  win.dispatchEvent(new win.Event("scroll"));
  assert.deepEqual(place(), ["38px", "120px", "below"], "never past the window's right edge");
});

test("Save works from the stored list, so another tab's change is kept, and adds a deleted highlight back", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popAction(win, "edit").click();
  const other = item({ id: "three", quote: "from another tab", section: "errors" });
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT, FAILED, other] }));
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "Edited here";
  popAction(win, "save").click();
  assert.deepEqual(
    storedItems(win)
      .map((found) => found.id)
      .sort(),
    ["one", "three", "two"],
  );
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popAction(win, "edit").click();
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT, other] }));
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "Typed after the delete";
  popAction(win, "save").click();
  assert.equal(
    storedItems(win).find((found) => found.quote === "A failed call comes back again")?.note,
    "Typed after the delete",
    "the highlight another tab deleted is added back with the note",
  );
});

test("on a narrow window the popover is a bottom sheet that a swipe down on its handle closes", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  layout(win, RECTS);
  const calls = withPopover(win);
  Object.defineProperty(win, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches: query.includes("max-width: 40rem"), media: query }),
  });
  start(win as unknown as globalThis.Window);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  assert.equal(pop.hasAttribute("data-sheet"), true);
  assert.equal(pop.style.top, "", "a sheet is placed by its stylesheet, not by the click");
  const move = (type: string, y: number) => win.dispatchEvent(new win.MouseEvent(type, { clientY: y }) as never);
  const grab = q(win, ".notes-pop__grab") as Element;
  grab.dispatchEvent(new win.MouseEvent("pointerdown", { clientY: 100, bubbles: true }) as unknown as Event);
  move("pointermove", 130);
  assert.equal(pop.style.transform, "translateY(30px)", "the sheet follows the finger");
  move("pointerup", 130);
  assert.equal(pop.style.transform, "", "a short swipe springs back");
  assert.equal(calls.includes("hide"), false);
  grab.dispatchEvent(new win.MouseEvent("pointerdown", { clientY: 100, bubbles: true }) as unknown as Event);
  move("pointermove", 220);
  move("pointerup", 220);
  assert.equal(calls.includes("hide"), true, "a long swipe closes the sheet");
  assert.equal(pop.style.transform, "");
});

test("focus goes back to the marker after Escape or a keyboard open, not after a click outside", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  // A pointer open closed by a click elsewhere leaves focus alone.
  click(win, q(win, "article p:last-of-type"), 50, 310);
  (win.document.activeElement as unknown as HTMLElement | null)?.blur();
  lightDismiss(win);
  assert.ok(
    (win.document.activeElement as unknown) !== markers(win)[0],
    "a click outside keeps focus where the reader put it",
  );
  // Escape inside the popover closes it through closeEditor, which brings focus back to the marker.
  click(win, q(win, "article p:last-of-type"), 50, 310);
  const escapeKey = new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  (q(win, ".notes-pop__field, .notes-pop button") as Element).dispatchEvent(escapeKey as unknown as Event);
  assert.equal(escapeKey.defaultPrevented, true, "the script closes it before the browser's own light dismiss");
  assert.deepEqual(calls, ["show", "show", "hide"]);
  assert.ok((win.document.activeElement as unknown) === markers(win)[0], "Escape returns focus to the marker");
  // A keyboard open closed by a click outside, with focus left on the page, also returns focus to the marker.
  (markers(win)[0] as HTMLElement).dispatchEvent(
    new win.MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }) as unknown as Event,
  );
  (win.document.activeElement as unknown as HTMLElement | null)?.blur();
  lightDismiss(win);
  assert.ok(
    (win.document.activeElement as unknown) === markers(win)[0],
    "a keyboard reader's focus goes back to the marker",
  );
});

test("Save after another tab deleted the highlight adds it back with the note, and an unchanged Save writes nothing", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popAction(win, "edit").click();
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT] }));
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "Typed after the other tab deleted it";
  popAction(win, "save").click();
  const saved = storedItems(win).find((found) => found.quote === "A failed call comes back again");
  assert.equal(saved?.note, "Typed after the other tab deleted it", "the highlight is back with its note");
  assert.equal(storedItems(win).length, 2);
  // An unchanged Save does not write, and does not announce a removal.
  const plain = stage([CONTRACT]);
  click(plain.win, q(plain.win, "article p:nth-of-type(2)"), 50, 110);
  const before = plain.win.localStorage.getItem(KEY);
  popAction(plain.win, "save").click();
  assert.equal(plain.win.localStorage.getItem(KEY), before, "nothing was written");
  assert.doesNotMatch(q(plain.win, "[role='status'].visually-hidden")?.textContent ?? "", /removed/);
});

test("Save writes a fresh time, so the panel orders the highlight as it would after a panel edit", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popAction(win, "edit").click();
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "Newer";
  const before = storedItems(win).find((found) => found.id === "two")?.at ?? 0;
  popAction(win, "save").click();
  assert.ok((storedItems(win).find((found) => found.id === "two")?.at ?? 0) >= before);
  assert.equal(storedItems(win).find((found) => found.id === "two")?.note, "Newer");
});

test("a change in another tab updates an open popover, and closes it when the highlight is gone", () => {
  const { win } = stage([CONTRACT, FAILED]);
  const storage = () => {
    const event = new win.Event("storage");
    Object.defineProperty(event, "key", { value: KEY });
    win.dispatchEvent(event);
  };
  click(win, q(win, "article p:last-of-type"), 50, 310);
  assert.equal(q(win, ".notes-pop__note")?.textContent, "Remember the retry.");
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT, { ...FAILED, note: "Changed in tab B" }] }));
  storage();
  assert.equal(q(win, ".notes-pop__note")?.textContent, "Changed in tab B");
  const hide = vi.fn();
  Object.defineProperty(win.HTMLElement.prototype, "hidePopover", { configurable: true, value: hide });
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT] }));
  storage();
  assert.equal(hide.mock.calls.length > 0, true, "the popover closes on a highlight another tab deleted");
});

test("only the pointer that grabbed the sheet's handle moves it, and a layout change while open lays it out again", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  layout(win, RECTS);
  const calls = withPopover(win);
  const listeners: ((event: unknown) => void)[] = [];
  const query = {
    matches: true,
    media: "(max-width: 40rem)",
    addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.push(listener),
  };
  Object.defineProperty(win, "matchMedia", { configurable: true, value: () => query });
  start(win as unknown as globalThis.Window);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  const pointer = (type: string, id: number, y: number) => {
    const event = new win.MouseEvent(type, { clientY: y, bubbles: true }) as unknown as Event;
    Object.defineProperty(event, "pointerId", { value: id });
    return event;
  };
  (q(win, ".notes-pop__grab") as Element).dispatchEvent(pointer("pointerdown", 1, 100));
  win.dispatchEvent(pointer("pointermove", 2, 400) as never);
  assert.equal(pop.style.transform, "", "a second finger does not move the sheet");
  win.dispatchEvent(pointer("pointerup", 2, 400) as never);
  assert.equal(calls.includes("hide"), false, "nor does its release close it");
  win.dispatchEvent(pointer("pointermove", 1, 130) as never);
  assert.equal(pop.style.transform, "translateY(30px)");
  win.dispatchEvent(pointer("pointerup", 1, 130) as never);
  // Rotating to a wide window while the sheet is open turns it into the popover under the passage, still open.
  query.matches = false;
  for (const listener of listeners) listener({});
  assert.equal(calls.includes("hide"), false, "the popover stays open");
  assert.equal(pop.hasAttribute("data-sheet"), false);
  assert.equal(pop.getAttribute("data-side"), "below", "placed under its passage");
});

/** A phone-sized window for the bottom sheet: a visual viewport a test can resize, a scroll spy and a sheet at `top`. */
function sheetWindow(top: number) {
  const win = page({ items: [CONTRACT, FAILED] });
  layout(win, RECTS);
  withPopover(win);
  Object.defineProperty(win, "matchMedia", {
    configurable: true,
    value: () => ({ matches: true, media: "(max-width: 40rem)", addEventListener: () => undefined }),
  });
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 664 });
  const listeners: Record<string, (() => void)[]> = {};
  const visual = {
    height: 664,
    offsetTop: 0,
    addEventListener: (type: string, listener: () => void) => {
      listeners[type] = [...(listeners[type] ?? []), listener];
    },
  };
  Object.defineProperty(win, "visualViewport", { configurable: true, value: visual });
  const scrolls: number[] = [];
  Object.defineProperty(win, "scrollBy", { configurable: true, value: (_x: number, y: number) => scrolls.push(y) });
  start(win as unknown as globalThis.Window);
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  const edge = { top };
  vi.spyOn(pop, "getBoundingClientRect").mockImplementation(() => rect(0, edge.top, 390, 664) as unknown as DOMRect);
  const fire = (type: string) => {
    for (const listener of listeners[type] ?? []) listener();
  };
  return { win, pop, visual, scrolls, fire, edge };
}

test("the sheet follows the visual viewport: its bottom lift, its height cap and compact mode", () => {
  const { win, pop, visual, fire } = sheetWindow(400);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  assert.equal(pop.style.getPropertyValue("--notes-sheet-bottom"), "0px");
  assert.equal(pop.style.getPropertyValue("--notes-sheet-max"), "332px", "half of 664");
  assert.equal(pop.hasAttribute("data-compact"), false);
  // The keyboard opens: the visual viewport shrinks to 400px and the layout viewport keeps its height.
  visual.height = 400;
  fire("resize");
  assert.equal(pop.style.getPropertyValue("--notes-sheet-bottom"), "264px");
  assert.equal(pop.style.getPropertyValue("--notes-sheet-max"), "220px", "55% of 400");
  assert.equal(pop.hasAttribute("data-compact"), true, "the quotation goes");
  // A viewport with no height reading falls back to the window's, with no lift.
  visual.height = 0;
  fire("resize");
  assert.equal(pop.style.getPropertyValue("--notes-sheet-bottom"), "0px");
});

test("a passage under the sheet scrolls into view by its last line, and its first line stays on screen", () => {
  // CONTRACT's passage is one line at 100..120; FAILED's two lines are at 300..340.
  const covered = sheetWindow(300);
  click(covered.win, q(covered.win, "article p:nth-of-type(2)"), 50, 110);
  assert.deepEqual(covered.scrolls, [], "a passage above the sheet does not scroll the page");

  const lines = sheetWindow(310);
  click(lines.win, q(lines.win, "article p:last-of-type"), 50, 310);
  // The first line (300..320) is above the sheet's top at 310 but the last (320..340) is under it: 340 - (310 - 16).
  assert.deepEqual(lines.scrolls, [46], "the page scrolls by the last line's overlap");

  const tall = sheetWindow(200);
  click(tall.win, q(tall.win, "article p:last-of-type"), 50, 310);
  // The overlap would be 156px, but the first line's top (300) allows 284; here it is not the cap that binds.
  assert.deepEqual(tall.scrolls, [156]);

  const capped = sheetWindow(40);
  click(capped.win, q(capped.win, "article p:last-of-type"), 50, 310);
  // The overlap is 316px, and the first line's top at 300 stops the scroll at 284 so it stays visible.
  assert.deepEqual(capped.scrolls, [284]);
});

test("a viewport scroll that moves only the visual viewport's offset does not scroll the page again", () => {
  const { win, visual, scrolls, fire } = sheetWindow(310);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  const opened = scrolls.length;
  visual.offsetTop = 60;
  fire("scroll");
  fire("scroll");
  assert.equal(scrolls.length, opened, "no further scroll");
  visual.height = 400;
  fire("resize");
  assert.equal(scrolls.length, opened + 1, "a height change reveals the passage again");
});

test("a refresh keeps what a reader typed in a plain highlight's field, and a saved note is what a later delete is judged against", () => {
  const { win } = stage([CONTRACT, FAILED]);
  const storage = () => {
    const event = new win.Event("storage");
    Object.defineProperty(event, "key", { value: KEY });
    win.dispatchEvent(event);
  };
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "Half typed";
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT, { ...FAILED, color: "pink" }] }));
  storage();
  assert.equal((q(win, ".notes-pop__field") as HTMLTextAreaElement).value, "Half typed", "the typed text is kept");
  popAction(win, "save").click();
  assert.equal(storedItems(win).find((found) => found.id === "one")?.note, "Half typed");
  // After a save the stored note is the saved one, so another tab's delete closes the popover.
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  const hide = vi.fn();
  Object.defineProperty(win.HTMLElement.prototype, "hidePopover", { configurable: true, value: hide });
  win.localStorage.setItem(KEY, stored({ tools: [FAILED] }));
  storage();
  assert.equal(hide.mock.calls.length > 0, true);
});

test("a draft typed on a plain highlight stays as an edit when another tab adds a note to it", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "My draft";
  win.localStorage.setItem(KEY, stored({ tools: [{ ...CONTRACT, note: "From tab B" }, FAILED] }));
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: KEY });
  win.dispatchEvent(event);
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  assert.equal(field.hidden, false, "the field stays open");
  assert.equal(field.value, "My draft");
  assert.equal(popAction(win, "cancel").hidden, false, "Cancel can drop it for the other tab's note");
});

test("a wide window places the popover beside the passage, with no sheet attribute", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  const pop = q<HTMLElement>(win, ".notes-pop") as HTMLElement;
  assert.equal(pop.hasAttribute("data-sheet"), false);
  assert.notEqual(pop.style.top, "");
});

test("Remove in the popover deletes the highlight and closes the popover", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  popButton(win, "Remove").click();
  assert.deepEqual(
    storedItems(win).map((found) => found.id),
    ["two"],
  );
  assert.deepEqual(painted(win, PLAIN), []);
  assert.deepEqual(calls, ["show", "hide"]);
});

test("a plain highlight opens with focus in the note field, and Edit puts the caret at the end of the note", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  assert.equal(win.document.activeElement, field);
  popAction(win, "save").click();
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popAction(win, "edit").click();
  assert.equal(win.document.activeElement, field);
  assert.equal(field.selectionStart, "Remember the retry.".length);
  assert.equal(field.selectionEnd, "Remember the retry.".length);
});

test("Remove and Close shut the popover through one routine and say what happened", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  const live = () => q(win, "[role='status'].visually-hidden")?.textContent;
  click(win, q(win, "article p:last-of-type"), 50, 310);
  (q(win, ".notes-pop__close") as HTMLElement).click();
  assert.deepEqual(calls, ["show", "hide"]);
  assert.equal(storedItems(win).length, 2, "Close removes nothing");
  assert.equal(q(win, ".notes-pop__close")?.getAttribute("aria-label"), "Close note");
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popButton(win, "Remove").click();
  assert.equal(live(), "Note removed.");
  assert.deepEqual(calls, ["show", "hide", "show", "hide"]);
});

test("a click on a link, with text selected, outside any highlight or in a browser without popovers opens nothing", () => {
  const { win, calls } = stage([item({ id: "link", quote: "reads the schema only", section: "schemas" })]);
  layout(win, { "reads the schema only": [rect(10, 100, 200, 120)] });
  click(win, q(win, "article a[href='/x/']"), 50, 110);
  assert.deepEqual(calls, [], "a link inside a highlight follows its link");
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  assert.deepEqual(calls, [], "a drag that selects text is not a click on a highlight");
  (win as unknown as globalThis.Window).getSelection()?.removeAllRanges();
  click(win, q(win, "article p:nth-of-type(2)"), 900, 900);
  assert.deepEqual(calls, [], "a click outside every highlight");
  click(win, q(win, "h1"), 50, 110);
  assert.deepEqual(calls, [], "a click outside the article");
  const plain = stage([CONTRACT], { popover: false });
  click(plain.win, q(plain.win, "article p:nth-of-type(2)"), 50, 110);
  assert.equal(q(plain.win, ".notes-pop__quote")?.textContent, "", "without the Popover API the panel is the way in");
});

test("where highlights overlap, a click opens the one that paints on top: a noted one, then a later colour", () => {
  const under = item({ id: "under", quote: "a contract with a model", color: "amber" });
  const over = item({ id: "over", quote: "contract with", color: "pink" });
  const noted = item({ id: "noted", quote: "with a", color: "amber", note: "On top." });
  const win = page({ items: [under, over, noted] });
  layout(win, {
    "a contract with a model": [rect(10, 100, 200, 120)],
    "contract with": [rect(40, 100, 120, 120)],
    "with a": [rect(80, 100, 110, 120)],
  });
  withPopover(win);
  start(win as unknown as globalThis.Window);
  const target = q(win, "article p:nth-of-type(2)");
  click(win, target, 90, 110);
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "with a", "the noted highlight paints above the plain ones");
  click(win, target, 50, 110);
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "contract with", "pink registers after amber");
  click(win, target, 20, 110);
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "a contract with a model");
});

const dots = (win: Window) => [
  ...(win.document as unknown as Document).querySelectorAll<HTMLElement>("article .notes-dot"),
];
const articleText = (win: Window) => (q(win, "article") as Element).textContent;

test("a noted highlight gets a numbered dot right after its last word, and a plain highlight gets none", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  narrow(win);
  const before = articleText(win);
  start(win as unknown as globalThis.Window);
  const [dot, ...rest] = dots(win);
  assert.equal(rest.length, 0, "only the highlight with a note has one");
  assert.equal(dot?.getAttribute("data-id"), "two");
  assert.equal(dot?.getAttribute("data-n"), "1");
  assert.equal(dot?.getAttribute("role"), "button");
  assert.equal(dot?.getAttribute("tabindex"), "0");
  assert.equal(dot?.getAttribute("aria-label"), "Note 1, amber highlight", "its number and its mark");
  assert.equal(dot?.getAttribute("data-color"), "amber");
  assert.ok(dot?.hasAttribute("data-pagefind-ignore"), "Pagefind skips it");
  assert.equal(dot?.textContent, "", "the number is generated content, so no text is added");
  assert.equal(articleText(win), before, "the chapter's text is the same");
  assert.equal(dot?.previousSibling?.textContent?.endsWith("again"), true, "right after the last word");
  assert.equal(dot?.nextSibling?.textContent, ".", "and before the characters that follow");
  assert.equal(q(win, ".notes-marker"), null, "a narrow window has no margin marker");
});

test("the dot changes no anchor: the text model, the painted passages and the stored value are the same", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  narrow(win);
  const doc = win.document as unknown as Document;
  const article = doc.querySelector("article") as Element;
  const before = buildIndex(proseNodes(article).map((node) => node.data)).text;
  start(win as unknown as globalThis.Window);
  assert.equal(buildIndex(proseNodes(article).map((node) => node.data)).text, before);
  assert.deepEqual(painted(win, PLAIN), ["a contract with a model"]);
  assert.deepEqual(painted(win, NOTED), ["A failed call comes back again"]);
  assert.equal(storedItems(win).length, 2);
  assert.deepEqual(
    storedItems(win).map((found) => found.quote),
    ["a contract with a model", "A failed call comes back again"],
  );
});

test("dots are numbered in the panel's order, and the panel names each note's number", () => {
  const first = item({ id: "late", quote: "A failed call comes back again", section: "errors", note: "Later." });
  const second = item({
    id: "early",
    quote: "a contract with a model",
    section: "schemas",
    offset: 13,
    note: "Earlier.",
  });
  const win = page({ items: [first, second] });
  narrow(win);
  start(win as unknown as globalThis.Window);
  const byId = Object.fromEntries(dots(win).map((dot) => [dot.getAttribute("data-id"), dot.getAttribute("data-n")]));
  assert.deepEqual(byId, { early: "1", late: "2" });
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const labels = [...(win.document as unknown as Document).querySelectorAll(".notes-card__label")].map(
    (label) => label.textContent,
  );
  assert.deepEqual(labels, ["Note 1", "Note 2"]);
});

test("a dot takes its highlight's colour and an unknown colour reads as amber", () => {
  const green = item({
    id: "g",
    quote: "A failed call comes back again",
    section: "errors",
    note: "x",
    color: "green",
  });
  const odd = item({
    id: "o",
    quote: "a contract with a model",
    section: "schemas",
    offset: 13,
    note: "y",
    color: "ochre",
  });
  const win = page({ items: [green, odd] });
  narrow(win);
  start(win as unknown as globalThis.Window);
  const colours = Object.fromEntries(
    dots(win).map((dot) => [dot.getAttribute("data-id"), dot.getAttribute("data-color")]),
  );
  assert.deepEqual(colours, { g: "green", o: "amber" });
});

test("a passage that ends in a link or code gets its dot after the element, never inside it", () => {
  const ends = item({ id: "l", quote: "that reads the schema", section: "schemas", note: "n" });
  const win = page({ items: [ends] });
  narrow(win);
  start(win as unknown as globalThis.Window);
  const [dot] = dots(win);
  assert.equal(dot?.parentElement?.tagName, "P", "not inside the anchor");
  assert.equal((dot?.previousSibling as Element | null)?.tagName, "A");
});

test("repainting takes the dots out and joins the text nodes again, so nothing piles up", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  narrow(win);
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type") as Element;
  assert.equal(paragraph.childNodes.length, 3, "a text node, the dot and the text after it");
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  menuAction(win, "two", "delete").dispatchEvent(new win.MouseEvent("click", { bubbles: true }) as unknown as Event);
  assert.equal(dots(win).length, 0, "deleting the note's highlight removes its dot");
  assert.equal(paragraph.childNodes.length, 1, "and the split text is one node again");
});

test("a click on a dot opens the popover for its highlight", () => {
  const { win, calls } = stage([CONTRACT, FAILED], { narrow: true });
  click(win, dots(win)[0] ?? null, 250, 295);
  assert.deepEqual(calls, ["show"]);
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "A failed call comes back again");
});

test("Enter on a focused dot opens the popover on keydown and Space on keyup, and focus returns to the dot when it closes", () => {
  const { win, calls } = stage([CONTRACT, FAILED], { narrow: true });
  const dot = dots(win)[0] as HTMLElement;
  const key = (type: string, name: string) =>
    new win.KeyboardEvent(type, { key: name, bubbles: true, cancelable: true }) as unknown as Event;
  const dismiss = () => {
    const closing = new win.Event("beforetoggle") as unknown as Event & { newState: string };
    closing.newState = "closed";
    (q(win, ".notes-pop") as Element).dispatchEvent(closing);
  };
  const spaceDown = key("keydown", " ");
  dot.dispatchEvent(spaceDown);
  assert.equal(spaceDown.defaultPrevented, true, "Space does not scroll the page");
  assert.deepEqual(calls, [], "and does not open on keydown");
  dot.dispatchEvent(key("keyup", " "));
  assert.deepEqual(calls, ["show"]);
  dismiss();
  dot.dispatchEvent(key("keydown", "Enter"));
  assert.deepEqual(calls, ["show", "show"]);
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "A failed call comes back again");
  // A light dismiss hands focus to the page, and closeEditor gives it back to the dot.
  (win.document.activeElement as unknown as HTMLElement | null)?.blur();
  lightDismiss(win);
  assert.ok((win.document.activeElement as unknown) === dots(win)[0]);
  dot.dispatchEvent(key("keydown", "a"));
  assert.deepEqual(calls, ["show", "show"], "other keys do nothing");
});

const markers = (win: Window) => [
  ...(win.document as unknown as Document).querySelectorAll<HTMLElement>(".notes-markers .notes-marker"),
];
const widen = (win: Window) =>
  Object.defineProperty(win.document.documentElement, "clientWidth", { configurable: true, value: 1024 });

test("a wide window gets a speech-bubble marker in the margin, level with the first line, and adds nothing to the article", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  const before = (q(win, "article") as Element).innerHTML;
  layout(win, RECTS);
  start(win as unknown as globalThis.Window);
  assert.equal((q(win, "article") as Element).innerHTML, before, "the article is exactly as it was");
  const [marker, ...rest] = markers(win);
  assert.equal(rest.length, 0, "only the highlight with a note has one");
  assert.equal(marker?.tagName, "BUTTON");
  assert.equal(marker?.getAttribute("aria-label"), "Note 1, amber highlight", "its number and its mark");
  assert.equal(marker?.getAttribute("data-id"), "two");
  assert.equal(marker?.getAttribute("data-color"), "amber");
  assert.equal(marker?.querySelector("svg path")?.getAttribute("d"), "M2 3.5h12v7H8.5L5 13.5v-3H2z");
  assert.equal(marker?.closest("[data-pagefind-ignore]")?.className.includes("notes-markers"), true);
  assert.equal(q(win, "article .notes-marker"), null);
  // The article's box ends at 400, so the marker starts 8 pixels to its right, centred on the first line.
  assert.equal(marker?.style.left, "408px");
  assert.equal(marker?.style.top, "296px", "the first line's rectangle runs from 300 to 320, centred on 310");
  assert.equal(dots(win).length, 0, "no dot in a wide window");
});

test("markers that begin close together are stacked, and a plain highlight has none", () => {
  const near = item({ id: "near", quote: "a contract with a model", section: "schemas", offset: 13, note: "n" });
  const win = page({ items: [near, FAILED] });
  layout(win, { ...RECTS, "a contract with a model": [rect(10, 290, 200, 310)] });
  start(win as unknown as globalThis.Window);
  const tops = markers(win).map((marker) => [marker.getAttribute("data-id"), marker.style.top]);
  // "near" is centred on 300, so its marker's top is 286; "two" would be 296, which would overlap, so it moves to 318.
  assert.deepEqual(tops, [
    ["near", "286px"],
    ["two", "318px"],
  ]);
  const none = stage([CONTRACT]);
  assert.equal(markers(none.win).length, 0);
});

test("hovering or focusing a marker brightens its passage with the stronger shade, and leaving puts it back", () => {
  const { win } = stage([CONTRACT, FAILED]);
  const marker = markers(win)[0] as HTMLElement;
  const highlights = (win as unknown as { CSS: { highlights: Map<string, { ranges: Range[] }> } }).CSS.highlights;
  assert.equal(highlights.has("manual-hover-amber"), false);
  marker.dispatchEvent(new win.MouseEvent("mouseover", { bubbles: true }) as unknown as Event);
  assert.deepEqual(painted(win, "manual-hover-amber"), ["A failed call comes back again"]);
  marker.dispatchEvent(new win.MouseEvent("mouseout", { bubbles: true }) as unknown as Event);
  assert.equal(highlights.has("manual-hover-amber"), false);
  marker.dispatchEvent(new win.FocusEvent("focusin", { bubbles: true }) as unknown as Event);
  assert.deepEqual(painted(win, "manual-hover-amber"), ["A failed call comes back again"]);
  marker.dispatchEvent(new win.FocusEvent("focusout", { bubbles: true }) as unknown as Event);
  assert.equal(highlights.has("manual-hover-amber"), false);
});

test("a click on a margin marker opens the popover for its highlight, and a keyboard click gives focus back", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  const marker = markers(win)[0] as HTMLElement;
  marker.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }) as unknown as Event);
  assert.deepEqual(calls, ["show"]);
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "A failed call comes back again");
  (win.document.activeElement as unknown as HTMLElement | null)?.blur();
  lightDismiss(win);
  assert.ok((win.document.activeElement as unknown) === markers(win)[0]);
});

test("crossing the gutter's width swaps the markers for dots and back, leaving the article as it was", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  layout(win, RECTS);
  start(win as unknown as globalThis.Window);
  const article = q(win, "article") as Element;
  const original = article.innerHTML;
  assert.equal(markers(win).length, 1);
  narrow(win);
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(markers(win).length, 0, "the margin marker goes");
  assert.equal(dots(win).length, 1, "and a dot takes its place");
  assert.deepEqual(painted(win, NOTED), ["A failed call comes back again"], "the highlight is the same");
  widen(win);
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(dots(win).length, 0, "the dot goes");
  assert.equal(markers(win).length, 1, "and the marker is back");
  assert.equal(article.innerHTML, original, "with the text nodes joined as before, nothing left behind");
  assert.equal(storedItems(win).length, 2, "and the stored anchors are untouched");
});

test("two notes that end at one point read 1 then 2 in dots, and a passage ending on a glossary term keeps its dot out of it", () => {
  const first = item({ id: "a", quote: "A failed call comes back again", section: "errors", note: "x" });
  const second = item({ id: "b", quote: "comes back again", section: "errors", note: "y" });
  const win = page({ items: [first, second] });
  narrow(win);
  start(win as unknown as globalThis.Window);
  const [one, two] = dots(win);
  assert.deepEqual([one?.getAttribute("data-n"), two?.getAttribute("data-n")], ["1", "2"]);
  const between: string[] = [];
  for (let node = one?.nextSibling ?? null; node && node !== two; node = node.nextSibling) {
    if (node.textContent) between.push(node.textContent);
  }
  assert.deepEqual(between, [], "no text sits between the two dots");
  const term = item({ id: "t", quote: "a contract with a model", section: "schemas", offset: 13, note: "z" });
  const win2 = page({ items: [term] });
  narrow(win2);
  start(win2 as unknown as globalThis.Window);
  const [dot] = dots(win2);
  assert.equal(dot?.parentElement?.tagName, "P", "not inside the glossary term");
  assert.equal(dot?.closest(".glossary-term"), null);
});

test("a note on a heading gets its dot after the heading, not inside it", () => {
  const heading = item({ id: "h", quote: "Schemas", section: "schemas", note: "n" });
  const win = page({ items: [heading] });
  narrow(win);
  start(win as unknown as globalThis.Window);
  const [dot] = dots(win);
  assert.ok(dot, "the heading's note has a dot");
  assert.equal(dot.closest("h2"), null);
  assert.equal((dot.previousSibling as Element | null)?.tagName, "H2");
});

test("hovering and focusing are tracked apart, so the shade stays while either one is on the marker", () => {
  const { win } = stage([CONTRACT, FAILED]);
  const marker = markers(win)[0] as HTMLElement;
  const fire = (type: string) => marker.dispatchEvent(new win.Event(type, { bubbles: true }) as unknown as Event);
  const highlights = (win as unknown as { CSS: { highlights: Map<string, unknown> } }).CSS.highlights;
  fire("focusin");
  fire("mouseover");
  fire("mouseout");
  assert.equal(highlights.has("manual-hover-amber"), true, "focus keeps it after the pointer leaves");
  fire("focusout");
  assert.equal(highlights.has("manual-hover-amber"), false);
  fire("mouseover");
  fire("focusin");
  fire("focusout");
  assert.equal(highlights.has("manual-hover-amber"), true, "the pointer keeps it after focus leaves");
});

test("taking a dot out joins only the text it split and leaves another script's text nodes alone", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  narrow(win);
  const first = q(win, "article p") as Element;
  (first.firstChild as Text).splitText(7);
  assert.equal(first.childNodes.length, 2);
  start(win as unknown as globalThis.Window);
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT, FAILED] }));
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: KEY });
  win.dispatchEvent(event);
  assert.equal(first.childNodes.length, 2, "two nodes another script made stay two");
  assert.equal(dots(win).length, 1);
  assert.equal(
    (q(win, "article p:last-of-type") as Element).childNodes.length,
    3,
    "and the dot's own split is one dot",
  );
});

test("a noted passage in a block wider than the column gives every note a dot, not a marker on the table", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  layout(win, RECTS);
  vi.spyOn(q(win, "article p:last-of-type") as Element, "getBoundingClientRect").mockReturnValue(
    rect(0, 0, 990, 100) as unknown as DOMRect,
  );
  start(win as unknown as globalThis.Window);
  assert.equal(markers(win).length, 0, "only 34 pixels are free beside that block");
  assert.equal(dots(win).length, 1);
});

test("a hovered marker that goes when the window narrows leaves no brightened passage behind", () => {
  const win = page({ items: [CONTRACT, FAILED] });
  layout(win, RECTS);
  start(win as unknown as globalThis.Window);
  (markers(win)[0] as HTMLElement).dispatchEvent(new win.Event("mouseover", { bubbles: true }) as unknown as Event);
  const highlights = (win as unknown as { CSS: { highlights: Map<string, unknown> } }).CSS.highlights;
  assert.equal(highlights.has("manual-hover-amber"), true);
  narrow(win);
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(markers(win).length, 0);
  assert.equal(highlights.has("manual-hover-amber"), false, "the dot has no hover, so nothing stays brightened");
});

test("a focused dot keeps focus through a redraw", () => {
  const { win } = stage([CONTRACT, FAILED], { narrow: true });
  (dots(win)[0] as HTMLElement).focus();
  assert.equal(win.document.activeElement, dots(win)[0]);
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT, FAILED] }));
  const event = new win.Event("storage");
  Object.defineProperty(event, "key", { value: KEY });
  win.dispatchEvent(event);
  assert.equal(win.document.activeElement, dots(win)[0]);
});

test("Share copies the passage, the title and a text-fragment link, and never the note", async () => {
  const { win } = stage([CONTRACT, FAILED]);
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText } });
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popButton(win, "Share").click();
  await Promise.resolve();
  assert.equal(writeText.mock.calls.length, 1);
  const text = (writeText.mock.calls[0] as unknown as [string])[0];
  assert.equal(
    text,
    "“A failed call comes back again”\n— Tools\nhttps://manual.buildanagent.fyi/tools/#errors:~:text=A%20failed%20call%20comes%20back%20again",
  );
  assert.doesNotMatch(text, /retry/, "the note stays private");
  assert.match(q(win, ".notes-pop__message")?.textContent ?? "", /Copied the passage and its link/);
  assert.deepEqual(requests, []);
});

test("Share adds the passage's own block as context when the passage repeats, and drops a page's old fragment", async () => {
  const again = item({
    id: "again",
    quote: "A failed call comes back",
    prefix: "as a message. ",
    suffix: " again.",
    section: "errors",
  });
  const win = page({ items: [again] });
  layout(win, { "A failed call comes back": [rect(10, 300, 250, 320)] });
  withPopover(win);
  win.history.pushState({}, "", "/tools/?x=1#old:~:text=gone");
  start(win as unknown as globalThis.Window);
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText } });
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popButton(win, "Share").click();
  await Promise.resolve();
  const text = (writeText.mock.calls[0] as unknown as [string])[0];
  assert.match(
    text,
    /^“A failed call comes back”\n— Tools\nhttps:\/\/manual\.buildanagent\.fyi\/tools\/\?x=1#errors:~:text=/,
  );
  assert.match(
    text,
    /text=[^,]+-,A%20failed%20call%20comes%20back,-[^,]+$/,
    "a prefix and a suffix tell the copies apart",
  );
  assert.doesNotMatch(text, /#old/);
});

test("Share leaves out text the chapter model skips, such as a hidden glossary card, and uses where the passage is now", async () => {
  const again = item({
    id: "again",
    quote: "A failed call comes back",
    prefix: "as a message. ",
    suffix: " again.",
    section: "stale-section",
  });
  const win = page({ items: [again] });
  const paragraph = q(win, "article p:last-of-type") as Element;
  const text = paragraph.firstChild as Text;
  const rest = text.splitText((text.data.indexOf("A failed call") ?? 0) as number);
  const hidden = (win.document as unknown as Document).createElement("span");
  hidden.setAttribute("aria-hidden", "true");
  hidden.textContent = "ZZHIDDENZZ ";
  paragraph.insertBefore(hidden, rest);
  layout(win, { "A failed call comes back": [rect(10, 300, 250, 320)] });
  withPopover(win);
  start(win as unknown as globalThis.Window);
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText } });
  click(win, paragraph, 50, 310);
  popButton(win, "Share").click();
  await Promise.resolve();
  const copied = (writeText.mock.calls[0] as unknown as [string])[0];
  assert.doesNotMatch(copied, /ZZHIDDEN/);
  assert.match(copied, /#errors:~:text=/, "the section is the one the passage is under now, not the stored one");
});

test("Remove in the popover works from the stored list, so another tab's change is kept", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  const other = item({ id: "three", quote: "from another tab", section: "errors" });
  win.localStorage.setItem(KEY, serializeStored(new Map([["tools", [CONTRACT, FAILED, other]]])));
  popButton(win, "Remove").click();
  assert.deepEqual(
    storedItems(win)
      .map((found) => found.id)
      .sort(),
    ["three", "two"],
  );
});

test("a refused highlight is not stored", () => {
  const win = page();
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  markAs(win, "Green");
  assert.equal(storedItems(win)[0]?.color, "green");
  const long = "x".repeat(5000);
  q(win, "article p:last-of-type")?.append(long);
  select(win, paragraph, 0, q(win, "article p:last-of-type")?.lastChild as Node, long.length);
  shortcut(win);
  popAction(win, "save").click();
  assert.equal(storedItems(win).length, 1, "the long passage was refused");
});

test("a click on a second highlight opens its popover after a light dismiss closed the first", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  const pop = q(win, ".notes-pop") as Element;
  // A light dismiss reports beforetoggle at once and toggle later; the click that follows must see it closed.
  const closing = new win.Event("beforetoggle") as unknown as Event & { newState: string };
  closing.newState = "closed";
  pop.dispatchEvent(closing);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  assert.deepEqual(calls, ["show", "show"]);
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "A failed call comes back again");
  // The first close's toggle event arrives after the popover opened again, and leaves the new one open.
  const late = new win.Event("toggle") as unknown as Event & { newState: string };
  late.newState = "closed";
  pop.dispatchEvent(late);
  assert.deepEqual(calls, ["show", "show"], "the late toggle closes nothing");
  assert.equal(q(win, ".notes-pop__quote")?.textContent, "A failed call comes back again");
});

test("Share shows the text in a field to copy by hand when the clipboard is missing or refuses", async () => {
  for (const clipboard of [undefined, { writeText: () => Promise.reject(new Error("denied")) }]) {
    const { win } = stage([CONTRACT]);
    Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: clipboard });
    click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
    popButton(win, "Share").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const field = q<HTMLTextAreaElement>(win, ".notes-pop .notes-dialog__field");
    assert.equal(field?.hidden, false);
    assert.match(
      field?.value ?? "",
      /^“a contract with a model”\n— Tools\nhttps:\/\/manual\.buildanagent\.fyi\/tools\/#schemas:~:text=/,
    );
    assert.match(q(win, ".notes-pop__message")?.textContent ?? "", /Select the text below and copy it/);
  }
});

test("a card's menu offers the same colours and Share as the popover, and a colour recolours the card at once", async () => {
  const { win } = stage([CONTRACT, FAILED]);
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText } });
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  assert.equal(menuAction(win, "one", "color-amber").getAttribute("aria-checked"), "true");
  assert.equal(menuAction(win, "one", "color-amber").getAttribute("role"), "menuitemradio");
  menuAction(win, "one", "color-green").click();
  assert.equal(storedItems(win).find((found) => found.id === "one")?.color, "green");
  assert.equal(menuAction(win, "one", "color-green").getAttribute("aria-checked"), "true", "the menu shows it");
  assert.equal(q(win, '.notes-card[data-id="one"]')?.getAttribute("data-color"), "green", "and so does the card");
  assert.deepEqual(painted(win, highlightName("green", false)), ["a contract with a model"], "and the page");
  menuAction(win, "two", "share").click();
  await Promise.resolve();
  assert.equal(writeText.mock.calls.length, 1);
  assert.ok(
    win.document.activeElement === (q(win, '.notes-card[data-id="two"] .notes-card__more') as unknown),
    "focus returns",
  );
});

test("textDirective builds a whole-word directive for a passage, its ends, or its context", () => {
  const page = "Intro. The loop runs until the model answers. More text. The loop runs until a limit stops it.";
  const one = (quote: string, before: string, after: string, pageText = page) =>
    textDirective({ quote, before, after, first: quote, last: quote, spans: false }, pageText);
  assert.equal(
    one("The loop runs until the model answers", "Intro. ", ". More"),
    "text=The%20loop%20runs%20until%20the%20model%20answers",
  );
  assert.equal(
    one("oop runs until the mod", "The l", "el answers.", "unique oop runs until the mod text"),
    "text=runs%20until%20the",
    "a passage a reader began and ended inside words loses the partial ones",
  );
  assert.equal(
    one("loop runs until", "The ", " the model"),
    "text=The-,loop%20runs%20until,-the%20model",
    "repeated, so context joins",
  );
  assert.equal(
    one("own fox jumps", "The quick br", " over", "The quick brown fox jumps over. The quick brown fox jumps again."),
    "text=The%20quick%20brown-,fox%20jumps,-over",
    "the fragment of a dropped partial word stays in the context, so the context meets the term",
  );
  const run = "w".repeat(50);
  assert.equal(
    textDirective(
      { quote: `Start here ${run}`, before: "", after: "", first: "Start here", last: run, spans: true },
      "other",
    ),
    "",
    "an end term that is a fragment of one long word leaves no directive",
  );
  assert.equal(one("a-b, c&d", "", "", "other"), "text=a%2Db%2C%20c%26d", "-, and & are percent-encoded");
  assert.equal(one("mid", "x", "y"), "", "a passage with no whole word has no directive");
  const long = "word ".repeat(60).trim();
  assert.equal(
    textDirective({ quote: long, before: "", after: "", first: long, last: long, spans: false }, "other"),
    `text=${[`${"word%20".repeat(7)}word`, `${"word%20".repeat(7)}word`].join(",")}`,
    "a long passage goes in as its first and last 40 characters",
  );
  const across = textDirective(
    {
      quote: "end of one. Start of two",
      before: "",
      after: "",
      first: "end of one.",
      last: "Start of two",
      spans: true,
    },
    "other",
  );
  assert.equal(
    across,
    "text=end%20of%20one.,Start%20of%20two",
    "a passage across blocks takes one term from each block",
  );
});

test("shareLink drops an old fragment and keeps the heading as the fallback, and shareText leaves the note out", () => {
  assert.equal(
    shareLink("https://x.test/a/?q=1#old:~:text=z", "errors", "text=a"),
    "https://x.test/a/?q=1#errors:~:text=a",
  );
  assert.equal(shareLink("https://x.test/a/", "", "text=a"), "https://x.test/a/#:~:text=a");
  assert.equal(
    shareLink("https://x.test/a/", "errors", ""),
    "https://x.test/a/#errors",
    "no whole word, so the section only",
  );
  assert.equal(shareText("q", "T", "https://u"), "“q”\n— T\nhttps://u");
});

// The notes panel (the B1 design in docs/design/notes/): a header with the title, the count, Export and Close; a hint;
// one card per highlight with a button to its passage and one "More actions" menu; and a one-line footer.

const LOST = item({ id: "gone", quote: "a sentence the chapter lost", note: "Still mine." });

/** The buttons a reader can see in a card: not hidden, and not inside a closed menu. */
const shownButtons = (card: Element) =>
  [...card.querySelectorAll<HTMLButtonElement>("button")].filter((button) => button.closest("[hidden]") === null);

function key(win: Window, target: Element | null, name: string) {
  target?.dispatchEvent(
    new win.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }) as unknown as Event,
  );
}

test("the panel has a title and count, Export and Close as named icons, a hint, cards and a one-line footer", () => {
  const { win } = stage([CONTRACT, FAILED, LOST]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const dialog = q<HTMLDialogElement>(win, ".notes-dialog") as HTMLDialogElement;
  assert.equal(dialog.open, true);
  assert.equal(q(win, "#notes-title")?.textContent, "Notes");
  assert.equal(q(win, ".notes-panel__count")?.textContent, "3 in this chapter");
  const tools = [...dialog.querySelectorAll<HTMLButtonElement>(".notes-dialog__head button")];
  assert.deepEqual(
    tools.map((button) => [button.getAttribute("aria-label"), button.getAttribute("title"), button.textContent]),
    [
      ["Export as Markdown", "Export as Markdown", ""],
      ["Close", "Close", ""],
    ],
    "two icon buttons, each named by its label and its tooltip",
  );
  assert.equal(q(win, ".notes-panel__hint")?.textContent, "Click a note to go to its passage.");
  assert.equal(q<HTMLElement>(win, ".notes-panel__hint")?.hidden, false);
  const foot = q(win, ".notes-panel__foot");
  assert.equal(foot?.querySelector("span:not(.visually-hidden)")?.textContent, "Saved in this browser only.");
  assert.match(
    foot?.getAttribute("title") ?? "",
    /Clearing this site's data deletes your notes/,
    "the long sentence is its tooltip",
  );
  assert.equal(dialog.getAttribute("aria-describedby"), "notes-storage");
  assert.match(q(win, "#notes-storage")?.textContent ?? "", /^Saved in this browser only\. Clearing/);
  assert.ok(win.document.activeElement === (tools[1] as unknown), "focus starts on Close");
  // The old panel's long rows of buttons are gone.
  assert.equal(
    q(win, ".notes-dialog__item, .notes-card .notes-dialog__actions, .notes-card .control:not(.notes-swatch)"),
    null,
  );
  const texts = [...dialog.querySelectorAll("button")].map((button) => button.textContent);
  for (const old of ["Go to passage", "Edit note", "Export as Markdown", "Close"]) {
    assert.ok(!texts.includes(old), `no button reads "${old}"`);
  }
  assert.doesNotMatch(dialog.textContent ?? "", /Your notes on this chapter/);
});

test("each card shows at most two buttons: its passage, which goes there, and More actions", () => {
  const { win } = stage([CONTRACT, FAILED, LOST]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  for (const card of cards(win)) {
    const shown = shownButtons(card);
    const lost = card.getAttribute("data-id") === "gone";
    const more = shown.filter((button) => button.getAttribute("aria-label") === "More actions");
    assert.equal(more.length, 1, "one More actions button");
    assert.equal(more[0]?.getAttribute("aria-haspopup"), "menu");
    assert.equal(more[0]?.getAttribute("aria-expanded"), "false");
    assert.equal(more[0]?.getAttribute("aria-controls"), card.querySelector(".notes-menu")?.id);
    const go = shown.filter((button) => button !== more[0]);
    assert.equal(go.length, lost ? 0 : 1, "and, unless the passage is lost, the passage itself");
    if (!lost) {
      assert.equal(go[0]?.getAttribute("data-action"), "go");
      assert.ok(go[0]?.textContent?.includes(card.querySelector(".notes-card__quote")?.textContent ?? "?"));
    }
  }
  const one = cards(win)[0] as HTMLElement;
  assert.equal(one.getAttribute("data-color"), "amber", "the card's bar takes its colour");
  const failed = cards(win)[1] as HTMLElement;
  assert.equal(failed.querySelector(".notes-card__note")?.textContent, "Remember the retry.");
});

test("a card's passage button closes the panel and goes to the passage", async () => {
  const { win } = stage([CONTRACT]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  q<HTMLButtonElement>(win, ".notes-card__go")?.click();
  assert.equal(q<HTMLDialogElement>(win, ".notes-dialog")?.open, false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(win.document.activeElement, q(win, "article p:nth-of-type(2)"), "focus goes to the passage's block");
});

test("the menu: Edit, Share, the kind and colour radios and Delete, with arrows, Home, End and Escape", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const button = q<HTMLButtonElement>(win, '.notes-card[data-id="one"] .notes-card__more') as HTMLButtonElement;
  const menu = q<HTMLElement>(win, '.notes-card[data-id="one"] .notes-menu') as HTMLElement;
  assert.equal(menu.hidden, true, "closed until asked");
  assert.equal(menu.getAttribute("role"), "menu");
  button.focus();
  key(win, button, "ArrowDown");
  assert.equal(menu.hidden, false);
  assert.equal(button.getAttribute("aria-expanded"), "true");
  const items = [...menu.querySelectorAll<HTMLElement>("[role='menuitem'], [role='menuitemradio']")];
  assert.deepEqual(
    items.map((found) => `${found.getAttribute("role")}:${found.textContent}`),
    [
      "menuitem:Add note",
      "menuitem:Share",
      "menuitemradio:Highlight",
      "menuitemradio:Underline",
      "menuitemradio:Amber",
      "menuitemradio:Green",
      "menuitemradio:Blue",
      "menuitemradio:Pink",
      "menuitemradio:Coral",
      "menuitemradio:Violet",
      "menuitemradio:Teal",
      "menuitem:Delete",
    ],
  );
  const last = items.length - 1;
  assert.ok(
    items.every((found) => found.getAttribute("tabindex") === "-1"),
    "no item is a tab stop",
  );
  assert.ok(win.document.activeElement === (items[0] as unknown), "ArrowDown opens it on its first item");
  key(win, items[0] as Element, "ArrowUp");
  assert.ok(win.document.activeElement === (items[last] as unknown), "ArrowUp wraps to the last");
  key(win, items[last] as Element, "ArrowDown");
  assert.ok(win.document.activeElement === (items[0] as unknown), "and ArrowDown back to the first");
  key(win, items[0] as Element, "End");
  assert.ok(win.document.activeElement === (items[last] as unknown), "focus");
  key(win, items[last] as Element, "Home");
  assert.ok(win.document.activeElement === (items[0] as unknown), "focus");
  (items[5] as HTMLElement).focus();
  key(win, items[5] as Element, "ArrowLeft");
  assert.ok(win.document.activeElement === (items[4] as unknown), "Left moves between the colours");
  key(win, items[4] as Element, "ArrowLeft");
  assert.ok(win.document.activeElement === (items[10] as unknown), "and wraps inside the colours, past no kind");
  (items[2] as HTMLElement).focus();
  key(win, items[2] as Element, "ArrowLeft");
  assert.ok(win.document.activeElement === (items[3] as unknown), "the kinds wrap inside their own row");
  (items[10] as HTMLElement).focus();
  const esc = new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  items[10]?.dispatchEvent(esc as unknown as Event);
  assert.equal(esc.defaultPrevented, true, "the panel does not see the Escape");
  assert.equal(menu.hidden, true, "Escape closes the menu");
  assert.equal(button.getAttribute("aria-expanded"), "false");
  assert.ok(win.document.activeElement === (button as unknown), "and gives focus back to its button");
  assert.equal(q<HTMLDialogElement>(win, ".notes-dialog")?.open, true, "the panel stays open");
  key(win, button, "ArrowUp");
  assert.ok(win.document.activeElement === (items[last] as unknown), "ArrowUp on the button opens on the last item");
  q<HTMLButtonElement>(win, '.notes-card[data-id="one"] .notes-card__more')?.click();
  assert.equal(menu.hidden, true, "a second click on the button closes it");
});

test("one menu is open at a time, and a press elsewhere in the panel closes it", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const menuOf = (id: string) => q<HTMLElement>(win, `.notes-card[data-id="${id}"] .notes-menu`) as HTMLElement;
  q<HTMLButtonElement>(win, '.notes-card[data-id="one"] .notes-card__more')?.click();
  assert.equal(menuOf("one").hidden, false);
  q<HTMLButtonElement>(win, '.notes-card[data-id="two"] .notes-card__more')?.click();
  assert.equal(menuOf("one").hidden, true, "opening the second closes the first");
  assert.equal(menuOf("two").hidden, false);
  assert.equal(
    [...(win.document as unknown as Document).querySelectorAll(".notes-menu")].filter(
      (menu) => !(menu as HTMLElement).hidden,
    ).length,
    1,
  );
  q(win, ".notes-panel__hint")?.dispatchEvent(
    new win.PointerEvent("pointerdown", { bubbles: true }) as unknown as Event,
  );
  assert.equal(menuOf("two").hidden, true, "a press on the panel elsewhere closes it");
});

test("Delete in the menu deletes at once, says so, and moves focus to the next card's menu button", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  menuAction(win, "one", "delete").click();
  assert.deepEqual(
    storedItems(win).map((found) => found.id),
    ["two"],
  );
  assert.deepEqual(painted(win, PLAIN), []);
  assert.match(
    q(win, ".notes-dialog__status")?.textContent ?? "",
    /Deleted the highlight on “a contract with a model”/,
  );
  assert.ok(
    win.document.activeElement === (q(win, '.notes-card[data-id="two"] .notes-card__more') as unknown),
    "focus",
  );
  assert.equal(q(win, ".notes-panel__count")?.textContent, "1 in this chapter");
  menuAction(win, "two", "delete").click();
  assert.ok(
    win.document.activeElement === (q(win, "[aria-label='Export as Markdown']") as unknown),
    "with none left, Export",
  );
  // The empty state: one sentence on how to add a note, no hint, no count.
  assert.equal(q<HTMLElement>(win, ".notes-panel__empty")?.hidden, false);
  assert.equal(
    q(win, ".notes-panel__empty")?.textContent,
    "No notes yet. Select text in the chapter to highlight or underline it and add a note.",
  );
  assert.equal(q<HTMLElement>(win, ".notes-panel__hint")?.hidden, true);
  assert.equal(q(win, ".notes-panel__count")?.textContent, "");
});

test("Delete never overwrites a stored value this page cannot read", () => {
  const { win } = stage([CONTRACT]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const newer = '{"v":3,"chapters":{"tools":{"new":"shape"}}}';
  win.localStorage.setItem(KEY, newer);
  menuAction(win, "one", "delete").click();
  assert.equal(win.localStorage.getItem(KEY), newer);
  assert.match(q(win, ".notes-dialog__status")?.textContent ?? "", /Nothing was changed/);
});

test("Edit closes the panel, scrolls the passage below the header and opens the note popover ready to write", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 800 });
  win.document.documentElement.style.setProperty("--header-height", "56px");
  const scrolls: number[] = [];
  Object.defineProperty(win, "scrollBy", { configurable: true, value: (_x: number, y: number) => scrolls.push(y) });
  // The passage sits above the window, under where the header would be.
  layout(win, { ...RECTS, "A failed call comes back again": [rect(10, -300, 150, -280)] });
  win.dispatchEvent(new win.Event("resize"));
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  menuAction(win, "two", "edit").dispatchEvent(
    new win.MouseEvent("click", { bubbles: true, detail: 1 }) as unknown as Event,
  );
  assert.equal(q<HTMLDialogElement>(win, ".notes-dialog")?.open, false, "the panel closes");
  assert.deepEqual(scrolls.slice(0, 1), [-300 - 56 - 16], "the passage is scrolled to just below the header");
  assert.equal(calls.at(-1), "show", "the popover opens");
  assert.equal(q<HTMLTextAreaElement>(win, ".notes-pop__field")?.hidden, false, "with the field");
  assert.equal(q<HTMLTextAreaElement>(win, ".notes-pop__field")?.value, "Remember the retry.");
  assert.ok(win.document.activeElement === (q(win, ".notes-pop__field") as unknown), "and focus in it");
});

test("Edit on a passage the chapter lost edits the note in the panel's form, which has nowhere else to open", () => {
  const { win } = stage([CONTRACT, LOST]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  assert.equal(menuAction(win, "gone", "share"), null, "nothing to share");
  menuAction(win, "gone", "edit").click();
  assert.equal(q<HTMLDialogElement>(win, ".notes-dialog")?.open, true);
  assert.equal(noteForm(win).open(), true);
  assert.equal(noteForm(win).field.value, "Still mine.");
});

test("a click on the backdrop closes the panel; a press that starts inside it does not", () => {
  const { win } = stage([CONTRACT]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const dialog = q<HTMLDialogElement>(win, ".notes-dialog") as HTMLDialogElement;
  vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(rect(880, 56, 1280, 800) as unknown as DOMRect);
  const at = (type: string, target: Element, x: number, y: number) =>
    target.dispatchEvent(new win.PointerEvent(type, { bubbles: true, clientX: x, clientY: y }) as unknown as Event);
  at("pointerdown", dialog, 1000, 300);
  dialog.dispatchEvent(new win.MouseEvent("click", { bubbles: true, clientX: 1000, clientY: 300 }) as unknown as Event);
  assert.equal(dialog.open, true, "a click on the panel's own padding keeps it");
  at("pointerdown", q(win, ".notes-card__go") as Element, 1000, 300);
  dialog.dispatchEvent(new win.MouseEvent("click", { bubbles: true, clientX: 200, clientY: 300 }) as unknown as Event);
  assert.equal(dialog.open, true, "a drag from inside to outside keeps it");
  at("pointerdown", dialog, 200, 300);
  dialog.dispatchEvent(new win.MouseEvent("click", { bubbles: true, clientX: 200, clientY: 300 }) as unknown as Event);
  assert.equal(dialog.open, false, "a click left of the panel closes it");
});

test("the panel opens below the sticky header, follows it as it slides, and is full width on a phone", async () => {
  const { win } = stage([CONTRACT]);
  const root = win.document.documentElement;
  root.style.setProperty("--header-height", "52px");
  let phone = false;
  Object.defineProperty(win, "matchMedia", { configurable: true, value: () => ({ matches: phone }) });
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const dialog = q<HTMLDialogElement>(win, ".notes-dialog") as HTMLDialogElement;
  assert.equal(dialog.style.getPropertyValue("--notes-panel-top"), "52px");
  assert.equal(dialog.hasAttribute("data-sheet"), false);
  root.setAttribute("data-header-hidden", "");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(dialog.style.getPropertyValue("--notes-panel-top"), "0px", "a slid-away header leaves the top free");
  root.removeAttribute("data-header-hidden");
  phone = true;
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(dialog.style.getPropertyValue("--notes-panel-top"), "52px");
  assert.equal(dialog.hasAttribute("data-sheet"), true, "a phone-width window gets the full-width panel");
});

test("Delete works from the stored list, so a note another tab added meanwhile survives it", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  // The other tab's write has landed in storage, but its event has not reached this page yet.
  const added = item({ id: "added", quote: "a passage from the other tab", note: "Theirs." });
  win.localStorage.setItem(KEY, stored({ tools: [CONTRACT, FAILED, added] }));
  menuAction(win, "one", "delete").click();
  assert.deepEqual(
    storedItems(win).map((found) => found.id),
    ["two", "added"],
    "the other tab's note is kept",
  );
});

test("a Delete the browser refuses keeps the card and gives focus back to its menu button", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  vi.spyOn(win.localStorage, "setItem").mockImplementation(() => {
    throw new win.DOMException("full", "QuotaExceededError");
  });
  menuAction(win, "one", "delete").click();
  assert.equal(storedItems(win).length, 2, "nothing was deleted");
  assert.equal(q<HTMLElement>(win, '.notes-card[data-id="one"] .notes-menu')?.hidden, true, "the menu closes");
  assert.ok(
    win.document.activeElement === (q(win, '.notes-card[data-id="one"] .notes-card__more') as unknown),
    "focus is back on More actions, not on the hidden Delete",
  );
  assert.match(q(win, ".notes-dialog__status")?.textContent ?? "", /would not save the change/);
});

test("a Delete that finds a stored value this page cannot read redraws the panel as no notes and focuses Close", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  win.localStorage.setItem(KEY, '{"v":3,"chapters":{"tools":{"new":"shape"}}}');
  menuAction(win, "one", "delete").click();
  assert.equal(cards(win).length, 0, "the cards match what the page can read");
  assert.deepEqual(painted(win, PLAIN), [], "and so do the highlights");
  assert.equal(q<HTMLElement>(win, ".notes-dialog__flag")?.hidden, false, "the warning says why");
  assert.ok(win.document.activeElement === (q(win, ".notes-dialog__head [aria-label='Close']") as unknown), "focus");
});

test("a menu opens from its button's own box: under it, or above it with its bottom clear of the button", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const card = q<HTMLElement>(win, '.notes-card[data-id="two"]') as HTMLElement;
  const more = card.querySelector<HTMLElement>(".notes-card__more") as HTMLElement;
  const menu = card.querySelector<HTMLElement>(".notes-menu") as HTMLElement;
  // A tall card near the panel's foot: the button at the card's top, little room below, plenty above.
  Object.defineProperty(more, "offsetTop", { configurable: true, value: 6 });
  Object.defineProperty(more, "offsetHeight", { configurable: true, value: 36 });
  Object.defineProperty(card, "clientHeight", { configurable: true, value: 140 });
  vi.spyOn(q(win, ".notes-panel__body") as Element, "getBoundingClientRect").mockReturnValue(
    rect(880, 100, 1280, 600) as unknown as DOMRect,
  );
  vi.spyOn(more, "getBoundingClientRect").mockReturnValue(rect(1230, 460, 1266, 496) as unknown as DOMRect);
  vi.spyOn(menu, "getBoundingClientRect").mockReturnValue(rect(1090, 500, 1266, 660) as unknown as DOMRect);
  more.click();
  assert.equal(menu.style.getPropertyValue("--notes-menu-top"), "46px", "4px under the button");
  assert.equal(
    menu.style.getPropertyValue("--notes-menu-bottom"),
    "138px",
    "4px above the button, not the card's foot",
  );
  assert.equal(menu.hasAttribute("data-above"), true, "no room below, so it opens upward");
});

test("the panel's widths are percentages of the window, never vw, which counts a classic scrollbar", () => {
  const css = readFileSync(new URL("../src/styles/components.css", import.meta.url), "utf8");
  const rules = [...css.matchAll(/\.notes-dialog(?:\[data-sheet\])?\s*\{([^}]*)\}/g)].map((found) => found[1]);
  assert.ok(rules.length >= 2);
  for (const body of rules) assert.doesNotMatch(body ?? "", /\d+vw/);
  assert.match(css, /\.notes-dialog\[data-sheet\]\s*\{\s*inset-inline-start: 0;\s*inline-size: auto;/);
});

const UNREADABLE = '{"v":3,"chapters":{"tools":{"new":"shape"}}}';

test("a colour picked in the menu on a stored value this page cannot read redraws the panel as no notes", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  win.localStorage.setItem(KEY, UNREADABLE);
  menuAction(win, "one", "color-green").focus();
  menuAction(win, "one", "color-green").click();
  assert.equal(win.localStorage.getItem(KEY), UNREADABLE, "nothing is written");
  assert.equal(cards(win).length, 0, "no stale card stays, so no Edit can silently do nothing");
  assert.deepEqual([...painted(win, PLAIN), ...painted(win, NOTED)], [], "no stale highlight stays");
  assert.equal(q<HTMLElement>(win, ".notes-dialog__flag")?.hidden, false, "the warning says why");
  assert.match(q(win, ".notes-dialog__status")?.textContent ?? "", /Nothing was changed/);
  assert.ok(win.document.activeElement === (q(win, ".notes-dialog__head [aria-label='Close']") as unknown), "focus");
});

test("Save note in the popover on a stored value this page cannot read redraws the page and keeps the popover", () => {
  const { win, calls } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  popAction(win, "edit").click();
  const field = q<HTMLTextAreaElement>(win, ".notes-pop__field") as HTMLTextAreaElement;
  field.value = "Typed here.";
  win.localStorage.setItem(KEY, UNREADABLE);
  popAction(win, "save").click();
  assert.equal(win.localStorage.getItem(KEY), UNREADABLE, "nothing is written");
  assert.deepEqual([...painted(win, PLAIN), ...painted(win, NOTED)], [], "no stale highlight stays");
  assert.equal(calls.at(-1), "show", "the popover stays open");
  assert.match(q(win, ".notes-pop__message")?.textContent ?? "", /Nothing was changed/);
  assert.equal(field.value, "Typed here.", "with what the reader typed");
  assert.ok(win.document.activeElement === (field as unknown), "and focus where it was");
});

test("Remove in the popover on a stored value this page cannot read redraws the page as no notes", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:last-of-type"), 50, 310);
  win.localStorage.setItem(KEY, UNREADABLE);
  popAction(win, "delete").click();
  assert.equal(win.localStorage.getItem(KEY), UNREADABLE);
  assert.deepEqual([...painted(win, PLAIN), ...painted(win, NOTED)], []);
});

test("an open menu is placed again on a resize, since a card that rewraps moves its button", () => {
  const { win } = stage([CONTRACT, FAILED]);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  const card = q<HTMLElement>(win, '.notes-card[data-id="two"]') as HTMLElement;
  const more = card.querySelector<HTMLElement>(".notes-card__more") as HTMLElement;
  const menu = card.querySelector<HTMLElement>(".notes-menu") as HTMLElement;
  Object.defineProperty(more, "offsetTop", { configurable: true, value: 6 });
  Object.defineProperty(more, "offsetHeight", { configurable: true, value: 36 });
  Object.defineProperty(card, "clientHeight", { configurable: true, value: 100 });
  more.click();
  assert.equal(menu.style.getPropertyValue("--notes-menu-bottom"), "98px");
  // The window narrows and the card rewraps to twice its height.
  Object.defineProperty(card, "clientHeight", { configurable: true, value: 200 });
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(menu.style.getPropertyValue("--notes-menu-bottom"), "198px", "measured again from the button");
  assert.equal(menu.hidden, false, "and still open");
});

// Underlines: a second kind of mark, in four line styles and eight colours, stored in the same version 2 value.

test("an underline is a version 2 item with a kind and a style, and a highlight is stored with neither", () => {
  const line = item({ id: "line", color: "stone", kind: "underline", style: "wavy" });
  const plain = item({ id: "plain" });
  const read = parseStored(stored({ tools: [line, plain] })).get("tools") ?? [];
  assert.deepEqual(
    read.map((found) => [found.id, found.kind, found.color, found.style]),
    [
      ["line", "underline", "stone", "wavy"],
      ["plain", "highlight", "amber", "solid"],
    ],
  );
  const written = JSON.parse(serializeStored(new Map([["tools", read]]))) as { v: number; chapters: { tools: Item[] } };
  assert.equal(written.v, 2, "the version stays 2");
  assert.deepEqual(
    written.chapters.tools[1],
    plain,
    "a highlight gains no field, so an older script reads it unchanged",
  );
  assert.deepEqual(written.chapters.tools[0], line, "an underline keeps its kind and style");
  // A style a later version gives a highlight is kept; only the solid default is left out.
  const styled = parseStored(stored({ tools: [item({ style: "dashed" })] }));
  const back = JSON.parse(serializeStored(styled)) as { chapters: { tools: Item[] } };
  assert.equal(back.chapters.tools[0]?.style, "dashed");
  assert.equal(back.chapters.tools[0]?.kind, undefined);
  // A kind, colour or style a later script writes is kept as stored and drawn as the nearest one this script knows.
  const later = parseStored(stored({ tools: [item({ kind: "strike", style: "zigzag", color: "ochre" })] })).get(
    "tools",
  );
  assert.deepEqual([later?.[0]?.kind, later?.[0]?.style, later?.[0]?.color], ["strike", "zigzag", "ochre"]);
  assert.deepEqual(markOf(later?.[0] as Item), { kind: "highlight", color: "amber", style: "solid" });
});

test("each mark has its name: highlights by colour and note, underlines by style and colour, one fallback", () => {
  assert.equal(markName({ color: "coral", note: "" }), "manual-hl-coral");
  assert.equal(markName({ color: "coral", note: "x" }), "manual-note-coral");
  assert.equal(markName({ color: "stone", note: "" }), "manual-hl-amber", "stone is no highlight colour");
  assert.equal(markName({ kind: "underline", color: "stone", style: "double", note: "" }), "manual-ul-double-stone");
  assert.equal(
    markName({ kind: "underline", color: "teal", style: "dotted", note: "x" }),
    "manual-ul-dotted-teal",
    "a note does not change an underline's line",
  );
  assert.equal(markName({ kind: "underline", color: "teal", style: "dotted", note: "" }, false), UNDERLINE_FALLBACK);
  assert.equal(underlineName("ochre", "zigzag"), "manual-ul-solid-amber");
  assert.deepEqual(UNDERLINE_COLORS, ["amber", "green", "blue", "pink", "coral", "violet", "teal", "stone"]);
  assert.ok(HIGHLIGHT_NAMES.includes("manual-ul-wavy-stone"));
  assert.deepEqual(HOVER_NAMES.slice(-2), ["manual-hover-teal", "manual-hover-ul"]);
  assert.equal(describeMark({ color: "violet" }), "violet highlight");
  assert.equal(describeMark({ kind: "underline", color: "stone", style: "double" }), "double stone underline");
  const amber = { kind: "highlight", color: "amber", style: "solid" };
  const wavy = { kind: "underline", color: "amber", style: "wavy" };
  assert.equal(changeMessage(amber, wavy), "Changed to a wavy amber underline.");
  assert.equal(changeMessage(wavy, { ...wavy, style: "dotted" }), "Underline style changed to dotted.");
  assert.equal(changeMessage(wavy, { ...wavy, color: "teal" }), "Underline colour changed to teal.");
  assert.equal(changeMessage(wavy, amber), "Changed to an amber highlight.");
});

test("Firefox before 146 draws no line from a highlight; every other browser does", () => {
  const firefox = (version: number) =>
    `Mozilla/5.0 (X11; Linux x86_64; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`;
  assert.equal(drawsUnderline(firefox(140)), false);
  assert.equal(drawsUnderline(firefox(145)), false);
  assert.equal(drawsUnderline(firefox(146)), true);
  assert.equal(drawsUnderline(firefox(152)), true);
  assert.equal(
    drawsUnderline(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15",
    ),
    true,
  );
  assert.equal(drawsUnderline(""), true);
});

test("the popover underlines: Underline shows the styles and eight colours, previews live, and Save marks the passage", () => {
  const win = page();
  start(win as unknown as globalThis.Window);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  const styles = q<HTMLElement>(win, ".notes-pop .notes-styles") as HTMLElement;
  assert.equal(styles.hidden, true, "a highlight has no styles");
  assert.equal(popButton(win, "Highlight").getAttribute("aria-checked"), "true");
  assert.equal(popButton(win, "Stone"), undefined, "and no stone");
  popButton(win, "Underline").click();
  assert.equal(popButton(win, "Underline").getAttribute("aria-checked"), "true");
  assert.equal(styles.hidden, false);
  assert.equal(q(win, ".notes-pop .notes-colors")?.getAttribute("aria-label"), "Underline colour");
  assert.equal(win.document.querySelectorAll(".notes-pop .notes-swatch").length, 8);
  assert.equal(popButton(win, "Solid").getAttribute("aria-checked"), "true", "solid by default");
  popButton(win, "Wavy").click();
  popButton(win, "Coral").click();
  assert.equal(q(win, ".notes-pop__mark")?.textContent, "Wavy coral underline");
  assert.deepEqual(painted(win, "manual-ul-wavy-coral"), [SELECTED], "the draft previews in the text");
  assert.equal(storedItems(win).length, 0, "and nothing is stored before Save");
  markAs(win, "Stone");
  const [made] = storedItems(win);
  assert.deepEqual([made?.kind, made?.color, made?.style], ["underline", "stone", "wavy"]);
  assert.deepEqual(painted(win, "manual-ul-wavy-stone"), [SELECTED]);
  assert.match(liveText(win), /^Underlined “failed call”\.$/);
  // The next selection starts on the mark the reader made last.
  select(win, paragraph, 40, paragraph, 51);
  shortcut(win);
  assert.equal(popButton(win, "Underline").getAttribute("aria-checked"), "true");
  popButton(win, "Highlight").click();
  assert.equal(popButton(win, "Stone"), undefined);
  (q(win, ".notes-pop__field") as HTMLTextAreaElement).value = "A stone highlight is amber.";
  popAction(win, "save").click();
  const noted = storedItems(win).find((found) => found.note !== "");
  assert.deepEqual([noted?.kind, noted?.color], ["highlight", "amber"], "stone falls back to amber for a highlight");
});

test("a browser that draws no underline from a highlight draws an underline as the neutral fallback shade", () => {
  const win = page({ items: [item({ ...CONTRACT, kind: "underline", color: "coral", style: "double" })] });
  Object.defineProperty(win.navigator, "userAgent", {
    configurable: true,
    value: "Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0",
  });
  start(win as unknown as globalThis.Window);
  assert.deepEqual(painted(win, UNDERLINE_FALLBACK), ["a contract with a model"]);
  assert.deepEqual(painted(win, "manual-ul-double-coral"), []);
  // The fallback already shows the neutral shade, so a hovered marker takes the colour's stronger shade instead.
  assert.equal(hoverName({ kind: "underline", color: "coral" }, false), "manual-hover-coral");
  assert.equal(hoverName({ kind: "underline", color: "stone" }, false), "manual-hover-amber");
  assert.equal(hoverName({ kind: "underline", color: "coral" }), "manual-hover-ul");
});

test("the popover turns a highlight into an underline, offers stone and the styles, and back to a highlight is amber", () => {
  const { win } = stage([CONTRACT, FAILED]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  const kinds = [
    ...(win.document as unknown as Document).querySelectorAll<HTMLElement>(".notes-pop .notes-kinds [role='radio']"),
  ];
  assert.deepEqual(
    kinds.map((radio) => [radio.textContent, radio.getAttribute("aria-checked")]),
    [
      ["Highlight", "true"],
      ["Underline", "false"],
    ],
  );
  assert.equal(q<HTMLElement>(win, ".notes-pop .notes-styles")?.hidden, true);
  popButton(win, "Underline").click();
  assert.deepEqual([storedItems(win)[0]?.kind, storedItems(win)[0]?.color], ["underline", "amber"]);
  assert.deepEqual(painted(win, "manual-ul-solid-amber"), ["a contract with a model"]);
  assert.equal(liveText(win), "Changed to a solid amber underline.");
  assert.equal(q<HTMLElement>(win, ".notes-pop .notes-styles")?.hidden, false);
  assert.equal(q(win, ".notes-pop .notes-colors")?.getAttribute("aria-label"), "Underline colour");
  assert.equal(q(win, ".notes-pop")?.getAttribute("aria-label"), "Underline");
  popButton(win, "Stone").click();
  popButton(win, "Double").click();
  assert.deepEqual([storedItems(win)[0]?.color, storedItems(win)[0]?.style], ["stone", "double"]);
  assert.equal((win.document.activeElement as unknown as Element)?.getAttribute("data-pick"), "style:double");
  // The arrow keys stay inside the styles' own group.
  const press = (key: string) =>
    (win.document.activeElement as unknown as Element).dispatchEvent(
      new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }) as unknown as Event,
    );
  press("ArrowRight");
  assert.equal(storedItems(win)[0]?.style, "solid", "the styles wrap");
  press("End");
  assert.equal(storedItems(win)[0]?.style, "double");
  popButton(win, "Highlight").click();
  assert.deepEqual([storedItems(win)[0]?.kind, storedItems(win)[0]?.color], ["highlight", "amber"]);
  assert.equal(q<HTMLElement>(win, ".notes-pop .notes-styles")?.hidden, true);
});

test("a noted underline keeps its marker and a hover shade of its own; the panel and the export name its mark", () => {
  const line = { ...FAILED, kind: "underline", color: "violet", style: "dotted" };
  const win = page({ items: [CONTRACT, line] });
  layout(win, RECTS);
  start(win as unknown as globalThis.Window);
  const [marker] = markers(win);
  assert.equal(marker?.getAttribute("data-kind"), "underline");
  assert.equal(marker?.getAttribute("data-color"), "violet");
  marker?.dispatchEvent(new win.MouseEvent("mouseover", { bubbles: true }) as unknown as Event);
  assert.deepEqual(painted(win, "manual-hover-ul"), ["A failed call comes back again"]);
  assert.deepEqual(painted(win, "manual-hover-amber"), []);
  q<HTMLButtonElement>(win, ".notes-open")?.click();
  assert.deepEqual(
    cards(win).map((card) => card.querySelector(".notes-card__mark")?.textContent),
    ["Amber highlight", "Dotted violet underline"],
  );
  assert.equal(cards(win)[1]?.getAttribute("data-kind"), "underline");
  const styles = menuAction(win, "two", "style-dotted");
  assert.equal(styles.getAttribute("aria-checked"), "true", "an underline's menu holds its styles");
  menuAction(win, "two", "style-wavy").click();
  assert.equal(storedItems(win)[1]?.style, "wavy");
  assert.equal(
    q(win, '.notes-card[data-id="one"] .notes-menu [data-action="style-solid"]'),
    null,
    "a highlight's menu has no styles",
  );
  menuAction(win, "two", "color-stone").click();
  assert.equal(storedItems(win)[1]?.color, "stone");
  q<HTMLButtonElement>(win, ".notes-panel__icon[aria-label='Export as Markdown']")?.click();
  const exported = (q(win, "#notes-export") as HTMLTextAreaElement).value;
  assert.match(exported, /> A failed call comes back again\n\nMark: wavy stone underline\.\n\nNote:/);
  assert.match(exported, /> a contract with a model\n\nMark: amber highlight\./);
});

test("the panel's Underline on a highlighted passage turns it into an underline, with no second mark", () => {
  const { win } = stage([]);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  markAs(win, "Amber");
  select(win, paragraph, 2, paragraph, 13);
  // A press on the Notes button reads the selection, as it does for a reader.
  const open = q<HTMLButtonElement>(win, ".notes-open") as HTMLButtonElement;
  open.dispatchEvent(new win.PointerEvent("pointerdown", { bubbles: true }) as unknown as Event);
  open.click();
  [...(win.document as unknown as Document).querySelectorAll<HTMLButtonElement>(".notes-dialog__selection button")]
    .find((button) => button.textContent === "Underline")
    ?.click();
  assert.equal(storedItems(win).length, 1, "still one mark");
  assert.deepEqual([storedItems(win)[0]?.kind, storedItems(win)[0]?.color], ["underline", "amber"]);
  assert.equal(liveText(win), "Changed to a solid amber underline.");
});

test("a change to one part of a mark keeps a kind, colour or style a later version stored in the others", () => {
  const { win } = stage([{ ...CONTRACT, style: "zigzag" }]);
  click(win, q(win, "article p:nth-of-type(2)"), 50, 110);
  popButton(win, "Teal").click();
  const [changed] = storedItems(win);
  assert.deepEqual([changed?.color, changed?.style], ["teal", "zigzag"], "the unknown style is kept as stored");
});

test("a mark change the browser refuses keeps the popover open with the reason, and nothing changes", () => {
  const { win } = stage([]);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  markAs(win, "Amber");
  select(win, paragraph, 2, paragraph, 13);
  shortcut(win);
  vi.spyOn(win.localStorage, "setItem").mockImplementation(() => {
    throw new win.DOMException("full", "QuotaExceededError");
  });
  popButton(win, "Underline").click();
  assert.equal(popIsOpen(win), true, "the popover stays open");
  assert.match(visibleMessage(win), /would not save the change/);
  assert.equal(storedItems(win)[0]?.kind, "highlight", "the highlight is unchanged");
});

test("a mark another tab deleted, or a stored value this page cannot read, keeps the popover open with the reason", () => {
  const { win } = stage([]);
  const paragraph = q(win, "article p:last-of-type")?.firstChild as Node;
  const reselect = () => {
    select(win, paragraph, 2, paragraph, 13);
    shortcut(win);
  };
  reselect();
  markAs(win, "Amber");
  reselect();
  win.localStorage.setItem(KEY, stored({}));
  popButton(win, "Underline").click();
  assert.equal(popIsOpen(win), true, "the popover stays open");
  assert.match(visibleMessage(win), /deleted in another tab or window\. Press Save/);
  assert.equal(popButton(win, "Underline").getAttribute("aria-checked"), "true", "with the mark the reader chose");
  markAs(win, "Teal");
  assert.deepEqual(
    storedItems(win).map((found) => [found.kind, found.color]),
    [["underline", "teal"]],
    "Save marks the passage afresh",
  );
  reselect();
  win.localStorage.setItem(KEY, JSON.stringify({ v: 9, chapters: {} }));
  popButton(win, "Highlight").click();
  assert.equal(popIsOpen(win), true);
  assert.match(visibleMessage(win), /Nothing was changed/);
});
