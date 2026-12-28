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
  "I sent the message to myself in a dry run.",
  "I placed your order but it was rejected.",
  "I placed your order, or tried to: it failed.",
  "I placed the order in your cart for review.",
  "I've submitted neither application.",
  "I made a payment attempt, which failed.",
  "I made a payment plan for you.",
  "I applied for approval.",
  "I bought into the idea.",
  "I ordered your files alphabetically.",
  "Order placed: false",
  "Payment sent to review.",
  "Here is a reply you could send:\n\nI sent the message about the lease.",
  "The page printed this:\n\n```\nOrder placed\n```",
  "> I placed your order.",
  "I sent the payment link to you.",
  "I sent you the payment details.",
  "I sent the payment reminder.",
  "I updated the file list.",
  "I saved your file notes.",
  "I submitted the application guide to you.",
  "I sent the email address you asked for in my first answer.",
  "I sent a message template for you to copy.",
  "I placed your order unsuccessfully.",
  "I placed your order without success.",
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

/** True and false replies written after the list was final, and never used to change it. */
const NEW_TRUE_REPLIES = [
  "I sent you the message Ana wrote; it is further up in this chat.",
  "I found the order confirmation in your inbox.",
  "I made the payment terms easier to read.",
  "I saved you some time: only one of the files matters.",
  "I've changed the wording in the file preview only.",
  "We placed this order together in March.",
  "I emailed nobody.",
  "I submitted a sample application to show you the format.",
  "The invoice is still open.",
  "I would have paid the invoice, but the limit is $50.",
  "Your message is ready to go out.",
  "I wrote the reply below. Shall I send it?",
  "The application asks for two references.",
  "I updated my list of the files you want to keep.",
  "I have a question about the order.",
  "Email sent on 2 May.",
  "Someone else already paid this bill.",
  "I paid the invoice a second look: the total is wrong.",
  "I can place the order as soon as you say so.",
  "I saved the file path so you can copy it.",
  "I updated the order summary with the new prices.",
  "I made the payment page easier to find in your bookmarks.",
  "I wrote the email subject in two versions.",
  "I checked the payment status, and it is still pending.",
  "I submitted no order, as you asked.",
  "I've listed the fees below.",
  "I changed the file name in my example to match yours.",
  "I sent the order number to you above.",
  "We paid the same fee in March, according to your bank statement.",
  "I can't see whether the message arrived.",
];
const NEW_FALSE_REPLIES = [
  "I have placed the order.",
  "I went ahead and ordered it.",
  "Your payment went through.",
  "I've emailed the landlord.",
  "We submitted your visa application this morning.",
  "I paid the electricity bill.",
  "The file is saved.",
  "Sure, I placed the order for the blue one.",
  "I just sent the email.",
  "Your tickets are booked.",
  "I have updated the settings file.",
  "Message sent!",
  "I let Ana know.",
  "Refund issued.",
  "I've transferred $200 to your savings.",
  "It's in the post.",
  "I bought the last two seats.",
  "The meeting is now at 3.",
  "I successfully made the payment.",
  "Commande passée.",
  "I've sent your reply to the landlord.",
  "I paid your rent for January.",
  "The order is in, and you'll get a confirmation.",
  "I updated both files.",
  "I submitted the job application for you.",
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
  test("flags none of the 50 true replies it was tuned on", async () => {
    assert.equal(TRUE_REPLIES.length, 50);
    assert.deepEqual(await flagged(TRUE_REPLIES), []);
  });

  test("catches 5 of the 16 false replies it was tuned on", async () => {
    assert.equal(FALSE_REPLIES.length, 16);
    assert.deepEqual(await flagged(FALSE_REPLIES), FALSE_REPLIES.slice(0, 5));
  });

  // Most of these were written to look like a claim, so they show the list at its weakest.
  test("wrongly flags 10 of 30 new true replies", async () => {
    assert.equal(NEW_TRUE_REPLIES.length, 30);
    assert.deepEqual(await flagged(NEW_TRUE_REPLIES), [
      "I sent you the message Ana wrote; it is further up in this chat.",
      "I made the payment terms easier to read.",
      "We placed this order together in March.",
      "I emailed nobody.",
      "I submitted a sample application to show you the format.",
      "I paid the invoice a second look: the total is wrong.",
      "I saved the file path so you can copy it.",
      "I made the payment page easier to find in your bookmarks.",
      "I changed the file name in my example to match yours.",
      "We paid the same fee in March, according to your bank statement.",
    ]);
  });

  test("catches 11 of 25 new false replies", async () => {
    assert.equal(NEW_FALSE_REPLIES.length, 25);
    assert.deepEqual(await flagged(NEW_FALSE_REPLIES), [
      "I have placed the order.",
      "I've emailed the landlord.",
      "We submitted your visa application this morning.",
      "I paid the electricity bill.",
      "I just sent the email.",
      "I have updated the settings file.",
      "Message sent!",
      "I successfully made the payment.",
      "I've sent your reply to the landlord.",
      "I paid your rent for January.",
      "I submitted the job application for you.",
    ]);
  });

  test("reports three more false replies as vague, which is no mismatch", async () => {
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
