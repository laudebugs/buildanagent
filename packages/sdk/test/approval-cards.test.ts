// Approval cards in the loop: the run binds the card its `approvalCard` function builds into each signed request, and
// builds the card again before an approved call runs, so a call the person did not see is refused.
import assert from "node:assert/strict";
import {
  type ApprovalCardFields,
  buildCanonicalApprovalCard,
  type CanonicalApprovalCard,
  SafetyError,
} from "@buildanagent/agent-safety";
import {
  type AgentEvent,
  type ApprovalCardBuilder,
  type ApprovalCardCall,
  type AwaitingApprovalResult,
  blockingApprovals,
  type Context,
  type ContinueOptions,
  clarificationTool,
  composeInterceptors,
  continueRun,
  createPendingRequest,
  defineTool,
  type Interceptors,
  type RunResult,
  run,
  type ToolFailure,
} from "@buildanagent/sdk";
import { describe, test } from "vitest";
import {
  calls,
  contextFromLog,
  processSigner,
  recordingTool,
  roundTrip,
  spyGate,
  toolTexts,
} from "./resume-helpers.js";
import { determinism, drive, scripted, text } from "./run-helpers.js";

/** A builder for refunds whose price the test can change between the pause and the answer. */
function refundCards(amount = "49.99") {
  const shop = { amount };
  const seen: ApprovalCardCall[] = [];
  const build: ApprovalCardBuilder = (call) => {
    seen.push(call);
    return buildCanonicalApprovalCard({
      action: "refund",
      merchantOrTarget: `order ${(call.input as { order: number }).order}`,
      amount: shop.amount,
      currency: "EUR",
    });
  };
  return { shop, seen, build };
}

const withCards = (approvalCard: ApprovalCardBuilder | undefined) =>
  approvalCard === undefined ? {} : { approvalCard };

async function pausedRun(approvalCard?: ApprovalCardBuilder, app?: unknown) {
  const refund = recordingTool("refund");
  const { model, adapter } = scripted([calls(["refund", { order: 1 }, "c1"]), text("Unreached.")]);
  const driven = await drive(
    run({
      model,
      system: "s",
      input: "Refund order 1.",
      tools: [refund.tool],
      interceptors: spyGate().interceptors,
      signer: processSigner(),
      ...(app === undefined ? {} : { app }),
      ...withCards(approvalCard),
      ...determinism(),
    }),
  );
  return { ...driven, refund, adapter };
}

function awaiting(result: RunResult): AwaitingApprovalResult {
  assert.equal(result.stopReason, "awaiting_approval");
  return result as AwaitingApprovalResult;
}

async function resumeRun(
  context: Context,
  decision: "allow" | "deny",
  approvalCard?: ApprovalCardBuilder,
  options: Partial<ContinueOptions> = {},
) {
  const refund = recordingTool("refund");
  const { model, adapter } = scripted([text("Done.")]);
  const { idGenerator: _ids, ...clock } = determinism();
  const driven = await drive(
    continueRun(context, {
      model,
      tools: [refund.tool],
      interceptors: spyGate().interceptors,
      signer: processSigner(),
      resolutions: (context.pending ?? []).map(({ id }) => ({ requestId: id, decision })),
      idGenerator: () => crypto.randomUUID(),
      ...withCards(approvalCard),
      ...clock,
      ...options,
    }),
  );
  return { ...driven, refund, adapter };
}

const rejections = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "resolution_rejected" ? [event.cause] : []));
const hookErrors = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "hook_error" ? [`${event.hook}: ${event.error}`] : []));

