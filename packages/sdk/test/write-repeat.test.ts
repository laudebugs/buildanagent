// Runs in which the model calls a writing tool again after a call whose outcome nobody knows: the first write is looked
// up, a person is asked, or the call is refused.
import assert from "node:assert/strict";
import { buildCanonicalApprovalCard, guardedWrite, memoryEffectStore, writeOutcome } from "@buildanagent/agent-safety";
import {
  type AgentEvent,
  blockingApprovals,
  type Context,
  type ContinueOptions,
  composeInterceptors,
  continueRun,
  defineTool,
  type Interceptors,
  type OpenWrite,
  type RunResult,
  run,
  type ToolContext,
  type ToolDefinition,
  type ToolEffect,
  type ToolResult,
} from "@buildanagent/sdk";
import type { ScriptStep } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { z } from "zod";
import { calls, pendingOf, processSigner, roundTrip, toolTexts } from "./resume-helpers.js";
import { determinism, drive, scripted, text, toolCall } from "./run-helpers.js";

type Input = { readonly to: string };
type Execute = (input: Input, ctx: ToolContext) => Promise<ToolResult> | ToolResult;
type Options = Partial<Omit<Parameters<typeof run>[0], "model" | "tools">>;

const ADA = { to: "ada" };
const BOB = { to: "bob" };
const operation = "send_email";
const next = "Check the outbox.";

const lost: Execute = () => {
  throw new Error("the connection dropped");
};
/** Says that the call failed, but not whether the email went out. */
const failedOnly: Execute = () => ({ content: [{ type: "text", text: "Request failed." }], isError: true });
const sent: Execute = ({ to }) => ({ content: [{ type: "text", text: `Sent to ${to}.` }] });
const reporting =
  (outcome: Parameters<typeof writeOutcome>[0]): Execute =>
  () => ({ content: [], outcome: writeOutcome(outcome) });

/** A promise, and the function that resolves it. */
function signalled() {
  let give = () => {};
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });
  return { give, given };
}

/** A tool that sends an email. Its first calls behave as `scripted` says, and the later ones send it. */
function mailer(
  behaviours: Execute[],
  effect: Partial<ToolEffect<Input>> = {},
  rest: Partial<Pick<ToolDefinition<Input>, "executionMode" | "resourceKey">> = {},
) {
  const ran: { input: Input; callId: string; ownCallId: string }[] = [];
  const left = [...behaviours];
  const tool = defineTool<Input>({
    name: operation,
    description: "Sends an email.",
    inputSchema: { type: "object", properties: { to: { type: "string" } }, required: ["to"] },
    effect: { kind: "write", ...effect },
    ...rest,
    execute: async (input, ctx) => {
      ran.push({ input, callId: ctx.callId, ownCallId: ctx.ownCallId });
      return (left.shift() ?? sent)(input, ctx);
    },
  });
  return { tool, ran };
}

const email = (callId: string, input: Input = ADA) => toolCall(operation, input, callId);

function start(tool: ToolDefinition<Input>, steps: ScriptStep[], options: Options = {}) {
  const { model } = scripted([...steps, text("Done.")]);
  const shared = { ...determinism(), signer: processSigner(), system: "Mail.", input: "Go.", ...options };
  return drive(run({ ...shared, model, tools: [tool] }));
}

function resumed(
  tool: ToolDefinition<Input>,
  context: Context,
  options: Partial<ContinueOptions>,
  steps: ScriptStep[] = [],
) {
  const { model } = scripted([...steps, text("Done.")]);
  const shared = { ...determinism(), signer: processSigner(), interactive: true, ...options };
  return drive(continueRun(roundTrip(context), { ...shared, model, tools: [tool] }));
}

/** An app that answers every question with the decisions in turn, and keeps what it was shown. */
function answering(...decisions: ("allow" | "deny")[]) {
  const asked: Extract<AgentEvent, { type: "approval_request" }>["request"][] = [];
  const left = [...decisions];
  const interceptors = blockingApprovals(async (request) => {
    asked.push(request);
    return { requestId: request.id, decision: left.shift() ?? "deny" };
  });
  return { interceptors, asked };
}

const repeatsIn = (events: readonly AgentEvent[]) =>
  events.flatMap((event) =>
    event.type === "write_repeat" ? [[event.callId, event.action, ...event.firstCallIds]] : [],
  );
const errorsIn = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "hook_error" ? [[event.hook, event.error]] : []));
const reasonOf = (events: readonly AgentEvent[], callId: string) =>
  events.flatMap((event) =>
    event.type === "tool_call_end" && event.callId === callId ? [event.result.outcome?.reason] : [],
  )[0];
const textOf = (result: RunResult, callId: string) => toolTexts(result.context.messages)[callId] ?? "";
const idsOf = (ran: readonly { ownCallId: string }[]) => ran.map(({ ownCallId }) => ownCallId);
const firstIdsIn = (request: { repeatOf?: readonly { callId: string }[] } | undefined) =>
  request?.repeatOf?.map(({ callId }) => callId);

describe("nobody can be asked", () => {
  test("the call is refused, the agent goes on, and the next call is refused too", async () => {
    const { tool, ran } = mailer([lost]);
    const { events, result } = await start(tool, [email("c1"), email("c2"), email("c3", BOB)]);
    assert.equal(result.stopReason, "done");
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.equal(reasonOf(events, "c2"), "POSSIBLE_REPEAT");
    assert.match(textOf(result, "c2"), /report that the outcome of the earlier call is not settled/);
    assert.deepEqual(repeatsIn(events), [
      ["c2", "refused", "c1"],
      ["c3", "refused", "c1"],
    ]);
  });

  test("a gate that allows the call doesn't let it run", async () => {
    const { tool, ran } = mailer([lost]);
    const interceptors: Interceptors = { beforeToolCall: () => ({ decision: "allow" }) };
    const { events } = await start(tool, [email("c1"), email("c2")], { interceptors });
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.equal(reasonOf(events, "c2"), "POSSIBLE_REPEAT");
  });

  test("another tool, a tool without an effect and a tool with a business key run as before", async () => {
    for (const effect of [
      undefined,
      { businessKey: ({ to }: Input) => `mail:${to}` },
      { safeToRepeat: true as const },
    ]) {
      const { tool, ran } = mailer([lost], effect ?? {});
      const plain = { ...tool };
      if (effect === undefined) delete (plain as { effect?: unknown }).effect;
      const { events } = await start(plain, [email("c1"), email("c2")]);
      assert.deepEqual(idsOf(ran), ["c1", "c2"]);
      assert.deepEqual(repeatsIn(events), []);
    }
  });
});

describe("a tool says that it failed, but not whether the write took effect", () => {
  test("the next call is refused, like after a throw", async () => {
    const { tool, ran } = mailer([failedOnly]);
    const { events } = await start(tool, [email("c1"), email("c2")]);
    assert.deepEqual([idsOf(ran), reasonOf(events, "c2")], [["c1"], "POSSIBLE_REPEAT"]);
  });

  test("the first write is looked up when the tool can", async () => {
    const { tool, ran } = mailer([failedOnly], { lookUp: async () => "not_found" });
    const { events } = await start(tool, [email("c1"), email("c2")]);
    assert.deepEqual([idsOf(ran), repeatsIn(events)], [["c1", "c2"], [["c2", "looked_up", "c1"]]]);
  });

  test("the next call runs when the tool reported `not_applied`, or has no effect", async () => {
    const refused = mailer([reporting({ kind: "not_applied", operation, next })]);
    const { effect: _effect, ...readOnly } = mailer([]).tool;
    let reads = 0;
    const reader = {
      ...readOnly,
      execute: async (input: Input, ctx: ToolContext) => {
        reads += 1;
        return failedOnly(input, ctx);
      },
    };
    await start(refused.tool, [email("c1"), email("c2")]);
    await start(reader, [email("c1"), email("c2")]);
    assert.deepEqual([idsOf(refused.ran), reads], [["c1", "c2"], 2]);
  });

  test("an error from before the tool ran leaves nothing open", async () => {
    const { tool, ran } = mailer([]);
    const gate: Interceptors = {
      beforeToolCall: ({ callId }) =>
        callId === "denied" ? { decision: "deny", reason: "No." } : { decision: "allow" },
    };
    const steps = [
      toolCall(operation, { to: 5 }, "invalid"),
      toolCall("send_mail", ADA, "unheard-of"),
      email("denied"),
    ];
    const { events, result } = await start(tool, [...steps, email("c1")], { interceptors: gate });
    const failed = events.flatMap((event) =>
      event.type === "tool_call_end" && event.result.isError === true ? [event.callId] : [],
    );
    assert.deepEqual(failed, ["invalid", "unheard-of", "denied"]);
    assert.deepEqual([idsOf(ran), repeatsIn(events), result.context.openWrites], [["c1"], [], undefined]);
  });
});

