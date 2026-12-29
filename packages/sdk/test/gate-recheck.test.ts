// An ask's `recheck` under blockingApprovals(): policy looks at the call once more after a person allowed it, right
// before it runs, because an earlier call of the step or the wait itself may have changed what the answer rests on.
import assert from "node:assert/strict";
import {
  type AgentEvent,
  blockingApprovals,
  composeInterceptors,
  continueRun,
  defineTool,
  type GateDecision,
  type Interceptors,
  type Recheck,
  type RunOptions,
  run,
} from "@buildanagent/sdk";
import { describe, test } from "vitest";
import * as z from "zod";
import { calls, processSigner, recordingTool, toolTexts } from "./resume-helpers.js";
import { determinism, drive, scripted, text } from "./run-helpers.js";

const REASON = "Over 50 euros.";
const DENIED = 'Tool call "refund" was approved, but current policy now denies it: The shop is closed.';
const allows: Recheck = async () => "allow";
const denies: Recheck = async () => ({ deny: "The shop is closed." });

/** A gate that gives `decision` for each refund and allows every other call. */
const refundGate = (decision: unknown): Interceptors => ({
  beforeToolCall: (e) => (e.tool === "refund" ? decision : { decision: "allow" }) as GateDecision,
});
const asks = (recheck?: unknown, input?: unknown) =>
  refundGate({
    decision: "ask",
    reason: REASON,
    ...(recheck === undefined ? {} : { recheck }),
    ...(input === undefined ? {} : { input }),
  });

/** Answers every request with `decision`, and lists the calls it was asked about. */
function person(decision: "allow" | "deny" = "allow") {
  const asked: string[] = [];
  const answers = blockingApprovals(async (request) => {
    asked.push(request.callId);
    return { requestId: request.id, decision };
  });
  return { asked, answers };
}

/** One step that sets a price and makes two refunds, then a text answer. `log` gets the name of each tool that runs. */
async function setPriceThenRefund(interceptors: Interceptors, options: Partial<RunOptions> = {}, log: string[] = []) {
  const [setPrice, refund] = [recordingTool("set_price"), recordingTool("refund")];
  const tools = [setPrice.tool, refund.tool].map((tool) => ({
    ...tool,
    execute: (...args: Parameters<typeof tool.execute>) => {
      log.push(tool.name);
      return tool.execute(...args);
    },
  }));
  const { model } = scripted([
    calls(["set_price", { order: 1 }, "c1"], ["refund", { order: 1 }, "c2"], ["refund", { order: 2 }, "c3"]),
    text("Done."),
  ]);
  const { idGenerator: _ids, ...clock } = determinism();
  const signer = processSigner();
  const { events, result } = await drive(
    run({ model, system: "s", input: "Go.", tools, interceptors, signer, ...clock, ...options }),
  );
  return { events, result, refund, tools, signer, texts: toolTexts(result.context.messages) };
}

const hookErrors = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "hook_error" ? [event.hook] : []));

