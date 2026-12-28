// The receipt of a command that the sandbox stopped and a person was asked to run again outside it.
import assert from "node:assert/strict";
import { escalation } from "@buildanagent/harness/sandbox";
import type { Harness } from "@buildanagent/harness/server";
import { createApprovals, openSession, purgeSession } from "@buildanagent/harness/session";
import { test } from "vitest";
import { escalationIn } from "../../src/session/receipt-calls.js";
import { assertSeries, itemsOf, receiptStore } from "../session/receipt-helpers.js";
import { KEY, memoryBackend } from "../session/session-helpers.js";
import { BASE_POLICY, escalationHarness, ROOT } from "./escalation-fixture.js";

const COMMAND = ["net-probe", "example.com"];

/** Runs a command that the sandbox refuses, answers the question about it, and returns the receipts. */
async function answered(decision: "allow" | "deny") {
  const kept = receiptStore();
  const { harness: plain, client } = await escalationHarness();
  const harness: Harness = { ...plain, receipts: kept.settings };
  const machine = escalation({ approvalPolicy: "on-request", approvals: createApprovals(harness) });
  const session = await openSession({ ...memoryBackend(), key: KEY });
  const where = {
    client,
    manifest: { root: ROOT },
    env: { PATH: "/usr/bin" },
    signal: new AbortController().signal,
  };
  const call = { tool: "run", input: { command: COMMAND }, command: COMMAND, policy: BASE_POLICY };
  const asked = await machine.run(session, { ...where, ...call });
  assert.ok(asked.status === "awaiting_approval");
  assert.deepEqual(kept.all(), [], "nothing ran outside the sandbox yet");
  await machine.resolve(session, { requestId: asked.pending.id, decision, by: "ada" }, where);
  assert.deepEqual(kept.failures, []);
  const [receipt, ...others] = kept.all();
  assert.ok(receipt !== undefined && others.length === 0);
  await assertSeries([receipt]);
  assert.equal(receipt.turnId, asked.escalationId);
  return receipt;
}

test("a rerun gets a receipt with the command, the person who allowed it and its output", async () => {
  const receipt = await answered("allow");
  const [policy] = itemsOf(receipt, "policy");
  assert.deepEqual([policy?.tool, policy?.decision], ["sandbox.escalation", "allow"]);
  assert.deepEqual((policy?.input as { command?: string[] } | undefined)?.command, COMMAND);
  const answers = itemsOf(receipt, "approval")[0]?.answers as { by: string; decision: string }[];
  assert.deepEqual(
    answers.map(({ by, decision }) => [by, decision]),
    [["ada", "allow"]],
  );
  const [effect] = itemsOf(receipt, "effect");
  assert.equal(effect?.status, "not_reported");
  assert.match(JSON.stringify(effect?.result), /reached example\.com/);
});

test("a rerun that a person refused gets a receipt with no effect", async () => {
  const receipt = await answered("deny");
  assert.equal(itemsOf(receipt, "effect")[0]?.status, "none");
  assert.equal(itemsOf(receipt, "policy")[0]?.status, "none", "the policy never decided the rerun");
});

test("a purge names the first question about a rerun, which is how its receipt finds the call", async () => {
  const { harness: plain, client } = await escalationHarness();
  const harness: Harness = { ...plain, receipts: receiptStore().settings };
  const machine = escalation({ approvalPolicy: "on-request", approvals: createApprovals(harness) });
  const backend = memoryBackend();
  const session = await openSession({ ...backend, key: KEY });
  const signal = new AbortController().signal;
  const where = { client, manifest: { root: ROOT }, env: { PATH: "/usr/bin" }, signal };
  const call = { tool: "run", input: { command: COMMAND }, command: COMMAND, policy: BASE_POLICY };
  const asked = await machine.run(session, { ...where, ...call });
  assert.ok(asked.status === "awaiting_approval");
  await session.close();
  const marks = [{ runId: asked.escalationId, callId: asked.escalationId, tool: "sandbox.escalation" }];
  await purgeSession({ ...backend, key: KEY, marks });
  const path = await (await openSession({ ...backend, key: KEY })).path();
  const [mark] = path.flatMap((entry) => (entry.type === "call_purged" ? [entry.callEntryId] : []));
  assert.equal(mark, escalationIn(path, asked.escalationId)?.entryId);
  assert.notEqual(mark, undefined);
});
