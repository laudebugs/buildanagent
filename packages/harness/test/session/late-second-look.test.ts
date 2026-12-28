// A turn that is aborted while policy still looks at an approved call ends at once. What that look decides later must
// not reach the log, where it could move the head under the next turn.
import assert from "node:assert/strict";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline, type LeaseStore, memoryLeaseStore } from "@buildanagent/harness/permissions";
import { createHarness } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn, type SessionStore } from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { blockingApprovals } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { asTurn, base, tool } from "../permissions/helpers.js";
import { leaseOf, leasing, signer, webOf, ZARA } from "../permissions/web-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `store` with appends that take as long as those of a database. */
const slow = (store: SessionStore): SessionStore =>
  new Proxy(store, {
    get(target, name) {
      const value = Reflect.get(target, name) as unknown;
      if (typeof value !== "function") return value;
      if (name !== "append") return value.bind(target);
      return async (...args: unknown[]) => {
        await wait(15);
        return value.apply(target, args);
      };
    },
  });

/** A shop whose hook, once a person has answered, aborts the turn and answers only after `release()`. */
async function shopThatIsAborted(isBlocking: boolean) {
  const abort = new AbortController();
  const late = Promise.withResolvers<void>();
  let isAnswered = false;
  const registry = createToolRegistry();
  const definition = tool("add_to_cart", () => assert.fail("the call must not run"));
  registry.register({ name: "add_to_cart", source: "builtin", definition });
  const memory = memoryLeaseStore();
  let counted = 0;
  const store: LeaseStore = {
    ...memory,
    reserveOperation(operation) {
      counted += 1;
      return memory.reserveOperation(operation);
    },
    undoReservation(operation) {
      counted -= 1;
      return memory.undoReservation(operation);
    },
  };
  const hook = async () => {
    if (!isAnswered) return { decision: "ask", reason: "Is this right?" } as const;
    setTimeout(() => abort.abort(), 5);
    await late.promise;
    return undefined;
  };
  const lease = await leaseOf({ scope: { maxDailyOps: 1 } });
  const pipeline = createPermissionPipeline(
    { ...base, webAccess: { add_to_cart: webOf }, hooks: [hook], ...leasing([lease], { store }) },
    registry,
  );
  const input = { web: { urls: [ZARA], method: "POST" } };
  const buy = { content: [{ type: "tool_call" as const, callId: "c1", name: "add_to_cart", input }] };
  const model = createModel({ adapter: new ScriptedModel([buy, say("Hello.")]), id: "scripted-model", retries: 0 });
  // A classifier's allow, because the second look then takes a count that it must give back.
  const answer = (requestId: string) => {
    isAnswered = true;
    return { requestId, decision: "allow", by: "classifier:prices" } as const;
  };
  const harness = createHarness({
    registry,
    model: model as Model,
    system: "You shop.",
    signer,
    pipeline,
    ...(isBlocking ? { interceptors: blockingApprovals(({ id }) => answer(id)) } : {}),
  });
  const { store: sessions, index, lock } = memoryBackend();
  const session = await openSession({ store: slow(sessions), index, lock, key: KEY });
  const { signal } = abort;

  /** Runs the turn until the abort, and returns how it ended. */
  async function abortedTurn() {
    const turn = await runTurn(session, harness, { input: "go on", signal });
    if (isBlocking) return turn.stopReason;
    const approvals = createApprovals(harness);
    const [waiting] = await approvals.pending(session);
    assert.ok(waiting !== undefined);
    return asTurn(await approvals.resolve(session, [answer(waiting.request.id)], { signal })).stopReason;
  }
  return { session, harness, abortedTurn, release: late.resolve, counted: () => counted };
}

for (const isBlocking of [true, false]) {
  test(`a late decision writes nothing and gives its count back, blocking: ${isBlocking}`, async () => {
    const { session, harness, abortedTurn, release, counted } = await shopThatIsAborted(isBlocking);
    assert.equal(await abortedTurn(), "aborted");
    const before = (await session.path()).length;
    release();
    await wait(3);
    const next = await runTurn(session, harness, { input: "hello" });
    assert.equal(next.stopReason, "done");
    await wait(50);
    const added = (await session.path()).slice(before);
    assert.ok(!added.some((entry) => entry.type === "permission_decision"));
    assert.equal(counted(), 0);
    await session.close();
  });
}
