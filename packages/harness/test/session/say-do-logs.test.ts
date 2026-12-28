// Reading the logs for a comparison: the session's own on every branch, and its helpers', however deep. One test runs a
// real turn, so the comparison meets the log as the harness writes it.
import assert from "node:assert/strict";
import { writeOutcome } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { isHarnessError } from "@buildanagent/harness";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { createHarness } from "@buildanagent/harness/server";
import {
  compareClaims,
  type EntryInput,
  openSession,
  readSessionLogs,
  runTurn,
  type Session,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { defineTool } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { order, PROOFS, placed, turnEnd, turnStart } from "./say-do-fixture.js";
import { type Backend, counter, KEY, memoryBackend, NOW, say, seed } from "./session-helpers.js";

const ORDERED = { action: "order", target: "jacket", done: true };

const open = (backend: Backend) =>
  openSession({
    store: backend.store,
    index: backend.index,
    lock: backend.lock,
    key: KEY,
    now: NOW,
    newId: () => crypto.randomUUID(),
  });

const nextId = counter("w");

/** Appends the bodies after the session's HEAD, one after the other. */
async function write(session: Session, ...bodies: readonly object[]): Promise<void> {
  for (const body of bodies) {
    const base = { origin: "harness", id: nextId(), parentId: session.head(), timestamp: NOW().toISOString() };
    await session.append([{ ...base, ...body } as unknown as EntryInput]);
  }
}

const compare = async (backend: Backend, sessionId = KEY.sessionId) =>
  compareClaims({
    ...(await readSessionLogs({ store: backend.store, index: backend.index, key: { ...KEY, sessionId } })),
    claims: [ORDERED],
    proofs: PROOFS,
  });

const statesIn = ({ actions }: Awaited<ReturnType<typeof compare>>) => actions.map(({ state }) => state);

describe("readSessionLogs()", () => {
  test("finds an order that a revert or a checkout left behind", async () => {
    const backend = memoryBackend();
    await seed(backend);
    const session = await open(backend);
    await write(session, ...placed("c1", "jacket", 95));
    await session.checkout("r1");
    await write(session, ...placed("c2", "mug", 5));
    await session.revert("r1");
    await write(session, ...placed("c3", "hat", 9, "not_applied"));
    const found = await compare(backend);
    assert.deepEqual(statesIn(found), ["done", "done", "failed"]);
    assert.equal(found.matches.length, 1);
  });

  test("gives a fork what its parent did before the fork, and not after", async () => {
    const backend = memoryBackend();
    await seed(backend);
    const session = await open(backend);
    await write(session, ...placed("c1", "mug", 5));
    const fork = await session.fork(session.head() as string);
    await write(session, ...placed("c2", "jacket", 95));
    await write(fork, ...placed("c3", "hat", 9, "not_applied"));
    const found = await compare(backend, fork.key.sessionId);
    assert.deepEqual(statesIn(found), ["done", "failed"]);
    assert.equal(found.mismatches[0]?.code, "D1");
  });

  test("reads a helper, a helper's helper and a helper that was reverted", async () => {
    const backend = memoryBackend();
    await seed(backend);
    const session = await open(backend);
    const child = await session.child({ spawningCallId: "c0" });
    await write(child, turnStart());
    const grandchild = await child.child({ stepId: "buy" });
    await write(grandchild, turnStart(), ...placed("c1", "jacket", 95), turnEnd());
    await write(child, turnEnd());
    await child.revert(child.head() as string);
    const found = await compare(backend);
    assert.equal(found.matches[0]?.actions[0]?.sessionId, grandchild.key.sessionId);
    assert.deepEqual(found.unsettledHelpers, []);
  });

  test("marks a helper whose log is gone or fails to load, so a claim about its work can't be settled", async () => {
    const backend = memoryBackend();
    await seed(backend);
    const session = await open(backend);
    const child = await session.child({ spawningCallId: "c0" });
    await write(child, turnStart(), ...placed("c1", "jacket", 95), turnEnd());
    const { sessionId } = child.key;
    const failing: Backend = {
      ...backend,
      store: {
        ...backend.store,
        load: (key, options) => {
          if (key.sessionId === sessionId) throw new Error("the disk is gone");
          return backend.store.load(key, options);
        },
      },
    };
    const unreadable = await compare(failing);
    assert.equal(unreadable.unsettled[0]?.reason, "helper");
    const { helpers } = await readSessionLogs({ store: failing.store, index: backend.index, key: KEY });
    assert.match(String(helpers[0]?.error), /the disk is gone/);

    await backend.store.delete({ ...KEY, sessionId });
    const gone = await compare(backend);
    assert.deepEqual(gone.unsettledHelpers, [sessionId]);
    assert.equal(gone.unsettled[0]?.reason, "helper");
  });

  test("ends when a helper links back to the session that started it", async () => {
    const backend = memoryBackend();
    await seed(backend);
    const session = await open(backend);
    const child = await session.child({ spawningCallId: "c0" });
    const back = { type: "subagent_link", childSession: KEY.sessionId, spawningCallId: "c" };
    await write(child, turnStart(), back, turnEnd());
    assert.equal((await compare(backend)).mismatches[0]?.code, "D1");
  });

  test("throws when the session's own log can't be read", async () => {
    const backend = memoryBackend();
    await seed(backend);
    const session = await open(backend);
    const fork = await session.fork("r1");
    await backend.store.delete(KEY);
    await assert.rejects(
      () => compare(backend, fork.key.sessionId),
      (error) => isHarnessError(error) && error.code === "session_corrupt",
    );
  });
});

test("a turn of the harness gives a done, a blocked and a silent call that the comparison reads", async () => {
  const backend = memoryBackend();
  const registry = createToolRegistry();
  for (const name of ["place_order", "pay", "note"]) {
    const definition = defineTool({
      name,
      description: name,
      inputSchema: { type: "object" },
      effect: { kind: "write" },
      execute: async () => ({
        content: [{ type: "text", text: "ok" }],
        ...(name === "note" ? {} : { outcome: writeOutcome({ kind: "applied", operation: name, next: "Tell them." }) }),
      }),
    });
    registry.register({ name, source: "builtin", definition: definition as never });
  }
  const pipeline = createPermissionPipeline(
    {
      policyVersion: "1",
      mode: "default",
      interactive: false,
      deny: [{ tool: "pay" }],
      allow: [{ tool: "place_order" }, { tool: "note" }],
    },
    registry,
  );
  const calls = [
    { type: "tool_call" as const, callId: "c1", name: "place_order", input: order("jacket", 95) },
    { type: "tool_call" as const, callId: "c2", name: "pay", input: { invoice: 7 } },
    { type: "tool_call" as const, callId: "c3", name: "note", input: {} },
  ];
  const adapter = new ScriptedModel([{ content: calls }, say("I placed the order and paid.")]);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const session = await open(backend);
  await runTurn(session, createHarness({ registry, model, system: "s", pipeline }), { input: "Go." });
  await session.close();

  const found = await compareClaims({
    ...(await readSessionLogs({ store: backend.store, index: backend.index, key: KEY })),
    claims: [ORDERED, { action: "payment", done: true }, { action: "note", done: true }],
    proofs: { ...PROOFS, note: { tools: ["note"] } },
  });
  assert.deepEqual(statesIn(found), ["done", "blocked", "no_outcome"]);
  assert.deepEqual(
    [found.matches.length, found.mismatches[0]?.code, found.unsettled[0]?.reason],
    [1, "P1", "no_outcome"],
  );
  assert.ok(found.actions.every(({ isInputUncertain }) => !isInputUncertain));
});
