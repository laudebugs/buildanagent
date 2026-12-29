// The app hears how each handoff ended through onHandoffEnd: once per handoff, whatever stops the run around it.
import assert from "node:assert/strict";
import {
  type AgentEvent,
  type ContinueOptions,
  continueRun,
  defineTool,
  type HandoffCheck,
  type HandoffDetails,
  type HandoffEnd,
  type HandoffEndDetails,
  type Interceptors,
  isSdkError,
  type Resolution,
  run,
  type ToolResult,
} from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { calls, pendingOf, processSigner, roundTrip, spyGate, toolTexts } from "./resume-helpers.js";
import { determinism, drive, scripted, text } from "./run-helpers.js";

const BANK: HandoffDetails = { site: "https://bank.example", obstacle: "login", partition: "auth" };
const UNSIGNABLE: HandoffDetails = { ...BANK, site: "http://bank.example" };
const WAITING = [{ type: "text" as const, text: "waiting for the person" }];

const handingOver = (handoff: HandoffDetails): ToolResult => ({
  content: WAITING,
  pause: { kind: "handoff", handoff },
});

/** A tool with no input that returns `result`, or does what a function in its place does. */
function tool(name: string, result: ToolResult | (() => ToolResult | Promise<ToolResult>)) {
  return defineTool({
    name,
    description: `The ${name} tool.`,
    inputSchema: { type: "object", properties: {} },
    execute: async () => (typeof result === "function" ? result() : result),
  });
}

/** A step that calls each named tool: the first call's id is `c1`. */
const step = (...names: string[]) =>
  calls(...names.map((name, index): [string, unknown, string] => [name, {}, `c${index + 1}`]));

/** Collects what the app's function hears. */
function listener() {
  const ends: HandoffEnd[] = [];
  return { ends, onHandoffEnd: (end: HandoffEnd) => void ends.push(end) };
}

type Options = Partial<ContinueOptions>;

/** Starts a run whose first step calls `names`, with `tools`. */
function start(tools: ReturnType<typeof tool>[], names: string[], options: Options = {}) {
  const { model, adapter } = scripted([step(...names), text("I could not check out.")]);
  const started = run({
    model,
    system: "s",
    input: "Buy it.",
    tools,
    signer: processSigner(),
    ...determinism(),
    ...options,
  });
  return { started, adapter, tools };
}

/** Runs one checkout that waits for a person, and gives a function that answers it in a new run. */
async function waiting(options: Options = {}) {
  const tools = [tool("checkout", handingOver(BANK))];
  const paused = await drive(start(tools, ["checkout"], options).started);
  const [request] = pendingOf(paused.result);
  assert.ok(request);
  const answer = async (report: "finished" | "cancelled", more: Options = {}) => {
    const { model, adapter } = scripted([text("Done.")]);
    const resolutions: Resolution[] = [{ requestId: request.id, report }];
    const settings = { model, tools, signer: processSigner(), resolutions, ...determinism() };
    const driven = await drive(continueRun(roundTrip(paused.result.context), { ...settings, ...options, ...more }));
    return { ...driven, adapter };
  };
  return { request, answer };
}

const hookErrorsOf = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "hook_error" ? [[event.hook, event.error]] : []));

