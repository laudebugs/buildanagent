/** The words of a check, made fit to stand beside an approval card: its reason, and its quotation from a page. */
import { assertSafeCardText } from "@buildanagent/agent-safety";

// The limit of a card's own fields, counted in code points as there.
const MAX_QUOTED_CHARACTERS = 200;
const CUT_MARK = ` (cut at ${MAX_QUOTED_CHARACTERS} characters)`;
const HOLDS_UNSAFE = "it holds characters that can hide or reorder text";
// A run of spaces, of any width, and line breaks. Page text is full of them, and an approval card refuses them.
const SPACES_AND_LINE_BREAKS = /[\p{Zs}\n\r\u0085\u2028\u2029]+/gu;

const tidied = (text: string): string => text.replace(SPACES_AND_LINE_BREAKS, " ").trim();

function isSafeToShow(text: string): boolean {
  try {
    assertSafeCardText(text, "text");
    return true;
  } catch {
    return false;
  }
}

/** The start of a safe text, at most as long as a quotation may be. It ends between two characters as a reader sees them. */
function startOf(text: string): string {
  const shown: string[] = [];
  let length = 0;
  for (const { segment } of new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)) {
    length += [...segment].length;
    if (length > MAX_QUOTED_CHARACTERS) break;
    shown.push(segment);
  }
  // A space or a joiner that was fine inside the text is refused at its end.
  while (!isSafeToShow(shown.join(""))) shown.pop();
  return shown.join("");
}

/** A check's reason on one line, or a sentence in its place when it could read differently from what it is. */
export function reasonOf(reason: string): string {
  const text = tidied(reason);
  return isSafeToShow(text) ? text : `its reason is left out because ${HOLDS_UNSAFE}.`;
}

/**
 * The quotation of the check `id`, labelled so that nobody takes the page's words for ours. When the page's text could
 * read differently from what it is, `text` says that it is left out, and holds none of it.
 */
export function quotationOf(id: string, span: string): { readonly isLeftOut: boolean; readonly text: string } {
  const whole = tidied(span);
  if (!isSafeToShow(whole)) {
    const text = `The check ${id} quoted text from the page, which is left out because ${HOLDS_UNSAFE}.`;
    return { isLeftOut: true, text };
  }
  const isCut = [...whole].length > MAX_QUOTED_CHARACTERS;
  const quoted = isCut ? startOf(whole) : whole;
  // As JSON, so a quotation mark in the page's text can't end the quotation.
  const text = `Text from the page, quoted by ${id}${isCut ? CUT_MARK : ""}: ${JSON.stringify(quoted)}`;
  return { isLeftOut: false, text };
}
