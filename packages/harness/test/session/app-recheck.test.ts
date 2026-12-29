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
import { itemsOf, receiptStore } from "./receipt-helpers.js";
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

interface ShopOptions extends Pick<HarnessOptions, "interceptors" | "recheck" | "approvalCard" | "receipts"> {
  /** The model's answers. Without them, it buys once and then says two things. */
  readonly steps?: ConstructorParameters<typeof ScriptedModel>[0];
  readonly permissions?: Partial<PermissionConfig>;
  /** Makes the tool ask the person a question each time it runs. */
  readonly asksQuestion?: boolean;
}

const QUESTION = {
  content: [{ type: "text" as const, text: "Which size?" }],
  pause: { kind: "clarification" as const, question: "Which size?" },
};

async function shop({ permissions, steps, asksQuestion = false, ...options }: ShopOptions) {
  const bought: unknown[] = [];
  const registry = createToolRegistry();
  const plain = tool("buy", () => void bought.push("one"));
  const definition: typeof plain = {
    ...plain,
    effect: { kind: "write" },
    async execute(input, ctx) {
      const result = await plain.execute(input, ctx);
      return asksQuestion ? QUESTION : result;
    },
  };
  registry.register({ name: "buy", source: "builtin", definition });
  const pipeline = createPermissionPipeline({ ...base, ...(permissions ?? { allow: [{ tool: "buy" }] }) }, registry);
  const adapter = new ScriptedModel(steps ?? [buy("c1"), say("Fine."), say("Hello.")]);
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
    /** Each result in the log: its call, what became of the call and what the model reads. */
    async results() {
      const path = await session.path();
      return path.flatMap((entry) =>
        entry.type === "tool_result" ? [[entry.callId, entry.outcome, JSON.stringify(entry.content)]] : [],
      );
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
      const { turn, approvals, bought, session, harness, results } = await shop(options);
      await assert.rejects(turn(), (error) => {
        assert.ok(isSdkError(error) && error.code === "invalid_hook_result");
        assert.match(error.message, /createHarness\(\{ recheck \}\)/);
        assert.match(error.message, /"buy"/);
        assert.match(error.message, /This turn did not start the call/);
        return true;
      });
      assert.deepEqual(bought, []);
      assert.deepEqual(await approvals.pending(session), []);
      const path = await session.path();
      assert.ok(!path.some(({ type }) => type === "approval_requested"));

      const [result, ...others] = await results();
      assert.deepEqual([result?.slice(0, 2), others], [["c1", "not_applied"], []]);
      assert.match(result?.[2] ?? "", /The call did not run\./);

      const { interceptors: _wrong, ...rest } = harness;
      const next = await runTurn(session, createHarness({ ...rest, recheck }), { input: "hello" });
      assert.equal(next.stopReason, "done", "the session goes on");
      await session.close();
    });
  }

  test("each call of the step gets a result, and one that ran keeps its own", async () => {
    const asksLate = ({ callId }: { readonly callId?: string }) =>
      callId === "c2"
        ? { decision: "allow" as const, confirm: () => ({ decision: "ask" as const, recheck }) }
        : { decision: "allow" as const };
    const { turn, bought, results, session } = await shop({
      steps: [buy("c1", "c2", "c3")],
      interceptors: { beforeToolCall: asksLate },
    });
    await assert.rejects(turn(), /createHarness/);
    assert.equal(bought.length, 1);
    const found = new Map((await results()).map(([callId, outcome, text]) => [callId, { outcome, text }]));
    assert.match(found.get("c1")?.text ?? "", /buy ran/);
    assert.equal(found.get("c2")?.outcome, "not_applied");
    assert.match(found.get("c3")?.text ?? "", /did not run|not run|wasn't run/);
    await session.close();
  });

  test("a call that no gate was asked about yet gets one too", async () => {
    const { turn, results, session } = await shop({ steps: [buy("c1", "c2")], interceptors: asks(recheck) });
    await assert.rejects(turn(), /createHarness/);
    assert.deepEqual(
      (await results()).map(([callId, outcome]) => [callId, outcome]),
      [
        ["c1", "not_applied"],
        ["c2", "not_applied"],
      ],
    );
    await session.close();
  });

  test("a call that the same turn had asked about gets one too, and the next turn goes on", async () => {
    const confirmAsks = { decision: "allow" as const, confirm: () => ({ decision: "ask" as const, recheck }) };
    const { turn, harness, results, approvals, session } = await shop({
      steps: [buy("c1", "c2"), say("Hello.")],
      interceptors: { beforeToolCall: ({ callId }) => (callId === "c1" ? { decision: "ask" } : confirmAsks) },
    });
    await assert.rejects(turn(), /createHarness/);
    const settled = await results();
    assert.deepEqual(new Map(settled.map(([callId, outcome]) => [callId, outcome])).size, 2);
    assert.ok(settled.every(([, outcome]) => outcome === "not_applied"));
    assert.deepEqual(await approvals.pending(session), []);
    const next = await runTurn(session, createHarness({ ...harness, recheck }), { input: "hello" });
    assert.equal(next.stopReason, "done");
    assert.equal((await results()).length, 2);
    await session.close();
  });

  test("questions whose tools ran keep waiting when asking them again stops the turn, however often", async () => {
    const opened = await shop({ steps: [buy("c1", "c2")], asksQuestion: true });
    const { turn, harness, bought, results, approvals, session } = opened;
    assert.equal((await turn()).stopReason, "clarification_requested");
    assert.equal(bought.length, 2);
    // No request passes this signer's check, so each resume asks again.
    const signer = { ...harness.signer, verify: async () => false } as NonNullable<typeof harness.signer>;
    const waiting = async () => (await approvals.pending(session)).map(({ request }) => [request.callId, request.kind]);
    const resume = async (interceptors: Interceptors) => {
      const again = createApprovals(createHarness({ ...harness, signer, interceptors }));
      const answers = (await again.pending(session)).map(({ request }) =>
        request.kind === "approval"
          ? { requestId: request.id, decision: "allow" as const, by: "ada" }
          : { requestId: request.id, answer: "M" },
      );
      return again.resolve(session, answers);
    };
    const stopsAtSecond: Interceptors = {
      beforeToolCall: ({ callId }) => ({ decision: "allow", ...(callId === "c2" ? { recheck } : {}) }),
    };
    const kinds = ["clarification", "approval"];
    for (const kind of kinds) {
      await assert.rejects(resume(stopsAtSecond), /createHarness/);
      assert.deepEqual(await results(), [], "nothing says that a call that ran did not run");
      assert.deepEqual(await waiting(), [
        ["c1", kind],
        ["c2", kind],
      ]);
      assert.equal(asTurn(await resume({})).stopReason, "awaiting_approval");
    }
    assert.equal(bought.length, 2);
    await session.close();
  });

  test("a call id that the model uses again doesn't count for the later call", async () => {
    let calls = 0;
    const interceptors: Interceptors = {
      beforeToolCall: () => {
        calls += 1;
        return calls === 1 ? { decision: "allow", recheck } : { decision: "ask" };
      },
    };
    const { turn, session } = await shop({ steps: [buy("c1"), buy("c1")], interceptors });
    assert.equal((await turn()).stopReason, "awaiting_approval");
    await session.close();
  });

  test("also stops a resumed turn that asks again about a call its gate now allows", async () => {
    let amount = "49.90";
    const approvalCard = () => ({ action: "buy", merchantOrTarget: "Shop", amount, currency: "EUR" });
    const { turn, harness, allowAll, bought, results, approvals, session } = await shop({
      permissions: {},
      approvalCard,
    });
    assert.equal((await turn()).stopReason, "awaiting_approval");
    amount = "59.90";
    const changed = createHarness({ ...harness, interceptors: allows });
    await assert.rejects(allowAll(changed), /createHarness\(\{ recheck \}\)/);
    assert.equal(bought.length, 0);
    assert.equal((await results())[0]?.[1], "not_applied");
    assert.deepEqual(await approvals.pending(session), []);
    await session.close();
  });

  test("a call that a person hasn't answered keeps waiting when such a resume stops", async () => {
    let amount = "49.90";
    const approvalCard = () => ({ action: "buy", merchantOrTarget: "Shop", amount, currency: "EUR" });
    const steps = [buy("c1", "c2")];
    const { turn, harness, results, approvals, session } = await shop({ steps, permissions: {}, approvalCard });
    await turn();
    amount = "59.90";
    const [first] = await approvals.pending(session);
    assert.ok(first !== undefined);
    const answer = { requestId: first.request.id, decision: "allow", by: "ada" } as const;
    const changed = createApprovals(createHarness({ ...harness, interceptors: allows }));
    await assert.rejects(changed.resolve(session, [answer]), /createHarness/);
    assert.deepEqual(
      (await results()).map(([callId, outcome]) => [callId, outcome]),
      [["c1", "not_applied"]],
    );
    assert.deepEqual(
      (await approvals.pending(session)).map(({ request }) => request.callId),
      ["c2"],
    );
    await session.close();
  });

  test("a confirm of the app stops no turn, alone or joined", async () => {
    const confirms: Interceptors = { beforeToolCall: () => ({ decision: "allow", confirm: () => undefined }) };
    const other: Interceptors = { beforeToolCall: () => ({ decision: "allow" }) };
    for (const interceptors of [
      confirms,
      composeInterceptors(confirms, asks()),
      composeInterceptors(composeInterceptors(confirms, other), asks()),
    ]) {
      const { turn, session } = await shop({ interceptors, permissions: {} });
      assert.equal((await turn()).stopReason, "awaiting_approval");
      await session.close();
    }
    const both = await shop({ interceptors: composeInterceptors(confirms, asks(recheck)) });
    await assert.rejects(both.turn(), /createHarness/, "a recheck beside it is still lost");
    await both.session.close();
  });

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

describe("the receipt of a turn whose call the app looks at again", () => {
  test("shows a call that a person allowed and the app then refused, with no effect", async () => {
    const kept = receiptStore();
    const { recheck } = spy({ deny: CLOSED });
    const interceptors = composeInterceptors({ beforeToolCall: () => ({ decision: "ask" }) }, yes);
    const { turn, bought } = await shop({ interceptors, recheck, receipts: kept.settings });
    await turn();
    assert.deepEqual(bought, []);
    const [receipt, ...others] = kept.all();
    assert.equal(others.length, 0);
    assert.equal(itemsOf(receipt, "policy")[0]?.tool, "buy");
    assert.equal(itemsOf(receipt, "effect")[0]?.status, "none");
  });

  test("isn't written for a call that never ran because a recheck would be lost", async () => {
    const kept = receiptStore();
    const interceptors: Interceptors = {
      beforeToolCall: () => ({ decision: "ask", recheck: spy().recheck }),
    };
    const { turn, session } = await shop({ interceptors, receipts: kept.settings });
    await assert.rejects(turn(), /createHarness/);
    assert.ok(
      (await session.path()).some((entry) => entry.type === "tool_result"),
      "the call got a result",
    );
    assert.deepEqual(kept.all(), []);
  });
});