describe("an ask's recheck", () => {
  test("is called for each allowed call right before it runs, with the request and the approved input", async () => {
    const log: string[] = [];
    const { asked, answers } = person();
    const recheck: Recheck = async (request, input) => {
      log.push(`recheck ${request.callId} ${JSON.stringify(input)}`);
      return "allow";
    };
    const { refund } = await setPriceThenRefund(composeInterceptors(asks(recheck), answers), {}, log);
    assert.deepEqual(asked, ["c2", "c3"]);
    assert.deepEqual(log, ["set_price", 'recheck c2 {"order":1}', "refund", 'recheck c3 {"order":2}', "refund"]);
    assert.equal(refund.inputs.length, 2);
  });

  test("that denies blocks the call, and the model reads the reason", async () => {
    const { asked, answers } = person();
    const { events, refund, texts } = await setPriceThenRefund(composeInterceptors(asks(denies), answers));
    assert.deepEqual(asked, ["c2", "c3"], "nobody is asked twice");
    assert.deepEqual(refund.inputs, []);
    assert.equal(texts.c2, DENIED);
    assert.deepEqual(hookErrors(events), []);
  });

  test("isn't called for a call that the person denied", async () => {
    const never: Recheck = async () => assert.fail("a denied call has nothing to look at");
    const { events, refund } = await setPriceThenRefund(composeInterceptors(asks(never), person("deny").answers));
    assert.deepEqual(refund.inputs, []);
    assert.deepEqual(hookErrors(events), []);
  });

  test("gets the input that the person approved, and can't change what runs", async () => {
    const seen: unknown[] = [];
    const recheck: Recheck = async (_request, input) => {
      seen.push(structuredClone(input));
      (input as { order: number }).order = 99;
      return "allow";
    };
    const replaces = refundGate({ decision: "allow", input: { order: 7 } });
    const { refund } = await setPriceThenRefund(composeInterceptors(asks(recheck), replaces, person().answers));
    assert.deepEqual(seen, [{ order: 7 }, { order: 7 }]);
    assert.deepEqual(refund.inputs, [{ order: 7 }, { order: 7 }]);
  });

  test('that throws or gives no answer it may give denies the call, also under onFailure "continue"', async () => {
    const throws = async () => {
      throw new Error("the shop is down");
    };
    for (const [recheck, errors] of [
      [throws, ["recheck", "recheck"]],
      [async () => undefined, []],
      [async () => ({ decision: "ask" }), []],
      [async () => ({ deny: "" }), []],
    ] as const) {
      const lenient = composeInterceptors(
        { ...asks(recheck), onFailure: "continue" },
        { ...person().answers, onFailure: "continue" },
      );
      const { events, refund, texts } = await setPriceThenRefund(lenient);
      assert.deepEqual(refund.inputs, []);
      assert.match(texts.c2 ?? "", /was approved, but current policy now denies it: the policy check/);
      assert.deepEqual(hookErrors(events), errors);
    }
  });

  test("left out lets the approved call run, as before", async () => {
    const { refund } = await setPriceThenRefund(composeInterceptors(asks(), person().answers));
    assert.equal(refund.inputs.length, 2);
  });

  test("must be a function, on an ask or an allow", async () => {
    for (const decision of [
      { decision: "ask", recheck: "yes" },
      { decision: "allow", recheck: "yes" },
      { decision: "deny", reason: "No.", recheck: allows },
      { decision: "allow", confirm: () => ({ decision: "deny", reason: "No.", recheck: allows }) },
      { decision: "allow", confirm: () => ({ decision: "ask", recheck: 1 }) },
    ]) {
      await assert.rejects(setPriceThenRefund(refundGate(decision)), { code: "invalid_hook_result" });
    }
  });

  test("isn't used when the run ends to wait, where continueRun() has its own", async () => {
    const never: Recheck = async () => assert.fail("the run has ended");
    const { result, tools, signer } = await setPriceThenRefund(asks(never));
    assert.ok(result.stopReason === "awaiting_approval");
    const { model } = scripted([text("Done.")]);
    const resolutions = result.pending.map(({ id }) => ({ requestId: id, decision: "allow" as const }));
    const next = continueRun(result.context, { model, tools, signer, resolutions, recheck: denies });
    const { result: resumed } = await drive(next);
    assert.equal(toolTexts(resumed.context.messages).c2, DENIED);
  });

  test("that never answers doesn't hold a run that is aborted, and the call doesn't run", async () => {
    const abort = new AbortController();
    const recheck = () => {
      setTimeout(() => abort.abort(), 5);
      return new Promise<never>(() => {});
    };
    const { result, refund } = await setPriceThenRefund(composeInterceptors(asks(recheck), person().answers), {
      signal: abort.signal,
    });
    assert.equal(result.stopReason, "aborted");
    assert.deepEqual(refund.inputs, []);
  });

  test("that an abort cuts short gives the call the tool's own error text", async () => {
    const abort = new AbortController();
    const recheck = () => {
      abort.abort();
      return new Promise<never>(() => {});
    };
    const tool = {
      ...recordingTool("refund").tool,
      formatError: (failure: { kind: string }) => [{ type: "text" as const, text: `custom ${failure.kind}` }],
    };
    const { model } = scripted([calls(["refund", { order: 1 }, "c1"])]);
    const interceptors = composeInterceptors(asks(recheck), person().answers);
    const options = { model, system: "s", input: "Go.", tools: [tool], interceptors, signer: processSigner() };
    const { result } = await drive(run({ ...options, signal: abort.signal }));
    assert.equal(toolTexts(result.context.messages).c1, "custom not_run");
  });

  test("sees the input that runs, when the tool's schema changes an input that the gate put in place", async () => {
    for (const asksInConfirm of [false, true]) {
      const seen: unknown[] = [];
      const note = (_: unknown, input: unknown) => {
        seen.push(input);
        return Promise.resolve("allow" as const);
      };
      const tool = defineTool({
        name: "refund",
        description: "Refund an amount.",
        inputSchema: z.object({ amount: z.number().transform((amount) => amount * 2) }),
        async execute(input) {
          seen.push(input);
          return { content: [{ type: "text", text: "ok" }] };
        },
      });
      const question = { decision: "ask", recheck: note };
      const replaced = { input: { amount: 5 } };
      const gate = refundGate(
        asksInConfirm ? { ...replaced, decision: "allow", confirm: () => question } : { ...replaced, ...question },
      );
      const answers = blockingApprovals((request, { input }) => {
        seen.push(input);
        return { requestId: request.id, decision: "allow" };
      });
      const { model } = scripted([calls(["refund", { amount: 1 }, "c1"]), text("Done.")]);
      const interceptors = composeInterceptors(gate, answers);
      await drive(run({ model, system: "s", input: "Go.", tools: [tool], interceptors, signer: processSigner() }));
      assert.deepEqual(seen, [{ amount: 10 }, { amount: 10 }, { amount: 10 }]);
    }
  });
});

