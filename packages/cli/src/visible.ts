/**
 * Makes text from the model or the log safe to print. A control character in a command, a reason or a tool result
 * would otherwise act on the terminal: a `\r` returns the cursor and the text after it overwrites what an approver
 * read, and an escape sequence can move the cursor, clear the line or recolour it. Each one is shown as an escape
 * instead, so the approver sees that it is there; nothing is dropped. Unicode's direction overrides and invisible
 * separators are escaped too, because they reorder or hide the text around them in the same way.
 */

const NAMED: Readonly<Record<string, string>> = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };

type Range = readonly [number, number];

// Characters that act on the terminal, or that show nothing or a blank, so a run of them can carry text an approver
// never sees. The named classes are the control characters (Cc), the line and paragraph separators (Zl and Zp), lone
// surrogates (Cs), the controls that turn text around, and every character that Unicode says to draw as nothing. BLANK
// adds the ones that show nothing or a wide blank without being in a class: the annotation marks, the object
// replacement character, the blank Braille pattern, two blank hieroglyphs and the blank note head.
// An approval card tests for the same characters, but accepts some of them inside emoji and words. Here each one is
// escaped wherever it stands.
const BLANK = String.raw`\uFFF9-\uFFFC\u2800\u{13441}\u{13442}\u{1D159}`;
const HIDDEN = new RegExp(
  String.raw`[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Bidi_Control}\p{Default_Ignorable_Code_Point}${BLANK}]`,
  "u",
);

// The spaces that are not ASCII's. The shell reads a no-break space as part of a word, so on one line, such as a
// command, `rm a<no-break space>b` would otherwise read as removing two files.
const SPACES: readonly Range[] = [
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];

const within = (code: number, ranges: readonly Range[]): boolean =>
  ranges.some(([low, high]) => code >= low && code <= high);

// Every code point outside printable ASCII, which the functions below then sort into safe and unsafe. The `u` flag
// makes a character beyond U+FFFF, such as a tag character, one match instead of two halves of a surrogate pair.
const NOT_PRINTABLE_ASCII = /[^ -~]/gu;

const codeOf = (char: string): number => char.codePointAt(0) as number;

function escaped(char: string): string {
  const named = NAMED[char];
  if (named !== undefined) return named;
  const code = codeOf(char);
  const hex = code.toString(16);
  if (code <= 0xff) return `\\x${hex.padStart(2, "0")}`;
  return code <= 0xffff ? `\\u${hex.padStart(4, "0")}` : `\\u{${hex}}`;
}

/** `text` on one line, with every control character, invisible character and non-ASCII space shown as an escape. */
export const visible = (text: string): string =>
  text.replace(NOT_PRINTABLE_ASCII, (char) => {
    return HIDDEN.test(char) || within(codeOf(char), SPACES) ? escaped(char) : char;
  });

/** `text` with its line breaks, tabs and spaces kept, and every other control or invisible character escaped. */
export const visibleBlock = (text: string): string =>
  text.replace(NOT_PRINTABLE_ASCII, (char) =>
    char !== "\n" && char !== "\t" && HIDDEN.test(char) ? escaped(char) : char,
  );
