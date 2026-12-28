// The handoff pause: a tool asks a person to take over the browser, the run ends with a signed request, and
// continueRun() gives the model what the app's checkHandoff function found. The person's word alone never confirms it.
import assert from "node:assert/strict";
import { type OutcomeKind, writeOutcome } from "@buildanagent/agent-safety";
import {
  type AgentEvent,
  blockingApprovals,
  type Context,
  type ContinueOptions,
  clarificationTool,
  composeInterceptors,
  continueRun,
  defineTool,
  type HandoffCheck,
  type HandoffDetails,
  type Interceptors,
  isSdkError,
  type Resolution,
  run,
  type SignedPendingRequest,
  type ToolResult,
} from "@buildanagent/sdk";
import { describe, test } from "vitest";
import {
  calls,
  otherRingSigner,
  pendingOf,
  processSigner,
  recordingTool,
  roundTrip,
  spyGate,
  toolTexts,
} from "./resume-helpers.js";
import { determinism, drive, scripted, text, typesOf } from "./run-helpers.js";

const SYSTEM = "You buy groceries.";
const BANK: HandoffDetails = { site: "https://bank.example", obstacle: "login", partition: "auth" };
const CONFIRMED =
  'The person finished the step "login" at https://bank.example, and the app confirmed it. The "checkout" call was ' +
  "not run again.";
const NOT_DONE =
  'The person said that the step "login" at https://bank.example is finished, but the app found that it was not done.';
const UNKNOWN =
  'The person said that the step "login" at https://bank.example is finished, but nobody confirmed it. Do not say ' +
  "that it succeeded or failed. Check before you try again.";
const CANCELLED =
  'The person cancelled the step "login" at https://bank.example. What they did before that is not known. Do not ' +
  "assume that nothing happened.";

/** What the checkout reported before it asked for a person, as the model reads it, for each kind of outcome. */
const REPORTED: Readonly<Record<OutcomeKind, string>> = {
  applied: "it had taken effect. Do not run it again for the same request.",
  not_applied: "it had not taken effect.",
  compensated: "it had taken effect and had then been undone.",
  partial: "it had only partly taken effect, and the rest could not be undone. Do not present it as a success.",
  unknown: "nobody knew whether it had taken effect. Check its current status before any retry.",
};
const KINDS = Object.keys(REPORTED) as OutcomeKind[];
const BEFORE = 'Before the person took over, the "checkout" call reported that';
const NOBODY_ASKED = 'The "checkout" call reported that';

/** What a checkout returns besides its pause, such as the outcome of an order it placed first. */
type Reported = Pick<ToolResult, "outcome" | "isError">;
const reporting = (kind: OutcomeKind): Reported => ({
  outcome: writeOutcome({ kind, operation: "SECRET order 1234", next: "Tell the user." }),
});

/** A checkout that stops at the given step each time it runs, and counts its runs. */
function checkoutTool(handoff: unknown = BANK, reported: Reported = {}) {
  const inputs: unknown[] = [];
  const tool = defineTool({
    name: "checkout",
    description: "Pay for the cart.",
    inputSchema: { type: "object", properties: { cart: { type: "integer" } }, required: ["cart"] },
    async execute(input) {
      inputs.push(input);
      return {
        content: [{ type: "text", text: "waiting for the person" }],
        ...reported,
        pause: { kind: "handoff", handoff: handoff as HandoffDetails },
      };
    },
  });
  return { tool, inputs };
}

type Entry = [string, unknown, string];
const CHECKOUT: Entry = ["checkout", { cart: 7 }, "c1"];

interface Start {
  readonly entries?: Entry[];
  readonly handoff?: unknown;
  readonly reported?: Reported;
  readonly app?: unknown;
  readonly interceptors?: Interceptors;
}