describe("an allow's recheck", () => {
  const allowing = (recheck: Recheck, confirm?: () => unknown) =>
    refundGate({ decision: "allow", recheck, ...(confirm === undefined ? {} : { confirm }) });
  const never: Recheck = async () => assert.fail("nobody was asked");

  test("isn't called when nobody is asked about the call", async () => {
    for (const interceptors of [allowing(never), composeInterceptors(allowing(never), allowing(never))]) {
      const { refund } = await setPriceThenRefund(interceptors);
      assert.equal(refund.inputs.length, 2);
    }
  });

  test("looks again when another gate asked and the person said yes, before the asking gate and after it", async () => {
    for (const gates of [
      [allowing(denies), asks()],
      [asks(allows), allowing(denies)],
      [composeInterceptors(allowing(denies), {}), asks(allows)],
      [allowing(denies), refundGate({ decision: "allow", confirm: () => ({ decision: "ask" }) })],
    ]) {
      const { asked, answers } = person();
      const { refund, texts } = await setPriceThenRefund(composeInterceptors(...gates, answers));
      assert.deepEqual(asked, ["c2", "c3"]);
      assert.deepEqual(refund.inputs, []);
      assert.equal(texts.c2, DENIED);
    }
  });

  test("gets the input that the person approved, also when a later gate replaced it", async () => {
    const seen: unknown[] = [];
    const recheck: Recheck = async (_request, input) => {
      seen.push(input);
      return "allow";
    };
    const { answers } = person();
    await setPriceThenRefund(composeInterceptors(allowing(recheck), asks(undefined, { order: 7 }), answers));
    assert.deepEqual(seen, [{ order: 7 }, { order: 7 }]);
  });

  test("takes the place of the allow's confirm after the yes, and of a recheck that its own ask leaves out", async () => {
    let confirmed = 0;
    const passes = () => {
      confirmed += 1;
    };
    for (const [gates, confirms] of [
      [[allowing(denies, passes), asks()], 0],
      [[allowing(denies, passes), refundGate({ decision: "allow", confirm: () => ({ decision: "ask" }) })], 2],
      [[allowing(denies, () => ({ decision: "ask" }))], 0],
      [[allowing(denies, () => ({ decision: "ask" })), {}], 0],
    ] as const) {
      confirmed = 0;
      const { refund, texts } = await setPriceThenRefund(composeInterceptors(...gates, person().answers));
      assert.deepEqual(refund.inputs, []);
      assert.equal(texts.c2, DENIED);
      assert.equal(confirmed, confirms);
    }
  });
});

