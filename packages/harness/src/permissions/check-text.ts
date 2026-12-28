/** The words of a check, made fit to stand beside an approval card: its reason, and its quotation from a page. */
import { assertSafeCardText } from "@buildanagent/agent-safety";

// The limit of a card's own fields, counted in code points as there.
const MAX_SHOWN_CHARACTERS = 200;
const CUT_MARK = ` (cut at ${MAX_SHOWN_CHARACTERS} characters)`;
// A run of spaces, of any width, and line breaks. Page text is full of them, and an approval card refuses them.
const SPACES_AND_LINE_BREAKS = /[\p{Zs}\n\r\u0085\u2028\u2029]+/gu;
// The double quotation mark and the characters we know that look like one: curly and low marks, double and longer primes,
// the marks of Chinese, Japanese, Hebrew and Vedic, the full-width one, spacing accents and ornaments. Letters that look
// like one stay, because words are made of them. The second part is a space that carries a double accent.
const DOUBLE_QUOTES =
  /["\u02BA\u02DD\u02EE\u02F5\u02F6\u05F4\u1CD3\u201C-\u201F\u2033\u2034\u2036\u2037\u2057\u275D\u275E\u2760\u2E42\u3003\u301D-\u301F\uFF02\u{1F676}-\u{1F678}]| \p{M}*[\u030B\u030E\u030F\u059E]/gu;
// Accents and invisible joiners with no letter before them. An accent would draw over the mark that opens a quotation.
const MARKS_AT_START = /^[\p{M}\p{Join_Control} ]+/u;
// A sentence's end, with any marks that close it, as in `(No history.)`.
const SENTENCE_END = /[\p{Sentence_Terminal}\u2026][\p{Pe}\p{Pf}"']*$/u;

/** Text that may be shown, or why it is left out. */
type Shown =
  | { readonly text: string; readonly isCut: boolean; readonly problem?: never }
  | { readonly problem: string };

function isSafeToShow(text: string): boolean {
  try {
    assertSafeCardText(text, "text");
    return true;
  } catch {
    return false;
  }
}

/** The start of a safe text, up to the limit. It ends between two characters as a reader sees them, and may be empty. */
function startOf(text: string): string {
  const shown: string[] = [];
  let length = 0;
  for (const { segment } of new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)) {
    length += [...segment].length;
    if (length > MAX_SHOWN_CHARACTERS) break;
    shown.push(segment);
  }
  // A space or a joiner that was fine inside the text is refused at its end.
  while (!isSafeToShow(shown.join(""))) shown.pop();
  return shown.join("");
}

/**
 * What a person may see of `text`. The whole text is checked as it was written, apart from its spaces and line breaks.
 * Only then is it rewritten and cut, so neither can hide that it held something unsafe.
 */
function shownPartOf(text: string, rewrite = (safeText: string) => safeText): Shown {
  const tidied = text.replace(SPACES_AND_LINE_BREAKS, " ").trim();
  if (!isSafeToShow(tidied)) return { problem: "it holds characters that can hide or reorder text" };
  const whole = rewrite(tidied).replace(MARKS_AT_START, "");
  const isCut = [...whole].length > MAX_SHOWN_CHARACTERS;
  const part = isCut ? startOf(whole) : whole;
  return part === "" ? { problem: "none of it can be shown" } : { text: part, isCut };
}

/**
 * A check's reason as a sentence on one line, cut and marked as cut when it is long. When it can't be shown, a sentence
 * that says so takes its place.
 */
export function shownReason(reason: string): string {
  const shown = shownPartOf(reason);
  if (shown.problem !== undefined) return `its reason is left out because ${shown.problem}.`;
  if (shown.isCut) return `${shown.text}${CUT_MARK}.`;
  return SENTENCE_END.test(shown.text) ? shown.text : `${shown.text}.`;
}

/**
 * The quotation of the check `id`, labelled so that nobody takes the page's words for ours. When it can't be shown,
 * `text` says that it is left out, and holds none of it.
 */
export function quotationOf(id: string, span: string): { readonly isLeftOut: boolean; readonly text: string } {
  // Only our own marks are then real double quotes. Two single quotes in a row can still look like one.
  const shown = shownPartOf(span, (safeText) => safeText.replace(DOUBLE_QUOTES, "'"));
  if (shown.problem !== undefined) {
    const text = `The check ${id} quoted text from the page, which is left out because ${shown.problem}.`;
    return { isLeftOut: true, text };
  }
  const label = `Text from the page, quoted by ${id}${shown.isCut ? CUT_MARK : ""}`;
  return { isLeftOut: false, text: `${label}: "${shown.text}"` };
}
