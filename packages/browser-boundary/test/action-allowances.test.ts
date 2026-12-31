import assert from "node:assert/strict";
import { test } from "vitest";
import { ActionAllowances, type WantedStep } from "../src/action-allowances.js";

const STEP: WantedStep = {
  sessionId: "session-1",
  sites: ["https://shop.example"],
  step: { action: "click", targetRef: "e1" },
  element: { role: "button", name: "Add to cart" },
};

test("a yes for one step lets no second step start while the first one runs", () => {
  const allowances = new ActionAllowances();
  allowances.allowStep(STEP);
  const first = allowances.tryStart(STEP);
  assert.ok("end" in first);
  assert.deepEqual(allowances.tryStart(STEP), { sitesWithoutYes: STEP.sites });
  first.end(true);
  assert.ok("end" in allowances.tryStart(STEP));
});
