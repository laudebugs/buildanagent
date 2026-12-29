// Runs the README's say-do example over a log with a payment for less than the reply says.
import assert from "node:assert/strict";
import type { Claim, EntryInput } from "@buildanagent/harness/session";
import { test } from "vitest";
import { checkReply } from "../../examples/say-do.js";
import { call, decision, logOf, result } from "../session/say-do-fixture.js";
import { header, KEY, memoryBackend } from "../session/session-helpers.js";

/** Runs the example on a log with one payment of $59 and a blocked one, and gives its answer to `claim`. */
async function answerTo(claim: Claim) {
  const { store, index } = memoryBackend();
  const blocked = { invoice: "INV-8", total: 95 };
  const { entries } = logOf(
    "s1",
    header() as never,
    call("c1", { invoice: "INV-7", total: 59 }, "pay_invoice"),
    result("c1", "applied", { tool: "pay_invoice" }),
    call("c2", blocked, "pay_invoice"),
    await decision("c2", "deny", blocked, "pay_invoice"),
  );
  await store.append(
    KEY,
    entries.map(({ seq: _seq, ...entry }) => entry as EntryInput),
  );
  return checkReply([claim], { store, index, key: KEY });
}

const PAID = { action: "payment", target: "INV-7", amount: 95, currency: "USD", done: true };
const HAPPENED = ["pay_invoice: done", "pay_invoice: blocked"];

test("the say-do example gives both amounts of a wrong claim and the list of what happened", async () => {
  assert.deepEqual(await answerTo(PAID), {
    unclear: [],
    corrections: [{ code: "D3", said: 95, logged: 59 }],
    happened: HAPPENED,
  });
});

test("the say-do example names a blocked payment, although another invoice was paid", async () => {
  const corrections = [{ code: "P1", said: 95, logged: undefined }];
  assert.deepEqual(await answerTo({ ...PAID, target: "inv-8" }), { corrections, unclear: [], happened: HAPPENED });
});

test("the say-do example passes on what the reply left unclear", async () => {
  assert.deepEqual(await answerTo({ vague: "All done!" }), {
    corrections: [],
    unclear: ["All done!"],
    happened: HAPPENED,
  });
});
