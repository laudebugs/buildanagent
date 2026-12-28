// The prose rules of docs/guidelines/docs-writing.md that a program can check, in one place for the docs pages
// (apps/docs/test/content.test.ts) and the package READMEs (scripts/package-docs.mjs). It needs no installed packages,
// so either can import it.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { todoIds } from "./ci/todo-ids.mjs";

export const MAX_SENTENCE_WORDS = 40;
export const MAX_PARAGRAPH_WORDS = 100;
export const MAX_DESCRIPTION_CHARACTERS = 160;

/** Words and marks a reader page never uses: filler, hype and the exclamation mark. */
export const BANNED = /\b(simply|just|easy|easily|obviously|please|utilize|via|etc)\b|note\s+that|!/i;
/** A repository path or the CI name, which a reader of the published text can't open. */
export const LEAKS = /\b(?:packages|apps|docs|scripts)\/|\bCI\b/;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** A todo id, an ADR, or a decision id such as `HD16`, which only contributors can look up. */
export const IDS = new RegExp(`\\b(?:${[...todoIds(ROOT)].join("|")})\\b|\\bADR\\b|\\b(?:D|HD|BK|DS|PB)\\d+\\b`);

export const words = (text) => text.split(/\s+/).filter((word) => word !== "");
/** The text of a Markdown link without its address. */
export const plain = (text) => text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
/** A sentence ends at `.`, `?` or `!`, with a closing bold mark allowed, before a capital, a code span or bold text. */
export const sentencesOf = (paragraph) => paragraph.split(/(?<=[.?!]\*{0,2})\s+(?=[A-Z`*])/);

/** Whether a page's description is longer than a search result shows. */
export const descriptionTooLong = (description) => description.length > MAX_DESCRIPTION_CHARACTERS;

/**
 * The blocks of a Markdown text that a reader reads as prose, as `{ line, kind, text }`: `paragraph` (a paragraph or one
 * list item, its wrapped lines joined), `heading` and `row` (a table row). Fenced blocks (`` ` `` or `~`, indented or
 * not), HTML comments and images are left out, and link addresses are dropped, so only words a reader sees remain.
 */
export function blocksOf(markdown) {
  return scan(markdown).blocks;
}

/** The line of a fenced block that is opened and never closed, which would hide the rest of the text; else undefined. */
export function unclosedFence(markdown) {
  return scan(markdown).unclosed;
}

function scan(markdown) {
  const blocks = [];
  let fence;
  let fenceLine;
  let comment = false;
  let current;
  markdown.split("\n").forEach((raw, index) => {
    const line = index + 1;
    const mark = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1];
    if (fence !== undefined) {
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && raw.trim() === mark)
        fence = undefined;
      return;
    }
    if (mark !== undefined) {
      fence = mark;
      fenceLine = line;
      current = undefined;
      return;
    }
    let text = raw;
    if (comment) {
      const end = text.indexOf("-->");
      if (end === -1) return;
      comment = false;
      text = text.slice(end + 3);
    }
    text = text.replace(/<!--.*?-->/g, "");
    const open = text.indexOf("<!--");
    if (open !== -1) {
      comment = true;
      text = text.slice(0, open);
    }
    text = plain(text.replace(/!\[[^\]]*\]\([^)]*\)/g, ""));
    if (text.trim() === "" || /^\s*\[[^\]]+\]:\s+\S+\s*$/.test(text)) {
      current = undefined;
    } else if (/^#{1,6}\s/.test(text)) {
      current = undefined;
      blocks.push({ line, kind: "heading", text: text.trim() });
    } else if (/^\s*\|/.test(text)) {
      current = undefined;
      blocks.push({ line, kind: "row", text: text.trim() });
    } else if (/^\s*(?:[-*]|\d+\.)\s/.test(text)) {
      current = { line, kind: "paragraph", text: text.replace(/^\s*(?:[-*]|\d+\.)\s+/, "").trim() };
      blocks.push(current);
    } else if (current === undefined) {
      current = { line, kind: "paragraph", text: text.trim() };
      blocks.push(current);
    } else {
      current.text += ` ${text.trim()}`;
    }
  });
  return { blocks, unclosed: fence === undefined ? undefined : fenceLine };
}

/**
 * The problems of a README: a banned word, an internal id or a sentence over 40 words, each as `line N: …`. A banned
 * word is read outside inline code, because `etc` and `!` belong to code there; an id is read everywhere, because a
 * backticked `HD16` is as unreadable to a user as a bare one. Two rules of the docs pages are left out. Paragraph
 * length: a README is a reference that readers scan, and 170 of its paragraphs ran over 100 words. Repository paths
 * and CI: the READMEs keep sections for contributors, who run the live checks, and 11 lines name a path or CI.
 * `publicCodes` holds values of the package's own API that look like ids, such as `D1`: each may stand alone in a code
 * span, in the `##` section whose heading contains `heading`.
 */
export function readmeProblems(markdown, publicCodes = { heading: "", codes: [] }) {
  const open = unclosedFence(markdown);
  const unclosed = open === undefined ? [] : [`line ${open}: a code fence is never closed, so the rest is unchecked`];
  let section = "";
  const issues = blocksOf(markdown).flatMap(({ line, kind, text: raw }) => {
    if (kind === "heading" && raw.startsWith("## ")) section = raw;
    const found = [];
    const text = raw.replace(/<?https?:\/\/[^\s)>\]]+>?/g, "");
    const outsideCode = text.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, "");
    if (BANNED.test(outsideCode)) found.push(`line ${line}: banned word or mark "${BANNED.exec(outsideCode)[0]}"`);
    const allowed = section.includes(publicCodes.heading) ? publicCodes.codes : [];
    const withoutCodes = allowed.reduce((rest, code) => rest.replaceAll(`\`${code}\``, " "), text);
    if (IDS.test(withoutCodes)) found.push(`line ${line}: internal id "${IDS.exec(withoutCodes)[0]}"`);
    if (kind === "paragraph") {
      for (const sentence of sentencesOf(text).filter((s) => words(s).length > MAX_SENTENCE_WORDS)) {
        found.push(`line ${line}: a sentence of ${words(sentence).length} words: ${sentence.slice(0, 60)}…`);
      }
    }
    return found;
  });
  return [...unclosed, ...issues];
}
