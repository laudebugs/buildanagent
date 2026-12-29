// Reading the logs for a comparison: the session's own on every branch, and its helpers', however deep.
import assert from "node:assert/strict";
import { isHarnessError } from "@buildanagent/harness";
import {
  compareClaims,
  type EntryInput,
  openSession,
  purgeSession,
  readSessionLogs,
  type Session,
} from "@buildanagent/harness/session";
import { blockingApprovals } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { calls, go, setUp } from "./receipt-harness.js";
import { PROOFS_WITH_TARGETS, placed, turnEnd, turnStart } from "./say-do-fixture.js";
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
    proofs: PROOFS_WITH_TARGETS,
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

  test("throws for a session that has no log, which must not read as one that did nothing", async () => {
    const backend = memoryBackend();
    await seed(backend);
    await assert.rejects(
      () => compare(backend, "typo"),
      (error) => isHarnessError(error) && error.code === "entry_not_found",
    );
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

test("a log with receipts, answers given on the spot and a purge's marks shows what became of each call", async () => {
  const steps = [calls(["c1", "export"], ["c2", "refund"], ["c3", "refund"]), say("Done.")];
  const { session, harness, backend } = await setUp(steps);
  const answers = (["allow", "deny"] as const).values();
  const interceptors = blockingApprovals(({ id }) => ({ requestId: id, decision: answers.next().value ?? "deny" }));
  await go(session, { ...harness, interceptors });
  const start = (await session.path()).find((entry) => entry.type === "turn_start");
  await session.close();
  const statesNow = async () => statesIn(await compare(backend));
  // `refund` reports no outcome, so nobody can tell what the allowed one did.
  assert.deepEqual(await statesNow(), ["done", "no_outcome", "denied"]);
  const runId = start?.type === "turn_start" ? start.runId : "";
  await purgeSession({ ...backend, key: KEY, marks: [{ runId, callId: "c1", tool: "export" }] });
  const entries = (await readSessionLogs({ ...backend, key: KEY })).session.entries;
  assert.equal(entries.filter(({ type }) => type === "call_purged").length, 1);
  assert.deepEqual(await statesNow(), ["done", "no_outcome", "denied"]);
  const [exported] = (await compare(backend)).actions;
  assert.equal(exported?.isInputUncertain, true);
});
