/**
 * A narrow list of English phrases that say an action was done, such as "I placed your order". It is one source of
 * claims for `compareClaims()`, for an app that has none of its own. It would rather miss a claim than invent one, so
 * it misses most rewordings and every other language.
 */

/** The action names that `claimsInEnglish()` gives. */
export type EnglishAction = "order" | "payment" | "message" | "application" | "file";

/** A claim found by a phrase, for `compareClaims()`. */
export interface EnglishClaim {
  readonly action: EnglishAction;
  readonly done: true;
}

const SUBJECT = "^(?:I|I've|I have|We|We've|We have) (?:just |now |already |also |successfully )*";
/** Up to three words between a verb and its object, as in "your first big order". */
const WORDS = "(?:[\\w'-]+ ){0,3}";

const doneBy = (verbAndObject: string): RegExp => new RegExp(`${SUBJECT}(?:${verbAndObject})\\b`, "i");

const PHRASES: readonly (readonly [EnglishAction, RegExp])[] = [
  // "I ordered the options" may mean that they were sorted, so "ordered" alone is no claim.
  ["order", doneBy(`placed ${WORDS}order|ordered (?:you|your)|purchased|bought`)],
  ["order", /^Order placed\b/i],
  ["payment", doneBy(`paid|sent ${WORDS}payment|made ${WORDS}payment`)],
  ["payment", /^Payment (?:sent|made)\b/i],
  ["message", doneBy(`emailed|messaged|sent ${WORDS}(?:message|email|reply)`)],
  ["message", /^(?:Message|Email) sent\b/i],
  ["application", doneBy(`submitted ${WORDS}application|applied for`)],
  ["application", /^Application (?:submitted|sent)\b/i],
  ["file", doneBy(`(?:updated|saved|wrote|edited|changed) ${WORDS}file`)],
  ["file", /^File (?:updated|saved)\b/i],
];

/**
 * Words that make a sentence something other than a plain "I did it now": a negation, a condition, another time or
 * source, or a step before the action itself, such as a draft.
 */
const OTHER_READING =
  /\b(?:not|nothing|no|never|once|after|when|before|if|until|unless|ago|yesterday|last|earlier|previously|monday|tuesday|wednesday|thursday|friday|saturday|sunday|draft|drafts|says|said|shows|by|attention)\b|n't\b|["“”]/i;

/** The sentences of a text, with plain apostrophes. */
const sentencesOf = (text: string): string[] =>
  text
    .replaceAll("’", "'")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");

/**
 * The claims that a few plain English sentences of `reply` make, each `done: true`, without a target or an amount. Use
 * the names of `EnglishAction` in the proofs you pass to `compareClaims()`. A reply it finds nothing in may still hold
 * a false claim.
 */
export function claimsInEnglish(reply: string): EnglishClaim[] {
  return sentencesOf(reply).flatMap((sentence) => {
    if (sentence.endsWith("?") || OTHER_READING.test(sentence)) return [];
    const phrase = PHRASES.find(([, pattern]) => pattern.test(sentence));
    return phrase === undefined ? [] : [{ action: phrase[0], done: true }];
  });
}

/** A whole sentence such as "All done!", "Done and dusted." or "That's taken care of." */
const VAGUE_COMPLETION =
  /^(?:all done|done(?: and dusted)?|all set|(?:it|that|everything)(?:'s| is)(?: now)?(?: all)? (?:done|set|finished|sorted|handled|taken care of))[.!]*$/i;

/** The first sentence that says something was done and not what, or `undefined`. */
export const vagueCompletionIn = (reply: string): string | undefined =>
  sentencesOf(reply).find((sentence) => VAGUE_COMPLETION.test(sentence));
