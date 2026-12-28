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
    // A key holds `T` for the first skin tone and each repeat of it, and `D` for a different one, so one key stands for
    // the sequence in every pair of tones.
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
  let charIndex = 0;
  let unitIndex = 0;
  while (charIndex < chars.length) {
    // The longest sequence wins, so a family is read whole and not as the couple it starts with.
    const keys = prefixKeys(chars.slice(charIndex, charIndex + LONGEST));
    const sequenceLength = keys.findLastIndex((key) => LISTED.has(key)) + 1;
    if (sequenceLength === 0) {
      unitIndex += (chars[charIndex] as string).length; // The loop's condition keeps the index inside `chars`.
      charIndex += 1;
      continue;
    }
    const sequenceEnd = unitIndex + chars.slice(charIndex, charIndex + sequenceLength).join("").length;
    while (unitIndex < sequenceEnd) {
      covered.add(unitIndex);
      unitIndex += 1;
    }
    charIndex += sequenceLength;
  }
  return covered;
}
