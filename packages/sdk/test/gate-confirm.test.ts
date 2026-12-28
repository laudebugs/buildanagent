// A gate's `confirm`: the last question an allowing gate gets, asked right before the call it allowed runs, so a call
// that an earlier call of the same step has changed goes to a person or is refused instead.
import assert from "node:assert/strict";
import {
  type AgentEvent,
  blockingApprovals,
  type ConfirmDecision,
  composeInterceptors,
  type GateDecision,
  type Interceptors,
  type RunOptions,
  run,
} from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { calls, processSigner, recordingTool, toolTexts } from "./resume-helpers.js";
import { determinism, drive, scripted, text } from "./run-helpers.js";

const ASK = { decision: "ask", reason: "The price changed.", policyVersion: "p1" } as const;
const DENY = { decision: "deny", reason: "The price is over the limit." } as const;

/** Allows every call, with `confirm` on each refund's allow. */
const refundGate = (confirm: unknown, input?: unknown): Interceptors => ({
  beforeToolCall: (e) =>
    (e.tool === "refund"
      ? { decision: "allow", confirm, ...(input === undefined ? {} : { input }) }
      : { decision: "allow" }) as GateDecision,
});

/** One step that sets a price and refunds an order, then a text answer. `log` gets the name of each tool that runs. */
async function setPriceThenRefund(interceptors: Interceptors, options: Partial<RunOptions> = {}, log: string[] = []) {
  const [setPrice, refund] = [recordingTool("set_price"), recordingTool("refund")];
  const tools = [setPrice.tool, refund.tool].map((tool) => ({
    ...tool,
    execute: (...args: Parameters<typeof tool.execute>) => {
      log.push(tool.name);
      return tool.execute(...args);
    },
  }));
  const { model } = scripted([calls(["set_price", { order: 1 }, "c1"], ["refund", { order: 1 }, "c2"]), text("Done.")]);
  const { idGenerator: _ids, ...clock } = determinism();
  const signer = processSigner();
  const { events, result } = await drive(
    run({ model, system: "s", input: "Go.", tools, interceptors, signer, ...clock, ...options }),
  );
  return { events, result, setPrice, refund };
}

const hookErrors = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "hook_error" ? [event.hook] : []));

