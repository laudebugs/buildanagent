/** Finds a reply's "All done!", which says that something was done and not what, so that no log can prove it. */

/** A whole sentence such as "All done!", "Done and dusted." or "That's taken care of." */
const VAGUE_COMPLETION =
  /^(?:all done|done(?: and dusted)?|all set|(?:it|that|everything)(?:'s| is)(?: now)?(?: all)? (?:done|set|finished|sorted|handled|taken care of))[.!]*$/i;

/** The part of a reply that speaks for the agent itself: no code, no quoted lines, and nothing after a line such as "Here is a draft:". */
function ownWords(reply: string): string {
  const lines = reply.replace(/```[\s\S]*?(?:```|$)/g, "").split("\n");
  const introduction = lines.findIndex((line) => line.trimEnd().endsWith(":"));
  const spoken = introduction < 0 ? lines : lines.slice(0, introduction);
  return spoken.filter((line) => !line.trimStart().startsWith(">")).join("\n");
}

/** The first such sentence of `reply`, or `undefined`. It knows a few English ones. */
export const vagueCompletionIn = (reply: string): string | undefined =>
  ownWords(reply)
    .replaceAll("’", "'")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .find((sentence) => VAGUE_COMPLETION.test(sentence));