describe("a person's report", () => {
  const throws: HandoffCheck = async () => {
    throw new Error("the shop is down");
  };
  test.each<["finished" | "cancelled", string, HandoffCheck | undefined, HandoffEnd["ending"]]>([
    ["finished", "confirms it", async () => "confirmed", "confirmed"],
    ["finished", "refutes it", async () => "not_done", "not_done"],
    ["finished", "can't tell", async () => "unknown", "unknown"],
    ["finished", "throws", throws, "unknown"],
    ["finished", "is missing", undefined, "unknown"],
    ["cancelled", "isn't asked", () => assert.fail("nobody asks after a cancel"), "cancelled"],
  ])("%s, and checkHandoff %s: the app hears the ending once", async (report, _name, checkHandoff, ending) => {
    const { ends, onHandoffEnd } = listener();
    const { request, answer } = await waiting({ onHandoffEnd });
    assert.deepEqual(ends, [], "the handoff still waits");
    await answer(report, checkHandoff === undefined ? {} : { checkHandoff });
    assert.deepEqual(ends, [{ callId: "c1", tool: "checkout", handoff: BANK, handoffId: request.id, ending }]);
  });

  test("the function gets the app and a signal, and can change nothing", async () => {
    const app = { customer: "u1" };
    const seen: [HandoffEnd, HandoffEndDetails][] = [];
    const { answer } = await waiting({ app, onHandoffEnd: (...args) => void seen.push(args) });
    await answer("cancelled");
    const [end, details] = seen[0] as [HandoffEnd, HandoffEndDetails];
    assert.equal(details.app, app);
    assert.equal(details.signal.aborted, false);
    assert.ok(Object.isFrozen(end) && Object.isFrozen(end.handoff) && Object.isFrozen(details));
  });

  test("the run waits for the function before the call has a result and the model goes on", async () => {
    const log: string[] = [];
    const { answer } = await waiting();
    await answer("cancelled", {
      observers: [(event) => void log.push(event.type)],
      onHandoffEnd: async () => {
        log.push("told");
        await new Promise((resolve) => setImmediate(resolve));
        log.push("unlocked");
      },
    });
    const parts = log.filter((entry) => ["told", "unlocked", "tool_call_end", "model_call_start"].includes(entry));
    assert.deepEqual(parts, ["told", "unlocked", "tool_call_end", "model_call_start"]);
  });

  test.each<[string, () => void | Promise<void>]>([
    [
      "throws",
      () => {
        throw new Error("no window");
      },
    ],
    ["rejects", () => Promise.reject(new Error("no window"))],
  ])("a function that %s gives a hook_error, and the model reads the same text", async (_name, onHandoffEnd) => {
    const { answer } = await waiting();
    const quiet = await answer("cancelled");
    const failed = await answer("cancelled", { onHandoffEnd });
    assert.deepEqual(hookErrorsOf(failed.events), [["onHandoffEnd", "no window"]]);
    const read = (adapter: typeof quiet.adapter) => toolTexts(adapter.calls[0]?.context.messages ?? []).c1;
    assert.equal(read(failed.adapter), read(quiet.adapter));
    assert.equal(failed.result.stopReason, "done");
  });

  test("a run stopped before it resumes still tells the app, with unknown", async () => {
    const { ends, onHandoffEnd } = listener();
    const { answer } = await waiting({ onHandoffEnd });
    const { result } = await answer("finished", { signal: AbortSignal.abort() });
    assert.equal(result.stopReason, "aborted");
    assert.deepEqual(
      ends.map(({ ending }) => ending),
      ["unknown"],
    );
  });

  test("a run stopped while checkHandoff hangs tells the app once, with unknown", async () => {
    const { ends, onHandoffEnd } = listener();
    const stop = new AbortController();
    const checkHandoff: HandoffCheck = () => {
      queueMicrotask(() => stop.abort());
      return new Promise(() => {});
    };
    const { answer } = await waiting({ onHandoffEnd });
    await answer("finished", { checkHandoff, signal: stop.signal });
    assert.deepEqual(
      ends.map(({ ending }) => ending),
      ["unknown"],
    );
  });

  test("a function that never answers doesn't hold a stopped run", async () => {
    const stop = new AbortController();
    const { answer } = await waiting();
    const { result, events } = await answer("cancelled", {
      signal: stop.signal,
      onHandoffEnd: () => {
        queueMicrotask(() => stop.abort());
        return new Promise(() => {});
      },
    });
    assert.equal(result.stopReason, "aborted");
    assert.deepEqual(hookErrorsOf(events), []);
  });

  test("an answer that doesn't fit ends nothing, so the app hears nothing", async () => {
    const { ends, onHandoffEnd } = listener();
    const { request, answer } = await waiting({ onHandoffEnd });
    const { result } = await answer("finished", { resolutions: [{ requestId: request.id, decision: "deny" }] });
    assert.equal(result.stopReason, "awaiting_handoff");
    assert.deepEqual(ends, []);
  });

  test("a value that is no function is refused", () => {
    const start = () => run({ ...scripted([]), system: "s", input: "Hi", onHandoffEnd: "yes" as never });
    assert.throws(start, (error) => isSdkError(error) && error.code === "invalid_run_options");
  });
});

