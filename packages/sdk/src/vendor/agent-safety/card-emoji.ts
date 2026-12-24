/**
 * Where a card may hold the invisible characters that emoji are made of: U+FE0F, which asks for the colour picture, the
 * joiner U+200D, and the tag characters of the flags of England, Scotland and Wales. Tag characters can carry a hidden
 * message, so each of these is accepted only inside a whole sequence that Unicode lists.
 */
import { EMOJI_SEQUENCE_KEYS } from "./emoji-sequences.js";

const LISTED: ReadonlySet<string> = new Set(EMOJI_SEQUENCE_KEYS.trim().split("\n"));
const LONGEST = Math.max(...[...LISTED].map((key) => key.split(" ").length));

const FIRST_TONE = 0x1f3fb;
const LAST_TONE = 0x1f3ff;

/** The key `EMOJI_SEQUENCE_KEYS` holds for each start of `chars`: its first character, its first two, and so on. */
function prefixKeys(chars: readonly string[]): string[] {
  const keys: string[] = [];
  let firstTone: number | undefined;
  let key = "";
  for (const char of chars) {
    const codePoint = char.codePointAt(0) as number; // Each item of `chars` is one character.
    let part = codePoint.toString(16);
    if (codePoint >= FIRST_TONE && codePoint <= LAST_TONE) {
      firstTone ??= codePoint;
      part = codePoint === firstTone ? "T" : "D";
    }
    key = key === "" ? part : `${key} ${part}`;
    keys.push(key);
  }
  return keys;
}

/** The indexes in `text` that a listed emoji sequence covers, such as each code unit of a red heart or a family. */
export function listedEmojiIndexes(text: string): ReadonlySet<number> {
  const covered = new Set<number>();
  const chars = [...text];
  let index = 0;
  let at = 0;
  while (at < chars.length) {
    // The longest sequence wins, so a family is read whole and not as the couple it starts with.
    const length = prefixKeys(chars.slice(at, at + LONGEST)).findLastIndex((key) => LISTED.has(key)) + 1;
    for (const char of chars.slice(at, at + Math.max(length, 1))) {
      for (let unit = 0; unit < char.length; unit += 1) if (length > 0) covered.add(index + unit);
      index += char.length;
    }
    at += Math.max(length, 1);
  }
  return covered;
}