describe("a person is asked", () => {
  test("a yes under blockingApprovals() runs the call and settles the first write", async () => {
    const { tool, ran } = mailer([lost]);
    const { interceptors, asked } = answering("allow");
    const { events } = await start(tool, [email("c1"), email("c2", BOB), email("c3")], { interceptors });
    assert.deepEqual(idsOf(ran), ["c1", "c2", "c3"]);
    assert.equal(asked.length, 1);
    const [repeated] = asked[0]?.repeatOf ?? [];
    assert.deepEqual(
      { ...repeated, at: typeof repeated?.at },
      { callId: "c1", tool: operation, input: ADA, outcome: "unknown", at: "string" },
    );
    assert.match(asked[0]?.reason ?? "", /nobody knows whether it did/);
    assert.deepEqual(repeatsIn(events), [["c2", "asked", "c1"]]);
  });

  test("a no leaves the first write open, so the next call asks again", async () => {
    const { tool, ran } = mailer([lost]);
    const { interceptors, asked } = answering("deny", "deny");
    const { result } = await start(tool, [email("c1"), email("c2"), email("c3", BOB)], { interceptors });
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.deepEqual(asked.map(firstIdsIn), [["c1"], ["c1"]]);
    assert.match(textOf(result, "c2"), /denied by the approver.*still not settled whether an earlier send_email call/);
  });

  test("the question about a partial write says what went out, also when the tool forbids a retry", async () => {
    const applied = ["3 of 5 emails sent"];
    const { tool, ran } = mailer([reporting({ kind: "partial", operation, next, applied, retry: "never" })]);
    const { interceptors, asked } = answering("deny");
    await start(tool, [email("c1"), email("c2")], { interceptors });
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.match(asked[0]?.reason ?? "", /3 of 5 emails sent/);
    assert.equal(asked[0]?.repeatOf?.[0]?.outcome, "partial");
  });

  test("one question shows two writes of one message, and one yes settles both", async () => {
    const { tool, ran } = mailer([lost, lost]);
    const { interceptors, asked } = answering("allow");
    const message = calls([operation, ADA, "c1"], [operation, BOB, "c2"]);
    await start(tool, [message, email("c3"), email("c4")], { interceptors });
    assert.deepEqual(asked.map(firstIdsIn), [["c1", "c2"]]);
    assert.deepEqual(idsOf(ran), ["c1", "c2", "c3", "c4"]);
  });

  test("a yes counts for one call, so a second call of the same message needs its own", async () => {
    const { tool, ran } = mailer([lost]);
    const { interceptors, asked } = answering("allow", "deny");
    const message = calls([operation, ADA, "c2"], [operation, BOB, "c3"]);
    await start(tool, [email("c1"), message, email("c4")], { interceptors });
    assert.deepEqual(asked.map(firstIdsIn), [["c1"], ["c1"]]);
    assert.deepEqual(idsOf(ran), ["c1", "c2", "c4"]);
  });

  test("a gate that asks about the call anyway leads to one question with both reasons", async () => {
    const { tool, ran } = mailer([lost]);
    const { interceptors, asked } = answering("allow", "allow");
    const gate: Interceptors = {
      beforeToolCall: () => ({ decision: "ask", reason: "Emails need a yes.", policyVersion: "policy-1" }),
    };
    await start(tool, [email("c1"), email("c2")], { interceptors: composeInterceptors(gate, interceptors) });
    assert.deepEqual(asked.map(firstIdsIn), [undefined, ["c1"]]);
    assert.match(asked[1]?.reason ?? "", /^Emails need a yes\.\s.*An earlier "send_email" call/s);
    assert.equal(asked[1]?.policyVersion, "policy-1");
    assert.deepEqual(idsOf(ran), ["c1", "c2"]);
  });

  test("a gate that asks makes the run pause for the repeat too, without `interactive`", async () => {
    const { tool, ran } = mailer([lost]);
    let asks = false;
    const interceptors: Interceptors = {
      beforeToolCall: () => {
        const decision = asks ? "ask" : "allow";
        asks = true;
        return { decision };
      },
    };
    const { result } = await start(tool, [email("c1"), email("c2")], { interceptors });
    assert.equal(result.stopReason, "awaiting_approval");
    assert.deepEqual(firstIdsIn(pendingOf(result)[0]), ["c1"]);
    assert.deepEqual(idsOf(ran), ["c1"]);
  });

  test("a gate that denies the call wins, and nothing is looked up", async () => {
    let lookedUp = 0;
    const { tool, ran } = mailer([lost], {
      lookUp: async () => {
        lookedUp += 1;
        return "not_found";
      },
    });
    const { interceptors, asked } = answering("allow");
    const gate: Interceptors = {
      beforeToolCall: ({ callId }) =>
        callId === "c1" ? { decision: "allow" } : { decision: "deny", reason: "No emails now." },
    };
    const { events, result } = await start(tool, [email("c1"), email("c2")], {
      interceptors: composeInterceptors(gate, interceptors),
    });
    assert.deepEqual([idsOf(ran), asked.length, lookedUp, repeatsIn(events)], [["c1"], 0, 0, []]);
    assert.match(textOf(result, "c2"), /No emails now\./);
  });

  test("a gate that allowed the call looks again after the yes", async () => {
    const { tool, ran } = mailer([lost]);
    const { interceptors, asked } = answering("allow");
    const gate: Interceptors = {
      beforeToolCall: ({ callId }) => ({
        decision: "allow",
        recheck: async () => (callId === "c1" ? "allow" : { deny: "The office is closed." }),
      }),
    };
    const { result } = await start(tool, [email("c1"), email("c2")], {
      interceptors: composeInterceptors(gate, interceptors),
    });
    assert.deepEqual([asked.length, idsOf(ran)], [1, ["c1"]]);
    assert.match(textOf(result, "c2"), /current policy now denies it: The office is closed\./);
  });

  test("the question and the call hold the input that the gate put in place", async () => {
    const { tool, ran } = mailer([lost]);
    const { interceptors, asked } = answering("allow");
    const gate: Interceptors = {
      beforeToolCall: ({ input }) => ({ decision: "allow", input: { to: `${(input as Input).to}@example.com` } }),
    };
    const { events } = await start(tool, [email("c1"), email("c2", BOB)], {
      interceptors: composeInterceptors(gate, interceptors),
    });
    const shown = events.flatMap((event) => (event.type === "approval_request" ? [event.input] : []));
    assert.deepEqual([shown, asked.length], [[{ to: "bob@example.com" }], 1]);
    assert.deepEqual(ran[1]?.input, { to: "bob@example.com" });
  });

  test("an answer that never comes before an abort keeps the call from running, and the write stays open", async () => {
    const { tool, ran } = mailer([lost]);
    const abort = new AbortController();
    const interceptors = blockingApprovals(() => {
      abort.abort();
      return new Promise(() => {});
    });
    const { events, result } = await start(tool, [email("c1"), email("c2")], { interceptors, signal: abort.signal });
    assert.equal(result.stopReason, "aborted");
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.match(textOf(result, "c2"), /aborted while it waited for approval/);
    assert.deepEqual(repeatsIn(events), [["c2", "asked", "c1"]]);
  });

  test("a request that can't be signed counts as refused, and the call doesn't run", async () => {
    const { tool, ran } = mailer([lost]);
    const broken = { ...processSigner(), sign: () => Promise.reject(new Error("no key")) };
    const { events } = await start(tool, [email("c1"), email("c2")], { interactive: true, signer: broken });
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.deepEqual(repeatsIn(events), [["c2", "refused", "c1"]]);
  });
});

describe("a yes settles a write that became open in the same message, and a later call may repeat it", () => {
  const ZED = { to: "zed" };
  const planned = calls([operation, ZED, "x"], [operation, ADA, "a"], [operation, ZED, "b"]);

  for (const [name, rest] of [
    ["in a sequential tool", { executionMode: "sequential" }],
    ["in calls that share a resource", { resourceKey: () => "outbox" }],
  ] as const) {
    test(`so that call needs a yes of its own, ${name}`, async () => {
      const { tool, ran } = mailer([lost], {}, rest);
      const { interceptors, asked } = answering("allow", "deny");
      const { result } = await start(tool, [planned], { interceptors });
      assert.deepEqual(
        asked.map((request) => [request.callId, firstIdsIn(request)]),
        [
          ["a", ["x"]],
          ["b", ["x"]],
        ],
      );
      assert.deepEqual([idsOf(ran), result.context.openWrites], [["x", "a"], undefined]);
    });
  }

  test("also when the yes lets the next message repeat the write", async () => {
    const { tool, ran } = mailer([lost], {}, { executionMode: "sequential" });
    const { interceptors, asked } = answering("allow", "allow");
    await start(tool, [planned, email("later", ZED)], { interceptors });
    assert.deepEqual([asked.length, idsOf(ran)], [2, ["x", "a", "b", "later"]]);
  });

  describe("after a pause", () => {
    const ask: Interceptors = {
      beforeToolCall: ({ callId }) =>
        callId === "b" ? { decision: "ask", reason: "Emails need a yes." } : { decision: "allow" },
    };
    const yes = (result: RunResult, callId: string) => {
      const requestId = pendingOf(result).find((request) => request.callId === callId)?.id ?? "";
      return { resolutions: [{ requestId, decision: "allow" as const }] };
    };
    const paused = async () => {
      const { tool, ran } = mailer([lost], {}, { executionMode: "sequential" });
      // The gate asks about "b" before "x" has run, so that request doesn't show the write.
      const { result } = await start(tool, [planned], { interactive: true, interceptors: ask });
      assert.deepEqual(pendingOf(result).map(firstIdsIn), [["x"], undefined]);
      return { tool, ran, result };
    };

    test("when one answer allows both calls, but the second request didn't show the write", async () => {
      const { tool, ran, result } = await paused();
      const resolutions = ["a", "b"].flatMap((callId) => yes(result, callId).resolutions);
      const again = await resumed(tool, result.context, { resolutions, interceptors: ask });
      assert.deepEqual([idsOf(ran), firstIdsIn(pendingOf(again.result)[0])], [["x", "a"], ["x"]]);
    });

    test("when the two answers come one after the other", async () => {
      const { tool, ran, result } = await paused();
      const once = await resumed(tool, result.context, { ...yes(result, "a"), interceptors: ask });
      const twice = await resumed(tool, once.result.context, { ...yes(once.result, "b"), interceptors: ask });
      assert.deepEqual([idsOf(ran), firstIdsIn(pendingOf(twice.result)[0])], [["x", "a"], ["x"]]);
      const last = await resumed(tool, twice.result.context, { ...yes(twice.result, "b"), interceptors: ask });
      assert.deepEqual([idsOf(ran), last.result.context.openWrites], [["x", "a", "b"], undefined]);
    });
  });

  test("and the write no longer counts towards the limit, but still holds the call that repeats it", async () => {
    const openWrites = Array.from(
      { length: 99 },
      (_, index): OpenWrite => ({
        callId: `m${index}`,
        tool: operation,
        input: { to: `person ${index}` },
        outcome: "unknown",
        retry: "reconcile_first",
        at: "2026-12-29T00:00:00.000Z",
      }),
    );
    const comparing = { safeToRepeat: (first: Input, second: Input) => first.to !== second.to };
    const { tool, ran } = mailer([lost], comparing, { executionMode: "sequential" });
    const { interceptors, asked } = answering("allow", "deny");
    const { result } = await start(tool, [planned], { openWrites, interceptors });
    assert.deepEqual(
      asked.map(({ callId, repeatOf }) => [callId, repeatOf?.length]),
      [
        ["a", 100],
        ["b", 1],
      ],
    );
    assert.deepEqual([idsOf(ran), result.context.openWrites], [["x", "a"], undefined]);
  });
});