describe("a handoff that nobody is asked about", () => {
  /** What the app hears, without the handoff's id, which is random unless a test sets it. */
  const withoutIds = (ends: readonly HandoffEnd[]) => ends.map(({ handoffId: _id, ...end }) => end);
  const UNASKED = { callId: "c1", tool: "checkout", handoff: BANK, ending: "not_asked" };

  test("a request that can't be signed", async () => {
    const { ends, onHandoffEnd } = listener();
    const checkout = tool("checkout", handingOver(UNSIGNABLE));
    const { result } = await drive(start([checkout], ["checkout"], { onHandoffEnd }).started);
    assert.equal(result.stopReason, "done");
    assert.deepEqual(withoutIds(ends), [{ ...UNASKED, handoff: UNSIGNABLE }]);
  });

  test.each([undefined, null])("a handoff whose details are %s", async (missing) => {
    const { ends, onHandoffEnd } = listener();
    const checkout = tool("checkout", handingOver(missing as never));
    const { result } = await drive(start([checkout], ["checkout"], { onHandoffEnd }).started);
    assert.equal(result.stopReason, "done");
    assert.deepEqual(withoutIds(ends), [{ ...UNASKED, handoff: missing }]);
  });

  test("a handoff whose id the app's idGenerator can't make: the call is blocked, and the app hears of it", async () => {
    const { ends, onHandoffEnd } = listener();
    let made = 0;
    const idGenerator = () => {
      made += 1;
      if (made > 1) throw new Error("no more ids");
      return "run";
    };
    const checkout = tool("checkout", handingOver(BANK));
    const { result, events } = await drive(start([checkout], ["checkout"], { onHandoffEnd, idGenerator }).started);
    assert.equal(result.stopReason, "done");
    assert.ok(events.some((event) => event.type === "hook_error" && event.hook === "signer"));
    assert.deepEqual(withoutIds(ends), [UNASKED]);
    assert.ok(ends[0]?.handoffId);
  });

  test("a request that can't be signed after the call was approved", async () => {
    const { ends, onHandoffEnd } = listener();
    const tools = [tool("refund", handingOver(UNSIGNABLE))];
    const { interceptors } = spyGate();
    const paused = await drive(start(tools, ["refund"], { interceptors, onHandoffEnd }).started);
    const requestId = pendingOf(paused.result)[0]?.id ?? "";
    const { model } = scripted([text("Done.")]);
    const resolutions: Resolution[] = [{ requestId, decision: "allow" }];
    const settings = { model, tools, signer: processSigner(), resolutions, onHandoffEnd, ...determinism() };
    await drive(continueRun(roundTrip(paused.result.context), settings));
    assert.deepEqual(withoutIds(ends), [{ ...UNASKED, tool: "refund", handoff: UNSIGNABLE }]);
  });

  test("a handoff that waits after the call was approved has not ended", async () => {
    const { ends, onHandoffEnd } = listener();
    const tools = [tool("refund", handingOver(BANK))];
    const paused = await drive(start(tools, ["refund"], spyGate()).started);
    const { model } = scripted([]);
    const resolutions: Resolution[] = [{ requestId: pendingOf(paused.result)[0]?.id ?? "", decision: "allow" }];
    const settings = { model, tools, signer: processSigner(), resolutions, onHandoffEnd, ...determinism() };
    const { result } = await drive(continueRun(roundTrip(paused.result.context), settings));
    assert.equal(result.stopReason, "awaiting_handoff");
    assert.deepEqual(ends, []);
  });

  test("another call of the step throws a programmer error, and the run still rejects with it", async () => {
    const { ends, onHandoffEnd } = listener();
    const tools = [tool("checkout", handingOver(BANK)), tool("broken", (() => ({})) as never)];
    const { started } = start(tools, ["checkout", "broken"], { onHandoffEnd });
    await assert.rejects(started.result, (error) => isSdkError(error) && error.code === "invalid_tool_result");
    assert.deepEqual(withoutIds(ends), [UNASKED]);
  });

  test("another approved call throws a programmer error in a resumed run", async () => {
    const { ends, onHandoffEnd } = listener();
    const tools = [tool("checkout", handingOver(BANK)), tool("broken", (() => ({})) as never)];
    const interceptors: Interceptors = { beforeToolCall: () => ({ decision: "ask", reason: "a payment" }) };
    const paused = await drive(start(tools, ["checkout", "broken"], { interceptors }).started);
    const resolutions = pendingOf(paused.result).map(({ id }): Resolution => ({ requestId: id, decision: "allow" }));
    const { model } = scripted([]);
    const settings = { model, tools, signer: processSigner(), resolutions, onHandoffEnd, ...determinism() };
    const resumed = continueRun(roundTrip(paused.result.context), settings);
    await assert.rejects(resumed.result, (error) => isSdkError(error) && error.code === "invalid_tool_result");
    assert.deepEqual(withoutIds(ends), [UNASKED]);
  });

  test("the tool's own result is malformed", async () => {
    const { ends, onHandoffEnd } = listener();
    const checkout = tool("checkout", { ...handingOver(BANK), content: "waiting" as never });
    const { started } = start([checkout], ["checkout"], { onHandoffEnd });
    await assert.rejects(started.result, (error) => isSdkError(error) && error.code === "invalid_tool_result");
    assert.deepEqual(withoutIds(ends), [UNASKED]);
  });

  test.each<[string, Interceptors["afterToolCall"]]>([
    ["takes the handoff off the result", () => ({ pause: undefined }) as never],
    ["asks a question in its place", () => ({ pause: { kind: "clarification", question: "Which bank?" } })],
  ])("an afterToolCall hook %s", async (_name, afterToolCall) => {
    const { ends, onHandoffEnd } = listener();
    const checkout = tool("checkout", handingOver(BANK));
    const interceptors = { afterToolCall } as Interceptors;
    await drive(start([checkout], ["checkout"], { onHandoffEnd, interceptors }).started);
    assert.deepEqual(withoutIds(ends), [UNASKED]);
  });

  test.each<[string, HandoffDetails, Interceptors]>([
    ["whose request can't be signed", UNSIGNABLE, {}],
    [
      "that a hook replaces with a question",
      BANK,
      { afterToolCall: () => ({ pause: { kind: "clarification", question: "Which bank?" } }) },
    ],
    ["that a hook takes off", BANK, { afterToolCall: (() => ({ pause: undefined })) as never }],
  ])(
    "a handoff %s: the app hears of it before the call has a result or a new request",
    async (_name, handoff, interceptors) => {
      const log: string[] = [];
      const { started } = start([tool("checkout", handingOver(handoff))], ["checkout"], {
        interceptors,
        observers: [(event) => void log.push(event.type)],
        onHandoffEnd: async () => {
          log.push("told");
          await new Promise((resolve) => setImmediate(resolve));
          log.push("unlocked");
        },
      });
      await drive(started);
      const settled = log.findIndex((entry) => entry === "tool_call_end" || entry === "approval_request");
      assert.notEqual(settled, -1);
      assert.deepEqual(
        log.slice(0, settled).filter((entry) => entry === "told" || entry === "unlocked"),
        ["told", "unlocked"],
      );
    },
  );

  test("the results of a step stay in the model's order while the app hears of one", async () => {
    const tools = [tool("checkout", handingOver(BANK)), tool("look", { content: WAITING })];
    const interceptors = { afterToolCall: () => ({ pause: undefined }) } as unknown as Interceptors;
    const onHandoffEnd = () => new Promise<void>((resolve) => setImmediate(resolve));
    const { started } = start(tools, ["checkout", "look"], { interceptors, onHandoffEnd });
    const { events } = await drive(started);
    const ended = events.flatMap((event) => (event.type === "tool_call_end" ? [event.callId] : []));
    assert.deepEqual(ended, ["c1", "c2"]);
  });

  test("a handoff that an afterToolCall hook adds, whose request can't be signed", async () => {
    const { ends, onHandoffEnd } = listener();
    const interceptors: Interceptors = {
      afterToolCall: () => ({ pause: { kind: "handoff", handoff: UNSIGNABLE } }),
    };
    const checkout = tool("checkout", { content: WAITING });
    await drive(start([checkout], ["checkout"], { onHandoffEnd, interceptors }).started);
    assert.deepEqual(withoutIds(ends), [{ ...UNASKED, handoff: UNSIGNABLE }]);
  });

  test("a run stopped while the tool runs still asks, so the app hears nothing yet", async () => {
    const { ends, onHandoffEnd } = listener();
    const stop = new AbortController();
    const checkout = tool("checkout", () => {
      stop.abort();
      return handingOver(BANK);
    });
    const { result } = await drive(start([checkout], ["checkout"], { onHandoffEnd, signal: stop.signal }).started);
    assert.equal(result.stopReason, "awaiting_handoff");
    assert.deepEqual(ends, []);
  });

  test("beside a handoff that a person is asked about, only the other one has ended", async () => {
    const { ends, onHandoffEnd } = listener();
    const tools = [tool("checkout", handingOver(BANK)), tool("login", handingOver(UNSIGNABLE))];
    const { result } = await drive(start(tools, ["checkout", "login"], { onHandoffEnd }).started);
    assert.equal(result.stopReason, "awaiting_handoff");
    assert.deepEqual(withoutIds(ends), [{ ...UNASKED, callId: "c2", tool: "login", handoff: UNSIGNABLE }]);
  });
});

