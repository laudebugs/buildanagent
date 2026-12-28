// continueRun()'s `recheck`: policy looks at each approved call right before that call runs, so it sees what the
// approved calls before it changed.
import assert from "node:assert/strict";
import {
  type AgentEvent,
  type ApprovalCardBuilder,
  type ContinueOptions,
  continueRun,
  defineTool,
  type Interceptors,
  type Recheck,
  type Resolution,
  run,
} from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { calls, pendingOf, processSigner, recordingTool, roundTrip, toolTexts } from "./resume-helpers.js";
import { drive, scripted, text } from "./run-helpers.js";

const DENIED = 'Tool call "refund" was approved, but current policy now denies it: The shop is closed.';

/** Asks about every refund. */
const gate: Interceptors = {
  beforeToolCall: (e) => (e.tool === "refund" ? { decision: "ask" } : { decision: "allow" }),
};

/** A tool that asks a person to log in at the bank each time it runs. */
const login = defineTool({
  name: "login",
  description: "Log in at the bank.",
  inputSchema: { type: "object" },
  async execute() {
    const handoff = { site: "https://bank.example", obstacle: "login", partition: "auth" } as const;
    return { content: [{ type: "text", text: "waiting" }], pause: { kind: "handoff", handoff } };
  },
});

interface Shop {
  /** Each recheck and each refund that ran, in order. */
  readonly log: string[];
  readonly options?: Partial<ContinueOptions>;
  readonly approvalCard?: ApprovalCardBuilder;
  /** The answers, by call id. Without one, a call goes on waiting. */
  readonly answers?: Readonly<Record<string, Omit<Extract<Resolution, { decision: unknown }>, "requestId">>>;
  readonly entries?: Parameters<typeof calls>;
}

const YES = { decision: "allow" } as const;
const REFUNDS: Parameters<typeof calls> = [
  ["refund", { order: 1 }, "c1"],
  ["refund", { order: 2 }, "c2"],
];

/** Pauses on `entries`, and resumes them in another process with `answers`. */
async function pauseAndResume({ log, options, approvalCard, answers = { c1: YES, c2: YES }, entries = REFUNDS }: Shop) {
  const recording = recordingTool("refund").tool;
  const refund = {
    ...recording,
    execute: (...args: Parameters<typeof recording.execute>) => {
      log.push(`refund ${args[1].callId}`);
      return recording.execute(...args);
    },
  };
  const cards = approvalCard === undefined ? {} : { approvalCard };
  const shared = { tools: [refund, login], interceptors: gate, signer: processSigner(), ...cards };
  const first = scripted([calls(...entries)]);
  const { result } = await drive(run({ model: first.model, system: "s", input: "Go.", ...shared }));
  const resolutions = pendingOf(result).flatMap(({ id, callId }) => {
    const answer = answers[callId];
    return answer === undefined ? [] : [{ requestId: id, ...answer }];
  });
  const { model } = scripted([text("Done.")]);
  const resumed = await drive(continueRun(roundTrip(result.context), { model, resolutions, ...shared, ...options }));
  return { ...resumed, texts: toolTexts(resumed.result.context.messages) };
}

/** Allows a call until a refund has run, and then says that the shop is closed. */
const closesAfterARefund =
  (log: string[]): Recheck =>
  async ({ callId }) => {
    const isClosed = log.some((line) => line.startsWith("refund"));
    log.push(`recheck ${callId}`);
    return isClosed ? { deny: "The shop is closed." } : "allow";
  };

const endedCalls = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "tool_call_end" ? [event.callId] : []));

