// A call that asks for a person holds back the calls that wait behind it: every later call of a step that runs one call at
// a time, and otherwise those with its resourceKey. The model reads that it can make them again once it has the answer.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { buildCanonicalApprovalCard } from "@buildanagent/agent-safety";
import {
  type AgentEvent,
  type ApprovalCardBuilder,
  type Context,
  type ContinueOptions,
  clarificationTool,
  continueRun,
  defineTool,
  type HandoffDetails,
  type Interceptors,
  type Resolution,
  type RunResult,
  run,
  type SignedPendingRequest,
  type ToolResult,
} from "@buildanagent/sdk";
import { describe, test } from "vitest";
import type { AnyTool } from "../src/tools/pipeline.js";
import { calls, pendingOf, processSigner, recordingTool, roundTrip, spyGate, toolTexts } from "./resume-helpers.js";
import { determinism, drive, scripted, text } from "./run-helpers.js";

type Entry = [string, unknown, string];

const QUESTION: Entry = ["ask_user", { question: "Which size?" }, "c1"];
const HANDOFF: Entry = ["checkout", {}, "c1"];
const PAY: Entry = ["pay", { order: 1 }, "c2"];

const HELD_BACK =
  'Tool "pay" was not run, because an earlier call in the same step asked for a person. Once you have that call\'s ' +
  "result, call it again if it is still needed.";

/** A tool that hands the browser to a person, with whatever else its result holds. */
function checkoutTool(site: string, rest: Partial<ToolResult> = {}): AnyTool {
  const handoff: HandoffDetails = { site, obstacle: "login", partition: "auth" };
  return defineTool({
    name: "checkout",
    description: "Pays for the cart.",
    inputSchema: { type: "object" },
    execute: async () => ({ content: [], ...rest, pause: { kind: "handoff" as const, handoff } }),
  });
}

interface Setup {
  readonly interceptors?: Interceptors;
  readonly approvalCard?: ApprovalCardBuilder;
  readonly checkout?: AnyTool;
  /** The sequential tools among `pay` and `refund`. Any call to one makes the whole step run one call at a time. */
  readonly sequential?: readonly string[];
}

/** Runs one step whose calls are `entries`, one at a time unless `sequential` says otherwise, and then a text answer. */
async function step(entries: Entry[], { interceptors, approvalCard, ...setup }: Setup = {}) {
  const { checkout = checkoutTool("https://bank.example"), sequential = ["pay", "refund"] } = setup;
  const [pay, refund] = [recordingTool("pay"), recordingTool("refund")];
  const withMode = ({ tool }: typeof pay) =>
    sequential.includes(tool.name) ? { ...tool, executionMode: "sequential" as const } : tool;
  const tools = [clarificationTool(), checkout, withMode(pay), withMode(refund)];
  const { model } = scripted([calls(...entries), text("Done.")]);
  const options = {
    tools,
    signer: processSigner(),
    ...determinism(),
    ...(interceptors === undefined ? {} : { interceptors }),
    ...(approvalCard === undefined ? {} : { approvalCard }),
  };
  const driven = await drive(run({ model, system: "You sell shirts.", input: "Go.", ...options }));
  return { ...driven, options, pay, refund, texts: toolTexts(driven.result.context.messages) };
}

/** Why each call of the step that didn't run was held back, by call id. */
const notRunReasons = (events: readonly AgentEvent[]) =>
  Object.fromEntries(
    events.flatMap((event) => {
      if (event.type !== "tool_call_end") return [];
      const { failure } = (event.result.details ?? {}) as { failure?: { kind: string; reason?: string } };
      return failure?.kind === "not_run" ? [[event.callId, failure.reason]] : [];
    }),
  );

const waitingFor = (requests: readonly SignedPendingRequest[]) => requests.map(({ callId, kind }) => [callId, kind]);