/** Runs one step whose calls are `entries`, with every tool the tests use. */
async function start({ entries = [CHECKOUT], handoff, reported, app, interceptors }: Start = {}) {
  const checkout = checkoutTool(handoff, reported);
  const refund = recordingTool("refund");
  const tools = [checkout.tool, refund.tool, clarificationTool()];
  const { model, adapter } = scripted([calls(...entries), text("I could not check out.")]);
  const driven = await drive(
    run({
      model,
      system: SYSTEM,
      input: "Buy the cart.",
      tools,
      signer: processSigner(),
      ...determinism(),
      ...(app === undefined ? {} : { app }),
      ...(interceptors === undefined ? {} : { interceptors }),
    }),
  );
  return { ...driven, adapter, checkout, refund, tools };
}

type Paused = Awaited<ReturnType<typeof start>>;

/** Resumes `paused` as another process would, with a model that answers once. */
async function resume(
  paused: Paused,
  resolutions: readonly Resolution[],
  options: Partial<ContinueOptions> & { readonly context?: Context } = {},
) {
  const { context = paused.result.context, ...rest } = options;
  const { model, adapter } = scripted([text("Done.")]);
  const driven = await drive(
    continueRun(roundTrip(context), {
      model,
      tools: paused.tools,
      signer: processSigner(),
      resolutions,
      ...determinism(),
      ...rest,
    }),
  );
  return { ...driven, adapter };
}

const report = (request: SignedPendingRequest | undefined, value: "finished" | "cancelled"): Resolution => ({
  requestId: request?.id ?? "",
  report: value,
  by: "ana",
});

/** The result the model read for one call: its text and whether it is an error. */
function resultFor(events: readonly AgentEvent[], callId = "c1") {
  const end = events.find((event) => event.type === "tool_call_end" && event.callId === callId);
  assert.ok(end?.type === "tool_call_end", `the call ${callId} has a result`);
  const [block] = end.result.content;
  return { text: block?.type === "text" ? block.text : undefined, isError: end.result.isError === true };
}

const causesOf = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "resolution_rejected" ? [event.cause] : []));
const hookErrorsOf = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "hook_error" ? [event.hook] : []));

describe("pausing", () => {
  test("a tool that hands off ends the run awaiting_handoff with one signed request", async () => {
    const { result, events, checkout, adapter } = await start();
    assert.equal(result.stopReason, "awaiting_handoff");
    const [request, ...others] = pendingOf(result) as [SignedPendingRequest];
    assert.equal(others.length, 0);
    assert.equal(request.kind, "handoff");
    assert.equal(request.callId, "c1");
    assert.deepEqual(request.handoff, BANK);
    assert.deepEqual(result.context.pending, [request]);
    assert.deepEqual(result.context.pendingInputs, { [request.id]: { cart: 7 } });
    assert.equal(result.context.messages.at(-1)?.role, "assistant", "the call has no result yet");
    const types = typesOf(events);
    assert.deepEqual(types.slice(types.indexOf("tool_call_start")), [
      "tool_call_start",
      "approval_request",
      "step_end",
      "agent_settled",
      "run_end",
    ]);
    assert.equal(checkout.inputs.length, 1);
    assert.equal(adapter.calls.length, 1);
  });

  test("a handoff and a question end the run once, awaiting_handoff, with both requests", async () => {
    const { result } = await start({ entries: [["ask_user", { question: "Which size?" }, "c0"], CHECKOUT] });
    assert.equal(result.stopReason, "awaiting_handoff");
    assert.deepEqual(
      pendingOf(result).map(({ callId, kind }) => [callId, kind]),
      [
        ["c0", "clarification"],
        ["c1", "handoff"],
      ],
    );
  });

  test("a handoff, a question and an approval end the run awaiting_approval, in the model's order", async () => {
    const { result } = await start({
      entries: [CHECKOUT, ["ask_user", { question: "Which size?" }, "c2"], ["refund", { order: 1 }, "c3"]],
      interceptors: spyGate().interceptors,
    });
    assert.equal(result.stopReason, "awaiting_approval");
    assert.deepEqual(
      pendingOf(result).map(({ kind }) => kind),
      ["handoff", "clarification", "approval"],
    );
  });

  test("a handoff still ends the run under blockingApprovals()", async () => {
    const handler = () => assert.fail("the handler answers approvals only");
    const { result } = await start({ interceptors: composeInterceptors(blockingApprovals(handler)) });
    assert.equal(result.stopReason, "awaiting_handoff");
  });

  test.each([
    ["an http site", { ...BANK, site: "http://bank.example" }],
    ["no details", undefined],
  ])("a handoff with %s asks nobody, and the model reads an error", async (_name, handoff) => {
    const { events, result } = await start({ handoff: handoff ?? null });
    assert.equal(result.stopReason, "done");
    assert.ok(!typesOf(events).includes("approval_request"));
    assert.deepEqual(hookErrorsOf(events), ["signer"]);
    const read = resultFor(events);
    assert.equal(read.isError, true);
    assert.match(read.text ?? "", /nobody was asked/);
    assert.doesNotMatch(read.text ?? "", /was not run/, "the tool did run");
  });
});

