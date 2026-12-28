// The app's own second look, `createHarness({ recheck })`: it survives a turn that ends to wait for a person, and a
// turn whose gate has a `recheck` that would be lost stops before anyone is asked.
import assert from "node:assert/strict";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline, type PermissionConfig } from "@buildanagent/harness/permissions";
import { createHarness, type HarnessOptions } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn } from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { blockingApprovals, composeInterceptors, type Interceptors, isSdkError, type Recheck } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { asTurn, base, tool } from "../permissions/helpers.js";
import { signer } from "../permissions/web-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

const CLOSED = "The shop is closed.";
const buy = (...ids: string[]) => ({
  content: ids.map((callId) => ({ type: "tool_call" as const, callId, name: "buy", input: { item: callId } })),
});
const yes = blockingApprovals(({ id }) => ({ requestId: id, decision: "allow", by: "ada" }));

/** A `recheck` that keeps what it was asked about and gives `answer`. */
function spy(answer: Awaited<ReturnType<Recheck>> = "allow") {
  const asked: { callId: string; input: unknown }[] = [];
  const recheck: Recheck = async ({ callId }, input) => {
    asked.push({ callId, input });
    return answer;
  };
  return { asked, recheck };
}

interface ShopOptions extends Pick<HarnessOptions, "interceptors" | "recheck"> {
  readonly permissions?: Partial<PermissionConfig>;
}

async function shop({ permissions, ...options }: ShopOptions) {
  const bought: unknown[] = [];
  const registry = createToolRegistry();
  registry.register({ name: "buy", source: "builtin", definition: tool("buy", () => void bought.push("one")) });
  const pipeline = createPermissionPipeline({ ...base, ...(permissions ?? { allow: [{ tool: "buy" }] }) }, registry);
  const adapter = new ScriptedModel([buy("c1"), say("Fine."), say("Hello.")]);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const harness = createHarness({ registry, model, system: "You shop.", signer, pipeline, ...options });
  const { store, index, lock } = memoryBackend();
  const session = await openSession({ store, index, lock, key: KEY });
  const approvals = createApprovals(harness);
  return {
    harness,
    session,
    approvals,
    bought,
    turn: () => runTurn(session, harness, { input: "go on" }),
    /** Allows every waiting request, as a harness that was made after a restart would. */
    async allowAll(after = harness) {
      const again = createApprovals(after);
      const answers = (await again.pending(session)).map(({ request }) => ({
        requestId: request.id,
        decision: "allow" as const,
        by: "ada",
      }));
      return again.resolve(session, answers);
    },
    async textOf(callId: string) {
      const result = (await session.path()).findLast((e) => e.type === "tool_result" && e.callId === callId);
      return result?.type === "tool_result" ? JSON.stringify(result.content) : undefined;
    },
  };
}

const asks = (recheck?: Recheck): Interceptors => ({
  beforeToolCall: () => ({ decision: "ask", ...(recheck === undefined ? {} : { recheck }) }),
});

describe("when the turn continues later", () => {
  test("the harness's recheck stops a call that the app's rule forbids by then, with the approved input", async () => {
    const own = spy();
    const { asked, recheck } = spy({ deny: CLOSED });
    const { turn, allowAll, bought, textOf, session } = await shop({ interceptors: asks(own.recheck), recheck });
    assert.equal((await turn()).stopReason, "awaiting_approval");
    await allowAll();
    assert.deepEqual(bought, []);
    assert.deepEqual(asked, [{ callId: "c1", input: { item: "c1" } }]);
    assert.deepEqual(own.asked, [], "the gate's own function is gone by then");
    assert.match((await textOf("c1")) ?? "", /The shop is closed/);
    await session.close();
  });

  test("it is asked about a question of the pipeline too, and lets the call run", async () => {
    const { asked, recheck } = spy();
    const { turn, allowAll, bought, session } = await shop({ recheck, permissions: {} });
    await turn();
    assert.equal(asTurn(await allowAll()).stopReason, "done");
    assert.deepEqual([asked.length, bought.length], [1, 1]);
    await session.close();
  });

  test("it isn't asked about a call that the pipeline denies by then", async () => {
    const { asked, recheck } = spy();
    const deny: { tool: string }[] = [];
    const { turn, allowAll, bought, session } = await shop({ recheck, permissions: { deny } });
    await turn();
    deny.push({ tool: "buy" });
    await allowAll();
    assert.deepEqual([asked.length, bought.length], [0, 0]);
    await session.close();
  });

  test("a recheck that throws stops the call", async () => {
    const { turn, allowAll, bought, session } = await shop({
      interceptors: asks(),
      recheck: () => Promise.reject(new Error("the shop is down")),
    });
    await turn();
    await allowAll();
    assert.deepEqual(bought, []);
    await session.close();
  });
});