describe("in a step that runs one call at a time", () => {
  for (const [name, entry, stopReason] of [
    ["a question", QUESTION, "clarification_requested"],
    ["a handoff", HANDOFF, "awaiting_handoff"],
  ] as const) {
    test(`${name} holds back every call after it, and the model reads why`, async () => {
      const after: string[] = [];
      const interceptors: Interceptors = { afterToolCall: async ({ callId }) => void after.push(callId) };
      const { result, events, pay, texts } = await step([entry, PAY, ["pay", { order: 2 }, "c3"]], { interceptors });
      assert.equal(result.stopReason, stopReason);
      assert.deepEqual(pay.inputs, []);
      assert.deepEqual(notRunReasons(events), { c2: "person_asked", c3: "person_asked" });
      assert.equal(texts.c2?.split("\n")[0], HELD_BACK);
      assert.deepEqual(after, ["c1"], "a call that didn't run has nothing to look at");
    });
  }

  test("the calls before the question run", async () => {
    const { pay, events } = await step([["pay", { order: 2 }, "c0"], QUESTION, PAY]);
    assert.deepEqual(pay.inputs, [{ order: 2 }]);
    assert.deepEqual(notRunReasons(events), { c2: "person_asked" });
  });

  test("a call that was already refused keeps its own result", async () => {
    const { texts, events } = await step([QUESTION, ["pay", { order: "one" }, "c2"], ["none", {}, "c3"]]);
    assert.match(texts.c2 ?? "", /arguments for tool "pay" are invalid/);
    assert.match(texts.c3 ?? "", /There is no tool named "none"/);
    assert.deepEqual(notRunReasons(events), {});
  });

  test("a second question waits for the answer to the first", async () => {
    const { result, events } = await step([
      QUESTION,
      ["ask_user", { question: "Which colour?" }, "c2"],
      ["pay", { order: 1 }, "c3"],
    ]);
    assert.deepEqual(waitingFor(pendingOf(result)), [["c1", "clarification"]]);
    assert.deepEqual(notRunReasons(events), { c2: "person_asked", c3: "person_asked" });
  });

  test("a question on an error result asks nobody, so the calls after it run", async () => {
    const failing = defineTool({
      name: "checkout",
      description: "Fails.",
      inputSchema: { type: "object" },
      execute: async () => ({ content: [], isError: true, pause: { kind: "clarification" as const, question: "?" } }),
    });
    const { result, pay } = await step([HANDOFF, PAY], { checkout: failing });
    assert.equal(result.stopReason, "done");
    assert.deepEqual(pay.inputs, [{ order: 1 }]);
  });

  test("a handoff that can't be signed still holds them back, and the model goes on with both results", async () => {
    const { result, pay, texts } = await step([HANDOFF, PAY], { checkout: checkoutTool("http://bank.example") });
    assert.equal(result.stopReason, "done");
    assert.deepEqual(pay.inputs, []);
    assert.match(texts.c1 ?? "", /nobody was asked/);
    assert.equal(texts.c2?.split("\n")[0], HELD_BACK);
  });

  test("a call that waits for an approval keeps waiting beside the question", async () => {
    const { interceptors } = spyGate();
    const { result, events } = await step([QUESTION, ["refund", { order: 1 }, "c2"], ["pay", { order: 1 }, "c3"]], {
      interceptors,
    });
    assert.deepEqual(waitingFor(pendingOf(result)), [
      ["c1", "clarification"],
      ["c2", "approval"],
    ]);
    assert.deepEqual(notRunReasons(events), { c3: "person_asked" });
  });
});

test("an approval that a confirm asks for holds nothing back", async () => {
  const interceptors: Interceptors = {
    beforeToolCall: async ({ tool }) =>
      tool === "refund"
        ? { decision: "allow", confirm: async () => ({ decision: "ask", reason: "the price changed" }) }
        : { decision: "allow" },
  };
  const { result, pay } = await step([["refund", { order: 1 }, "c1"], PAY], { interceptors });
  assert.deepEqual(waitingFor(pendingOf(result)), [["c1", "approval"]]);
  assert.deepEqual(pay.inputs, [{ order: 1 }]);
});

test("in a step whose calls run together, the calls beside a question run", async () => {
  const { result, pay } = await step([QUESTION, PAY], { sequential: [] });
  assert.equal(result.stopReason, "clarification_requested");
  assert.deepEqual(pay.inputs, [{ order: 1 }]);
});