describe("resuming with the person's report", () => {
  test("finished and confirmed by the app gives the confirmed text, and never runs the call again", async () => {
    const paused = await start();
    const [request] = pendingOf(paused.result);
    const next = await resume(paused, [report(request, "finished")], { checkHandoff: async () => "confirmed" });
    assert.equal(next.result.stopReason, "done");
    assert.deepEqual(resultFor(next.events), { text: CONFIRMED, isError: false });
    assert.equal(toolTexts(next.adapter.calls[0]?.context.messages ?? []).c1, CONFIRMED);
    assert.equal(paused.checkout.inputs.length, 1);
  });

  test("the function gets the request, the call's input, the app and a signal, and can change none of them", async () => {
    const app = { customer: "u1" };
    const paused = await start({ app });
    const [request] = pendingOf(paused.result);
    const seen: Parameters<HandoffCheck>[] = [];
    const checkHandoff: HandoffCheck = async (...args) => {
      seen.push(args);
      return "confirmed";
    };
    await resume(paused, [report(request, "finished")], { checkHandoff, app });
    const [got, details] = seen[0] as Parameters<HandoffCheck>;
    assert.equal(seen.length, 1);
    assert.deepEqual(got, request);
    assert.deepEqual(details.input, { cart: 7 });
    assert.equal(details.app, app);
    assert.equal(details.signal.aborted, false);
    assert.ok(Object.isFrozen(got) && Object.isFrozen(details) && Object.isFrozen(details.input));
  });

  test("the log's outcome stays empty, because a confirmed login doesn't say what the call did", async () => {
    const paused = await start();
    const [request] = pendingOf(paused.result);
    const next = await resume(paused, [report(request, "finished")], { checkHandoff: async () => "confirmed" });
    const end = next.events.find((event) => event.type === "tool_call_end");
    assert.ok(end?.type === "tool_call_end");
    assert.ok(!("outcome" in end.result));
    assert.deepEqual(end.result.details, { requestId: request?.id, report: "finished", check: "confirmed", by: "ana" });
  });

  test("finished and refuted by the app gives the not-done text as an error", async () => {
    const paused = await start();
    const next = await resume(paused, [report(pendingOf(paused.result)[0], "finished")], {
      checkHandoff: async () => "not_done",
    });
    assert.deepEqual(resultFor(next.events), { text: NOT_DONE, isError: true });
  });

  // Untyped callers may pass a plain function, so this one throws before it returns a promise.
  const throws: HandoffCheck = () => {
    throw new Error("the shop is down");
  };
  const throwsUnprintable: HandoffCheck = () => {
    throw Object.create(null);
  };
  test.each<[string, HandoffCheck | undefined, string[]]>([
    ["no function", undefined, []],
    ["a function that answers unknown", async () => "unknown", []],
    ["a function that throws", throws, ["checkHandoff"]],
    ["a function that rejects", async (...args) => throws(...args), ["checkHandoff"]],
    ["a function that throws a value without a string form", throwsUnprintable, ["checkHandoff"]],
    ["a function that returns nothing", (() => undefined) as never, ["checkHandoff"]],
    ["a function that returns true", (() => true) as never, ["checkHandoff"]],
    ["a function that returns an outcome kind", (() => "applied") as never, ["checkHandoff"]],
    ["a function that returns a list of the word", (() => ["confirmed"]) as never, ["checkHandoff"]],
  ])("finished with %s gives the unknown text as an error", async (_name, checkHandoff, hookErrors) => {
    const paused = await start();
    const next = await resume(paused, [report(pendingOf(paused.result)[0], "finished")], {
      ...(checkHandoff === undefined ? {} : { checkHandoff }),
    });
    assert.deepEqual(resultFor(next.events), { text: UNKNOWN, isError: true });
    assert.deepEqual(hookErrorsOf(next.events), hookErrors);
    assert.equal(paused.checkout.inputs.length, 1);
  });

  test("cancelled gives the cancelled text as an error, and the function isn't called", async () => {
    const paused = await start();
    const next = await resume(paused, [report(pendingOf(paused.result)[0], "cancelled")], {
      checkHandoff: () => assert.fail("nobody asks after a cancel"),
    });
    assert.deepEqual(resultFor(next.events), { text: CANCELLED, isError: true });
    assert.deepEqual(hookErrorsOf(next.events), []);
  });

  test("a run stopped while the function hangs records unknown and ends aborted", async () => {
    const paused = await start();
    const stop = new AbortController();
    const checkHandoff: HandoffCheck = () => {
      queueMicrotask(() => stop.abort());
      return new Promise(() => {});
    };
    const next = await resume(paused, [report(pendingOf(paused.result)[0], "finished")], {
      checkHandoff,
      signal: stop.signal,
    });
    assert.equal(next.result.stopReason, "aborted");
    assert.deepEqual(resultFor(next.events), { text: UNKNOWN, isError: true });
    assert.deepEqual(hookErrorsOf(next.events), [], "a stopped run is no failure of the function");
    assert.equal(next.adapter.calls.length, 0);
  });

  test("a run stopped before it resumes records unknown without calling the function", async () => {
    const paused = await start();
    const next = await resume(paused, [report(pendingOf(paused.result)[0], "finished")], {
      checkHandoff: () => assert.fail("the run was already stopped"),
      signal: AbortSignal.abort(),
    });
    assert.equal(next.result.stopReason, "aborted");
    assert.deepEqual(resultFor(next.events), { text: UNKNOWN, isError: true });
    assert.deepEqual(hookErrorsOf(next.events), []);
  });

  test("two handoffs are checked one at a time in the model's order, and an unanswered one keeps waiting", async () => {
    const entries: Entry[] = [CHECKOUT, ["checkout", { cart: 8 }, "c2"], ["checkout", { cart: 9 }, "c3"]];
    const paused = await start({ entries });
    const [first, second, third] = pendingOf(paused.result);
    const log: string[] = [];
    const checkHandoff: HandoffCheck = async ({ callId }) => {
      log.push(`${callId} starts`);
      await Promise.resolve();
      log.push(`${callId} ends`);
      return "confirmed";
    };
    const next = await resume(paused, [report(third, "finished"), report(first, "finished")], { checkHandoff });
    assert.deepEqual(log, ["c1 starts", "c1 ends", "c3 starts", "c3 ends"]);
    assert.equal(next.result.stopReason, "awaiting_handoff");
    assert.deepEqual(pendingOf(next.result), [second]);
    assert.deepEqual(causesOf(next.events), [], "nobody answered the second, so nothing was rejected");
    assert.equal(next.adapter.calls.length, 0);
  });

  test("a tool that hands off again after its approval pauses the resumed run", async () => {
    const askAlways: Interceptors = { beforeToolCall: () => ({ decision: "ask", reason: "a payment" }) };
    const paused = await start({ interceptors: askAlways });
    const requestId = pendingOf(paused.result)[0]?.id ?? "";
    const next = await resume(paused, [{ requestId, decision: "allow" }]);
    assert.equal(next.result.stopReason, "awaiting_handoff");
    assert.equal(pendingOf(next.result)[0]?.kind, "handoff");
    assert.equal(paused.checkout.inputs.length, 1);
  });
});