describe("a tool has 100 open writes", () => {
  const openWrites = Array.from({ length: 100 }, (_, index): OpenWrite & { input: Input } => ({
    callId: `m${index}`,
    tool: operation,
    input: { to: `person ${index} ${"x".repeat(1000)}` },
    outcome: "unknown",
    retry: "reconcile_first",
    at: "2026-12-29T00:00:00.000Z",
  }));
  const allDifferent = { safeToRepeat: (first: Input, second: Input) => first.to !== second.to };

  test("the next call is refused when nobody can be asked, and none is dropped", async () => {
    const { tool, ran } = mailer([], allDifferent);
    const { events, result } = await start(tool, [email("c1")], { openWrites });
    assert.deepEqual([ran.length, reasonOf(events, "c1")], [0, "POSSIBLE_REPEAT"]);
    assert.deepEqual(result.context.openWrites, openWrites);
  });

  test("one signed question shows them all, and its yes clears them once the call starts", async () => {
    const { tool, ran } = mailer([], allDifferent);
    const { result } = await start(tool, [email("c1")], { openWrites, interactive: true });
    const [request] = pendingOf(result);
    assert.equal(request?.repeatOf?.length, 100);
    const resolutions = [{ requestId: request?.id ?? "", decision: "allow" as const }];

    const denied = await resumed(tool, result.context, { resolutions, recheck: async () => ({ deny: "Closed." }) });
    assert.deepEqual([ran.length, denied.result.context.openWrites?.length], [0, 100]);

    const allowed = await resumed(tool, result.context, { resolutions }, [email("c2", BOB)]);
    assert.deepEqual([idsOf(ran), allowed.result.context.openWrites], [["c1", "c2"], undefined]);
  });

  describe("a look-up finds a write that the call doesn't repeat", () => {
    const [first] = openWrites;
    assert.ok(first);
    const lookUp: NonNullable<ToolEffect<Input>["lookUp"]> = async (input) =>
      writeOutcome({ kind: input.to === first.input.to ? "applied" : "unknown", operation, next });
    const news = /^A look-up showed that these earlier send_email calls did take effect: m0\./;

    test("so the call's own result tells the agent at once, and the write leaves the list", async () => {
      const { tool, ran } = mailer([], { ...allDifferent, lookUp });
      const { result } = await start(tool, [email("c1"), email("c2", first.input)], { openWrites });
      assert.match(textOf(result, "c1"), news);
      assert.match(textOf(result, "c1"), /Sent to ada\.$/);
      // The agent has read of the first email, so it may send that one anew.
      assert.doesNotMatch(textOf(result, "c2"), news);
      assert.deepEqual([idsOf(ran), result.context.openWrites?.length], [["c1", "c2"], 99]);
    });

    test("and another call of the same message, planned before the agent knew, is still stopped", async () => {
      const { tool, ran } = mailer([], { ...allDifferent, lookUp });
      const planned = calls([operation, ADA, "c1"], [operation, first.input, "c2"]);
      const { events } = await start(tool, [planned], { openWrites });
      assert.deepEqual([idsOf(ran), reasonOf(events, "c2")], [["c1"], "FIRST_WRITE_FOUND"]);
    });

    test("also when the call is refused, and when a person answers it after a pause", async () => {
      const oneMore = [...openWrites, { ...first, callId: "m100", input: { to: "one more" } }];
      const { tool } = mailer([], { ...allDifferent, lookUp });
      const refused = await start(tool, [email("c1")], { openWrites: oneMore });
      assert.match(textOf(refused.result, "c1"), news);
      assert.equal(reasonOf(refused.events, "c1"), "POSSIBLE_REPEAT");

      const { result } = await start(tool, [email("c1")], { openWrites: oneMore, interactive: true });
      assert.equal(result.context.openWrites?.[0]?.settled, "found");
      const resolutions = [{ requestId: pendingOf(result)[0]?.id ?? "", decision: "deny" as const }];
      const denied = await resumed(tool, result.context, { resolutions });
      assert.match(textOf(denied.result, "c1"), news);
      assert.equal(denied.result.context.openWrites?.length, 100);
    });
  });

  test("a yes doesn't settle a write that was found while the person decided", async () => {
    const [first] = openWrites;
    assert.ok(first);
    let answers = 0;
    // The first look-up of each write gives no answer, so a person is asked. The later ones find it.
    const lookUp = async () => {
      answers += 1;
      return writeOutcome({ kind: answers > 100 ? "applied" : "unknown", operation, next });
    };
    const { tool, ran } = mailer([], { ...allDifferent, lookUp }, { executionMode: "sequential" });
    const gate: Interceptors = { beforeToolCall: () => ({ decision: "allow" }) };
    const { interceptors } = answering("allow");
    const planned = calls([operation, ADA, "c1"], [operation, first.input, "c2"]);
    const { events, result } = await start(tool, [planned], {
      openWrites,
      interceptors: composeInterceptors(gate, interceptors),
    });
    assert.deepEqual([idsOf(ran), reasonOf(events, "c2")], [["c1"], "FIRST_WRITE_FOUND"]);
    // The yes to the first call covers no call that repeats a write, so only that write is looked up again.
    assert.equal(answers, 101);
    assert.equal(result.context.openWrites, undefined);
  });

  test("a write that a yes has settled takes no room, although it still holds the message's other calls", async () => {
    const { tool, ran } = mailer([lost], allDifferent, { executionMode: "sequential" });
    const { interceptors, asked } = answering("allow");
    const [first, ...others] = openWrites.slice(0, 99);
    // "c1" repeats the first write and is lost too, so 99 writes are open when "c2" starts.
    const planned = calls([operation, first?.input, "c1"], [operation, ADA, "c2"]);
    const { result } = await start(tool, [planned], { openWrites: openWrites.slice(0, 99), interceptors });
    assert.deepEqual([asked.map(firstIdsIn), idsOf(ran)], [[["m0"]], ["c1", "c2"]]);
    assert.equal(result.context.openWrites?.length, others.length + 1);
  });

  describe("a yes at the limit", () => {
    const [first] = openWrites;
    assert.ok(first);
    const CAROL = { to: "carol" };
    // c1 and c2 repeat nothing, and c3 repeats the first open write.
    const planned = calls([operation, ADA, "c1"], [operation, CAROL, "c2"], [operation, first.input, "c3"]);
    const yesTo = (request: { readonly id: string } | undefined) => ({
      resolutions: [{ requestId: request?.id ?? "", decision: "allow" as const }],
    });
    const waitingIn = ({ context }: RunResult) => context.pending?.map(({ callId }) => callId);

    test("covers the other calls of the message that repeat nothing, but not one that does", async () => {
      const { tool, ran } = mailer([], allDifferent);
      const { interceptors, asked } = answering("allow", "deny");
      const { result } = await start(tool, [planned], { openWrites, interceptors });
      assert.deepEqual(
        asked.map(({ callId, repeatOf }) => [callId, repeatOf?.length]),
        [
          ["c1", 100],
          ["c3", 1],
        ],
      );
      assert.deepEqual([idsOf(ran), result.context.openWrites], [["c1", "c2"], undefined]);
    });

    test("covers them after a pause too, without an answer of their own", async () => {
      const { tool, ran } = mailer([], allDifferent);
      const { result } = await start(tool, [planned], { openWrites, interactive: true });
      const again = await resumed(tool, result.context, yesTo(pendingOf(result)[0]));
      assert.deepEqual([idsOf(ran), waitingIn(again.result)], [["c1", "c2"], ["c3"]]);
      assert.equal(again.result.stopReason, "awaiting_approval");
      assert.deepEqual(pendingOf(again.result)[0], pendingOf(result)[2]);
    });

    test("doesn't cover a call that repeats the allowed one, whose outcome is unknown too", async () => {
      const { tool, ran } = mailer([lost], allDifferent);
      const twice = calls([operation, ADA, "c1"], [operation, ADA, "c2"]);
      const { result } = await start(tool, [twice], { openWrites, interactive: true });
      const again = await resumed(tool, result.context, { ...yesTo(pendingOf(result)[0]), interactive: false });
      assert.deepEqual([idsOf(ran), firstIdsIn(pendingOf(again.result)[0])], [["c1"], ["c1"]]);
    });

    test("covers nothing when the person denied that call, or when the run refused the yes", async () => {
      let total = 0;
      const approvalCard = () => buildCanonicalApprovalCard({ action: "send", merchantOrTarget: `list ${total}` });
      const { tool, ran } = mailer([], allDifferent);
      const { result } = await start(tool, [planned], { openWrites, interactive: true, approvalCard });
      const one = pendingOf(result)[0]?.id ?? "";
      const resolutions = [{ requestId: one, decision: "deny" as const }];
      const denied = await resumed(tool, result.context, { resolutions, approvalCard });
      assert.deepEqual(waitingIn(denied.result), ["c2", "c3"]);
      total = 1;
      const refused = await resumed(tool, result.context, { ...yesTo({ id: one }), approvalCard });
      assert.deepEqual([idsOf(ran), waitingIn(refused.result)], [[], ["c1", "c2", "c3"]]);
    });

    test("covers nothing when the card changed after an answer inside the run", async () => {
      let total = 0;
      const approvalCard = () => buildCanonicalApprovalCard({ action: "send", merchantOrTarget: `list ${total}` });
      const { tool, ran } = mailer([], allDifferent);
      const asked: string[] = [];
      const interceptors = blockingApprovals(async (request) => {
        asked.push(request.callId);
        total += 1;
        return { requestId: request.id, decision: "allow" };
      });
      const both = calls([operation, ADA, "c1"], [operation, CAROL, "c2"]);
      await start(tool, [both], { openWrites, interceptors, approvalCard });
      assert.deepEqual([asked, idsOf(ran)], [["c1", "c2"], []]);
    });

    test("doesn't cover a call that the person denied", async () => {
      const { tool, ran } = mailer([], allDifferent);
      const { result } = await start(tool, [planned], { openWrites, interactive: true });
      const [one, two] = pendingOf(result);
      const { resolutions } = yesTo(one);
      const no = { requestId: two?.id ?? "", decision: "deny" as const };
      await resumed(tool, result.context, { resolutions: [...resolutions, no] });
      assert.deepEqual(idsOf(ran), ["c1"]);
    });

    test("doesn't cover a repeating call in a later resume, when an earlier one has cleared the list", async () => {
      const { tool, ran } = mailer([], allDifferent);
      const two = calls([operation, ADA, "c1"], [operation, first.input, "c2"], [operation, first.input, "c3"]);
      const { result } = await start(tool, [two], { openWrites, interactive: true });
      const once = await resumed(tool, result.context, yesTo(pendingOf(result)[0]));
      // The list keeps the one write that the waiting calls may repeat.
      assert.deepEqual([idsOf(ran), once.result.context.openWrites], [["c1"], [first]]);
      const twice = await resumed(tool, once.result.context, yesTo(pendingOf(once.result)[0]));
      assert.deepEqual([idsOf(ran), waitingIn(twice.result)], [["c1", "c2"], ["c3"]]);
    });

    test("doesn't cover the next message when the allowed call never started", async () => {
      const { tool, ran } = mailer([], allDifferent);
      const { interceptors, asked } = answering("allow", "deny");
      const gate: Interceptors = {
        beforeToolCall: () => ({ decision: "allow", recheck: async () => ({ deny: "Closed." }) }),
      };
      await start(tool, [email("c1"), email("c2", CAROL)], {
        openWrites,
        interceptors: composeInterceptors(gate, interceptors),
      });
      assert.deepEqual([idsOf(ran), asked.length], [[], 2]);
    });

    test("leaves a covered call to its gate and to current policy", async () => {
      const { tool, ran } = mailer([], allDifferent);
      const pausedBy = async (interceptors: Interceptors) =>
        (await start(tool, [planned], { openWrites, interactive: true, interceptors })).result;

      // The gate gives no reason of its own, so its question looks like the limit's.
      const asks: Interceptors = {
        beforeToolCall: ({ callId }) => ({ decision: callId === "c2" ? "ask" : "allow" }),
      };
      const asked = await pausedBy(asks);
      const again = await resumed(tool, asked.context, { ...yesTo(pendingOf(asked)[0]), interceptors: asks });
      assert.deepEqual([idsOf(ran), waitingIn(again.result)], [["c1"], ["c2", "c3"]]);

      const allowed = await pausedBy({});
      const recheck: ContinueOptions["recheck"] = async ({ callId }) =>
        callId === "c2" ? { deny: "Closed." } : "allow";
      const checked = await resumed(tool, allowed.context, { ...yesTo(pendingOf(allowed)[0]), recheck });
      assert.deepEqual(idsOf(ran), ["c1", "c1"]);
      assert.match(textOf(checked.result, "c2"), /Closed\./);
    });

    test("asks current policy about a covered call also when a person has to be asked about it after all", async () => {
      // "c2" is lost, and "c3" may repeat it.
      const { tool, ran } = mailer([sent, lost], allDifferent);
      const message = calls([operation, ADA, "c1"], [operation, CAROL, "c2"], [operation, CAROL, "c3"]);
      const { result } = await start(tool, [message], { openWrites, interactive: true });
      const gate: Interceptors = { beforeToolCall: () => ({ decision: "allow", recheck: async () => "allow" }) };
      const { interceptors, asked } = answering("allow");
      const recheck: ContinueOptions["recheck"] = async ({ callId }) =>
        callId === "c3" ? { deny: "Closed." } : "allow";
      const again = await resumed(tool, result.context, {
        ...yesTo(pendingOf(result)[0]),
        interceptors: composeInterceptors(gate, interceptors),
        recheck,
      });
      assert.deepEqual([asked.map(firstIdsIn), idsOf(ran)], [[["c2"]], ["c1", "c2"]]);
      assert.match(textOf(again.result, "c3"), /Closed\./);
    });

    test("passes a covered call's result through `afterToolCall`", async () => {
      const { tool } = mailer([], allDifferent);
      const { result } = await start(tool, [planned], { openWrites, interactive: true });
      const interceptors: Interceptors = {
        afterToolCall: ({ callId }) => ({ content: [{ type: "text", text: `Checked ${callId}.` }] }),
      };
      const again = await resumed(tool, result.context, { ...yesTo(pendingOf(result)[0]), interceptors });
      assert.equal(textOf(again.result, "c2"), "Checked c2.");
    });

    test("ends the run when a covered call's result says so", async () => {
      const ending: Execute = (input, ctx) => ({ ...(sent(input, ctx) as ToolResult), terminate: true });
      const { tool, ran } = mailer([sent, ending], allDifferent);
      const both = calls([operation, ADA, "c1"], [operation, CAROL, "c2"]);
      const { result } = await start(tool, [both], { openWrites, interactive: true });
      const again = await resumed(tool, result.context, yesTo(pendingOf(result)[0]));
      assert.deepEqual([idsOf(ran), again.result.stopReason, again.result.steps], [["c1", "c2"], "done", 0]);
    });

    test("leaves a call that the gate asked about waiting, also when the run goes on without that gate", async () => {
      const { tool, ran } = mailer([], allDifferent);
      for (const terms of [{ policyVersion: "policy-1" }, { reason: "Emails need a yes." }]) {
        const asks: Interceptors = {
          beforeToolCall: ({ callId }) => (callId === "c2" ? { decision: "ask", ...terms } : { decision: "allow" }),
        };
        const { result } = await start(tool, [planned], { openWrites, interactive: true, interceptors: asks });
        for (const interceptors of [{}, asks]) {
          const again = await resumed(tool, result.context, { ...yesTo(pendingOf(result)[0]), interceptors });
          assert.deepEqual(waitingIn(again.result), ["c2", "c3"]);
          assert.deepEqual(pendingOf(again.result)[0], pendingOf(result)[1]);
        }
      }
      assert.deepEqual(new Set(idsOf(ran)), new Set(["c1"]));
    });

    test("lets a covered call run with the input that its request signed", async () => {
      const { tool, ran } = mailer([], allDifferent);
      const both = calls([operation, ADA, "c1"], [operation, CAROL, "c2"]);
      const gate: Interceptors = {
        beforeToolCall: ({ input }) => ({ decision: "allow", input: { to: `${(input as Input).to}@example.com` } }),
      };
      const { result } = await start(tool, [both], { openWrites, interactive: true, interceptors: gate });
      await resumed(tool, result.context, { ...yesTo(pendingOf(result)[0]), interceptors: gate });
      assert.deepEqual(
        ran.map(({ input }) => input.to),
        ["ada@example.com", "carol@example.com"],
      );

      // A gate that has changed since then would send another email than the one the request shows.
      const changed: Interceptors = { beforeToolCall: () => ({ decision: "allow", input: BOB }) };
      const again = await resumed(tool, result.context, { ...yesTo(pendingOf(result)[0]), interceptors: changed });
      assert.equal(ran.length, 3);
      assert.deepEqual(waitingIn(again.result), ["c2"]);
      const announced = again.events.filter(({ type }) => type === "approval_request");
      assert.deepEqual([pendingOf(again.result)[0], announced.length], [pendingOf(result)[1], 0]);
    });
  });

  test("a look-up that never answers holds the call for one time limit, not for a hundred", async () => {
    const lookUpTimeoutMs = 200;
    const { tool } = mailer([], { ...allDifferent, lookUpTimeoutMs, lookUp: () => new Promise(() => {}) });
    const before = performance.now();
    const { events } = await start(tool, [email("c1")], { openWrites });
    assert.equal(reasonOf(events, "c1"), "POSSIBLE_REPEAT");
    assert.ok(performance.now() - before < 20 * lookUpTimeoutMs);
  });
});