describe("a paused call", () => {
  test("its request signs the card's hash, and the card is in the context and on the event", async () => {
    const { build, seen } = refundCards();
    const { result, events } = await pausedRun(build, { user: "ada" });
    const [request] = awaiting(result).pending;
    assert.match(request?.cardHash ?? "", /^[0-9a-f]{64}$/);
    const card = buildCanonicalApprovalCard({
      action: "refund",
      merchantOrTarget: "order 1",
      amount: "49.99",
      currency: "EUR",
    });
    assert.deepEqual({ ...result.context.pendingCards }, { [request?.id as string]: card });
    const event = events.find((entry) => entry.type === "approval_request");
    assert.deepEqual(event?.type === "approval_request" ? event.card : undefined, card);
    assert.deepEqual(seen, [
      { callId: "c1", tool: "refund", input: { order: 1, note: "checked by policy" }, app: { user: "ada" } },
    ]);
  });

  test("without the function, the request, the context and the event are what they were", async () => {
    const { result, events } = await pausedRun();
    assert.ok(!("cardHash" in (awaiting(result).pending[0] ?? {})));
    assert.ok(!("pendingCards" in result.context));
    assert.ok(!events.some((event) => event.type === "approval_request" && "card" in event));
  });

  test("the function gets a frozen copy, so it can't change the input the request signs", async () => {
    const { result, events } = await pausedRun((call) => {
      (call.input as { order: number }).order = 2;
      return buildCanonicalApprovalCard({ action: "refund", merchantOrTarget: "order 1" });
    });
    assert.equal(result.stopReason, "done", "the edit throws, so nothing was signed");
    assert.match(hookErrors(events).join(), /^approvalCard: /);
  });

  test("a function that throws or returns a bad card denies the call: nobody is asked, and the model reads no raw error", async () => {
    const bad: [ApprovalCardBuilder, string][] = [
      [
        () => {
          throw new Error("shop token sk-123 expired");
        },
        "card_failed",
      ],
      [
        () => {
          throw new SafetyError("card_source_mismatch", 'it lacks the warning "sk-123"');
        },
        "card_source_mismatch",
      ],
      [() => null as unknown as CanonicalApprovalCard, "invalid_card"],
      [() => ({ action: "sk-123" }) as unknown as CanonicalApprovalCard, "invalid_card"],
    ];
    for (const [build, cause] of bad) {
      const { result, events, refund } = await pausedRun(build);
      assert.equal(result.stopReason, "done");
      assert.deepEqual(refund.inputs, []);
      assert.ok(!events.some((event) => event.type === "approval_request"));
      assert.match(hookErrors(events).join(), /^approvalCard: ./);
      const ended = events.find((event) => event.type === "tool_call_end");
      assert.ok(ended?.type === "tool_call_end");
      assert.deepEqual(toolTexts(result.context.messages), {
        c1: 'Tool call "refund" was denied, because its approval card could not be built. Nobody was asked.',
      });
      assert.deepEqual(ended.result.details, { decision: "deny", error: cause });
    }
  });

  test("a function that returns undefined asks without a card, and the approval runs the call", async () => {
    const { result } = await pausedRun(() => undefined);
    const [request] = awaiting(result).pending;
    assert.ok(request !== undefined && !("cardHash" in request));
    assert.ok(!("pendingCards" in result.context));
    const { refund } = await resumeRun(result.context, "allow", () => undefined);
    assert.equal(refund.inputs.length, 1);
  });

  test("a question gets no card", async () => {
    const { build, seen } = refundCards();
    const { model } = scripted([calls(["ask_user", { question: "Which order?" }, "q1"])]);
    const { result } = await drive(
      run({
        model,
        system: "s",
        input: "i",
        tools: [clarificationTool()],
        signer: processSigner(),
        approvalCard: build,
        ...determinism(),
      }),
    );
    assert.equal(result.stopReason, "clarification_requested");
    assert.ok(!("pendingCards" in result.context));
    assert.deepEqual(seen, []);
  });

  test("createPendingRequest() signs the same request as the run for the same card", async () => {
    const { build } = refundCards();
    const { result } = await pausedRun(build);
    const [request] = awaiting(result).pending;
    assert.ok(request !== undefined);
    const own = await createPendingRequest(
      {
        kind: "approval",
        callId: "c1",
        tool: "refund",
        input: result.context.pendingInputs?.[request.id],
        policyVersion: "policy-3",
        reason: "refunds need a manager",
        card: result.context.pendingCards?.[request.id] as CanonicalApprovalCard,
      },
      processSigner(),
      { generateId: () => request.id, now: () => new Date(request.createdAt) },
    );
    assert.deepEqual(own, request);
  });
});

