// The prose rules of docs/guidelines/docs-writing.md that a program can check, in one place for the docs pages
// (apps/docs/test/content.test.ts) and the package READMEs (scripts/package-docs.mjs). Dependency-free, so either
// can import it.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const MAX_SENTENCE_WORDS = 40;
export const MAX_PARAGRAPH_WORDS = 100;

/** Words and marks a reader page never uses: filler, hype and the exclamation mark. */
export const BANNED = /\b(simply|just|easy|easily|obviously|please|utilize|via|etc)\b|note that|!/i;
/** A repository path or the CI name, which a reader of the published text can't open. */
export const LEAKS = /\b(?:packages|apps|docs|scripts)\/|\bCI\b/;

/** Every todo id, from the file names of the todo board, so a page that names one is caught. */
export function todoIds() {
  const root = fileURLToPath(new URL("../docs/todos/", import.meta.url));
  return readdirSync(root, { recursive: true })
    .map((name) => /^(?:\w+\/)?([A-Z]+\d+[a-z]?)-/.exec(String(name))?.[1])
    .filter((id) => id !== undefined);
}

/** A todo id, an ADR, or a decision id such as `HD16`, which only contributors can look up. */
export const IDS = new RegExp(`\\b(?:${[...new Set(todoIds())].join("|")})\\b|\\bADR\\b|\\b(?:D|HD|BK|DS|PB)\\d+\\b`);

export const words = (text) => text.split(/\s+/).filter((word) => word !== "");
/** The text of a Markdown link without its address. */
export const plain = (text) => text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
export const sentencesOf = (paragraph) => paragraph.split(/(?<=[.?!]\*{0,2})\s+(?=[A-Z`*])/);

/**
 * The prose units of a Markdown text, as `{ line, text }`: each paragraph and each list item on one string, with link
 * addresses dropped. Fences, headings, tables and comments are left out, so only sentences a reader reads remain.
 * `prosed` is the text with its fenced blocks blanked out (`prose()` in markdown-text.mjs).
 */
export function paragraphsOf(prosed) {
  const units = [];
  let current;
  prosed.forEach((raw, index) => {
    if (raw.trim() === "" || /^(?:#|\s*\||<!--|-->)/.test(raw)) {
      current = undefined;
    } else if (/^\s*(?:[-*]|\d+\.)\s/.test(raw)) {
      current = { line: index + 1, text: raw.replace(/^\s*(?:[-*]|\d+\.)\s+/, "") };
      units.push(current);
    } else if (current === undefined) {
      current = { line: index + 1, text: raw.trim() };
      units.push(current);
    } else {
      current.text += ` ${raw.trim()}`;
    }
  });
  return units.map((unit) => ({ line: unit.line, text: plain(unit.text) }));
}

/**
 * The problems of a README's prose (`prosed` as for `paragraphsOf`): a banned word, an internal id, or a sentence over
 * 40 words, each as `line N: …`. Paragraph length is not checked, because a README's reference paragraphs run longer
 * than a page's (L12w measured 170 over 100 words).
 */
export function readmeProblems(prosed) {
  const lines = prosed.flatMap((raw, index) => {
    const text = plain(raw).replace(/`[^`]*`/g, "");
    return [
      ...(BANNED.test(text) ? [`line ${index + 1}: banned word or mark "${BANNED.exec(text)[0]}"`] : []),
      ...(IDS.test(text) ? [`line ${index + 1}: internal id "${IDS.exec(text)[0]}"`] : []),
    ];
  });
  const sentences = paragraphsOf(prosed).flatMap(({ line, text }) =>
    sentencesOf(text)
      .filter((sentence) => words(sentence).length > MAX_SENTENCE_WORDS)
      .map((sentence) => `line ${line}: a sentence of ${words(sentence).length} words: ${sentence.slice(0, 60)}…`),
  );
  return [...lines, ...sentences];
}