describe("a gate's recheck that would be lost", () => {
  const { recheck } = spy();
  const allows = { beforeToolCall: () => ({ decision: "allow" as const, recheck }) };
  const lost: Record<string, ShopOptions> = {
    "on an ask": { interceptors: asks(recheck) },
    "on an allow, when the pipeline asks": { interceptors: allows, permissions: {} },
    "on an allow, when another gate of the app asks": { interceptors: composeInterceptors(allows, asks()) },
    "on the ask of a confirm": {
      interceptors: { beforeToolCall: () => ({ decision: "allow", confirm: () => ({ decision: "ask", recheck }) }) },
    },
  };
  for (const [where, options] of Object.entries(lost)) {
    test(`stops the turn before a person is asked: ${where}`, async () => {
      const { turn, approvals, bought, session, harness } = await shop(options);
      await assert.rejects(turn(), (error) => {
        assert.ok(isSdkError(error) && error.code === "invalid_hook_result");
        assert.match(error.message, /createHarness\(\{ recheck \}\)/);
        assert.match(error.message, /"buy"/);
        return true;
      });
      assert.deepEqual(bought, []);
      assert.deepEqual(await approvals.pending(session), []);
      const path = await session.path();
      assert.ok(!path.some(({ type }) => type === "approval_requested"));

      const { interceptors: _wrong, ...rest } = harness;
      const next = await runTurn(session, createHarness({ ...rest, recheck }), { input: "hello" });
      assert.equal(next.stopReason, "done", "the session goes on");
      await session.close();
    });
  }

  test("doesn't matter when a gate denies the call or nobody is asked", async () => {
    const denied = await shop({ interceptors: asks(recheck), permissions: { deny: [{ tool: "buy" }] } });
    assert.equal((await denied.turn()).stopReason, "done");
    const allowed = await shop({ interceptors: allows });
    assert.equal((await allowed.turn()).stopReason, "done");
    assert.equal(allowed.bought.length, 1);
    await Promise.all([denied.session.close(), allowed.session.close()]);
  });

  test("the pipeline's own recheck never stops a turn, also beside a gate of the app", async () => {
    for (const interceptors of [{}, asks(), { beforeToolCall: () => ({ decision: "allow" as const }) }]) {
      const { turn, session } = await shop({ interceptors, permissions: {} });
      assert.equal((await turn()).stopReason, "awaiting_approval");
      await session.close();
    }
  });
});

describe("when the turn waits for the answer", () => {
  test("the gate's own recheck is enough", async () => {
    const own = spy({ deny: CLOSED });
    const { turn, bought, session } = await shop({ interceptors: composeInterceptors(asks(own.recheck), yes) });
    assert.equal((await turn()).stopReason, "done");
    assert.deepEqual([own.asked.length, bought.length], [1, 0]);
    await session.close();
  });

  for (const [name, own, harnessOwn, runs] of [
    ["both allow", spy(), spy(), 1],
    ["the gate's forbids", spy({ deny: CLOSED }), spy(), 0],
    ["the harness's forbids", spy(), spy({ deny: CLOSED }), 0],
  ] as const) {
    test(`both are asked, and either can stop the call: ${name}`, async () => {
      const interceptors = composeInterceptors(asks(own.recheck), yes);
      const { turn, bought, session } = await shop({ interceptors, recheck: harnessOwn.recheck });
      assert.equal((await turn()).stopReason, "done");
      assert.equal(bought.length, runs);
      assert.equal(own.asked.length, 1);
      assert.equal(harnessOwn.asked.length, name === "the gate's forbids" ? 0 : 1);
      await session.close();
    });
  }
});