describe("a yes to a call that never starts leaves the first write open", () => {
  const closed = "The office is closed.";

  test("when the gate's `recheck` or `confirm` denies the call", async () => {
    const gates: Interceptors[] = [
      {
        beforeToolCall: ({ callId }) => ({
          decision: "allow",
          recheck: async () => (callId === "c2" ? { deny: closed } : "allow"),
        }),
      },
      {
        beforeToolCall: ({ callId }) => ({
          decision: "allow",
          confirm: async () => (callId === "c2" ? { decision: "deny", reason: closed } : undefined),
        }),
      },
    ];
    for (const gate of gates) {
      const { tool, ran } = mailer([lost]);
      const { interceptors, asked } = answering("allow", "allow");
      const { result } = await start(tool, [email("c1"), email("c2"), email("c3")], {
        interceptors: composeInterceptors(gate, interceptors),
      });
      assert.match(textOf(result, "c2"), /The office is closed\./);
      assert.deepEqual(asked.map(firstIdsIn), [["c1"], ["c1"]]);
      assert.deepEqual(idsOf(ran), ["c1", "c3"]);
      assert.equal(result.context.openWrites, undefined);
    }
  });

  test("when the run is aborted before the call starts", async () => {
    const { tool, ran } = mailer([lost]);
    const abort = new AbortController();
    const { interceptors } = answering("allow");
    const gate: Interceptors = {
      beforeToolCall: () => ({
        decision: "allow",
        recheck: async () => {
          abort.abort();
          return "allow";
        },
      }),
    };
    const { result } = await start(tool, [email("c1"), email("c2")], {
      interceptors: composeInterceptors(gate, interceptors),
      signal: abort.signal,
    });
    assert.deepEqual([result.stopReason, idsOf(ran)], ["aborted", ["c1"]]);
    assert.deepEqual(
      result.context.openWrites?.map(({ callId }) => callId),
      ["c1"],
    );
  });

  test("when current policy denies the call after a pause", async () => {
    const { tool, ran } = mailer([lost]);
    const { result } = await start(tool, [email("c1"), email("c2")], { interactive: true });
    const again = await resumed(
      tool,
      result.context,
      {
        interactive: false,
        resolutions: [{ requestId: pendingOf(result)[0]?.id ?? "", decision: "allow" }],
        recheck: async () => ({ deny: closed }),
      },
      [email("c3")],
    );
    assert.match(textOf(again.result, "c2"), /The office is closed\./);
    assert.deepEqual([idsOf(ran), reasonOf(again.events, "c3")], [["c1"], "POSSIBLE_REPEAT"]);
  });
});

describe("two calls of one message", () => {
  test("the second is held when it starts after the first one's outcome is known", async () => {
    const { tool, ran } = mailer([lost], {}, { executionMode: "sequential" });
    const { interceptors, asked } = answering("allow");
    const message = calls([operation, ADA, "c1"], [operation, BOB, "c2"]);
    const { events } = await start(tool, [message], { interceptors });
    assert.deepEqual(asked.map(firstIdsIn), [["c1"]]);
    assert.deepEqual(repeatsIn(events), [["c2", "asked", "c1"]]);
    assert.deepEqual(idsOf(ran), ["c1", "c2"]);
  });

  test("the second is refused when nobody can be asked", async () => {
    const { tool, ran } = mailer([lost], {}, { executionMode: "sequential" });
    const { events } = await start(tool, [calls([operation, ADA, "c1"], [operation, BOB, "c2"])]);
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.equal(reasonOf(events, "c2"), "POSSIBLE_REPEAT");
  });

  test("the second pauses the run when a person can answer later", async () => {
    const { tool, ran } = mailer([lost], {}, { executionMode: "sequential" });
    const message = calls([operation, ADA, "c1"], [operation, BOB, "c2"]);
    const { result } = await start(tool, [message], { interactive: true });
    const [request] = pendingOf(result);
    assert.deepEqual([request?.callId, firstIdsIn(request)], ["c2", ["c1"]]);
    const resolutions = [{ requestId: request?.id ?? "", decision: "allow" as const }];
    await resumed(tool, result.context, { resolutions });
    assert.deepEqual(idsOf(ran), ["c1", "c2"]);
  });

  test("both run when they start together, because neither outcome is known yet", async () => {
    const { tool, ran } = mailer([lost, lost]);
    const { events } = await start(tool, [calls([operation, ADA, "c1"], [operation, BOB, "c2"])]);
    assert.deepEqual(idsOf(ran), ["c1", "c2"]);
    assert.deepEqual(repeatsIn(events), []);
  });

  test("a write that becomes open during a look-up holds the call as well", async () => {
    let lookUpStarted = () => {};
    const started = new Promise<void>((resolve) => {
      lookUpStarted = resolve;
    });
    let secondLost = () => {};
    const lostToo = new Promise<void>((resolve) => {
      secondLost = resolve;
    });
    const lostDuringLookUp: Execute = async () => {
      await started;
      setTimeout(secondLost);
      throw new Error("the connection dropped");
    };
    const { tool, ran } = mailer(
      [lost, lostDuringLookUp],
      {
        lookUp: async ({ to }) => {
          if (to === "bob") return writeOutcome({ kind: "unknown", operation, next });
          lookUpStarted();
          await lostToo;
          return "not_found";
        },
      },
      { resourceKey: ({ to }) => to },
    );
    const { interceptors, asked } = answering("deny");
    // c1 and c2 share a resource, so c2 looks c1 up while c3 still runs.
    const message = calls([operation, ADA, "c1"], [operation, ADA, "c2"], [operation, BOB, "c3"]);
    await start(tool, [message], { interceptors });
    assert.deepEqual(asked.map(firstIdsIn), [["c3"]]);
    assert.deepEqual(idsOf(ran), ["c1", "c3"]);
  });

  for (const slowAnswer of ["not_found", "unknown"] as const) {
    test(`a slow look-up that answers "${slowAnswer}" doesn't undo what a retry learned meanwhile`, async () => {
      const lookUpStarted = signalled();
      const retryLost = signalled();
      const behaviours: Record<string, Execute> = {
        c1: reporting({ kind: "unknown", operation, next, effectKey: "k", retry: "same_key" }),
        c2: async () => {
          await lookUpStarted.given;
          setTimeout(retryLost.give);
          throw new Error("the connection dropped");
        },
      };
      const { tool, ran } = mailer(
        Array.from({ length: 5 }, (): Execute => (input, ctx) => (behaviours[ctx.ownCallId] ?? sent)(input, ctx)),
        {
          lookUp: async () => {
            lookUpStarted.give();
            await retryLost.given;
            return slowAnswer === "unknown" ? writeOutcome({ kind: slowAnswer, operation, next }) : slowAnswer;
          },
        },
        { resourceKey: ({ to }) => to },
      );
      // c3 starts after c0 and looks c1 up, while c2 retries c1 under its key and is lost.
      const message = calls(
        [operation, BOB, "c0"],
        [operation, ADA, "c1"],
        [operation, ADA, "c2"],
        [operation, BOB, "c3"],
      );
      const { events, result } = await start(tool, [message]);
      assert.deepEqual([idsOf(ran), reasonOf(events, "c3")], [["c0", "c1", "c2"], "POSSIBLE_REPEAT"]);
      assert.deepEqual(
        result.context.openWrites?.map(({ callId, retry }) => [callId, retry]),
        [["c1", "reconcile_first"]],
      );
    });
  }

  test("a yes before the first one ran doesn't cover it", async () => {
    const { tool, ran } = mailer([lost], {}, { executionMode: "sequential" });
    const { interceptors, asked } = answering("allow", "allow", "deny");
    const gate: Interceptors = {
      beforeToolCall: () => ({ decision: "ask", reason: "Emails need a yes.", policyVersion: "policy-1" }),
    };
    const message = calls([operation, ADA, "c1"], [operation, BOB, "c2"]);
    await start(tool, [message], { interceptors: composeInterceptors(gate, interceptors) });
    assert.deepEqual(asked.map(firstIdsIn), [undefined, undefined, ["c1"]]);
    assert.deepEqual(idsOf(ran), ["c1"]);
    // The second question keeps what the gate said about the call.
    assert.equal(asked[2]?.policyVersion, "policy-1");
    assert.match(asked[2]?.reason ?? "", /^Emails need a yes\.\nAn earlier "send_email" call[^\n]*$/);
  });
});