describe.each(["clarification", "handoff"] as const)("in a step whose calls run together, a %s", (kind) => {
  const PAUSES = {
    clarification: { kind: "clarification", question: "Which size?" },
    handoff: { kind: "handoff", handoff: { site: "https://shop.example", obstacle: "login", partition: "auth" } },
  } as const;

  /** Runs one step of calls to a tool that queues by `key` and that asks for a person when `asks` is true. */
  async function queued(entries: { id: string; key?: string; asks?: boolean }[]) {
    const ran: string[] = [];
    const keyless = defineTool({
      name: "keyless",
      description: "Acts on something that no other call uses.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" }, key: { type: "string" }, asks: { type: "boolean" } },
      },
      async execute({ id, asks }: { id: string; key?: string; asks?: boolean }) {
        // The calls that don't queue have long run by the time this one asks.
        await sleep(asks === true ? 5 : 0);
        ran.push(id);
        return { content: [], ...(asks === true ? { pause: PAUSES[kind] } : {}) };
      },
    });
    const keyed: typeof keyless = { ...keyless, name: "keyed", resourceKey: ({ key }) => key ?? "" };
    const { model } = scripted([
      calls(...entries.map((input): Entry => [input.key === undefined ? "keyless" : "keyed", input, input.id])),
      text("Done."),
    ]);
    const options = { tools: [keyless, keyed], signer: processSigner(), ...determinism() };
    return { ran, ...(await drive(run({ model, system: "You shop.", input: "Go.", ...options }))) };
  }

  test("holds back the later calls with the same resourceKey, and no others", async () => {
    const { ran, result, events } = await queued([
      { id: "before", key: "browser" },
      { id: "asking", key: "browser", asks: true },
      { id: "same", key: "browser" },
      { id: "other", key: "file" },
      { id: "none" },
      { id: "same again", key: "browser" },
    ]);
    assert.deepEqual(waitingFor(pendingOf(result)), [["asking", kind]]);
    assert.deepEqual(ran.sort(), ["asking", "before", "none", "other"]);
    assert.deepEqual(notRunReasons(events), { same: "person_asked", "same again": "person_asked" });
  });

  test("holds nothing back when the asking call has no resourceKey", async () => {
    const { ran } = await queued([{ id: "asking", asks: true }, { id: "keyed", key: "browser" }, { id: "none" }]);
    assert.deepEqual(ran.sort(), ["asking", "keyed", "none"]);
  });
});

describe("after the answer", () => {
  test("the held-back call has one result, isn't run by the resume, and the model can make it again", async () => {
    const paused = await step([QUESTION, PAY]);
    const [request] = pendingOf(paused.result);
    const { model, adapter } = scripted([calls(["pay", { order: 1 }, "c9"]), text("Paid.")]);
    const resolutions = [{ requestId: request?.id ?? "", answer: "Large" }];
    const next = await drive(continueRun(roundTrip(paused.result.context), { ...paused.options, model, resolutions }));
    assert.equal(next.result.stopReason, "done");
    const read = adapter.calls[0]?.context.messages ?? [];
    const answered = read.flatMap((message) => (message.role === "tool" ? [message.callId] : []));
    assert.deepEqual(answered.sort(), ["c1", "c2"]);
    assert.deepEqual(paused.pay.inputs, [{ order: 1 }], "only the new call ran");
  });
});