describe("the id of a handoff", () => {
  /** A checkout that hands over with `handoff` and notes in `seen` the id that it reads, twice. */
  function noting(handoff: HandoffDetails) {
    const seen: string[] = [];
    const checkout = defineTool({
      name: "checkout",
      description: "Pays.",
      inputSchema: { type: "object", properties: {} },
      execute: async (_input, ctx) => {
        seen.push(ctx.handoffId());
        assert.equal(ctx.handoffId(), seen.at(-1), "one call has one id");
        return handingOver(handoff);
      },
    });
    return { seen, checkout };
  }

  test("the tool, the request and the app see the same one", async () => {
    const { ends, onHandoffEnd } = listener();
    const { seen, checkout } = noting(BANK);
    const paused = await drive(start([checkout], ["checkout"]).started);
    const [request] = pendingOf(paused.result);
    assert.ok(request);
    assert.deepEqual(seen, [request.id]);
    const { model } = scripted([text("Done.")]);
    const resolutions: Resolution[] = [{ requestId: request.id, report: "cancelled" }];
    const settings = { model, tools: [checkout], signer: processSigner(), resolutions, onHandoffEnd, ...determinism() };
    await drive(continueRun(roundTrip(paused.result.context), settings));
    assert.deepEqual(
      ends.map(({ handoffId }) => handoffId),
      seen,
    );
  });

  test("the app sees the tool's one when nobody is asked, and when the step throws", async () => {
    const { ends, onHandoffEnd } = listener();
    const { seen, checkout } = noting(UNSIGNABLE);
    await drive(start([checkout], ["checkout"], { onHandoffEnd }).started);
    const broken = tool("broken", (() => ({})) as never);
    await assert.rejects(start([checkout, broken], ["checkout", "broken"], { onHandoffEnd }).started.result);
    assert.equal(seen.length, 2);
    assert.deepEqual(
      ends.map(({ handoffId }) => handoffId),
      seen,
    );
  });

  test("two calls of a step get two, even from an idGenerator that repeats itself", async () => {
    const { seen, checkout } = noting(BANK);
    const { result } = await drive(start([checkout], ["checkout", "checkout"], { idGenerator: () => "same" }).started);
    assert.equal(new Set(seen).size, 2);
    assert.deepEqual(
      pendingOf(result).map(({ id }) => id),
      seen,
    );
  });

  test("a question that is signed first doesn't take the id that the tool read", async () => {
    const { seen, checkout } = noting(BANK);
    const ask = tool("ask", { content: WAITING, pause: { kind: "clarification", question: "Which bank?" } });
    const ids = ["run", "handoff", "handoff"];
    const idGenerator = () => ids.shift() ?? assert.fail("a fourth id");
    const { result } = await drive(start([ask, checkout], ["ask", "checkout"], { idGenerator }).started);
    const [question, handoff] = pendingOf(result);
    assert.deepEqual(seen, ["handoff"]);
    assert.equal(handoff?.id, "handoff");
    assert.notEqual(question?.id, "handoff");
  });

  test("two runs whose calls have the same id get two", async () => {
    const { seen, checkout } = noting(BANK);
    for (let runs = 0; runs < 2; runs += 1) {
      const { model } = scripted([step("checkout")]);
      const { result } = await drive(
        run({ model, system: "s", input: "Buy it.", tools: [checkout], signer: processSigner() }),
      );
      assert.equal(pendingOf(result)[0]?.callId, "c1");
    }
    assert.equal(new Set(seen).size, 2);
  });

  test("a tool that doesn't read it takes none from the idGenerator", async () => {
    let made = 0;
    const idGenerator = () => `id-${++made}`;
    await drive(start([tool("look", { content: WAITING })], ["look"], { idGenerator }).started);
    assert.equal(made, 1, "only the run's own id");
  });
});