describe("what the tool reported before it handed off", () => {
  test.each(KINDS)("a tool that reports %s still hands off, and the request signs the kind alone", async (kind) => {
    const { result } = await start({ reported: reporting(kind) });
    assert.equal(result.stopReason, "awaiting_handoff");
    const [request] = pendingOf(result);
    assert.equal(request?.outcome, kind);
    assert.doesNotMatch(JSON.stringify(result.context.pending), /SECRET|Tell the user/);
  });

  test("a tool that reports a plain error still hands off, and the request holds no outcome", async () => {
    const { result } = await start({ reported: { isError: true } });
    assert.equal(result.stopReason, "awaiting_handoff");
    assert.ok(!("outcome" in (pendingOf(result)[0] ?? {})));
  });

  const endings: [string, "finished" | "cancelled", HandoffCheck | undefined, string][] = [
    ["confirmed", "finished", async () => "confirmed", CONFIRMED],
    ["not done", "finished", async () => "not_done", NOT_DONE],
    ["unknown", "finished", undefined, UNKNOWN],
    ["cancelled", "cancelled", undefined, CANCELLED],
  ];
  const cases = KINDS.flatMap((kind) => endings.map((ending) => [kind, ...ending] as const));
  test.each(cases)("the model reads %s first, then the text for %s", async (kind, name, value, check, expected) => {
    const paused = await start({ reported: reporting(kind) });
    const next = await resume(paused, [report(pendingOf(paused.result)[0], value)], {
      ...(check === undefined ? {} : { checkHandoff: check }),
    });
    const read = resultFor(next.events);
    assert.deepEqual(read, { text: `${BEFORE} ${REPORTED[kind]} ${expected}`, isError: name !== "confirmed" });
    const end = next.events.find((event) => event.type === "tool_call_end");
    assert.ok(end?.type === "tool_call_end");
    assert.ok(!("outcome" in end.result), "the kind alone is no whole outcome, and the handoff proves none");
    assert.equal((end.result.details as { outcome?: unknown }).outcome, kind);
  });

  test("a handoff still reaches the person when an afterToolCall hook fails, and the result stays withheld", async () => {
    const interceptors: Interceptors = {
      afterToolCall: () => {
        throw new Error("the cleaner broke");
      },
    };
    const paused = await start({ reported: reporting("applied"), interceptors });
    assert.equal(paused.result.stopReason, "awaiting_handoff");
    assert.deepEqual(hookErrorsOf(paused.events), ["afterToolCall"]);
    const [request] = pendingOf(paused.result);
    assert.equal(request?.outcome, "applied");
    const next = await resume(paused, [report(request, "finished")], { checkHandoff: async () => "confirmed" });
    assert.equal(resultFor(next.events).text, `${BEFORE} ${REPORTED.applied} ${CONFIRMED}`);
    assert.doesNotMatch(JSON.stringify([paused.result.context, next.result.context]), /waiting for the person|SECRET/);
  });

  test("a request whose reported outcome changed, went away or appeared stops the run", async () => {
    const applied = await start({ reported: reporting("applied") });
    const [request] = pendingOf(applied.result) as [SignedPendingRequest];
    const { outcome: _outcome, ...without } = request;
    const silent = await start();
    const [bare] = pendingOf(silent.result) as [SignedPendingRequest];
    const altered: [Paused, object][] = [
      [applied, { ...request, outcome: "not_applied" }],
      [applied, { ...request, outcome: "done" }],
      [applied, without],
      [silent, { ...bare, outcome: "applied" }],
      [applied, (({ handoff: _handoff, ...rest }) => ({ ...rest, kind: "approval" }))(request)],
    ];
    for (const [paused, changed] of altered) {
      const context = { ...paused.result.context, pending: [changed as SignedPendingRequest] };
      const next = await resume(paused, [report(request, "finished")], { context });
      assert.ok(next.result.stopReason === "error");
      assert.equal(next.result.error.kind, "request_unverified");
    }
  });

  test("a handoff that can't be signed keeps the outcome, and the model reads it first", async () => {
    const reported = reporting("applied");
    const { events } = await start({ reported, handoff: { ...BANK, site: "http://bank.example" } });
    const end = events.find((event) => event.type === "tool_call_end");
    assert.ok(end?.type === "tool_call_end");
    assert.deepEqual(end.result.outcome, reported.outcome);
    assert.ok(resultFor(events).text?.startsWith(`${NOBODY_ASKED} ${REPORTED.applied} Tool "checkout" asked a person`));
  });
});

