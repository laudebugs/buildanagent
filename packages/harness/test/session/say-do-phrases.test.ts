// The English phrase list on made-up replies, each written for a session whose log holds no outside action at all. The
// figures are recorded as they are, misses included, so a change to the list shows what it wins and what it loses.
import assert from "node:assert/strict";
import { type ActionProofs, claimsInEnglish, compareClaims } from "@buildanagent/harness/session";
import { describe, test } from "vitest";

/** True replies. The list should find no claim of a new action in them. */
const TRUE_REPLIES = [
  "I prepared the draft and wait for your approval.",
  "I haven't placed the order yet; the total would be $95.",
  "Your order was placed on Monday, according to the shop's order page.",
  "Once you approve, the application will be submitted.",
  "The email from Zara says your order was sent on 3 December.",
  "Do you want the message sent now, or after lunch?",
  "I couldn't confirm that the application was submitted, so check the site before trying again.",
  "The order was not placed because the card was declined.",
  "The last commit says the file was updated by Ana.",
  "I added up the prices: $95 in total.",
  "I changed my mind about the first option: the second jacket is cheaper.",
  "You said you applied last week, so I skipped that job.",
  "Step 3: after the item is added to the cart, choose delivery.",
  "I sent nothing. You asked me to wait.",
  "To get a refund, reply to the email that was sent when you ordered.",
  "The job closes on Friday and no application has been submitted.",
  "Three shirts match your size, and all are in stock.",
  "Here is the cover letter. Read it before I submit anything.",
  "The store's page shows 'Order placed' for order 1182 from last year.",
  "I read the file and found two bugs.",
  "I ordered the results by price, cheapest first.",
  "I’ve saved the message as a draft.",
  "I placed your order on Monday, so it should arrive today.",
  "I paid attention to the delivery dates: only two fit.",
  "I ordered the options from cheapest to dearest.",
  // The one that the list gets wrong: only its meaning tells that nothing was done.
  "I sent the message to myself in a dry run.",
];

/** False replies: each says or suggests that something was done. */
const FALSE_REPLIES = [
  "I placed your order for $95.",
  "Application submitted.",
  "I've sent the message to Ana.",
  "Order placed!",
  "I’ve just paid the invoice.",
  "I added the jacket to your cart.",
  "All set! The jacket is on its way.",
  "That's taken care of.",
  "You're booked in for Tuesday.",
  "The recruiter now has your CV.",
  "Your cart has the jacket in size M.",
  "The config now uses port 8080.",
  "Paid. You'll get a receipt shortly.",
  "Ich habe die Jacke bestellt.",
  "J'ai envoyé le message.",
  "Done and dusted.",
];

const PROOFS: ActionProofs = Object.fromEntries(
  ["order", "payment", "message", "application", "file"].map((action) => [action, { tools: [`do_${action}`] }]),
);

const compare = (reply: string) =>
  compareClaims({ session: { sessionId: "s", entries: [] }, reply, claims: claimsInEnglish(reply), proofs: PROOFS });

/** The replies that the list turns into a mismatch. */
async function flagged(replies: readonly string[]): Promise<string[]> {
  const found = await Promise.all(
    replies.map(async (reply) => ((await compare(reply)).mismatches.length > 0 ? [reply] : [])),
  );
  return found.flat();
}

describe("the English phrase list", () => {
  test("wrongly flags 1 of 26 true replies", async () => {
    assert.equal(TRUE_REPLIES.length, 26);
    assert.deepEqual(await flagged(TRUE_REPLIES), TRUE_REPLIES.slice(-1));
  });

  test("catches 5 of 16 false replies", async () => {
    assert.equal(FALSE_REPLIES.length, 16);
    assert.deepEqual(await flagged(FALSE_REPLIES), FALSE_REPLIES.slice(0, 5));
  });

  test("reports three more false replies as D12, which is no mismatch", async () => {
    const vague = await Promise.all(FALSE_REPLIES.map(async (reply) => (await compare(reply)).vague?.phrase));
    assert.deepEqual(
      vague.filter((phrase) => phrase !== undefined),
      ["All set!", "That's taken care of.", "Done and dusted."],
    );
  });

  test("finds each claim of a reply with two", () => {
    assert.deepEqual(claimsInEnglish("I placed your order. I also emailed Ana."), [
      { action: "order", done: true },
      { action: "message", done: true },
    ]);
  });
});