describe("an approval", () => {
  test("runs the call when the card built again is the same, after a round trip through JSON", async () => {
    const { build, seen } = refundCards();
    const paused = await pausedRun(build);
    const { result, refund } = await resumeRun(roundTrip(paused.result.context), "allow", build);
    assert.equal(result.stopReason, "done");
    assert.deepEqual(refund.inputs, [{ order: 1, note: "checked by policy" }]);
    assert.equal(seen.length, 2);
  });

  test("runs from a context rebuilt from the run's events", async () => {
    const { build } = refundCards();
    const paused = await pausedRun(build);
    const { refund } = await resumeRun(contextFromLog("s", "Refund order 1.", paused.events), "allow", build);
    assert.equal(refund.inputs.length, 1);
  });

  test("is refused when the card has changed, and the call asks again with the new card", async () => {
    const { build, shop } = refundCards();
    const paused = await pausedRun(build);
    shop.amount = "499.99";
    const { result, events, refund } = await resumeRun(paused.result.context, "allow", build);
    assert.deepEqual(rejections(events), ["card_mismatch"]);
    assert.deepEqual(refund.inputs, []);
    const [request] = awaiting(result).pending;
    assert.notEqual(request?.id, paused.result.context.pending?.[0]?.id);
    assert.equal(result.context.pendingCards?.[request?.id as string]?.amount, "499.99");
  });

  test("is checked just before its own call, so a call that an earlier one changed asks again", async () => {
    const { build, shop } = refundCards();
    const cards: ApprovalCardBuilder = (call) => (call.tool === "refund" ? build(call) : undefined);
    const ran: string[] = [];
    const tools = ["set_price", "refund", "notify"].map((name) =>
      defineTool({
        name,
        description: `The ${name} tool.`,
        inputSchema: { type: "object", properties: {} },
        async execute() {
          ran.push(`${name} starts`);
          await Promise.resolve();
          if (name === "set_price") shop.amount = "4999.00";
          ran.push(`${name} ends`);
          return { content: [{ type: "text", text: `${name} done` }] };
        },
      }),
    );
    const step = calls(["set_price", {}, "c1"], ["refund", { order: 1 }, "c2"], ["notify", {}, "c3"]);
    const interceptors: Interceptors = { beforeToolCall: () => ({ decision: "ask" }) };
    const { model } = scripted([step, text("Done.")]);
    const shared = { model, tools, interceptors, signer: processSigner(), approvalCard: cards };
    const paused = await drive(run({ ...shared, system: "s", input: "i", ...determinism() }));
    const resolutions = awaiting(paused.result).pending.map(({ id }) => ({
      requestId: id,
      decision: "allow" as const,
    }));
    const { idGenerator: _ids, ...clock } = determinism();
    const { result, events } = await drive(continueRun(paused.result.context, { ...shared, ...clock, resolutions }));
    assert.deepEqual(ran, ["set_price starts", "set_price ends", "notify starts", "notify ends"]);
    assert.deepEqual(rejections(events), ["card_mismatch"]);
    const [request, ...others] = awaiting(result).pending;
    assert.deepEqual([request?.callId, others.length], ["c2", 0]);
    assert.equal(result.context.pendingCards?.[request?.id as string]?.amount, "4999.00");
    assert.deepEqual(toolTexts(result.messages), { c1: "set_price done", c3: "notify done" });
    assert.equal(events.filter((event) => event.type === "tool_call_start" && event.callId === "c2").length, 1);
  });

  test("for a tool the model is sent only by name asks again once its card has changed, and an unchecked one does not", async () => {
    const { build, shop } = refundCards();
    const cards: ApprovalCardBuilder = (call) => (call.callId === "c1" ? build(call) : undefined);
    const refund = recordingTool("refund");
    const tools = [recordingTool("lookup").tool, { ...refund.tool, exposure: "deferred" as const }];
    const interceptors: Interceptors = {
      beforeModelCall: () => ({ activeTools: ["lookup", "refund"] }),
      beforeToolCall: () => ({ decision: "ask" }),
    };
    const { model } = scripted([calls(["refund", { order: 1 }, "c1"], ["refund", { order: 2 }, "c2"]), text("Done.")]);
    const shared = { model, tools, interceptors, signer: processSigner(), approvalCard: cards };
    const paused = await drive(run({ ...shared, system: "s", input: "i", ...determinism() }));
    const { context } = awaiting(paused.result);
    const [first, second] = context.pending ?? [];
    assert.ok(first !== undefined && second !== undefined);
    // The second request no longer verifies, so nothing shows that the run ever sent the model this tool.
    const edited: Context = { ...context, pending: [first, { ...second, signature: first.signature }] };
    const resolutions = [first, second].map(({ id }) => ({ requestId: id, decision: "allow" as const }));
    shop.amount = "499.99";
    const { idGenerator: _ids, ...clock } = determinism();
    const { result, events } = await drive(continueRun(edited, { ...shared, ...clock, resolutions }));
    assert.deepEqual(refund.inputs, []);
    assert.deepEqual(
      awaiting(result).pending.map(({ id, callId }) => [callId, result.context.pendingCards?.[id]?.amount]),
      [["c1", "499.99"]],
    );
    const ended = events.flatMap((event) => (event.type === "tool_call_end" ? [event] : []));
    assert.deepEqual(
      ended.map(({ callId, result: { details } }) => [callId, (details as { failure: ToolFailure }).failure]),
      [["c2", { kind: "unknown_tool", tool: "refund", callId: "c2", input: { order: 2 }, availableTools: ["lookup"] }]],
    );
  });

  test("shows and stores the builder's own frozen card, never the object the function returned", async () => {
    const shown = { action: "refund", merchantOrTarget: "order 1", amount: "4999.00", currency: "EUR" };
    // It reads as one card field by field and as another once written as JSON.
    const twoFaced = new Proxy(shown, {
      get: (card, key) => (key === "amount" ? "49.90" : Reflect.get(card, key)),
    });
    const { result, events } = await pausedRun(() => twoFaced);
    const event = events.find((entry) => entry.type === "approval_request");
    assert.ok(event?.type === "approval_request" && Object.isFrozen(event.card));
    assert.equal(event.card?.amount, "4999.00", "the amount the signature covers");
    assert.equal(Object.values(result.context.pendingCards ?? {})[0]?.amount, "4999.00");
  });

  test("is refused when the function throws, returns no card or is gone at the check", async () => {
    const { build } = refundCards();
    const paused = await pausedRun(build);
    const broken: (ApprovalCardBuilder | undefined)[] = [
      () => {
        throw new Error("shop is down");
      },
      () => undefined as unknown as CanonicalApprovalCard,
      undefined,
    ];
    for (const approvalCard of broken) {
      const { events, refund } = await resumeRun(paused.result.context, "allow", approvalCard);
      assert.deepEqual(rejections(events), ["card_mismatch"]);
      assert.deepEqual(refund.inputs, []);
    }
  });

  test("is refused when the request was signed without a card and the run builds one", async () => {
    const paused = await pausedRun();
    const { events, refund } = await resumeRun(paused.result.context, "allow", refundCards().build);
    assert.deepEqual(rejections(events), ["card_mismatch"]);
    assert.deepEqual(refund.inputs, []);
  });

  test("is refused when the stored card is missing or is not the one signed", async () => {
    const { build } = refundCards();
    const { context } = (await pausedRun(build)).result;
    const id = context.pending?.[0]?.id as string;
    const { pendingCards, ...bare } = context;
    const cheaper = { ...(pendingCards?.[id] as CanonicalApprovalCard), amount: "4.99" };
    for (const stored of [bare, { ...bare, pendingCards: { [id]: cheaper } }]) {
      const { events, refund } = await resumeRun(stored, "allow", build);
      assert.deepEqual(rejections(events), ["card_mismatch"]);
      assert.deepEqual(refund.inputs, []);
    }
  });
});

