// Runs the README's say-do example over a log with an order for less than the reply says.
import assert from "node:assert/strict";
import type { EntryInput } from "@buildanagent/harness/session";
import { test } from "vitest";
import { checkReply } from "../../examples/say-do.js";
import { logOf, placed } from "../session/say-do-fixture.js";
import { header, KEY, memoryBackend } from "../session/session-helpers.js";

test("the say-do example gives both amounts of a wrong claim and the list of what happened", async () => {
  const { store, index } = memoryBackend();
  const { entries } = logOf("s1", header() as never, placed("c1", "jacket", 59));
  await store.append(
    KEY,
    entries.map(({ seq: _seq, ...entry }) => entry as EntryInput),
  );
  const claim = { action: "order", target: "jacket", amount: 95, currency: "USD", done: true };
  assert.deepEqual(await checkReply("I placed your order for $95.", [claim], { store, index, key: KEY }), {
    corrections: [{ code: "D3", said: 95, logged: 59 }],
    happened: ["place_order: done"],
  });
});