describe("continueRun() asks recheck about each approved call right before it runs", () => {
  test("so a change that one approved call made stops the next", async () => {
    const log: string[] = [];
    const { events, texts, result } = await pauseAndResume({ log, options: { recheck: closesAfterARefund(log) } });
    assert.deepEqual(log, ["recheck c1", "refund c1", "recheck c2"]);
    assert.equal(texts.c2, DENIED);
    assert.deepEqual(endedCalls(events), ["c1", "c2"], "the results keep the model's order");
    assert.equal(result.stopReason, "done");
  });

  test("and before its card is built again", async () => {
    const log: string[] = [];
    const approvalCard: ApprovalCardBuilder = ({ callId }) => {
      log.push(`card ${callId}`);
      return { action: "refund", merchantOrTarget: "Example Shop" };
    };
    await pauseAndResume({ log, approvalCard, options: { recheck: closesAfterARefund(log) } });
    assert.deepEqual(log.slice(2), ["recheck c1", "card c1", "refund c1", "recheck c2"]);
  });

  test("and not about a call that was denied or still waits, or that a person took over", async () => {
    const log: string[] = [];
    const { result, texts } = await pauseAndResume({
      log,
      entries: [["login", {}, "c0"], ...REFUNDS, ["refund", { order: 3 }, "c3"]],
      answers: { c1: { decision: "deny" }, c3: YES },
      options: { recheck: closesAfterARefund(log) },
    });
    assert.deepEqual(log, ["recheck c3", "refund c3"]);
    assert.ok(result.stopReason === "awaiting_approval");
    assert.deepEqual(result.pending.map(({ callId }) => callId).sort(), ["c0", "c2"]);
    assert.deepEqual(Object.keys(texts).sort(), ["c1", "c3"]);
  });

  test("so an abort while policy looks at the first call leaves the second one unasked", async () => {
    const log: string[] = [];
    const abort = new AbortController();
    const recheck: Recheck = async ({ callId }) => {
      log.push(`recheck ${callId}`);
      if (callId === "c1") setTimeout(() => abort.abort(), 0);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "allow";
    };
    const { result } = await pauseAndResume({ log, options: { recheck, signal: abort.signal } });
    assert.equal(result.stopReason, "aborted");
    assert.deepEqual(log, ["recheck c1"]);
  });

  test("and an abort ends the wait for a recheck that never answers", async () => {
    const log: string[] = [];
    const abort = new AbortController();
    const recheck = () => {
      setTimeout(() => abort.abort(), 5);
      return new Promise<never>(() => {});
    };
    const { result } = await pauseAndResume({ log, options: { recheck, signal: abort.signal } });
    assert.equal(result.stopReason, "aborted");
    assert.deepEqual(log, []);
  });

  test("and one that throws denies its own call alone", async () => {
    const log: string[] = [];
    const recheck: Recheck = async ({ callId }) => {
      if (callId === "c1") throw new Error("the policy store is down");
      return "allow";
    };
    const { events, texts } = await pauseAndResume({ log, options: { recheck } });
    assert.deepEqual(log, ["refund c2"]);
    assert.match(texts.c1 ?? "", /current policy now denies it: the policy check failed/);
    assert.equal(events.filter((event) => event.type === "hook_error" && event.hook === "recheck").length, 1);
  });
});

test("a question that is asked again gets no 'was not run' result when a later call's gate ends the run", async () => {
  const ask = defineTool({
    name: "ask",
    description: "Asks the user a question.",
    inputSchema: { type: "object" },
    async execute() {
      const pause = { kind: "clarification", question: "Which size?" } as const;
      return { content: [{ type: "text", text: "waiting" }], pause };
    },
  });
  const signer = processSigner();
  const shared = { tools: [ask], signer };
  const { model } = scripted([calls(["ask", {}, "c1"], ["ask", {}, "c2"])]);
  const asked = await run({ ...shared, model, system: "s", input: "go" }).result;
  assert.equal(asked.stopReason, "clarification_requested");
  const resolutions = pendingOf(asked).map(({ id }) => ({ requestId: id, answer: "M" }));
  const events: AgentEvent[] = [];
  const resumed = continueRun(roundTrip(asked.context), {
    ...shared,
    model: scripted([]).model,
    resolutions,
    signer: { ...signer, verify: async () => false },
    // The gate of the second call returns nothing, which is a programmer error.
    interceptors: { beforeToolCall: ({ callId }) => (callId === "c1" ? { decision: "allow" } : (undefined as never)) },
    observers: [(event) => void events.push(event)],
  });
  await assert.rejects(resumed.result, /beforeToolCall/);
  assert.deepEqual(
    events.filter(({ type }) => type === "tool_call_end"),
    [],
  );
});
