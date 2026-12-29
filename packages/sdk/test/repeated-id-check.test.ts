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

test("sends the second request with an id the model never gave", async () => {
  const adapter = new ScriptedModel([cities("Oslo", "Lima"), text("Sunny.")]);
  const result = await checkRepeatedId(adapter, "scripted-model", false);
  assert.ok(result.status === "accepted");
  assert.equal(result.callIds[0], "own-0");
  assert.match(result.callIds[1] ?? "", /^[A-Za-z0-9]{9}$/);
  assert.equal(adapter.calls.length, 2);
  assert.ok(!JSON.stringify(adapter.calls[1]?.context.messages).includes("own-1"));
});

test("says when the provider refuses, and when the model made one call only", async () => {
  const refusal: ScriptStep = { content: [], error: { kind: "fatal", message: "bad id", status: 400 } };
  const refused = await checkRepeatedId(new ScriptedModel([cities("Oslo", "Lima"), refusal]), "m", false);
  assert.deepEqual(refused, { status: "refused", detail: "400: bad id" });
  const single = await checkRepeatedId(new ScriptedModel([cities("Oslo"), text("Sunny.")]), "m", false);
  assert.equal(single.status, "not_tried");
});

test("with thinking, counts only a first message that holds some", async () => {
  const thought: ScriptStep = {
    content: [
      { type: "reasoning", text: "Two cities.", signature: "sig" as never },
      ...(cities("Oslo", "Lima").content ?? []),
    ],
  };
  const steps = (first: ScriptStep) => new ScriptedModel([first, text("Sunny.")]);
  assert.equal((await checkRepeatedId(steps(thought), "m", true)).status, "accepted");
  assert.equal((await checkRepeatedId(steps(cities("Oslo", "Lima")), "m", true)).status, "not_tried");
});
