import assert from "node:assert/strict";
import { test } from "vitest";
import { ActionAllowances } from "../src/action-allowances.js";

test("a yes for one step lets no second step start while the first one runs", () => {
  const sessionId = "session-1";
  const sites = ["https://shop.example"];
  const element = { role: "button", name: "Add to cart" };
  const step = { action: "click", targetRef: "e1" } as const;
  const wanted = { sessionId, sites, step, element };
  const allowances = new ActionAllowances();
  const asked = allowances.tryStart(wanted);
  assert.ok("question" in asked);
  asked.question.shown = element;
  allowances.allowStep({ sessionId, sites, only: { ...step, element }, read: element });
  const first = allowances.tryStart(wanted);
  assert.ok("end" in first);
  assert.ok("question" in allowances.tryStart(wanted));
  first.end(false);
  assert.ok("end" in allowances.tryStart(wanted));
});