describe("a recheck beside an allow's confirm", () => {
  test("follows a question that a confirm asked", async () => {
    const { asked, answers } = person();
    const confirm = () => ({ decision: "ask", reason: REASON, recheck: denies });
    const { refund, texts } = await setPriceThenRefund(
      composeInterceptors(refundGate({ decision: "allow", confirm }), answers),
    );
    assert.deepEqual(asked, ["c2", "c3"]);
    assert.deepEqual(refund.inputs, []);
    assert.equal(texts.c2, DENIED);
  });

  test("of joined gates, every gate looks again after the yes, and a deny from either stops the call", async () => {
    const confirms = (stop: unknown) => refundGate({ decision: "allow", confirm: () => stop });
    const deny = { decision: "deny", reason: "The shop is closed." };
    for (const [gates, runs] of [
      [[asks(allows), confirms(undefined)], 2],
      [[asks(allows), confirms({ decision: "ask" })], 2],
      [[asks(allows), confirms(deny)], 0],
      [[confirms(deny), asks(allows)], 0],
      [[asks(), confirms(deny)], 0],
      [[asks(allows), asks(denies)], 0],
      [[asks(denies), confirms(undefined)], 0],
    ] as const) {
      const { asked, answers } = person();
      const { refund, texts } = await setPriceThenRefund(composeInterceptors(...gates, answers));
      assert.deepEqual(asked, ["c2", "c3"], "each call is asked about once");
      assert.equal(refund.inputs.length, runs);
      if (runs === 0) assert.equal(texts.c2, DENIED);
    }
  });

  test("of joined confirms, one that let the call pass looks again after another one's question was answered", async () => {
    let isClosed = false;
    const answers = blockingApprovals(async (request) => {
      isClosed = true;
      return { requestId: request.id, decision: "allow" };
    });
    const closes = () => (isClosed ? { decision: "deny", reason: "The shop is closed." } : undefined);
    const { refund, texts } = await setPriceThenRefund(
      composeInterceptors(
        refundGate({ decision: "allow", confirm: closes }),
        refundGate({ decision: "allow", confirm: () => ({ decision: "ask" }) }),
        answers,
      ),
    );
    assert.deepEqual(refund.inputs, []);
    assert.equal(texts.c2, DENIED);
  });

  test("a joined confirm that throws after the yes denies the call, and one of a wrong shape rejects the run", async () => {
    const joined = (confirm: () => unknown) =>
      composeInterceptors(asks(allows), refundGate({ decision: "allow", confirm }), person().answers);
    const throws = () => {
      throw new Error("the shop is down");
    };
    const { events, refund } = await setPriceThenRefund(joined(throws));
    assert.deepEqual(refund.inputs, []);
    assert.deepEqual(hookErrors(events), ["recheck", "recheck"]);
    await assert.rejects(setPriceThenRefund(joined(() => true)), { code: "invalid_hook_result" });
  });
});

describe("the harness's link for the answers", () => {
  /** Hooks that ask about each refund, with `onAnswer` under the symbol that the harness repeats. */
  const linked = (onAnswer: (answer: unknown) => Promise<void>, answers = person().answers): Interceptors => ({
    ...composeInterceptors(asks(), answers),
    [Symbol.for("buildanagent.blocking.onAnswer")]: onAnswer,
  });

  test("hears each answer before its call runs, with only the fields that an answer has", async () => {
    const log: string[] = [];
    const answers = blockingApprovals(async ({ id }) => ({ requestId: id, decision: "allow", by: "ada", token: "s3" }));
    const hears = async (answer: unknown) => {
      const { requestId, ...rest } = answer as { requestId: string };
      assert.ok(requestId);
      log.push(JSON.stringify(rest));
    };
    await setPriceThenRefund(linked(hears, answers), {}, log);
    const given = '{"decision":"allow","by":"ada"}';
    assert.deepEqual(log, [given, given, "set_price", "refund", "refund"]);
  });

  test("denies the call when it rejects", async () => {
    const { events, refund } = await setPriceThenRefund(linked(() => Promise.reject(new Error("the disk is full"))));
    assert.deepEqual(refund.inputs, []);
    assert.deepEqual(hookErrors(events), ["blockingApprovals", "blockingApprovals"]);
  });

  test("hears nothing of an answer that doesn't fit its request", async () => {
    const answers = blockingApprovals(() => ({ requestId: "another", decision: "allow" }));
    const { refund } = await setPriceThenRefund(linked(async () => assert.fail("it isn't an answer"), answers));
    assert.deepEqual(refund.inputs, []);
  });
});