describe("another call of the step ends it with a programmer error", () => {
  /** An app's wait that reports when it began and ends with an error when its signal fires. */
  function hangingWait() {
    let begin = () => {};
    const began = new Promise<void>((resolve) => {
      begin = resolve;
    });
    const wait = (signal: AbortSignal) => {
      begin();
      return new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
      });
    };
    return { began, wait };
  }
  /** Runs an email that is lost, the next one on the same resource, and a tool that fails the step after `began`. */
  async function besideBroken(effect: Partial<ToolEffect<Input>>, began: Promise<void>, options: Options) {
    const { tool, ran } = mailer([lost], effect, { resourceKey: () => "outbox" });
    const broken = defineTool<Input>({
      ...mailer([]).tool,
      name: "broken",
      execute: async () => {
        await began;
        return { content: "not a list" } as unknown as ToolResult;
      },
    });
    const { model } = scripted([calls([operation, ADA, "c1"], [operation, ADA, "c2"], ["broken", ADA, "b1"])]);
    const shared = { ...determinism(), signer: processSigner(), system: "Mail.", input: "Go." };
    const stream = run({ ...shared, model, tools: [tool, broken], ...options });
    const events: AgentEvent[] = [];
    await assert.rejects(async () => {
      for await (const event of stream) events.push(event);
      await stream.result;
    }, /broken/);
    assert.deepEqual(idsOf(ran), ["c1"]);
    return events;
  }

  test("so a look-up under way is stopped, and nobody is asked", async () => {
    const { began, wait } = hangingWait();
    const effect = { lookUp: async (_input: Input, { signal }: ToolContext) => wait(signal), lookUpTimeoutMs: 60_000 };
    const events = await besideBroken(effect, began, { interactive: true });
    assert.deepEqual(repeatsIn(events), []);
  });

  test("so a question that a person is reading is withdrawn", async () => {
    const { began, wait } = hangingWait();
    const interceptors = blockingApprovals((_request, { signal }) => wait(signal));
    const events = await besideBroken({}, began, { interceptors });
    assert.deepEqual(repeatsIn(events), [["c2", "asked", "c1"]]);
  });
});

describe("the tool looks the first write up", () => {
  test("a write in effect keeps the call from running, and the next one runs without a question", async () => {
    const seen: unknown[] = [];
    const { tool, ran } = mailer([lost], {
      lookUp: async (input, ctx) => {
        seen.push([input, ctx.callId, ctx.ownCallId]);
        return writeOutcome({ kind: "applied", operation, next });
      },
    });
    const { interceptors, asked } = answering();
    const { events } = await start(tool, [email("c1"), email("c2", BOB), email("c3", BOB)], { interceptors });
    assert.deepEqual(seen, [[ADA, "c1", "c2"]]);
    assert.deepEqual([idsOf(ran), asked.length], [["c1", "c3"], 0]);
    assert.equal(reasonOf(events, "c2"), "FIRST_WRITE_FOUND");
    assert.deepEqual(repeatsIn(events), [["c2", "looked_up", "c1"]]);
  });

  test("a write that isn't there lets the call run, and its result says so first", async () => {
    const { tool, ran } = mailer([lost], { lookUp: async () => "not_found" });
    const { events, result } = await start(tool, [email("c1"), email("c2")]);
    assert.deepEqual(idsOf(ran), ["c1", "c2"]);
    assert.match(
      textOf(result, "c2"),
      /^An earlier send_email call was looked up, and it is not in effect\..*Sent to ada\./,
    );
    assert.deepEqual(repeatsIn(events), [["c2", "looked_up", "c1"]]);
  });

  test("a look-up that fails or takes too long leads to the question, and the app hears why", async () => {
    const failing: [Partial<ToolEffect<Input>>, string][] = [
      [{ lookUp: () => Promise.reject(new Error("offline")) }, "offline"],
      [{ lookUpTimeoutMs: 5, lookUp: () => new Promise(() => {}) }, "the look-up took longer than 5 ms"],
    ];
    for (const [effect, message] of failing) {
      const { tool, ran } = mailer([lost], effect);
      const { interceptors, asked } = answering("deny");
      const { events } = await start(tool, [email("c1"), email("c2")], { interceptors });
      assert.deepEqual([idsOf(ran), asked.map(firstIdsIn)], [["c1"], [["c1"]]]);
      assert.deepEqual(errorsIn(events), [["lookUp", message]]);
    }
  });

  test("a real guarded write goes out once when its first try got through", async () => {
    const outbox: string[] = [];
    const { tool } = mailer([], {
      lookUp: async ({ to }) =>
        outbox.includes(to) ? writeOutcome({ kind: "applied", operation, next }) : ("not_found" as const),
    });
    const { events } = await start(guarded(tool, outbox, "reconcile_first"), [email("c1"), email("c2")]);
    assert.deepEqual(outbox, ["ada"]);
    assert.equal(reasonOf(events, "c2"), "FIRST_WRITE_FOUND");
  });
});

/** `tool`, sending through a real `guardedWrite()` to a service that recognises a key and whose first answer is lost. */
function guarded(tool: ToolDefinition<Input>, outbox: string[], retry: "same_key" | "reconcile_first") {
  const store = memoryEffectStore();
  const keys = new Set<string>();
  const execute: Execute = async (input, ctx) => ({
    content: [],
    outcome: await guardedWrite({
      store,
      scope: { tenant: "t", session: "s", branch: "b", toolCallId: ctx.callId },
      operation,
      input,
      dedupe: "idempotency_key",
      async run(key) {
        if (!keys.has(key)) outbox.push(input.to);
        keys.add(key);
        if (ctx.ownCallId === "c1") throw new Error("the connection dropped");
      },
      onError: (_error, effectKey) => writeOutcome({ kind: "unknown", operation, next, retry, effectKey }),
      toOutcome: () => writeOutcome({ kind: "applied", operation, next }),
    }),
  });
  return { ...tool, execute: async (input: Input, ctx: ToolContext) => execute(input, ctx) };
}

