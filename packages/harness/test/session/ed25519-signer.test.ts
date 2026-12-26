// A copy of a harness, or one whose signer was replaced, never went through createHarness(). Every way into an approval
// refuses an Ed25519 signer there too, before it writes a log entry.
import assert from "node:assert/strict";
import { createModel, type Model } from "@buildanagent/gateway";
import { isHarnessError } from "@buildanagent/harness";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { escalation } from "@buildanagent/harness/sandbox";
import { createHarness } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn } from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { type ApprovalSigner, defineTool } from "@buildanagent/sdk";
import { ScriptedModel, testSigner } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { resumeTurn } from "../../src/session/runner.js";
import { KEY, memoryBackend } from "./session-helpers.js";

const ED25519: ApprovalSigner = { ...testSigner(), algorithm: "Ed25519" };
const refused = (error: unknown) =>
  isHarnessError(error) && error.code === "invalid_permission_config" && /Ed25519/.test(error.message);

/** An open session, and a harness whose `refund` tool asks a person. The model calls it once. */
async function setup() {
  const registry = createToolRegistry();
  const refund = defineTool({
    name: "refund",
    description: "Refunds an order.",
    inputSchema: { type: "object", properties: {} },
    execute: async () => ({ content: [{ type: "text", text: "refunded" }] }),
  });
  registry.register({ name: "refund", source: "builtin", definition: refund as never });
  const call = { type: "tool_call" as const, callId: "c1", name: "refund", input: {} };
  const model = createModel({
    adapter: new ScriptedModel([{ content: [call] }]),
    id: "scripted-model",
    retries: 0,
  }) as Model;
  const rules = { mode: "default", interactive: true, policyVersion: "p1", ask: [{ tool: "refund" }] } as const;
  const pipeline = createPermissionPipeline(rules, registry);
  const harness = createHarness({ registry, model, system: "s", pipeline, signer: testSigner() });
  const backend = memoryBackend();
  const session = await openSession({ store: backend.store, index: backend.index, lock: backend.lock, key: KEY });
  return { harness, session };
}

/** A yes to the one request that waits in the session. */
async function yesTo({ harness, session }: Awaited<ReturnType<typeof setup>>) {
  const [waiting] = await createApprovals(harness).pending(session);
  assert.ok(waiting !== undefined);
  return [{ requestId: waiting.request.id, decision: "allow" as const, by: "ada" }];
}

test("a copied harness with an Ed25519 signer is refused by each way in, and nothing is written", async () => {
  const { harness, session } = await setup();
  await runTurn(session, harness, { input: "Refund it." });
  const resolutions = await yesTo({ harness, session });
  const copy = { ...harness, signer: ED25519 };
  const before = session.head();
  assert.throws(() => createApprovals(copy), refused);
  await assert.rejects(runTurn(session, copy, { input: "Again." }), refused);
  await assert.rejects(copy.invokeTool(session, { tool: "refund", input: {} }), refused);
  await assert.rejects(resumeTurn(session, copy, { resolutions }), refused);
  assert.equal(session.head(), before);
  await session.close();
});

test("a signer replaced after createApprovals() is refused when an answer or an escalation arrives", async () => {
  const { harness, session } = await setup();
  await harness.invokeTool(session, { tool: "refund", input: {} });
  const resolutions = await yesTo({ harness, session });
  const live = { ...harness };
  const approvals = createApprovals(live);
  Object.assign(live, { signer: ED25519 });
  const before = session.head();
  await assert.rejects(approvals.resolve(session, resolutions), refused);
  assert.throws(() => escalation({ approvalPolicy: "on-request", approvals }), refused);
  assert.equal(session.head(), before);
  await session.close();
});
