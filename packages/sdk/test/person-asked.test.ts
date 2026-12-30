// A call that asks for a person holds back the calls that wait behind it: every later call of a step that runs one call at
// a time, and otherwise those with its resourceKey. The model reads that it can make them again once it has the answer.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { buildCanonicalApprovalCard } from "@buildanagent/agent-safety";
import {
  type AgentEvent,
  type ApprovalCardBuilder,
  clarificationTool,
  continueRun,
  defineTool,
  type HandoffDetails,
  type Interceptors,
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
  /** Whether every call of a step runs at once, with no sequential tool in it. */
  readonly isParallel?: boolean;
}

/** Runs one step whose calls are `entries`, one at a time, and then a text answer. */
async function step(entries: Entry[], { interceptors, approvalCard, isParallel, ...setup }: Setup = {}) {
  const { checkout = checkoutTool("https://bank.example") } = setup;
  const [pay, refund] = [recordingTool("pay"), recordingTool("refund")];
  const mode = isParallel === true ? {} : { executionMode: "sequential" as const };
  const tools = [clarificationTool(), checkout, { ...pay.tool, ...mode }, { ...refund.tool, ...mode }];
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
  const { result, pay } = await step([QUESTION, PAY], { isParallel: true });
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

  test("an approved call behind one that now asks doesn't run, and its approval isn't used later", async () => {
    // Approved calls run one at a time when a card is checked before each.
    const approvalCard: ApprovalCardBuilder = async () =>
      buildCanonicalApprovalCard({ action: "refund", merchantOrTarget: "Shop" });
    const interceptors: Interceptors = { beforeToolCall: async () => ({ decision: "ask", reason: "ask first" }) };
    const paused = await step([HANDOFF, PAY], { approvalCard, interceptors });
    const resolutions = pendingOf(paused.result).map(({ id }) => ({ requestId: id, decision: "allow" as const }));
    const { model } = scripted([]);
    const next = await drive(continueRun(roundTrip(paused.result.context), { ...paused.options, model, resolutions }));
    assert.deepEqual(waitingFor(pendingOf(next.result)), [["c1", "handoff"]]);
    assert.deepEqual(paused.pay.inputs, []);
    assert.deepEqual(notRunReasons(next.events), { c2: "person_asked" });
  });
});