describe("a found write also stops the other calls that the model planned before it heard of it", () => {
  const lookUpAfter =
    (...arrived: Input[]): NonNullable<ToolEffect<Input>["lookUp"]> =>
    async ({ to }) =>
      arrived.some((input) => input.to === to) ? writeOutcome({ kind: "applied", operation, next }) : "not_found";
  const lostWrite = (callId: string, input: Input): OpenWrite => ({
    callId,
    tool: operation,
    input,
    outcome: "unknown",
    retry: "reconcile_first",
    at: "2026-12-29T00:00:00.000Z",
  });
  const context: Context = {
    system: "Mail.",
    messages: [{ role: "user", content: text("Go.").content }],
    openWrites: [lostWrite("c1", ADA), lostWrite("c2", BOB)],
  };

  for (const executionMode of ["parallel", "sequential"] as const) {
    test(`in whichever order they come, with ${executionMode} calls`, async () => {
      for (const [first, second] of [[ADA, BOB] as const, [BOB, ADA] as const]) {
        for (const arrived of [[ADA, BOB], [ADA]]) {
          const { tool, ran } = mailer([], { lookUp: lookUpAfter(...arrived) }, { executionMode });
          const planned = calls([operation, first, "c3"], [operation, second, "c4"]);
          const { events, result } = await resumed(tool, context, { interactive: false }, [planned, email("c5")]);
          assert.deepEqual(
            ["c3", "c4"].map((id) => reasonOf(events, id)),
            ["FIRST_WRITE_FOUND", "FIRST_WRITE_FOUND"],
          );
          assert.deepEqual(idsOf(ran), ["c5"]);
          assert.equal(result.context.openWrites, undefined);
        }
      }
    });
  }

  test("when the write was lost in the same message", async () => {
    const { tool, ran } = mailer([lost], { lookUp: lookUpAfter(ADA) }, { executionMode: "sequential" });
    const message = calls([operation, ADA, "c1"], [operation, BOB, "c2"], [operation, ADA, "c3"]);
    await start(tool, [message, email("c4", BOB)]);
    assert.deepEqual(idsOf(ran), ["c1", "c4"]);
  });

  test("when a person allows one of them after a pause", async () => {
    const { tool, ran } = mailer([lost], { lookUp: lookUpAfter(ADA) }, { executionMode: "sequential" });
    const gate: Interceptors = { beforeToolCall: ({ callId }) => ({ decision: callId === "c2" ? "ask" : "allow" }) };
    const message = calls([operation, ADA, "c1"], [operation, ADA, "c2"], [operation, ADA, "c3"]);
    const { events, result } = await start(tool, [message], { interceptors: gate });
    assert.equal(reasonOf(events, "c3"), "FIRST_WRITE_FOUND");
    const resolutions = [{ requestId: pendingOf(result)[0]?.id ?? "", decision: "allow" as const }];
    const again = await resumed(tool, result.context, { resolutions }, [email("c4", BOB)]);
    assert.equal(reasonOf(again.events, "c2"), "FIRST_WRITE_FOUND");
    assert.deepEqual(idsOf(ran), ["c1", "c4"]);
  });

  test("also when the run paused for a question about one of them, and the look-up for another found it", async () => {
    let lookUps = 0;
    const lookUp = async () => {
      lookUps += 1;
      return writeOutcome({ kind: lookUps === 1 ? "unknown" : "applied", operation, next });
    };
    const { tool, ran } = mailer([lost], { lookUp });
    const message = calls([operation, ADA, "c2"], [operation, ADA, "c3"]);
    const { events, result } = await start(tool, [email("c1"), message], { interactive: true });
    assert.equal(reasonOf(events, "c3"), "FIRST_WRITE_FOUND");
    assert.deepEqual(
      result.context.openWrites?.map(({ callId, settled }) => [callId, settled]),
      [["c1", "told"]],
    );

    const resolutions = [{ requestId: pendingOf(result)[0]?.id ?? "", decision: "allow" as const }];
    const again = await resumed(tool, result.context, { resolutions }, [email("c4", BOB)]);
    assert.equal(reasonOf(again.events, "c2"), "FIRST_WRITE_FOUND");
    assert.deepEqual([idsOf(ran), lookUps, again.result.context.openWrites], [["c1", "c4"], 2, undefined]);
  });

  test("but not the calls after a pause for another tool, once the model has read of the write", async () => {
    const { tool, ran } = mailer([lost], { lookUp: lookUpAfter(ADA) });
    const chat = defineTool<Input>({ ...mailer([]).tool, name: "post_chat" });
    const interceptors: Interceptors = {
      beforeToolCall: (event) => ({ decision: event.tool === "post_chat" ? "ask" : "allow" }),
    };
    const { model } = scripted([email("c1"), calls([operation, ADA, "c2"], ["post_chat", ADA, "p1"])]);
    const shared = { ...determinism(), signer: processSigner() };
    const { events, result } = await drive(
      run({ ...shared, system: "Mail.", input: "Go.", model, tools: [tool, chat], interceptors }),
    );
    assert.equal(reasonOf(events, "c2"), "FIRST_WRITE_FOUND");

    const { model: later } = scripted([email("c3", BOB), text("Done.")]);
    const resolutions = [{ requestId: pendingOf(result)[0]?.id ?? "", decision: "allow" as const }];
    await drive(continueRun(roundTrip(result.context), { ...shared, resolutions, model: later, tools: [tool, chat] }));
    assert.deepEqual(idsOf(ran), ["c1", "c3"]);
  });

  test("and in a later run, a write that no result has named yet", async () => {
    const lookUp = () => assert.fail("looked up again");
    const { tool, ran } = mailer([], { lookUp });
    const openWrites = [
      { ...lostWrite("c1", ADA), settled: "found" as const },
      { ...lostWrite("c2", BOB), settled: "told" as const },
    ];
    const { events, result } = await start(tool, [email("c3"), email("c4")], { openWrites });
    assert.equal(reasonOf(events, "c3"), "FIRST_WRITE_FOUND");
    assert.match(textOf(result, "c3"), /c1/);
    assert.doesNotMatch(textOf(result, "c3"), /c2/);
    assert.deepEqual([idsOf(ran), result.context.openWrites], [["c4"], undefined]);
  });

  test("but not an identical retry of another write under its own key", async () => {
    const { tool, ran } = mailer([], {
      lookUp: async ({ to }) => writeOutcome({ kind: to === "ada" ? "applied" : "unknown", operation, next }),
    });
    const openWrites = [lostWrite("c1", ADA), { ...lostWrite("c2", BOB), retry: "same_key" as const }];
    const planned = calls([operation, ADA, "c3"], [operation, BOB, "c4"]);
    await resumed(tool, { ...context, openWrites }, { interactive: false }, [planned]);
    assert.deepEqual(
      ran.map(({ callId, ownCallId }) => [callId, ownCallId]),
      [["c2", "c4"]],
    );
  });
});

describe("a tool whose service recognises a retry", () => {
  const retried = reporting({ kind: "unknown", operation, next, retry: "same_key", effectKey: "k1" });

  test("an identical retry gets the first call's key, without a question", async () => {
    const { tool, ran } = mailer([retried]);
    const { events } = await start(tool, [email("c1"), email("c2"), email("c3")]);
    assert.deepEqual(
      ran.map(({ callId, ownCallId }) => [callId, ownCallId]),
      [
        ["c1", "c1"],
        ["c1", "c2"],
        ["c3", "c3"],
      ],
    );
    assert.deepEqual(repeatsIn(events), [["c2", "first_key", "c1"]]);
  });

  test("a retry that the gate's `confirm` stops isn't reported as one that ran", async () => {
    const { tool, ran } = mailer([retried]);
    const interceptors: Interceptors = {
      beforeToolCall: ({ callId }) => ({
        decision: "allow",
        confirm: async () => (callId === "c1" ? undefined : { decision: "deny", reason: "The office is closed." }),
      }),
    };
    const { events } = await start(tool, [email("c1"), email("c2")], { interceptors });
    assert.deepEqual([idsOf(ran), repeatsIn(events)], [["c1"], []]);
  });

  test("a retry that stays unknown keeps the first key for the third try", async () => {
    const { tool, ran } = mailer([retried, retried]);
    await start(tool, [email("c1"), email("c2"), email("c3")]);
    assert.deepEqual(
      ran.map(({ callId }) => callId),
      ["c1", "c1", "c1"],
    );
  });

  test("an identical open call that doesn't allow it wins, in whichever order the two ended", async () => {
    for (const behaviours of [
      [lost, retried],
      [retried, lost],
    ]) {
      const { tool, ran } = mailer(behaviours);
      const { events } = await start(tool, [calls([operation, ADA, "c1"], [operation, ADA, "c2"]), email("c3")]);
      assert.deepEqual([idsOf(ran), reasonOf(events, "c3")], [["c1", "c2"], "POSSIBLE_REPEAT"]);
    }
  });

  test("another input follows the other rules", async () => {
    const { tool, ran } = mailer([retried]);
    const { events } = await start(tool, [email("c1"), email("c2", BOB)]);
    assert.deepEqual([idsOf(ran), reasonOf(events, "c2")], [["c1"], "POSSIBLE_REPEAT"]);
  });

  test("a real guarded write goes out once", async () => {
    const outbox: string[] = [];
    const tool = guarded(mailer([]).tool, outbox, "same_key");
    const { events, result } = await start(tool, [email("c1"), email("c2")]);
    assert.deepEqual(outbox, ["ada"]);
    assert.deepEqual(repeatsIn(events), [["c2", "first_key", "c1"]]);
    assert.match(textOf(result, "c2"), /^The send_email call took effect\./);
  });

  test("two identical retries at the same time share the first key, and a real guarded write goes out once", async () => {
    const outbox: string[] = [];
    const keyIds: string[] = [];
    const inner = guarded(mailer([]).tool, outbox, "same_key");
    let retriesUnderWay = 0;
    let bothStarted = () => {};
    const together = new Promise<void>((resolve) => {
      bothStarted = resolve;
    });
    const execute = async (input: Input, ctx: ToolContext) => {
      keyIds.push(ctx.callId);
      if (ctx.ownCallId !== "c1") {
        retriesUnderWay += 1;
        if (retriesUnderWay === 2) bothStarted();
        await together;
      }
      return inner.execute(input, ctx);
    };
    const retries = calls([operation, ADA, "c2"], [operation, ADA, "c3"]);
    const { events } = await start({ ...inner, execute }, [email("c1"), retries]);
    assert.deepEqual(keyIds, ["c1", "c1", "c1"]);
    assert.deepEqual(outbox, ["ada"]);
    assert.deepEqual(repeatsIn(events), [
      ["c2", "first_key", "c1"],
      ["c3", "first_key", "c1"],
    ]);
  });
});

describe("two identical retries that run one after another", () => {
  const planned = calls([operation, ADA, "c2"], [operation, ADA, "c3"]);
  const unsure = reporting({ kind: "unknown", operation, next, effectKey: "k", retry: "same_key" });
  const keysOf = (ran: readonly { callId: string; ownCallId: string }[]) =>
    ran.map(({ ownCallId, callId }) => `${ownCallId} under ${callId}`);

  for (const [name, rest] of [
    ["in a step that runs one call at a time", { executionMode: "sequential" }],
    ["on one resource", { resourceKey: () => "outbox" }],
  ] as const) {
    test(`share the first key ${name}, and a real guarded write goes out once`, async () => {
      const outbox: string[] = [];
      const { events, result } = await start(guarded(mailer([], {}, rest).tool, outbox, "same_key"), [
        email("c1"),
        planned,
      ]);
      assert.deepEqual(outbox, ["ada"]);
      assert.deepEqual(repeatsIn(events), [
        ["c2", "first_key", "c1"],
        ["c3", "first_key", "c1"],
      ]);
      assert.equal(result.context.openWrites, undefined);
    });
  }

  test("share the first key when the first retry stays unknown and still allows it", async () => {
    const { tool, ran } = mailer([unsure, unsure], {}, { executionMode: "sequential" });
    const { result } = await start(tool, [email("c1"), planned]);
    assert.deepEqual(keysOf(ran), ["c1 under c1", "c2 under c1", "c3 under c1"]);
    assert.equal(result.context.openWrites, undefined);
  });

  test("don't both run when the first retry stays unknown and no longer allows it", async () => {
    const { tool, ran } = mailer([unsure, lost], {}, { executionMode: "sequential" });
    const { events, result } = await start(tool, [email("c1"), planned]);
    assert.deepEqual([keysOf(ran), reasonOf(events, "c3")], [["c1 under c1", "c2 under c1"], "POSSIBLE_REPEAT"]);
    assert.deepEqual(
      result.context.openWrites?.map(({ callId }) => callId),
      ["c1"],
    );
  });

  test("share the first key when the second one waited for a person", async () => {
    const { tool, ran } = mailer([unsure]);
    const interceptors: Interceptors = {
      beforeToolCall: ({ callId }) => ({ decision: callId === "c3" ? "ask" : "allow" }),
    };
    const { result } = await start(tool, [email("c1"), planned], { interceptors });
    assert.deepEqual(
      result.context.openWrites?.map(({ settled }) => settled),
      ["retried"],
    );
    const resolutions = [{ requestId: pendingOf(result)[0]?.id ?? "", decision: "allow" as const }];
    const again = await resumed(tool, result.context, { resolutions });
    assert.deepEqual(keysOf(ran), ["c1 under c1", "c2 under c1", "c3 under c1"]);
    assert.equal(again.result.context.openWrites, undefined);
  });

  test("don't share it with the same email in the next message, which the model wants to send anew", async () => {
    const { tool, ran } = mailer([unsure], {}, { executionMode: "sequential" });
    await start(tool, [email("c1"), planned, email("c4")]);
    assert.deepEqual(keysOf(ran), ["c1 under c1", "c2 under c1", "c3 under c1", "c4 under c4"]);
  });
});

