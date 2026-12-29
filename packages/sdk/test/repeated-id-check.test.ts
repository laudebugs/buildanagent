// The core of the live call id check, offline: it must give the second call a repeated id, and tell the outcomes apart.
import assert from "node:assert/strict";
import { type AssistantScript, ScriptedModel, type ScriptStep } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { checkRepeatedId } from "./live/repeated-id-check.js";
import { text } from "./run-helpers.js";

const cities = (...names: string[]): AssistantScript => ({
  content: names.map((city, index) => ({
    type: "tool_call",
    callId: `own-${index}`,
    name: "weather",
    input: { city },
  })),
});

const check = (adapter: ScriptedModel, thinks = false) =>
  checkRepeatedId({ adapter, modelId: "scripted-model", thinks });

test("sends the second request with an id the model never gave", async () => {
  const adapter = new ScriptedModel([cities("Oslo", "Lima"), text("Sunny.")]);
  const result = await check(adapter);
  assert.ok(result.status === "accepted");
  assert.equal(result.callIds[0], "own-0");
  assert.match(result.callIds[1] ?? "", /^[A-Za-z0-9]{9}$/);
  assert.equal(adapter.calls.length, 2);
  assert.ok(!JSON.stringify(adapter.calls[1]?.context.messages).includes("own-1"));
});

const REFUSAL: ScriptStep = { content: [], error: { kind: "fatal", message: "bad id", status: 400 } };
const twoCalls = cities("Oslo", "Lima");

test("says that the provider refuses the id when it takes its own", async () => {
  const adapter = new ScriptedModel([twoCalls, REFUSAL, twoCalls, text("Sunny.")]);
  assert.deepEqual(await check(adapter), { status: "refused", detail: "400: bad id" });
  // The control run left the provider's ids as they were.
  assert.ok(JSON.stringify(adapter.calls[3]?.context.messages).includes("own-1"));
});

test("doesn't blame the id when the provider fails a request with its own ids too", async () => {
  const failsAgain = await check(new ScriptedModel([twoCalls, REFUSAL, twoCalls, REFUSAL]));
  assert.deepEqual(failsAgain, {
    status: "unclear",
    detail: "400: bad id; with the provider's own ids: 400: bad id",
  });
  assert.equal((await check(new ScriptedModel([twoCalls, REFUSAL, text("Sunny.")]))).status, "unclear");
});

test.each([429, 500, 503, 529])("doesn't blame the id for a passing error with status %i", async (status) => {
  const busy: ScriptStep = { content: [], error: { kind: "retryable", message: "busy", status } };
  const adapter = new ScriptedModel([twoCalls, busy, twoCalls, text("Sunny.")]);
  assert.deepEqual(await check(adapter), { status: "unclear", detail: `${status}: busy; run it again` });
  // Such an error says nothing about the id, so a control run would only cost money.
  assert.equal(adapter.calls.length, 2);
});

test("says when the model made one call only", async () => {
  assert.equal((await check(new ScriptedModel([cities("Oslo"), text("Sunny.")]))).status, "not_tried");
});

test("with thinking, counts only a first message that holds some", async () => {
  const thought: ScriptStep = {
    content: [
      { type: "reasoning", text: "Two cities.", signature: "sig" as never },
      ...(cities("Oslo", "Lima").content ?? []),
    ],
  };
  const steps = (first: ScriptStep) => new ScriptedModel([first, text("Sunny.")]);
  assert.equal((await check(steps(thought), true)).status, "accepted");
  assert.equal((await check(steps(twoCalls), true)).status, "not_tried");
});