describe("an approval that comes before the answer", () => {
  const SEQUENTIAL = { stepOneAtATime: true };
  const gateFor = (...asked: string[]): Interceptors => ({
    beforeToolCall: async ({ tool }) =>
      asked.includes(tool) ? { decision: "ask", reason: "ask first" } : { decision: "allow" },
  });
  const allowed = (requestId: string) => ({ requestId, decision: "allow" as const });
  const idOf = ({ result }: { result: RunResult }, callId: string) =>
    pendingOf(result).find((request) => request.callId === callId)?.id ?? "";
  const heldBy = ({ result }: { result: RunResult }) =>
    "pending" in result
      ? (result.heldApprovals ?? []).map((id) => result.pending.find((r) => r.id === id)?.callId)
      : [];

  /** Resumes `paused` in what could be another process, with the model's next answers in `script`. */
  const resume = (
    paused: { result: RunResult },
    options: Omit<ContinueOptions, "model">,
    resolutions: Resolution[],
    script = [text("Done.")],
  ) => {
    const { model } = scripted(script);
    return drive(continueRun(roundTrip(paused.result.context), { ...options, model, resolutions }));
  };

  for (const [name, entry, stopReason, answer] of [
    ["question", QUESTION, "clarification_requested", { answer: "Large" }],
    ["handoff", HANDOFF, "awaiting_handoff", { report: "finished" }],
  ] as const) {
    test(`runs its call only after the ${name}, and the same approval is enough`, async () => {
      const paused = await step([entry, PAY], { interceptors: gateFor("pay") });
      const allow = allowed(idOf(paused, "c2"));
      const early = await resume(paused, paused.options, [allow], []);
      assert.equal(early.result.stopReason, stopReason);
      assert.deepEqual([heldBy(early), paused.pay.inputs], [["c2"], []]);

      const again = await resume(early, paused.options, [], []);
      assert.equal(again.result.stopReason, "awaiting_approval", "a stored context is no approval");
      assert.deepEqual(heldBy(again), []);

      const after = await resume(early, paused.options, [{ requestId: idOf(early, "c1"), ...answer }, allow]);
      assert.equal(after.result.stopReason, "done");
      assert.deepEqual(paused.pay.inputs, [{ order: 1 }]);
    });
  }

  test("is told apart from one that is still missing", async () => {
    const paused = await step([QUESTION, PAY, ["refund", { order: 1 }, "c3"]], {
      interceptors: gateFor("pay", "refund"),
    });
    const early = await resume(paused, paused.options, [allowed(idOf(paused, "c2"))], []);
    assert.equal(early.result.stopReason, "awaiting_approval");
    assert.deepEqual(heldBy(early), ["c2"]);
  });

  test("runs its call at once when the call comes before the question", async () => {
    const paused = await step([["pay", { order: 1 }, "c0"], QUESTION], { interceptors: gateFor("pay") });
    const early = await resume(paused, paused.options, [allowed(idOf(paused, "c0"))], []);
    assert.deepEqual([heldBy(early), paused.pay.inputs], [[], [{ order: 1 }]]);
  });

  test("keeps the card of its call", async () => {
    const approvalCard: ApprovalCardBuilder = async () =>
      buildCanonicalApprovalCard({ action: "pay", merchantOrTarget: "Shop" });
    const paused = await step([QUESTION, PAY], { approvalCard, interceptors: gateFor("pay") });
    const allow = allowed(idOf(paused, "c2"));
    const early = await resume(paused, paused.options, [allow], []);
    assert.deepEqual(heldBy(early), ["c2"]);
    await resume(early, paused.options, [{ requestId: idOf(early, "c1"), answer: "Large" }, allow]);
    assert.deepEqual(paused.pay.inputs, [{ order: 1 }]);
  });

  test("loses to a denial that comes later", async () => {
    const paused = await step([QUESTION, PAY], { interceptors: gateFor("pay") });
    const early = await resume(paused, paused.options, [allowed(idOf(paused, "c2"))], []);
    const denied = await resume(early, paused.options, [{ requestId: idOf(early, "c2"), decision: "deny" }], []);
    assert.deepEqual(waitingFor(pendingOf(denied.result)), [["c1", "clarification"]]);
    assert.deepEqual(paused.pay.inputs, []);
  });

  for (const [name, report, found, runs] of [
    ["was cancelled", "cancelled", "confirmed", false],
    ["turns out not to be done", "finished", "not_done", false],
    ["can't be checked", "finished", "unknown", true],
  ] as const) {
    test(`${runs ? "runs" : "doesn't run"} its call when the handoff ${name}`, async () => {
      const paused = await step([HANDOFF, PAY], { interceptors: gateFor("pay") });
      const answers = [{ requestId: idOf(paused, "c1"), report }, allowed(idOf(paused, "c2"))];
      const next = await resume(paused, { ...paused.options, checkHandoff: async () => found }, answers);
      assert.equal(next.result.stopReason, "done");
      assert.deepEqual(paused.pay.inputs, runs ? [{ order: 1 }] : []);
      assert.deepEqual(notRunReasons(next.events), runs ? {} : { c2: "person_asked" });
    });
  }

  test("waits after a step that only a confirm made run one call at a time", async () => {
    const interceptors: Interceptors = {
      beforeToolCall: async ({ tool }) =>
        tool === "pay"
          ? { decision: "ask", reason: "ask first" }
          : { decision: "allow", confirm: async () => undefined },
    };
    const paused = await step([QUESTION, PAY], { interceptors, sequential: [] });
    assert.equal(paused.result.context.stepOneAtATime, true);
    const early = await resume(paused, paused.options, [allowed(idOf(paused, "c2"))], []);
    assert.deepEqual([heldBy(early), paused.pay.inputs], [["c2"], []]);
    assert.equal(early.result.context.stepOneAtATime, true, "the next resume needs it too");
  });

  test("runs its call beside the question when the step's calls ran together", async () => {
    const paused = await step([QUESTION, PAY], { interceptors: gateFor("pay"), sequential: [] });
    assert.ok(!("stepOneAtATime" in paused.result.context));
    // A recheck makes approved calls run one at a time, which says nothing about their own step.
    const options = { ...paused.options, recheck: async () => "allow" as const };
    const early = await resume(paused, options, [allowed(idOf(paused, "c2"))], []);
    assert.deepEqual([heldBy(early), paused.pay.inputs], [[], [{ order: 1 }]]);
  });

  test("doesn't run its call while a question before it has to be asked again, also when calls ran together", async () => {
    const paused = await step([QUESTION, PAY], { interceptors: gateFor("pay"), sequential: [] });
    const { context } = paused.result;
    const pendingInputs = { ...context.pendingInputs, [idOf(paused, "c1")]: { question: "Changed in storage?" } };
    const changed = { result: { ...paused.result, context: { ...context, pendingInputs } } };
    await resume(changed, paused.options, [allowed(idOf(paused, "c2"))], []);
    assert.deepEqual(paused.pay.inputs, []);
  });

  test("waits in a context from an earlier release when the step has a sequential tool", async () => {
    const paused = await step([QUESTION, PAY], { interceptors: gateFor("pay") });
    const { stepOneAtATime, ...older } = paused.result.context;
    assert.deepEqual({ stepOneAtATime }, SEQUENTIAL);
    const old = { result: { ...paused.result, context: older } };
    assert.deepEqual(heldBy(await resume(old, paused.options, [allowed(idOf(paused, "c2"))], [])), ["c2"]);
  });

  test("is refused in a context whose stepOneAtATime is no boolean", async () => {
    const { result, options } = await step([QUESTION, PAY], { interceptors: gateFor("pay") });
    const context = { ...result.context, stepOneAtATime: "no" } as unknown as Context;
    assert.throws(() => continueRun(context, { ...options, model: scripted([]).model }), /stepOneAtATime/);
  });

  for (const [name, asking, answer] of [
    ["the handoff wasn't done", HANDOFF, { report: "cancelled" }],
    ["the question got no valid answer", QUESTION, { decision: "allow" }],
  ] as const) {
    test(`has as many start events as results when ${name}`, async () => {
      const paused = await step([asking, PAY], { interceptors: gateFor("pay") });
      const answers = [{ requestId: idOf(paused, "c1"), ...answer }, allowed(idOf(paused, "c2"))];
      const { events } = await resume(paused, paused.options, answers);
      const countOf = (type: AgentEvent["type"]) =>
        events.filter((event) => event.type === type && "callId" in event && event.callId === "c2").length;
      assert.equal(countOf("tool_call_start"), countOf("tool_call_end"));
    });
  }

  describe("beside another approved call that now asks", () => {
    test("stays valid until that call has its answer", async () => {
      const paused = await step([HANDOFF, PAY, ["pay", { order: 2 }, "c3"]], {
        interceptors: gateFor("checkout", "pay"),
      });
      const [first, second, third] = ["c1", "c2", "c3"].map((callId) => allowed(idOf(paused, callId)));
      assert.ok(first && second && third);
      const asked = await resume(paused, paused.options, [first, second, third], []);
      assert.equal(asked.result.stopReason, "awaiting_handoff");
      assert.deepEqual([heldBy(asked), paused.pay.inputs], [["c2", "c3"], []]);
      assert.deepEqual(notRunReasons(asked.events), {});
      await resume(asked, paused.options, [{ requestId: idOf(asked, "c1"), report: "finished" }, second, third]);
      assert.deepEqual(paused.pay.inputs, [{ order: 1 }, { order: 2 }]);
    });

    for (const [name, sequential, confirm] of [
      ["a sequential tool", ["refund"], undefined],
      ["only a confirm", [], async () => undefined],
    ] as const) {
      test(`stays valid in a step that ${name} made run one call at a time`, async () => {
        const interceptors: Interceptors = {
          beforeToolCall: async ({ tool }) =>
            tool === "refund"
              ? { decision: "allow", ...(confirm === undefined ? {} : { confirm }) }
              : { decision: "ask", reason: "ask first" },
        };
        const paused = await step([["refund", { order: 1 }, "c0"], HANDOFF, PAY], { interceptors, sequential });
        const answers = ["c1", "c2"].map((callId) => allowed(idOf(paused, callId)));
        const asked = await resume(paused, paused.options, answers, []);
        assert.equal(asked.result.stopReason, "awaiting_handoff");
        assert.deepEqual([heldBy(asked), paused.pay.inputs], [["c2"], []]);
      });
    }

    test("lets its call run when the step's calls ran together, although a recheck runs these one by one", async () => {
      const paused = await step([HANDOFF, PAY], { interceptors: gateFor("checkout", "pay"), sequential: [] });
      const options = { ...paused.options, recheck: async () => "allow" as const };
      const answers = ["c1", "c2"].map((callId) => allowed(idOf(paused, callId)));
      const asked = await resume(paused, options, answers, []);
      assert.equal(asked.result.stopReason, "awaiting_handoff");
      assert.deepEqual([heldBy(asked), paused.pay.inputs], [[], [{ order: 1 }]]);
    });

    test("is used up when that call's question can't be signed, because no answer will come", async () => {
      const paused = await step([HANDOFF, PAY], {
        checkout: checkoutTool("http://bank.example"),
        interceptors: gateFor("checkout", "pay"),
      });
      const answers = ["c1", "c2"].map((callId) => allowed(idOf(paused, callId)));
      const next = await resume(paused, paused.options, answers);
      assert.equal(next.result.stopReason, "done");
      assert.deepEqual(paused.pay.inputs, []);
      assert.deepEqual(notRunReasons(next.events), { c2: "person_asked" });
    });
  });

  test("waits for a call with the same resourceKey, and for no other", async () => {
    const ran: string[] = [];
    const click = defineTool({
      name: "click",
      description: "Clicks.",
      inputSchema: { type: "object", properties: { id: { type: "string" }, on: { type: "string" } } },
      resourceKey: ({ on }: { id: string; on: string }) => on,
      async execute({ id }) {
        if (id !== "asking") {
          ran.push(id);
          return { content: [] };
        }
        const handoff = { site: "https://shop.example", obstacle: "login", partition: "auth" } as const;
        return { content: [], pause: { kind: "handoff" as const, handoff } };
      },
    });
    const interceptors: Interceptors = {
      beforeToolCall: async ({ callId }) =>
        callId === "asking" ? { decision: "allow" } : { decision: "ask", reason: "ask first" },
    };
    const entries = [
      ["asking", "browser"],
      ["same", "browser"],
      ["other", "file"],
    ].map(([id = "", on]): Entry => ["click", { id, on }, id]);
    const options = { tools: [click], signer: processSigner(), ...determinism(), interceptors };
    const { model } = scripted([calls(...entries)]);
    const paused = await drive(run({ model, system: "You shop.", input: "Go.", ...options }));
    const answers = ["same", "other"].map((callId) => allowed(idOf(paused, callId)));
    const early = await resume(paused, options, answers, []);
    assert.deepEqual([heldBy(early), ran], [["same"], ["other"]]);
  });

  test("waits for an earlier call whose tool the resume no longer has, since its resourceKey is unknown", async () => {
    const ran: string[] = [];
    const browserTool = (name: string, result: ToolResult) =>
      defineTool({
        name,
        description: `The ${name} tool.`,
        inputSchema: { type: "object" },
        resourceKey: () => "browser",
        async execute() {
          ran.push(name);
          return result;
        },
      });
    const handoff = { site: "https://shop.example", obstacle: "login", partition: "auth" } as const;
    const open = browserTool("open", { content: [], pause: { kind: "handoff", handoff } });
    const click = browserTool("click", { content: [] });
    const options = { signer: processSigner(), ...determinism(), interceptors: gateFor("click") };
    const { model } = scripted([calls(["open", {}, "c1"], ["click", {}, "c2"])]);
    const paused = await drive(run({ model, system: "You shop.", input: "Go.", ...options, tools: [open, click] }));
    const allow = allowed(idOf(paused, "c2"));
    const early = await resume(paused, { ...options, tools: [click] }, [allow], []);
    assert.deepEqual([heldBy(early), ran], [["c2"], ["open"]]);

    const answers = [{ requestId: idOf(early, "c1"), report: "cancelled" as const }, allow];
    const after = await resume(early, { ...options, tools: [click] }, answers);
    assert.deepEqual([notRunReasons(after.events), ran], [{ c2: "person_asked" }, ["open"]]);
  });
});