test("a rule that compares the inputs decides, and one that throws leads to the question", async () => {
  const { tool, ran } = mailer([lost], { safeToRepeat: (first, second) => first.to !== second.to });
  const { events } = await start(tool, [email("c1"), email("c2", BOB), email("c3")]);
  assert.deepEqual([idsOf(ran), reasonOf(events, "c3")], [["c1", "c2"], "POSSIBLE_REPEAT"]);

  const broken = mailer([lost], {
    safeToRepeat: () => {
      throw new Error("no such field");
    },
  });
  const failed = await start(broken.tool, [email("c1"), email("c2", BOB)]);
  assert.deepEqual(idsOf(broken.ran), ["c1"]);
  assert.deepEqual(errorsIn(failed.events), [["safeToRepeat", "no such field"]]);
});

describe("the run pauses for the question", () => {
  async function paused(behaviours: Execute[] = [lost]) {
    const { tool, ran } = mailer(behaviours);
    const { result } = await start(tool, [email("c1"), email("c2", BOB)], { interactive: true });
    assert.equal(result.stopReason, "awaiting_approval");
    const request = pendingOf(result)[0];
    assert.ok(request);
    return { tool, ran, context: result.context, request };
  }
  const answer = (requestId: string, decision: "allow" | "deny") => ({ resolutions: [{ requestId, decision }] });

  test("the saved context holds the open write, as plain JSON", async () => {
    const { context, request } = await paused();
    assert.deepEqual(
      context.openWrites?.map(({ callId, tool, input, outcome }) => ({ callId, tool, input, outcome })),
      [{ callId: "c1", tool: operation, input: ADA, outcome: "unknown" }],
    );
    assert.deepEqual(roundTrip(context.openWrites), context.openWrites);
    assert.deepEqual(firstIdsIn(request), ["c1"]);
  });

  test("a yes runs the call once and settles the first write", async () => {
    const { tool, ran, context, request } = await paused();
    const { events, result } = await resumed(tool, context, answer(request.id, "allow"), [email("c3")]);
    assert.equal(result.stopReason, "done");
    assert.deepEqual(idsOf(ran), ["c1", "c2", "c3"]);
    assert.deepEqual(repeatsIn(events), []);
  });

  test("a no leaves the first write open", async () => {
    const { tool, ran, context, request } = await paused();
    const { result } = await resumed(tool, context, answer(request.id, "deny"), [email("c3")]);
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.deepEqual(
      result.context.openWrites?.map(({ callId }) => callId),
      ["c1"],
    );
    assert.deepEqual(firstIdsIn(pendingOf(result)[0]), ["c1"]);
    assert.match(textOf(result, "c2"), /still not settled/);
  });

  test("a stored question that lost its earlier write no longer verifies, and the call asks again", async () => {
    const { tool, ran, context, request } = await paused();
    const { repeatOf: _dropped, ...changed } = request;
    const { events, result } = await resumed(
      tool,
      { ...context, pending: [changed as typeof request] },
      answer(request.id, "allow"),
    );
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.deepEqual(
      events.flatMap((event) => (event.type === "resolution_rejected" ? [event.cause] : [])),
      ["signature_invalid"],
    );
    assert.deepEqual(firstIdsIn(pendingOf(result)[0]), ["c1"]);
  });

  test("a yes to a request that didn't show the write asks again", async () => {
    const { tool, ran } = mailer([lost]);
    const gate: Interceptors = {
      beforeToolCall: ({ callId }) =>
        callId === "c2"
          ? { decision: "ask", reason: "Emails need a yes.", policyVersion: "policy-1" }
          : { decision: "allow" },
    };
    const message = calls([operation, ADA, "c1"], [operation, BOB, "c2"]);
    const { result } = await start(tool, [message], { interceptors: gate });
    const [request] = pendingOf(result);
    assert.equal(request?.repeatOf, undefined);
    const again = await resumed(tool, result.context, answer(request?.id ?? "", "allow"));
    assert.deepEqual(idsOf(ran), ["c1"]);
    const [asksAgain] = pendingOf(again.result);
    assert.deepEqual([firstIdsIn(asksAgain), asksAgain?.policyVersion], [["c1"], "policy-1"]);
    assert.match(asksAgain?.reason ?? "", /^Emails need a yes\.\nAn earlier "send_email" call[^\n]*$/);
    const second = pendingOf(again.result)[0]?.id ?? "";
    await resumed(tool, again.result.context, answer(second, "allow"));
    assert.deepEqual(idsOf(ran), ["c1", "c2"]);
  });

  test("a yes that is refused, because the card changed, leaves the first write open", async () => {
    const { tool, ran } = mailer([lost]);
    let total = 0;
    const approvalCard = () => buildCanonicalApprovalCard({ action: "send", merchantOrTarget: `list ${total}` });
    const { result } = await start(tool, [email("c1"), email("c2")], {
      interactive: true,
      approvalCard,
    });
    const [request] = pendingOf(result);
    total = 1;
    const again = await resumed(tool, result.context, {
      ...answer(request?.id ?? "", "allow"),
      approvalCard,
    });
    assert.deepEqual(idsOf(ran), ["c1"]);
    assert.deepEqual(firstIdsIn(pendingOf(again.result)[0]), ["c1"]);
  });

  test("a second question about a call says once why each question is asked", async () => {
    const { tool, ran } = mailer([lost, lost], {}, { executionMode: "sequential" });
    const interceptors: Interceptors = {
      beforeToolCall: ({ callId }) =>
        callId === "c1" ? { decision: "allow" } : { decision: "ask", reason: "Emails need a yes." },
    };
    const both = calls([operation, ADA, "c2"], [operation, BOB, "c3"]);
    const { result } = await start(tool, [email("c1"), both], { interceptors });
    const resolutions = pendingOf(result).map(({ id }) => ({ requestId: id, decision: "allow" as const }));
    const again = await resumed(tool, result.context, { resolutions });
    assert.deepEqual(idsOf(ran), ["c1", "c2"]);
    const [asksAgain] = pendingOf(again.result);
    assert.deepEqual([asksAgain?.callId, firstIdsIn(asksAgain)], ["c3", ["c1", "c2"]]);
    assert.match(asksAgain?.reason ?? "", /^Emails need a yes\.\n2 earlier "send_email" calls[^\n]*$/);
  });

  test("and also when a look-up has learned more of the first write since the first question", async () => {
    let lookUps = 0;
    const lookUp = async () => {
      lookUps += 1;
      return writeOutcome({ kind: lookUps === 3 ? "partial" : "unknown", operation, next });
    };
    const { tool } = mailer([lost, lost], { lookUp }, { executionMode: "sequential" });
    const gate: Interceptors = {
      beforeToolCall: ({ callId }) =>
        callId === "c1" ? { decision: "allow" } : { decision: "ask", reason: "Emails need a yes." },
    };
    const message = calls([operation, BOB, "c2"], [operation, BOB, "c3"], [operation, BOB, "c4"]);
    const { result } = await start(tool, [email("c1"), message], { interceptors: gate });
    const resolutions = pendingOf(result).map(({ id }) => ({ requestId: id, decision: "allow" as const }));
    const again = await resumed(tool, result.context, { resolutions });
    const second = pendingOf(again.result).find(({ callId }) => callId === "c3");
    assert.match(second?.reason ?? "", /^Emails need a yes\.\n2 earlier "send_email" calls[^\n]*$/);
  });

  test("and also when a later look-up lists other effects of the first write", async () => {
    let lookUps = 0;
    // Each call of the message asks about c1 after its own look-up. The effects hold what a reason must not break on.
    const lookUp = async () => {
      lookUps += 1;
      if (lookUps > 3) return writeOutcome({ kind: "unknown", operation, next });
      return writeOutcome({ kind: "partial", operation, next, applied: [`copy ${lookUps}: sent.\nThe rest waits`] });
    };
    const { tool } = mailer([lost, lost], { lookUp }, { executionMode: "sequential" });
    const gate: Interceptors = {
      beforeToolCall: ({ callId }) =>
        callId === "c1" ? { decision: "allow" } : { decision: "ask", reason: "Emails need a yes.\nAlways." },
    };
    const message = calls([operation, BOB, "c2"], [operation, BOB, "c3"], [operation, BOB, "c4"]);
    const { result } = await start(tool, [email("c1"), message], { interceptors: gate });
    const requests = pendingOf(result);
    assert.match(requests[1]?.reason ?? "", /^Emails need a yes\.\nAlways\.\nPart of .*copy 2: sent\.\nThe rest waits/);
    const resolutions = requests.map(({ id }) => ({ requestId: id, decision: "allow" as const }));
    const again = await resumed(tool, result.context, { resolutions });
    const second = pendingOf(again.result).find(({ callId }) => callId === "c3");
    assert.match(second?.reason ?? "", /^Emails need a yes\.\nAlways\.\n2 earlier "send_email" calls[^\n]*$/);
  });

  test("a changed card of one call doesn't cancel the yes to another one", async () => {
    const { tool, ran } = mailer([lost]);
    let total = 0;
    const approvalCard = ({ callId }: { callId: string }) =>
      buildCanonicalApprovalCard({ action: "send", merchantOrTarget: callId === "c2" ? `list ${total}` : "list" });
    const both = calls([operation, ADA, "c2"], [operation, BOB, "c3"]);
    const { result } = await start(tool, [email("c1"), both], { interactive: true, approvalCard });
    assert.deepEqual(pendingOf(result).map(firstIdsIn), [["c1"], ["c1"]]);
    total = 1;
    const resolutions = pendingOf(result).map(({ id }) => ({ requestId: id, decision: "allow" as const }));
    const again = await resumed(tool, result.context, { resolutions, approvalCard });
    assert.deepEqual(idsOf(ran), ["c1", "c3"]);
    assert.deepEqual(
      pendingOf(again.result).map(({ callId }) => callId),
      ["c2"],
    );
  });

  test("a context whose open writes are malformed is refused at once", async () => {
    const { tool, context } = await paused();
    for (const openWrites of ["c1", [null], [{ callId: "c1" }], [{ ...context.openWrites?.[0], outcome: "applied" }]]) {
      const { model } = scripted([text("Done.")]);
      assert.throws(
        () => continueRun({ ...context, openWrites } as never, { model, tools: [tool] }),
        /continueRun\(\) needs openWrites/,
      );
    }
  });
});