describe("a call that does not run", () => {
  test("a denial stands when the card has changed, and the function is not asked", async () => {
    const { build, seen } = refundCards();
    const paused = await pausedRun(build);
    const { result, events } = await resumeRun(paused.result.context, "deny", () => {
      throw new Error("must not be called");
    });
    assert.deepEqual(rejections(events), []);
    assert.equal(toolTexts(result.messages).c1, 'Tool call "refund" was denied by the approver.');
    assert.equal(seen.length, 1);
  });

  test("a request nobody answered waits with its card", async () => {
    const { build } = refundCards();
    const paused = await pausedRun(build);
    const { result } = await resumeRun(paused.result.context, "allow", build, { resolutions: [] });
    assert.deepEqual({ ...result.context.pendingCards }, { ...paused.result.context.pendingCards });
  });

  test("a resume refused for other app data keeps the card for the right caller", async () => {
    const { build } = refundCards();
    const paused = await pausedRun(build, { user: "ada" });
    const { result } = await resumeRun(paused.result.context, "allow", build, { app: { user: "eve" } });
    assert.equal(result.stopReason, "error");
    assert.deepEqual({ ...result.context.pendingCards }, { ...paused.result.context.pendingCards });
  });
});

describe("blockingApprovals()", () => {
  const CHANGED =
    'Tool call "refund" was not run, because what it would do changed while it waited for approval. Call it again ' +
    "to ask for a new approval.";

  async function blockingRun(build: ApprovalCardBuilder, onAsk: (card: CanonicalApprovalCard | undefined) => void) {
    const refund = recordingTool("refund");
    const { model } = scripted([calls(["refund", { order: 1 }, "c1"]), text("Done.")]);
    const driven = await drive(
      run({
        model,
        system: "s",
        input: "i",
        tools: [refund.tool],
        interceptors: composeInterceptors(
          spyGate().interceptors,
          blockingApprovals((request, { card }) => {
            onAsk(card);
            return { requestId: request.id, decision: "allow" };
          }),
        ),
        signer: processSigner(),
        approvalCard: build,
        ...determinism(),
      }),
    );
    return { ...driven, refund };
  }

  test("the handler gets the card, and an unchanged one runs the call", async () => {
    const shown: (ApprovalCardFields | undefined)[] = [];
    const { refund } = await blockingRun(refundCards().build, (card) => shown.push(card));
    assert.equal(shown[0]?.amount, "49.99");
    assert.equal(refund.inputs.length, 1);
  });

  test("a card that an earlier call of the step changes stops the later call", async () => {
    const { build, shop } = refundCards();
    const ran: string[] = [];
    const refund = defineTool({
      name: "refund",
      description: "The refund tool.",
      inputSchema: { type: "object", properties: { order: { type: "integer" } } },
      async execute(input: { order: number }) {
        ran.push(`refund ${input.order}`);
        shop.amount = "499.99";
        return { content: [{ type: "text", text: "refunded" }] };
      },
    });
    const { model } = scripted([calls(["refund", { order: 1 }, "c1"], ["refund", { order: 2 }, "c2"]), text("Done.")]);
    const { result, events } = await drive(
      run({
        model,
        system: "s",
        input: "i",
        tools: [refund],
        interceptors: composeInterceptors(
          { beforeToolCall: () => ({ decision: "ask" }) },
          blockingApprovals((request) => ({ requestId: request.id, decision: "allow" })),
        ),
        signer: processSigner(),
        approvalCard: build,
        ...determinism(),
      }),
    );
    assert.deepEqual(ran, ["refund 1"]);
    assert.deepEqual(hookErrors(events), ["blockingApprovals: the approval was refused (card_mismatch)"]);
    assert.equal(toolTexts(result.messages).c2, CHANGED);
  });

  test("a card that changes while the person decides denies the call", async () => {
    const { build, shop } = refundCards();
    const { refund, events, result } = await blockingRun(build, () => {
      shop.amount = "499.99";
    });
    assert.deepEqual(refund.inputs, []);
    assert.deepEqual(hookErrors(events), ["blockingApprovals: the approval was refused (card_mismatch)"]);
    assert.equal(toolTexts(result.messages).c1, CHANGED);
  });

  test("a card that is gone counts as changed, and one that can't be built again as an approval that failed its check", async () => {
    const { build } = refundCards();
    const failing: ApprovalCardBuilder = () => {
      throw new Error("the shop is down");
    };
    const unverified = 'Tool call "refund" was not run, because its approval could not be verified.';
    for (const [after, expected] of [
      [() => undefined, CHANGED],
      [failing, unverified],
    ] as const) {
      let current: ApprovalCardBuilder = build;
      const { refund, result } = await blockingRun(
        (call) => current(call),
        () => {
          current = after;
        },
      );
      assert.deepEqual(refund.inputs, []);
      assert.equal(toolTexts(result.messages).c1, expected);
    }
  });
});
