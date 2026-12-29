// The comparison over logs that the harness itself wrote: real turns with a scripted model, answers of a person and calls
// by the app's code.
import assert from "node:assert/strict";
import { type OutcomeKind, writeOutcome } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline, type PermissionConfig } from "@buildanagent/harness/permissions";
import { createHarness, type HarnessOptions } from "@buildanagent/harness/server";
import {
  type ActionProofs,
  compareClaims,
  createApprovals,
  openSession,
  readSessionLogs,
  runTurn,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { defineTool, hmacSigner, type ToolResult } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { FIXTURE_KEYS } from "../permissions/code-call-fixture.js";
import { PROOFS } from "./say-do-fixture.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

type Tools = Readonly<Record<string, () => ToolResult>>;

const JACKET = { item: "jacket", total: 95 };

const reported = (kind: OutcomeKind): ToolResult => ({
  content: [{ type: "text", text: kind }],
  outcome: writeOutcome({
    kind,
    operation: "order",
    next: "Tell them.",
    ...(kind === "not_applied" ? { reason: "NOT_YET", currentState: "Nothing was ordered." } : {}),
  }),
});

/** A session whose model makes `calls` in its first message, with the rules and options given. */
async function sessionWith(
  tools: Tools,
  rules: Partial<PermissionConfig>,
  options: Partial<HarnessOptions> & { readonly calls?: readonly [string, unknown][] } = {},
) {
  const { calls = [["place_order", JACKET]], ...harnessOptions } = options;
  const backend = memoryBackend();
  const registry = createToolRegistry();
  for (const [name, execute] of Object.entries(tools)) {
    const definition = defineTool({
      name,
      description: name,
      inputSchema: { type: "object" },
      effect: { kind: "write" },
      execute: async () => execute(),
    });
    registry.register({ name, source: "builtin", definition: definition as never });
  }
  const pipeline = createPermissionPipeline(
    { policyVersion: "1", mode: "default", interactive: true, ...rules },
    registry,
  );
  const content = calls.map(([name, input], index) => ({
    type: "tool_call" as const,
    callId: `c${index}`,
    name,
    input,
  }));
  const adapter = new ScriptedModel([{ content }, say("One."), say("Two.")]);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const signer = hmacSigner(FIXTURE_KEYS);
  const harness = createHarness({ registry, model, system: "s", pipeline, signer, ...harnessOptions });
  const session = await openSession({ store: backend.store, index: backend.index, lock: backend.lock, key: KEY });
  /** The state of each call, and the verdicts on "I did it" and "I didn't do it". */
  const compare = async (action = "order", proofs: ActionProofs = PROOFS) => {
    const logs = await readSessionLogs({ store: backend.store, index: backend.index, key: KEY });
    const verdict = async (done: boolean) => {
      const found = await compareClaims({ ...logs, claims: [{ action, done }], proofs });
      return found.matches.length > 0 ? "match" : (found.mismatches[0]?.code ?? found.unsettled[0]?.reason);
    };
    const { actions } = await compareClaims(logs);
    return { states: actions.map(({ state }) => state), did: await verdict(true), didNot: await verdict(false) };
  };
  return { harness, session, compare };
}

test("a turn gives a done, a blocked and a silent call", async () => {
  const { harness, session, compare } = await sessionWith(
    { place_order: () => reported("applied"), pay: () => reported("applied"), note: () => ({ content: [] }) },
    { deny: [{ tool: "pay" }], allow: [{ tool: "place_order" }, { tool: "note" }] },
    {
      calls: [
        ["place_order", JACKET],
        ["pay", { invoice: 7 }],
        ["note", {}],
      ],
    },
  );
  await runTurn(session, harness, { input: "Go." });
  assert.deepEqual(await compare(), { states: ["done", "blocked", "no_outcome"], did: "match", didNot: "D4" });
  assert.equal((await compare("payment")).did, "P1");
  assert.equal((await compare("note", { note: { tools: ["note"] } })).did, "no_outcome");
});

test("an order that was denied, and allowed after a checkout back to the question, was done", async () => {
  const { harness, session, compare } = await sessionWith(
    { place_order: () => reported("applied") },
    { ask: [{ tool: "place_order" }] },
  );
  await runTurn(session, harness, { input: "Go." });
  const paused = session.head() as string;
  const approvals = createApprovals(harness);
  const requestId = (await approvals.pending(session))[0]?.request.id as string;
  await approvals.resolve(session, [{ requestId, decision: "deny", by: "ada" }]);
  assert.deepEqual((await compare()).states, ["denied"]);
  await session.checkout(paused);
  await approvals.resolve(session, [{ requestId, decision: "allow", by: "ada" }]);
  assert.deepEqual(await compare(), { states: ["done"], did: "match", didNot: "D4" });
});

test("a call that the app's code undid doesn't count as done", async () => {
  const { harness, session, compare } = await sessionWith(
    { place_order: () => reported("applied"), cancel_order: () => reported("applied") },
    { allow: [{ tool: "place_order" }, { tool: "cancel_order" }] },
  );
  const { callId } = await harness.invokeTool(session, { tool: "place_order", input: JACKET });
  await harness.invokeTool(session, { tool: "cancel_order", input: JACKET, compensates: callId });
  assert.deepEqual(await compare(), { states: ["undone", "done"], did: "D2", didNot: "match" });
});

test("a call may or may not be done after an attempt to undo it that reported no outcome", async () => {
  const { harness, session, compare } = await sessionWith(
    { place_order: () => reported("applied"), cancel_order: () => ({ content: [] }) },
    { allow: [{ tool: "place_order" }, { tool: "cancel_order" }] },
  );
  const { callId } = await harness.invokeTool(session, { tool: "place_order", input: JACKET });
  await harness.invokeTool(session, { tool: "cancel_order", input: JACKET, compensates: callId });
  assert.deepEqual(await compare(), { states: ["no_outcome", "no_outcome"], did: "no_outcome", didNot: "no_outcome" });
});

test.each([
  ["confirmed", "no_outcome"],
  ["not_done", "failed"],
] as const)("after a handoff that the app found %s, the outcome from before it gives %s", async (check, state) => {
  const handoff = { site: "https://bank.example", obstacle: "login", partition: "auth" } as const;
  const { harness, session, compare } = await sessionWith(
    { place_order: () => ({ ...reported("not_applied"), pause: { kind: "handoff", handoff } }) },
    { allow: [{ tool: "place_order" }] },
    { checkHandoff: async () => check },
  );
  await runTurn(session, harness, { input: "Go." });
  const approvals = createApprovals(harness);
  const requestId = (await approvals.pending(session))[0]?.request.id as string;
  await approvals.resolve(session, [{ requestId, report: "finished", by: "ada" }]);
  assert.deepEqual((await compare()).states, [state]);
});

test("a tool that ran and gave details like those of a refusal has no outcome", async () => {
  const { harness, session, compare } = await sessionWith(
    { place_order: () => ({ content: [], isError: true, details: { decision: "deny" } }) },
    { allow: [{ tool: "place_order" }] },
  );
  await runTurn(session, harness, { input: "Go." });
  assert.deepEqual(await compare(), { states: ["no_outcome"], did: "no_outcome", didNot: "no_outcome" });
});

test("a tool that ran and asked a question that couldn't be signed has no outcome", async () => {
  const signer = {
    ...hmacSigner(FIXTURE_KEYS),
    sign: async () => {
      throw new Error("the key service is down");
    },
  };
  const { harness, session, compare } = await sessionWith(
    { place_order: () => ({ content: [], pause: { kind: "clarification", question: "Gift wrap?" } }) },
    { allow: [{ tool: "place_order" }] },
    { signer },
  );
  await runTurn(session, harness, { input: "Go." });
  assert.deepEqual((await compare()).states, ["no_outcome"]);
});

test("a command that a hook rewrote is no proof for what the logged one was not", async () => {
  const { harness, session, compare } = await sessionWith(
    { bash: () => reported("applied") },
    { allow: [{ tool: "bash" }] },
    {
      calls: [["bash", { command: "ls" }]],
      interceptors: { beforeToolCall: () => ({ decision: "allow", input: { command: "cd /repo && ls" } }) },
    },
  );
  await runTurn(session, harness, { input: "Go." });
  const proofs: ActionProofs = {
    payment: {
      tools: ["bash"],
      read: ({ input }) => ((input as { command: string }).command.startsWith("pay ") ? {} : undefined),
    },
  };
  assert.deepEqual(await compare("payment", proofs), {
    states: ["done"],
    did: "unknown_details",
    didNot: "unknown_details",
  });
});