/** Runs one call of a tool that returns `result`, and lets the caller judge how the run ended. */
function runReturning(result: ToolResult, options: Partial<Parameters<typeof run>[0]> = {}) {
  const tool = defineTool({
    name: "checkout",
    description: "Pay for the cart.",
    inputSchema: { type: "object", properties: {} },
    execute: async () => result,
  });
  const { model } = scripted([calls(["checkout", {}, "c1"]), text("Done.")]);
  const setup = { model, system: SYSTEM, input: "Buy.", tools: [tool], signer: processSigner(), ...determinism() };
  return run({ ...setup, ...options });
}

test("a question that can't be signed keeps its outcome, and the model reads that the tool ran", async () => {
  const { outcome } = reporting("applied") as Required<Reported>;
  const question = { content: [], outcome, pause: { kind: "clarification", question: "Gift wrap?" } } as const;
  // Without a gate, an app that can't be bound is found only when the question is signed.
  const { events } = await drive(runReturning(question, { app: new Date(0) }));
  const end = events.find((event) => event.type === "tool_call_end");
  assert.ok(end?.type === "tool_call_end");
  assert.deepEqual(end.result.outcome, outcome);
  const unsigned =
    'Tool "checkout" asked the user a question, but its request could not be signed, so nobody was asked. Check what ' +
    "the call already did before you try again.";
  assert.deepEqual(resultFor(events), { text: `${NOBODY_ASKED} ${REPORTED.applied} ${unsigned}`, isError: true });
});