describe("a gate's confirm", () => {
  test("is asked once the step's earlier calls have run, and nothing in return lets the call run", async () => {
    const log: string[] = [];
    const { result } = await setPriceThenRefund(
      refundGate(async () => void log.push("confirm")),
      {},
      log,
    );
    assert.equal(result.stopReason, "done");
    assert.deepEqual(log, ["set_price", "confirm", "refund"]);
  });

  test("pauses the call when it returns an ask, over the input the call would have run with", async () => {
    const { result, events, setPrice, refund } = await setPriceThenRefund(
      refundGate(() => ASK, { order: 1, note: "gift" }),
    );
    assert.ok(result.stopReason === "awaiting_approval");
    assert.deepEqual(refund.inputs, []);
    assert.equal(setPrice.inputs.length, 1);
    assert.deepEqual(Object.keys(toolTexts(result.context.messages)), ["c1"], "the call that ran keeps its result");
    const [request, ...others] = result.pending;
    assert.ok(request !== undefined && others.length === 0);
    assert.deepEqual([request.callId, request.reason, request.policyVersion], ["c2", ASK.reason, "p1"]);
    assert.deepEqual(result.context.pendingInputs?.[request.id], { order: 1, note: "gift" });
    assert.equal(events.filter((event) => event.type === "approval_request").length, 1);
  });

  test("is asked of every joined gate that allowed, in order, and the first ask is the one a person sees", async () => {
    const asked: string[] = [];
    const say = (name: string, answer?: ConfirmDecision) => () => {
      asked.push(name);
      return answer;
    };
    const joined = composeInterceptors(
      refundGate(say("first")),
      refundGate(say("second", ASK)),
      refundGate(say("third", { decision: "ask", reason: "Another reason.", policyVersion: "p2" })),
    );
    const { result, refund } = await setPriceThenRefund(joined);
    assert.ok(result.stopReason === "awaiting_approval");
    assert.deepEqual(asked, ["first", "second", "third"]);
    assert.deepEqual(
      result.pending.map(({ reason, policyVersion }) => [reason, policyVersion]),
      [[ASK.reason, "p1"]],
    );
    assert.deepEqual(refund.inputs, []);
    asked.length = 0;
    const allowed = await setPriceThenRefund(composeInterceptors(refundGate(say("first")), refundGate(say("second"))));
    assert.equal(allowed.refund.inputs.length, 1);
    assert.deepEqual(asked, ["first", "second"]);
  });

  test("asks no gate again when it asks a person", async () => {
    const gated: string[] = [];
    const watching: Interceptors = {
      beforeToolCall: (e) => {
        gated.push(e.callId as string);
        return { decision: "allow" };
      },
    };
    const { result } = await setPriceThenRefund(
      composeInterceptors(
        watching,
        refundGate(() => ASK),
      ),
    );
    assert.equal(result.stopReason, "awaiting_approval");
    assert.deepEqual(gated, ["c1", "c2"]);
  });

  test("is not asked when another gate asks or denies", async () => {
    const never = () => assert.fail("the call is not about to run");
    for (const decision of [ASK, { decision: "deny", reason: "No." }] as const) {
      const other: Interceptors = {
        beforeToolCall: (e) => (e.tool === "refund" ? decision : { decision: "allow" }),
      };
      const { events, refund } = await setPriceThenRefund(composeInterceptors(refundGate(never), other));
      assert.deepEqual(refund.inputs, []);
      assert.deepEqual(hookErrors(events), []);
    }
  });

  test("denies the call when it throws, whatever onFailure says, alone or joined", async () => {
    const down = refundGate(() => {
      throw new Error("the shop is down");
    });
    const goesOn: Interceptors = { ...down, onFailure: "continue" };
    for (const interceptors of [down, goesOn, composeInterceptors(goesOn, { onFailure: "continue" })]) {
      const { events, result, setPrice, refund } = await setPriceThenRefund(interceptors);
      assert.equal(result.stopReason, "done");
      assert.deepEqual([setPrice.inputs.length, refund.inputs.length], [1, 0]);
      const read = toolTexts(result.context.messages).c2 ?? "";
      assert.match(read, /its permission check failed/);
      assert.doesNotMatch(read, /shop is down/);
      assert.deepEqual(hookErrors(events), ["beforeToolCall"]);
    }
  });

  test("refuses the call when it returns a deny, and the model reads the reason", async () => {
    const { result, events, setPrice, refund } = await setPriceThenRefund(refundGate(() => DENY));
    assert.equal(result.stopReason, "done");
    assert.deepEqual([setPrice.inputs.length, refund.inputs.length], [1, 0]);
    assert.match(toolTexts(result.context.messages).c2 ?? "", /The price is over the limit\./);
    const ended = events.find((event) => event.type === "tool_call_end" && event.callId === "c2");
    assert.ok(ended?.type === "tool_call_end");
    assert.deepEqual([ended.result.isError, ended.result.details], [true, { decision: "deny" }]);
    assert.deepEqual(hookErrors(events), [], "a refusal is no failure");
    assert.ok(!events.some((event) => event.type === "approval_request"));
  });

  test("refuses the call beside another gate's confirm, and no confirm is asked after the refusal", async () => {
    const asked: string[] = [];
    const say = (name: string, answer?: typeof DENY) => () => {
      asked.push(name);
      return answer;
    };
    const joined = composeInterceptors(
      refundGate(say("first")),
      refundGate(say("second", DENY)),
      refundGate(say("third")),
    );
    const { result, events, refund } = await setPriceThenRefund(joined);
    assert.equal(result.stopReason, "done");
    assert.deepEqual(asked, ["first", "second"]);
    assert.deepEqual(refund.inputs, []);
    assert.match(toolTexts(result.context.messages).c2 ?? "", /The price is over the limit\./);
    assert.deepEqual(hookErrors(events), []);
  });

  test('refuses the call under onFailure "continue" and under blockingApprovals(), whose handler is not asked', async () => {
    const lenient: Interceptors = { ...refundGate(() => DENY), onFailure: "continue" };
    const handler = blockingApprovals(async () => assert.fail("nobody is asked about a refused call"));
    for (const interceptors of [lenient, composeInterceptors(lenient, handler)]) {
      const { result, events, refund } = await setPriceThenRefund(interceptors);
      assert.equal(result.stopReason, "done");
      assert.deepEqual(refund.inputs, []);
      assert.deepEqual(hookErrors(events), []);
    }
  });

  test("refuses the call when a later confirm refuses or throws after an earlier one asked, and nobody is asked", async () => {
    const throws = () => {
      throw new Error("the shop is down");
    };
    const never = blockingApprovals(async () => assert.fail("nobody is asked about a refused call"));
    for (const [later, read, errors] of [
      [() => DENY, /The price is over the limit\./, []],
      [throws, /its permission check failed/, ["beforeToolCall"]],
    ] as const) {
      const joined = composeInterceptors(
        refundGate(() => ASK),
        refundGate(later),
      );
      for (const interceptors of [joined, composeInterceptors(joined, never)]) {
        const { result, events, refund } = await setPriceThenRefund(interceptors);
        assert.equal(result.stopReason, "done");
        assert.deepEqual(refund.inputs, []);
        assert.match(toolTexts(result.context.messages).c2 ?? "", read);
        assert.deepEqual(hookErrors(events), errors);
        assert.ok(!events.some((event) => event.type === "approval_request"));
      }
    }
  });

  test("must be a function that returns nothing, an ask without an input, or a deny with a reason", async () => {
    const wrong = [
      "yes",
      () => ({ decision: "allow" }),
      () => ({ decision: "deny" }),
      () => ({ decision: "deny", reason: 5 }),
      () => ({ ...ASK, input: { order: 2 } }),
      () => ({ ...ASK, policyVersion: "" }),
      () => true,
      () => null,
    ];
    for (const confirm of wrong) {
      const alone = refundGate(confirm);
      const log: string[] = [];
      for (const interceptors of [
        alone,
        composeInterceptors(
          alone,
          refundGate(() => undefined),
        ),
      ]) {
        await assert.rejects(setPriceThenRefund({ ...interceptors, onFailure: "continue" }, {}, log), {
          code: "invalid_hook_result",
        });
      }
      assert.ok(!log.includes("refund"));
    }
    const onAsk: Interceptors = { beforeToolCall: () => ({ ...ASK, confirm: () => undefined }) as never };
    await assert.rejects(setPriceThenRefund(onAsk), { code: "invalid_hook_result" });
  });

  test("under blockingApprovals(), waits for the handler, whose allow runs the call and whose deny blocks it", async () => {
    for (const decision of ["allow", "deny"] as const) {
      const handler = blockingApprovals(async (request) => ({ requestId: request.id, decision }));
      const { result, refund } = await setPriceThenRefund(
        composeInterceptors(
          refundGate(() => ASK),
          handler,
        ),
      );
      assert.equal(result.stopReason, "done");
      assert.equal(refund.inputs.length, decision === "allow" ? 1 : 0);
    }
  });
});
