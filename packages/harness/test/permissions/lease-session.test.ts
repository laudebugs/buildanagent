// A lease in a real session: a call that a person approves on a resume adds nothing to the count it had, also in a fork,
// while a call that a fork makes by itself, a second call and a code call each take a count of their own.
import assert from "node:assert/strict";
import { signLease } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline, type LeaseStore, memoryLeaseStore } from "@buildanagent/harness/permissions";
import { createHarness } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn } from "@buildanagent/harness/session";
import { ScriptedModel, testSigner } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { KEY, memoryBackend, say } from "../session/session-helpers.js";
import { asTurn, registryOf } from "./helpers.js";

const NOW = () => new Date("2026-12-24T10:00:00.000Z");
const add = (callId = "c1") => ({ content: [{ type: "tool_call" as const, callId, name: "add_to_cart", input: {} }] });

/** A shop whose lease approves every `add_to_cart`, with the keys that the lease counted, in order. */
async function shop(steps: ConstructorParameters<typeof ScriptedModel>[0], asks: () => boolean = () => false) {
  const signer = testSigner();
  const memory = memoryLeaseStore();
  const keys: string[] = [];
  const store: LeaseStore = {
    ...memory,
    reserveOperation(operation) {
      keys.push(operation.callKey);
      return memory.reserveOperation(operation);
    },
  };
  const scope = {
    tools: ["add_to_cart"],
    allowedHosts: ["www.zara.com"],
    allowedMethods: "unlimited",
    maxUnitPriceUsd: "unlimited",
    maxDailyOps: 100,
  } as const;
  const fields = { scope, expiresAt: "2026-12-31T00:00:00.000Z", policyVersion: "p1" };
  const lease = await signLease(fields, signer, { now: NOW });
  const registry = registryOf(["add_to_cart"]);
  const pipeline = createPermissionPipeline(
    {
      mode: "default",
      interactive: true,
      policyVersion: "p1",
      webAccess: { add_to_cart: () => ({ urls: ["https://www.zara.com/cart"] }) },
      leasesEnabled: true,
      leases: { signed: [lease], signer, store, clock: NOW },
    },
    registry,
  );
  const model = createModel({ adapter: new ScriptedModel(steps), id: "scripted-model", retries: 0 }) as Model;
  // The harness's own hook asks after the lease has approved, which pauses a call that is already counted.
  const gate = pipeline.gate.bind(pipeline);
  const asking = Object.assign(Object.create(pipeline) as typeof pipeline, {
    decide: pipeline.decide.bind(pipeline),
    gate: (context: Parameters<typeof gate>[0]) => ({
      async beforeToolCall(event: Parameters<NonNullable<ReturnType<typeof gate>["beforeToolCall"]>>[0]) {
        const decision = await gate(context).beforeToolCall?.(event);
        return asks() ? { decision: "ask" as const, reason: "a second look", policyVersion: "p1" } : decision;
      },
    }),
  });
  const harness = createHarness({ registry, model, system: "You shop.", signer, pipeline: asking });
  const { store: sessions, index, lock } = memoryBackend();
  return { harness, keys, session: await openSession({ store: sessions, index, lock, key: KEY }) };
}

test("a call that is counted, paused and then approved keeps its one count, also when a fork is approved too", async () => {
  const { harness, keys, session } = await shop([add(), say("Added."), say("Added.")], () => true);
  const paused = await runTurn(session, harness, { input: "add it" });
  assert.equal(paused.stopReason, "awaiting_approval");
  const fork = await session.fork(session.head() as string);
  const answer = async (target: typeof session) => {
    const [request] = (await target.toContext()).pending ?? [];
    assert.ok(request !== undefined);
    return asTurn(
      await createApprovals(harness).resolve(target, [{ requestId: request.id, decision: "allow", by: "ada" }]),
    );
  };
  assert.equal((await answer(session)).stopReason, "done");
  assert.equal(keys.length, 1, "the lease counted the call before the pause, and not again");
  assert.equal((await answer(fork)).stopReason, "done");
  assert.equal(keys.length, 1, "a person approved the fork's call too");
});

test("the same call made in a session and in its fork is counted apart", async () => {
  const { harness, keys, session } = await shop([say("Hello."), add(), say("Added."), add(), say("Added.")]);
  await runTurn(session, harness, { input: "hello" });
  const fork = await session.fork(session.head() as string);
  for (const target of [session, fork]) await runTurn(target, harness, { input: "add it" });
  assert.equal(keys.length, 4, "each call is decided twice");
  assert.equal(new Set(keys).size, 2);
});

test("two calls with one id in one session are counted apart, and so are two code calls", async () => {
  const { harness, keys, session } = await shop([add(), say("Added."), add(), say("Added.")]);
  await runTurn(session, harness, { input: "add it" });
  await runTurn(session, harness, { input: "add it again" });
  for (const _ of [1, 2]) await harness.invokeTool(session, { tool: "add_to_cart", input: {} });
  assert.equal(keys.length, 6, "each call of the model is decided twice, and each code call once");
  assert.equal(new Set(keys).size, 4);
  // A call the pipeline could not place in the session would have a random UUID as its key.
  for (const key of keys) assert.doesNotMatch(key, /^[0-9a-f]{8}-[0-9a-f]{4}-/);
});
