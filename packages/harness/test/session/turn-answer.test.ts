// A turn's `answer`: the text of the model's finished last message, and `undefined` for every turn that ends on a
// tool call, a pause, an error, an abort or a stop.
import assert from "node:assert/strict";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { createHarness, type HarnessOptions } from "@buildanagent/harness/server";
import {
  createApprovals,
  memoryIndex,
  memoryLock,
  memoryStore,
  openSession,
  runTurn,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { defineTool, hmacSigner } from "@buildanagent/sdk";
import { type AssistantScript, ScriptedModel, type ScriptStep } from "@buildanagent/sdk/testing";
import { test } from "vitest";

const KEY = { userId: "ada", sessionId: "s1" };
const KEY_BYTES = Uint8Array.from({ length: 32 }, (_, index) => index + 1);

const lookup = defineTool<{ id: number }>({
  name: "lookup",
  description: "Looks up a customer.",
  inputSchema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
  execute: async ({ id }) => ({ content: [{ type: "text", text: `customer ${id}` }] }),
});
const submit = defineTool({
  name: "submit",
  description: "Submits the answer and ends the run.",
  inputSchema: { type: "object", properties: {} },
  execute: async () => ({ content: [{ type: "text", text: "submitted" }], terminate: true }),
});

const call = (name: string, input: object, text?: string): ScriptStep => ({
  content: [
    ...(text === undefined ? [] : [{ type: "text" as const, text }]),
    { type: "tool_call" as const, callId: `c-${name}`, name, input },
  ],
});
const say = (...texts: string[]): AssistantScript => ({
  content: texts.map((text) => ({ type: "text" as const, text })),
});

const scripted = (steps: ScriptStep[]) =>
  createModel({ adapter: new ScriptedModel(steps), id: "scripted-model", retries: 0 }) as Model;

function registryOf() {
  const registry = createToolRegistry();
  registry.register({ name: "lookup", source: "builtin", definition: lookup });
  registry.register({ name: "submit", source: "builtin", definition: submit });
  return registry;
}

async function turnOn(steps: ScriptStep[], options: Partial<HarnessOptions> = {}) {
  const harness = createHarness({ registry: registryOf(), model: scripted(steps), system: "You help.", ...options });
  const session = await openSession({ store: memoryStore(), index: memoryIndex(), lock: memoryLock(), key: KEY });
  return { harness, session };
}

test("a turn that ends in text answers with the last message's text blocks, joined", async () => {
  const { harness, session } = await turnOn([call("lookup", { id: 7 }, "Looking."), say("Customer 7 ", "is on Pro.")]);
  const result = await runTurn(session, harness, { input: "Who is 7?" });
  assert.equal(result.stopReason, "done");
  assert.equal(result.answer, "Customer 7 is on Pro.");
  await session.close();
});

test("a text answer cut off at the output limit is still the answer", async () => {
  const { harness, session } = await turnOn([
    { content: [{ type: "text", text: "Customer 7 is" }], stopReason: "length" },
  ]);
  const result = await runTurn(session, harness, { input: "Who is 7?" });
  assert.equal(result.stopReason, "done");
  assert.equal(result.answer, "Customer 7 is");
  await session.close();
});

test("a turn that a tool ends, or that runs out of steps after a tool call, has no answer", async () => {
  const ended = await turnOn([call("submit", {}, "Submitting.")]);
  const submitted = await runTurn(ended.session, ended.harness, { input: "Submit." });
  assert.equal(submitted.stopReason, "done");
  assert.equal(submitted.answer, undefined);
  await ended.session.close();

  const capped = await turnOn([call("lookup", { id: 7 }, "Looking.")]);
  const result = await runTurn(capped.session, capped.harness, { input: "Who is 7?", maxSteps: 1 });
  assert.equal(result.stopReason, "max_steps");
  assert.equal(result.answer, undefined);
  await capped.session.close();
});

test("a turn paused for approval has no answer, and the resumed turn answers", async () => {
  const signer = hmacSigner({ keys: { k1: KEY_BYTES }, current: "k1" });
  const approving = (steps: ScriptStep[]) => {
    const registry = registryOf();
    const config = { mode: "default", interactive: true, policyVersion: "p1", ask: [{ tool: "lookup" }] } as const;
    const pipeline = createPermissionPipeline(config, registry);
    return createHarness({ registry, model: scripted(steps), system: "You help.", pipeline, signer });
  };
  const session = await openSession({ store: memoryStore(), index: memoryIndex(), lock: memoryLock(), key: KEY });
  const paused = await runTurn(session, approving([call("lookup", { id: 7 }, "I need to look this up.")]), {
    input: "Who is 7?",
  });
  assert.equal(paused.stopReason, "awaiting_approval");
  assert.equal(paused.answer, undefined);

  const approvals = createApprovals(approving([say("Customer 7.")]));
  const [waiting] = await approvals.pending(session);
  const resumed = await approvals.resolve(session, [
    { requestId: waiting?.request.id as string, decision: "allow", by: "ada" },
  ]);
  assert.ok(!("status" in resumed), "a turn's resume returns a turn's result");
  assert.equal(resumed.stopReason, "done");
  assert.equal(resumed.answer, "Customer 7.");
  await session.close();
});

test("a model call that fails, or a turn aborted mid-answer, has no answer", async () => {
  const failing = await turnOn([
    { content: [{ type: "text", text: "Customer" }], error: { kind: "fatal", message: "the provider failed" } },
  ]);
  const failed = await runTurn(failing.session, failing.harness, { input: "Who is 7?" });
  assert.equal(failed.stopReason, "error");
  assert.equal(failed.answer, undefined);
  await failing.session.close();

  const stop = new AbortController();
  const slow = await turnOn([
    () => {
      stop.abort();
      return say("Customer 7 is on Pro.");
    },
  ]);
  const aborted = await runTurn(slow.session, slow.harness, { input: "Who is 7?", signal: stop.signal });
  assert.equal(aborted.stopReason, "aborted");
  assert.equal(aborted.answer, undefined);
  await slow.session.close();
});

test("a turn that a hook stops after a tool step has no answer", async () => {
  const { harness, session } = await turnOn([call("lookup", { id: 7 }, "Looking.")], {
    interceptors: { shouldStop: () => ({ stop: "hook", reason: "enough" }) },
  });
  const result = await runTurn(session, harness, { input: "Who is 7?" });
  assert.equal(result.stopReason, "stopped");
  assert.equal(result.answer, undefined);
  await session.close();
});