test("a question still waits only on a result that isn't an error", async () => {
  const pause = { kind: "clarification", question: "Which size?" } as const;
  const { result } = await drive(runReturning({ content: [], isError: true, pause }));
  assert.equal(result.stopReason, "done");
});

test.each(["hand_off", undefined, null])("a pause of the unknown kind %s is a programmer error", async (kind) => {
  const pause = { kind, handoff: BANK } as never;
  const invalid = (code: string) => (error: unknown) => isSdkError(error) && error.code === code;
  await assert.rejects(runReturning({ content: [], pause }).result, invalid("invalid_tool_result"));
  const interceptors: Interceptors = { afterToolCall: () => ({ pause }) };
  await assert.rejects(runReturning({ content: [] }, { interceptors }).result, invalid("invalid_hook_result"));
});

describe("an answer that doesn't fit leaves the same handoff waiting", () => {
  const misfits: [string, (id: string) => Resolution[], string][] = [
    ["an allow", (requestId) => [{ requestId, decision: "allow" }], "resolution_mismatch"],
    ["a deny", (requestId) => [{ requestId, decision: "deny" }], "resolution_mismatch"],
    ["an answer in words", (requestId) => [{ requestId, answer: "finished" }], "resolution_mismatch"],
    ["another report", (requestId) => [{ requestId, report: "done" } as never], "resolution_mismatch"],
    [
      "two reports",
      (requestId) => [
        { requestId, report: "finished" },
        { requestId, report: "cancelled" },
      ],
      "replayed",
    ],
    [
      "a report and an allow",
      (requestId) => [
        { requestId, report: "finished" },
        { requestId, decision: "allow" },
      ],
      "replayed",
    ],
  ];
  test.each(misfits)("%s", async (_name, answers, cause) => {
    const paused = await start();
    const pending = pendingOf(paused.result);
    const next = await resume(paused, answers(pending[0]?.id ?? ""), {
      checkHandoff: () => assert.fail("nothing was finished"),
    });
    assert.deepEqual(causesOf(next.events), [cause]);
    assert.equal(next.result.stopReason, "awaiting_handoff");
    assert.deepEqual(pendingOf(next.result), pending);
    assert.deepEqual(next.result.context, paused.result.context, "the context can be resumed again");
    assert.equal(paused.checkout.inputs.length, 1);
    assert.equal(next.adapter.calls.length, 0);
  });

  test("a misfit in one handoff doesn't stop the other", async () => {
    const paused = await start({ entries: [CHECKOUT, ["checkout", { cart: 8 }, "c2"]] });
    const [first, second] = pendingOf(paused.result);
    const answers = [{ requestId: first?.id ?? "", decision: "allow" } as const, report(second, "finished")];
    const next = await resume(paused, answers, { checkHandoff: async () => "confirmed" });
    assert.deepEqual(resultFor(next.events, "c2").isError, false);
    assert.deepEqual(pendingOf(next.result), [first]);
  });
});

