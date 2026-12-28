// A tool that asks a person to take over the browser: a session can't wait for that yet, so the call gets an error result
// and nothing pauses, in a model's turn and in a code call.
import assert from "node:assert/strict";
import { writeOutcome } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { createHarness } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn, type SessionEntry } from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { defineTool, hmacSigner, type Interceptors, type ToolResult } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { codeCallHarness, FIXTURE_KEYS } from "../permissions/code-call-fixture.js";
import { type Backend, KEY, memoryBackend, say } from "./session-helpers.js";

const ERROR = /asked a person to take over, but a session can't wait for that yet, so nobody was asked/;

/** A checkout that places the order and then stops at a login. */
const checkout = defineTool({
  name: "checkout",
  description: "Pays for the cart.",
  inputSchema: { type: "object", properties: {} },
  effect: { kind: "write" },
  async execute(): Promise<ToolResult> {
    return {
      content: [{ type: "text", text: "waiting for the person" }],
      outcome: writeOutcome({ kind: "applied", operation: "checkout", next: "Tell the user." }),
      pause: { kind: "handoff", handoff: { site: "https://bank.example", obstacle: "login", partition: "auth" } },
    };
  },
});
const CHECKOUT = { name: "checkout", source: "builtin", definition: checkout as never } as const;

const open = (backend: Backend) =>
  openSession({ store: backend.store, index: backend.index, lock: backend.lock, key: KEY });

async function entriesOf(backend: Backend): Promise<SessionEntry[]> {
  const found: SessionEntry[] = [];
  for await (const entry of backend.store.load(KEY)) found.push(entry);
  return found;
}

/** Asserts that the log's only result is the error, with the outcome the tool reported and none of its own text. */
function assertRefused(entries: readonly SessionEntry[]): void {
  const results = entries.filter((entry) => entry.type === "tool_result");
  assert.equal(results.length, 1);
  const [result] = results;
  assert.equal(result?.isError, true);
  assert.equal(result?.outcome, "applied");
  assert.match(JSON.stringify(result?.content), ERROR);
  assert.doesNotMatch(JSON.stringify(result?.content), /waiting for the person/);
}

test("a handoff in a turn gives the model an error, and the session doesn't pause", async () => {
  const backend = memoryBackend();
  const registry = createToolRegistry();
  registry.register(CHECKOUT);
  const adapter = new ScriptedModel([
    { content: [{ type: "tool_call", callId: "c1", name: "checkout", input: {} }] },
    say("I could not check out."),
  ]);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const session = await open(backend);
  const signer = hmacSigner(FIXTURE_KEYS);
  await runTurn(session, createHarness({ registry, model, system: "s", signer }), { input: "Buy it." });
  await session.close();
  const entries = await entriesOf(backend);
  assertRefused(entries);
  assert.ok(!entries.some((entry) => entry.type === "approval_requested"));
  const end = entries.find((entry) => entry.type === "turn_end");
  assert.equal(end?.stopReason, "done");
  assert.match(JSON.stringify(adapter.calls[1]?.context.messages), ERROR, "the model reads the error");
});

test("a handoff that an afterToolCall hook adds gives the model an error too", async () => {
  const backend = memoryBackend();
  const registry = createToolRegistry();
  const look = defineTool({
    name: "look",
    description: "Looks at the page.",
    inputSchema: { type: "object", properties: {} },
    execute: async (): Promise<ToolResult> => ({ content: [{ type: "text", text: "a login page" }] }),
  });
  registry.register({ name: "look", source: "builtin", definition: look as never });
  const adapter = new ScriptedModel([
    { content: [{ type: "tool_call", callId: "c1", name: "look", input: {} }] },
    say("I could not go on."),
  ]);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const handoff = { site: "https://bank.example", obstacle: "login", partition: "auth" } as const;
  const interceptors: Interceptors = {
    afterToolCall: () => ({ details: { seen: true }, pause: { kind: "handoff", handoff } }),
  };
  const session = await open(backend);
  const harness = createHarness({ registry, model, system: "s", signer: hmacSigner(FIXTURE_KEYS), interceptors });
  await runTurn(session, harness, { input: "Look." });
  await session.close();
  const entries = await entriesOf(backend);
  const result = entries.find((entry) => entry.type === "tool_result");
  assert.equal(result?.isError, true);
  assert.match(JSON.stringify(result?.content), ERROR);
  assert.deepEqual(result?.details, { seen: true }, "the rest of the hook's patch still counts");
  assert.equal(entries.find((entry) => entry.type === "turn_end")?.stopReason, "done");
});

test("a handoff in a code call gives the host an error result", async () => {
  const backend = memoryBackend();
  const { harness } = await codeCallHarness();
  harness.registry.register(CHECKOUT);
  const session = await open(backend);
  const asked = await harness.invokeTool(session, { tool: "checkout", input: {} });
  assert.ok(asked.status === "awaiting_approval");
  await createApprovals(harness).resolve(session, [{ requestId: asked.pending.id, decision: "allow", by: "ada" }]);
  await session.close();
  assertRefused(await entriesOf(backend));
});
