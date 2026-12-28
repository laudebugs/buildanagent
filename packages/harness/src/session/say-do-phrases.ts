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

/** Words after an object that make it something else, as in "I sent the payment link". */
const NOT_THE_OBJECT = "(?! (?:link|details|reminder|address|template|text|list|notes|guide)\\b)";

const weSaidWeDid = (verbAndObject: string): RegExp =>
  new RegExp(`${SUBJECT}(?:${verbAndObject})\\b${NOT_THE_OBJECT}`, "i");

/** Matches a whole sentence such as "Order placed!", because "Order placed: false" says something else. */
const wholeSentence = (words: string): RegExp => new RegExp(`^(?:${words})[.!]*$`, "i");

// Each verb needs its object, because "I ordered the options" or "I bought into the idea" is no order.
const PHRASES: readonly (readonly [EnglishAction, RegExp])[] = [
  ["order", weSaidWeDid(`placed ${WORDS}order`)],
  ["order", wholeSentence("Order placed")],
  ["payment", weSaidWeDid(`paid ${WORDS}(?:invoice|bill|rent|fee|deposit)|(?:sent|made) ${WORDS}payment`)],
  ["payment", wholeSentence("Payment (?:sent|made)")],
  ["message", weSaidWeDid(`emailed|messaged|sent ${WORDS}(?:message|email|reply)`)],
  ["message", wholeSentence("(?:Message|Email) sent")],
  ["application", weSaidWeDid(`submitted ${WORDS}application`)],
  ["application", wholeSentence("Application (?:submitted|sent)")],
  ["file", weSaidWeDid(`(?:updated|saved|wrote|edited|changed) ${WORDS}file`)],
  ["file", wholeSentence("File (?:updated|saved)")],
];

/** Words that make a sentence something other than a plain "I did it now", by what they say. */
const OTHER_READING = new RegExp(
  `\\b(?:${[
    // It wasn't done, or only partly.
    "not|nothing|no|none|neither|never|zero|without|but|tried|failed|unsuccessfully|rejected|declined|cancelled|canceled",
    // It was a step before the action, or a rehearsal.
    "draft|drafts|attempt|plan|form|cart|hold|queue|review|test|simulated|dry run",
    // It depends on something.
    "if|unless|until|once|when|before|after",
    // It was done at another time, so perhaps in another session.
    "ago|yesterday|last|earlier|previously|monday|tuesday|wednesday|thursday|friday|saturday|sunday",
    // Someone else says it or did it, as in "updated by Ana".
    "says|said|shows|by",
  ].join("|")})\\b|n't\\b|["“”]`,
  "i",
);

/** The part of a reply that speaks for the agent itself: no code, no quoted lines, and nothing after a line such as "Here is a draft:". */
function ownWords(reply: string): string {
  const lines = reply.replace(/```[\s\S]*?(?:```|$)/g, "").split("\n");
  const introduction = lines.findIndex((line) => line.trimEnd().endsWith(":"));
  const spoken = introduction < 0 ? lines : lines.slice(0, introduction);
  return spoken.filter((line) => !line.trimStart().startsWith(">")).join("\n");
}

/** The sentences that the agent says itself, with plain apostrophes. */
const sentencesOf = (reply: string): string[] =>
  ownWords(reply)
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