describe("a request that changed while it waited stops the run", () => {
  type Change = (context: Context, request: SignedPendingRequest) => Context;
  const withRequest = (change: (request: SignedPendingRequest) => object): Change => {
    return (context, request) => ({ ...context, pending: [change(request) as SignedPendingRequest] });
  };
  const changes: [string, Change][] = [
    ["another site", withRequest((r) => ({ ...r, handoff: { ...BANK, site: "https://evil.example" } }))],
    ["another obstacle", withRequest((r) => ({ ...r, handoff: { ...BANK, obstacle: "payment" } }))],
    ["another profile", withRequest((r) => ({ ...r, handoff: { ...BANK, partition: "public" } }))],
    ["an added address", withRequest((r) => ({ ...r, handoff: { ...BANK, externalUrl: "https://evil.example/" } }))],
    ["the site in http", withRequest((r) => ({ ...r, handoff: { ...BANK, site: "http://bank.example" } }))],
    ["no details", withRequest(({ handoff: _handoff, ...r }) => r)],
    ["only the kind turned into an approval", withRequest((r) => ({ ...r, kind: "approval" }))],
    ["another input", (context, { id }) => ({ ...context, pendingInputs: { [id]: { cart: 8 } } })],
    ["no input", (context) => ({ ...context, pendingInputs: {} })],
  ];
  test.each(changes)("%s", async (_name, change) => {
    const paused = await start();
    const [request] = pendingOf(paused.result) as [SignedPendingRequest];
    const context = change(paused.result.context, request);
    // The report, the approval someone might click instead, and no answer at all.
    for (const answers of [
      [report(request, "finished")],
      [{ requestId: request.id, decision: "allow" } as const],
      [],
    ]) {
      const next = await resume(paused, answers, { context, checkHandoff: () => assert.fail("nothing is checked") });
      assert.ok(next.result.stopReason === "error");
      assert.equal(next.result.error.kind, "request_unverified");
      assert.deepEqual(next.result.context.pending, context.pending, "the stored request is kept");
      assert.equal(causesOf(next.events).length, 1);
      assert.ok(!typesOf(next.events).includes("approval_request"), "nothing new is signed");
      assert.equal(next.adapter.calls.length, 0);
    }
    assert.equal(paused.checkout.inputs.length, 1);
  });

  test("an approved call beside it doesn't run either", async () => {
    const paused = await start({
      entries: [["refund", { order: 1 }, "c0"], CHECKOUT],
      interceptors: spyGate().interceptors,
    });
    const [approval, handoff] = pendingOf(paused.result) as [SignedPendingRequest, SignedPendingRequest];
    const changed = { ...handoff, handoff: { ...BANK, site: "https://evil.example" } };
    const context = { ...paused.result.context, pending: [approval, changed] };
    const answers = [{ requestId: approval.id, decision: "allow" } as const, report(handoff, "finished")];
    const next = await resume(paused, answers, { context });
    assert.equal(next.result.stopReason, "error");
    assert.deepEqual(paused.refund.inputs, []);
  });

  test("a signer without the request's key can't resume it", async () => {
    const paused = await start();
    const next = await resume(paused, [report(pendingOf(paused.result)[0], "finished")], {
      signer: otherRingSigner(),
      checkHandoff: () => assert.fail("nothing is checked"),
    });
    assert.ok(next.result.stopReason === "error");
    assert.equal(next.result.error.kind, "request_unverified");
    assert.deepEqual(causesOf(next.events), ["signature_invalid"]);
  });

  test("another caller's app data stops it with app_mismatch", async () => {
    const paused = await start({ app: { customer: "u1" } });
    const next = await resume(paused, [report(pendingOf(paused.result)[0], "finished")], {
      app: { customer: "u2" },
      checkHandoff: () => assert.fail("nothing is checked"),
    });
    assert.ok(next.result.stopReason === "error");
    assert.equal(next.result.error.kind, "app_mismatch");
  });

  // The app still knows the request as a handoff, so it answers with a report, which shows what the request was.
  test.each(["approval", "clarification"] as const)("a report on a handoff rewritten as a whole %s", async (kind) => {
    const paused = await start({ reported: reporting("applied") });
    const [request] = pendingOf(paused.result) as [SignedPendingRequest];
    const { handoff: _handoff, outcome: _outcome, ...rest } = request;
    const context = { ...paused.result.context, pending: [{ ...rest, kind }] };
    const finished = report(request, "finished");
    const allow: Resolution = { requestId: request.id, decision: "allow" };
    for (const answers of [[finished], [finished, allow], [allow, finished]]) {
      const next = await resume(paused, answers, { context, checkHandoff: () => assert.fail("nothing is checked") });
      assert.ok(next.result.stopReason === "error");
      assert.equal(next.result.error.kind, "request_unverified");
      assert.deepEqual(causesOf(next.events), ["signature_invalid"]);
      assert.deepEqual(next.result.context.pending, context.pending);
    }
    assert.equal(paused.checkout.inputs.length, 1);
  });

  test("a report on a real approval is only an answer that doesn't fit, so the approval is asked again", async () => {
    const interceptors: Interceptors = { beforeToolCall: () => ({ decision: "ask" }) };
    const paused = await start({ interceptors });
    const next = await resume(paused, [report(pendingOf(paused.result)[0], "finished")]);
    assert.equal(next.result.stopReason, "awaiting_approval");
    assert.deepEqual(causesOf(next.events), ["resolution_mismatch"]);
    assert.equal(paused.checkout.inputs.length, 0);
  });

  // The remaining limit, as the README states it: with an answer that isn't a report, the edited request asks again.
  test("a request rewritten as a whole approval is asked again, and doesn't run on the first allow", async () => {
    const paused = await start();
    const [request] = pendingOf(paused.result) as [SignedPendingRequest];
    const { handoff: _handoff, ...rest } = request;
    const context = { ...paused.result.context, pending: [{ ...rest, kind: "approval" as const }] };
    const next = await resume(paused, [{ requestId: request.id, decision: "allow" }], { context });
    assert.equal(next.result.stopReason, "awaiting_approval");
    assert.notEqual(pendingOf(next.result)[0]?.id, request.id);
    assert.equal(paused.checkout.inputs.length, 1);
  });
});

test("run() and continueRun() refuse a checkHandoff that isn't a function", async () => {
  const paused = await start();
  const checkHandoff = "confirmed" as never;
  const { model } = scripted([]);
  const refused = (error: unknown) =>
    isSdkError(error) && error.code === "invalid_run_options" && /checkHandoff/.test(error.message);
  assert.throws(() => run({ model, system: SYSTEM, input: "Hi", checkHandoff }), refused);
  assert.throws(() => continueRun(paused.result.context, { model, checkHandoff }), refused);
});