test("a yes that is refused inside the run, because the card changed, leaves the first write open", async () => {
  const { tool, ran } = mailer([lost]);
  let total = 0;
  const approvalCard = () => buildCanonicalApprovalCard({ action: "send", merchantOrTarget: `list ${total}` });
  const { interceptors, asked } = answering("allow", "deny");
  const changing = {
    ...interceptors,
    beforeToolCall: ({ callId }: { callId: string }) => ({
      decision: "allow" as const,
      // It looks again after the yes, right before the card is built once more.
      recheck: async () => {
        if (callId === "c2") total = 1;
        return "allow" as const;
      },
    }),
  };
  await start(tool, [email("c1"), email("c2"), email("c3")], { interceptors: changing, approvalCard });
  assert.deepEqual(idsOf(ran), ["c1"]);
  assert.deepEqual(asked.map(firstIdsIn), [["c1"], ["c1"]]);
});

test("a resumed call that is asked about again inside the run still goes through `recheck`", async () => {
  const { tool, ran } = mailer([lost]);
  const gate: Interceptors = { beforeToolCall: ({ callId }) => ({ decision: callId === "c2" ? "ask" : "allow" }) };
  const message = calls([operation, ADA, "c1"], [operation, BOB, "c2"]);
  const { result } = await start(tool, [message], { interceptors: gate });
  const { interceptors, asked } = answering("allow");
  const { result: resumedResult } = await resumed(tool, result.context, {
    interceptors,
    resolutions: [{ requestId: pendingOf(result)[0]?.id ?? "", decision: "allow" }],
    recheck: async ({ repeatOf }) => (repeatOf === undefined ? "allow" : { deny: "The office is closed." }),
  });
  assert.deepEqual([asked.map(firstIdsIn), idsOf(ran)], [[["c1"]], ["c1"]]);
  assert.match(textOf(resumedResult, "c2"), /The office is closed\./);
});

test("the harness can switch the check off for a run", async () => {
  const { tool, ran } = mailer([lost]);
  const interceptors = { [Symbol.for("buildanagent.repeats.off")]: true } as Interceptors;
  const { events } = await start(tool, [email("c1"), email("c2")], { interceptors });
  assert.deepEqual([idsOf(ran), repeatsIn(events)], [["c1", "c2"], []]);
});

describe("a tool runs with an input that has no JSON form", () => {
  const AT = "2026-12-29T09:00:00.000Z";
  type Timed = { readonly at: Date };

  /** A tool whose schema turns the model's text into a `Date`, and whose first call is lost. */
  function reminder(effect: Partial<ToolEffect<Timed>> = {}) {
    const ran: string[] = [];
    const tool = defineTool({
      name: "remind",
      description: "Sends a reminder.",
      inputSchema: z.object({ at: z.string().transform((value) => new Date(value)) }),
      effect: { kind: "write", ...effect },
      execute: async ({ at }, { ownCallId }) => {
        ran.push(ownCallId);
        if (ownCallId === "c1") throw new Error("the connection dropped");
        return { content: [{ type: "text", text: `Reminder at ${at.toISOString()}.` }] };
      },
    });
    return { tool: tool as unknown as ToolDefinition<Input>, ran };
  }
  const remind = (callId: string) => toolCall("remind", { at: AT }, callId);

  test("the open write survives the way through JSON, and still holds the next call", async () => {
    const { tool, ran } = reminder();
    const { result } = await start(tool, [remind("c1")]);
    assert.deepEqual(roundTrip(result.context.openWrites), result.context.openWrites);
    assert.deepEqual(
      result.context.openWrites?.map((write) => [write.callId, "input" in write]),
      [["c1", false]],
    );
    const again = await resumed(tool, result.context, { interactive: false }, [remind("c2")]);
    assert.deepEqual([ran, reasonOf(again.events, "c2")], [["c1"], "POSSIBLE_REPEAT"]);
  });

  test("the look-up gets that input in the same run, and is left out in a later one", async () => {
    const seen: unknown[] = [];
    const { tool, ran } = reminder({
      lookUp: async ({ at }) => {
        seen.push(at);
        return "not_found";
      },
    });
    const { result } = await start(tool, [remind("c1")]);
    const later = await resumed(tool, result.context, { interactive: false }, [remind("c2")]);
    assert.deepEqual([seen, reasonOf(later.events, "c2")], [[], "POSSIBLE_REPEAT"]);
    await start(tool, [remind("c1"), remind("c3")]);
    assert.deepEqual([seen, ran], [[new Date(AT)], ["c1", "c1", "c3"]]);
  });

  test("a person who is asked reads the arguments of the first call", async () => {
    const { tool: lossy } = reminder();
    const { result } = await start(lossy, [remind("c1")]);
    // The app has since changed the tool to take plain text.
    const plain = defineTool({
      name: "remind",
      description: "Sends a reminder.",
      inputSchema: { type: "object" },
      effect: { kind: "write" },
      execute: async () => ({ content: [] }),
    }) as unknown as ToolDefinition<Input>;
    const { interceptors, asked } = answering("deny");
    await resumed(plain, result.context, { interceptors }, [remind("c2")]);
    assert.deepEqual(asked[0]?.repeatOf?.[0]?.input, { at: AT });
  });

  test("a call that can't be shown to a person is refused like one that nobody can be asked about", async () => {
    const { tool, ran } = reminder();
    const { interceptors, asked } = answering("allow");
    const { events } = await start(tool, [remind("c1"), remind("c2")], { interceptors });
    assert.deepEqual([ran, asked.length, reasonOf(events, "c2")], [["c1"], 0, "POSSIBLE_REPEAT"]);
    assert.deepEqual(errorsIn(events), [["signer", "the approval request could not be signed (invalid_input)"]]);
    assert.deepEqual(repeatsIn(events), [["c2", "refused", "c1"]]);
  });

  test("a rule that compares the inputs isn't asked about an input that is gone", async () => {
    const { tool } = reminder({ safeToRepeat: () => true });
    const { result } = await start(tool, [remind("c1")]);
    const later = await resumed(tool, result.context, { interactive: false }, [remind("c2")]);
    assert.equal(reasonOf(later.events, "c2"), "POSSIBLE_REPEAT");
  });
});

describe("a run that ends without a pause", () => {
  const openIdsOf = ({ context }: RunResult) => context.openWrites?.map(({ callId }) => callId);

  test("keeps its open writes in the context, and a run that goes on from it holds the next call", async () => {
    const endings: [string, ScriptStep[], Options][] = [
      ["done", [], {}],
      ["max_steps", [], { maxSteps: 1 }],
      ["error", [{ content: [], error: { kind: "retryable", message: "offline" } }], {}],
    ];
    for (const [stopReason, steps, options] of endings) {
      const { tool, ran } = mailer([lost]);
      const { result } = await start(tool, [email("c1"), ...steps], options);
      assert.deepEqual([result.stopReason, openIdsOf(result)], [stopReason, ["c1"]]);
      const context = {
        ...result.context,
        messages: [...result.context.messages, { role: "user" as const, content: text("Go on.").content }],
      };
      const again = await resumed(tool, context, { interactive: false }, [email("c2")]);
      assert.deepEqual([idsOf(ran), reasonOf(again.events, "c2")], [["c1"], "POSSIBLE_REPEAT"]);
      assert.deepEqual(openIdsOf(again.result), ["c1"]);
    }
  });

  test("hands them to a new `run()` through its `openWrites` option", async () => {
    const { tool, ran } = mailer([lost]);
    const { result } = await start(tool, [email("c1")]);
    const { messages: history, openWrites } = roundTrip(result.context);
    const again = await start(tool, [email("c2")], { history, openWrites });
    assert.deepEqual([idsOf(ran), reasonOf(again.events, "c2")], [["c1"], "POSSIBLE_REPEAT"]);
    assert.deepEqual(openIdsOf(again.result), ["c1"]);

    const settled = await start(mailer([]).tool, [email("c3")], { history, openWrites: undefined });
    assert.equal(settled.result.context.openWrites, undefined);
  });

  test("gives no new call the id of one of them", async () => {
    const { tool, ran } = mailer([lost]);
    const { result } = await start(tool, [email("c1")]);
    const { openWrites } = result.context;
    const { interceptors } = answering("allow");
    await start(tool, [email("c1")], { openWrites, interceptors });
    assert.equal(ran.length, 2);
    assert.notEqual(ran[1]?.callId, "c1");
  });

  test("and `run()` refuses a list of another shape at once", () => {
    const { model } = scripted([text("Done.")]);
    for (const openWrites of [null, "c1", [{ callId: "c1" }]]) {
      assert.throws(
        () => run({ model, system: "", input: "Go.", openWrites } as never),
        /run\(\) needs openWrites to be the list that an earlier run saved/,
      );
    }
  });

  test("and a list that would lose its protection is refused at once too", () => {
    const { model } = scripted([text("Done.")]);
    const { tool } = mailer([]);
    const write: OpenWrite = {
      callId: "c1",
      tool: operation,
      input: ADA,
      outcome: "unknown",
      retry: "reconcile_first",
      at: "2026-12-29T00:00:00.000Z",
    };
    const starting = (openWrites: unknown) => () => run({ model, system: "", input: "Go.", openWrites } as never);
    const sparse = [write];
    sparse.length = 2;
    const refused: Record<string, unknown> = {
      "two writes with one id": [write, { ...write, tool: "send_sms" }],
      "an input without a JSON form": [{ ...write, input: { at: new Date(0) } }],
      "a hole": sparse,
      "an unknown retry rule": [{ ...write, retry: "whenever" }],
      "a rule that the outcome doesn't allow": [{ ...write, retry: "new_operation_only" }],
      "a hole among the effects": [{ ...write, applied: new Array(1) }],
      "an unknown way of being settled": [{ ...write, settled: true }],
    };
    for (const [name, openWrites] of Object.entries(refused)) {
      assert.throws(starting(openWrites), { code: "invalid_run_options" }, name);
      const context = { system: "", messages: [], openWrites } as never;
      assert.throws(() => continueRun(context, { model, tools: [tool] }), { code: "invalid_run_options" }, name);
    }
  });

  test("keeps them when it was aborted", async () => {
    const abort = new AbortController();
    const { tool } = mailer([
      () => {
        abort.abort();
        throw new Error("stopped");
      },
    ]);
    const { result } = await start(tool, [email("c1")], { signal: abort.signal });
    assert.deepEqual([result.stopReason, openIdsOf(result)], ["aborted", ["c1"]]);
  });

  test("has no `openWrites` when every write is settled", async () => {
    const { tool } = mailer([lost], { lookUp: async () => writeOutcome({ kind: "applied", operation, next }) });
    const { result } = await start(tool, [email("c1"), email("c2")]);
    assert.equal("openWrites" in result.context, false);
  });
});

test("`interactive` must be a boolean", () => {
  const { model } = scripted([text("Done.")]);
  assert.throws(
    () => run({ model, system: "", input: "Go.", interactive: "yes" as never }),
    /interactive must be a boolean/,
  );
});
