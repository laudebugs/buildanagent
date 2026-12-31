// What happens to a call that may repeat an open write: the look-up with its time limit, the decision, and the sentences.
import assert from "node:assert/strict";
import { writeOutcome } from "@buildanagent/agent-safety";
import { defineTool, type ToolContext, type ToolDefinition, type ToolEffect } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { messageOf } from "../src/errors.js";
import { type OpenWrite, OpenWrites } from "../src/open-writes.js";
import {
  foundResult,
  type LookUpRun,
  notInEffectText,
  refusedResult,
  repeatReason,
  settleOrDecide,
} from "../src/repeat-guard.js";

type Input = { readonly to: string };
type LookUp = NonNullable<ToolEffect<Input>["lookUp"]>;

const next = "Check the outbox.";
const operation = "send_email";

function mailer(effect: Partial<ToolEffect<Input>> = {}) {
  return defineTool<Input>({
    name: "send_email",
    description: "Sends an email.",
    inputSchema: { type: "object", properties: { to: { type: "string" } }, required: ["to"] },
    effect: { kind: "write", ...effect },
    execute: async () => ({ content: [{ type: "text", text: "Sent." }] }),
  }) as ToolDefinition<unknown, unknown>;
}

const first: OpenWrite = {
  callId: "c1",
  tool: "send_email",
  input: { to: "ada" },
  outcome: "unknown",
  retry: "reconcile_first",
  at: "2026-12-29T00:00:00.000Z",
};
const second: OpenWrite = { ...first, callId: "c2", input: { to: "bob" } };

/** A run around a look-up, which records the failures and the settled writes that it hears of. */
function lookUpRun(signal: AbortSignal) {
  const errors: [string, string][] = [];
  const settled: string[] = [];
  const run: LookUpRun = {
    contextOf: (callId, lookUpSignal) => ({ callId, signal: lookUpSignal }) as ToolContext,
    signal,
    onError: (hook, error) => errors.push([hook, messageOf(error)]),
    onSettled: (writes) => settled.push(...writes.map(({ callId }) => callId)),
  };
  return { run, errors, settled };
}

/** Decides a call that writes to Carol, unless `input` is given, after `writes`. */
async function decide(tool: ToolDefinition<unknown, unknown>, writes: readonly OpenWrite[], input: unknown = CAROL) {
  const open = new OpenWrites(writes);
  const { run, errors, settled } = lookUpRun(new AbortController().signal);
  const decision = await settleOrDecide(open, { tool, input, allowed: NONE }, run);
  return { decision, left: open.list(), errors, settled };
}
const CAROL = { to: "carol" };
const NONE: ReadonlySet<string> = new Set();

const lookingUp = (lookUp: LookUp) => mailer({ lookUp });
const answers = (...results: Awaited<ReturnType<LookUp>>[]) => {
  const left = [...results];
  return lookingUp(async () => left.shift() ?? "not_found");
};
const outcome = (kind: "applied" | "not_applied" | "compensated" | "unknown") =>
  writeOutcome({ kind, operation, next });

describe("a call runs", () => {
  test("when no write is open", async () => {
    assert.deepEqual((await decide(mailer(), [])).decision, { kind: "run" });
  });

  test("under the first call's key when the tool calls that safe and the input is the same, with no look-up", async () => {
    const write: OpenWrite = { ...first, retry: "same_key" };
    const tool = lookingUp(() => assert.fail("looked up"));
    const { decision, left } = await decide(tool, [second, write], { to: "ada" });
    assert.deepEqual(decision, { kind: "same_key", write });
    assert.deepEqual(left, [second, write]);
  });

  test("when the look-up shows that the first write isn't in effect, which settles it", async () => {
    for (const result of ["not_found", outcome("not_applied"), outcome("compensated")] as const) {
      const { decision, left } = await decide(answers(result), [first]);
      assert.deepEqual(decision, { kind: "not_in_effect", writes: [first] });
      assert.deepEqual(left, []);
    }
  });
});

/** Decides a call to Carol after `writes`, with a look-up that answers only when it is told to. */
function decideSlowly(open: OpenWrites, run: LookUpRun) {
  let answer: (result: Awaited<ReturnType<LookUp>>) => void = () => {};
  const tool = lookingUp(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const decision = settleOrDecide(open, { tool, input: CAROL, allowed: NONE }, run);
  return { decision, answer: (result: Awaited<ReturnType<LookUp>>) => answer(result) };
}

test("a yes to another call settles the write during this call's look-up, so this call still needs its own", async () => {
  const open = new OpenWrites([first]);
  const slow = decideSlowly(open, lookUpRun(new AbortController().signal).run);
  open.settleAllowed(["c1"]);
  slow.answer(outcome("unknown"));
  assert.deepEqual(await slow.decision, { kind: "unresolved", writes: [first] });
  assert.deepEqual(open.list(), []);
});

describe("another call's look-up settles the write while this call's own still runs", () => {
  test("so nothing holds this call, unless its own look-up finds the write in effect", async () => {
    for (const [late, kind] of [
      ["not_found", "not_in_effect"],
      [outcome("unknown"), "not_in_effect"],
      [outcome("applied"), "found"],
    ] as const) {
      const open = new OpenWrites([first]);
      const { run } = lookUpRun(new AbortController().signal);
      const slow = decideSlowly(open, run);
      await settleOrDecide(open, { tool: answers("not_found"), input: CAROL, allowed: NONE }, run);
      slow.answer(late);
      const decision = await slow.decision;
      assert.equal(decision.kind, kind);
      assert.deepEqual(open.list(), []);
    }
  });
});

describe("a call doesn't run", () => {
  test("when the look-up finds the first write, which stays open until the step has ended", async () => {
    const open = new OpenWrites([first]);
    const { run } = lookUpRun(new AbortController().signal);
    const found = { kind: "found", inEffect: [first], notInEffect: [], unresolved: [] };
    assert.deepEqual(
      await settleOrDecide(open, { tool: answers(outcome("applied")), input: CAROL, allowed: NONE }, run),
      found,
    );
    const again = lookingUp(() => assert.fail("looked up again"));
    assert.deepEqual(await settleOrDecide(open, { tool: again, input: CAROL, allowed: NONE }, run), {
      ...found,
      inEffect: [{ ...first, settled: "told" }],
    });
    assert.deepEqual(open.list(), [{ ...first, settled: "told" }]);
    open.forgetSettled();
    assert.deepEqual(open.list(), []);
  });

  test("when another call's look-up finds the write first, whatever its own then shows", async () => {
    for (const late of ["not_found", outcome("unknown")] as const) {
      const open = new OpenWrites([first]);
      const { run } = lookUpRun(new AbortController().signal);
      const slow = decideSlowly(open, run);
      await settleOrDecide(open, { tool: answers(outcome("applied")), input: CAROL, allowed: NONE }, run);
      slow.answer(late);
      // Nothing is settled by it, so the caller looks again and finds the write marked.
      assert.deepEqual(await slow.decision, { kind: "not_in_effect", writes: [] });
      assert.equal((await settleOrDecide(open, { tool: mailer(), input: CAROL, allowed: NONE }, run)).kind, "found");
    }
  });

  test("when only one of two writes is found, and the other stays open", async () => {
    const open = new OpenWrites([first, second]);
    const { run } = lookUpRun(new AbortController().signal);
    const tool = answers(outcome("unknown"), outcome("applied"));
    const decision = await settleOrDecide(open, { tool, input: CAROL, allowed: NONE }, run);
    assert.deepEqual(decision, { kind: "found", inEffect: [second], notInEffect: [], unresolved: [first] });
    open.forgetSettled();
    assert.deepEqual(open.list(), [first]);
  });
});

describe("a retry under the first call's key has settled a write, and the step goes on", () => {
  const write: OpenWrite = { ...first, retry: "same_key", settled: "retried" };

  test("so an identical call runs under that key too, whatever another identical write allows once a person did", async () => {
    const ada = { to: "ada" };
    assert.deepEqual((await decide(mailer(), [write], ada)).decision, { kind: "same_key", write });
    const other: OpenWrite = { ...first, callId: "c0" };
    assert.deepEqual((await decide(mailer(), [other, write], ada)).decision, { kind: "unresolved", writes: [other] });
    const open = new OpenWrites([other, write]);
    const { run } = lookUpRun(new AbortController().signal);
    const allowed = { tool: mailer(), input: ada, allowed: new Set(["c0"]) };
    assert.deepEqual(await settleOrDecide(open, allowed, run), { kind: "same_key", write });
  });

  test("but it holds no call with another input", async () => {
    assert.deepEqual((await decide(mailer(), [write])).decision, { kind: "run" });
    assert.deepEqual((await decide(mailer(), [write, second])).decision, { kind: "unresolved", writes: [second] });
  });
});

describe("a person has allowed the call to repeat a write", () => {
  const decideAllowed = (open: OpenWrites, tool: ToolDefinition<unknown, unknown>) =>
    settleOrDecide(open, { tool, input: CAROL, allowed: new Set(["c1"]) }, lookUpRun(new AbortController().signal).run);

  test("so it runs without another look-up", async () => {
    const tool = lookingUp(() => assert.fail("looked up"));
    assert.deepEqual(await decideAllowed(new OpenWrites([first]), tool), { kind: "run" });
  });

  test("but a question about another write shows both, because its yes replaces the first", async () => {
    const decision = await decideAllowed(new OpenWrites([first, second]), mailer());
    assert.deepEqual(decision, { kind: "unresolved", writes: [first, second] });
  });

  test("but another call's look-up has found the write since, so the call doesn't run", async () => {
    const open = new OpenWrites([first]);
    open.markFound(["c1"]);
    assert.equal((await decideAllowed(open, mailer())).kind, "found");
  });
});

test("a yes no longer counts for a write that was found since, beside another write", async () => {
  const ada = { to: "ada" };
  const { run } = lookUpRun(new AbortController().signal);
  const allowed = new Set(["c1"]);
  // An identical retry of the other write would repeat the found one too.
  const sameKey: OpenWrite = { ...first, callId: "c2", retry: "same_key" };
  const identical = new OpenWrites([{ ...first, settled: "found" }, sameKey]);
  const retry = await settleOrDecide(identical, { tool: mailer(), input: ada, allowed }, run);
  assert.deepEqual(retry.kind === "found" && retry.inEffect.map(({ callId }) => callId), ["c1"]);
  // A question about the other write doesn't show the found one again.
  const comparing = mailer({ safeToRepeat: (earlier, later) => earlier.to !== later.to });
  const other = new OpenWrites([{ ...first, settled: "found" }, second]);
  const question = await settleOrDecide(other, { tool: comparing, input: { to: "bob" }, allowed }, run);
  assert.deepEqual(question, { kind: "unresolved", writes: [second] });
});

describe("a tool has as many open writes as a run keeps", () => {
  const many = (count: number): OpenWrite[] =>
    Array.from({ length: count }, (_, index) => ({ ...first, callId: `m${index}`, input: { to: `person ${index}` } }));
  /** The tool's own rule says that a call to another person repeats nothing. */
  const comparing = (effect: Partial<ToolEffect<Input>> = {}) =>
    mailer({ safeToRepeat: (earlier, later) => earlier.to !== later.to, ...effect });

  test("so a call that repeats none of them is held too, but not one write earlier", async () => {
    const writes = many(100);
    assert.deepEqual((await decide(comparing(), writes)).decision, { kind: "unresolved", writes });
    assert.deepEqual((await decide(comparing(), many(99))).decision, { kind: "run" });
  });

  test("but a tool of another name isn't", async () => {
    const others = many(100).map((write) => ({ ...write, tool: "send_sms" }));
    assert.deepEqual((await decide(comparing(), others)).decision, { kind: "run" });
  });

  test("but an identical retry under its first key still runs, because it adds none", async () => {
    const [retried, ...others] = many(100);
    assert.ok(retried);
    const write: OpenWrite = { ...retried, retry: "same_key" };
    const { decision } = await decide(comparing(), [write, ...others], { to: "person 0" });
    assert.deepEqual(decision, { kind: "same_key", write });
  });

  test("so all are looked up at once, and one settled write makes room", async () => {
    let started = 0;
    let allStarted = () => {};
    const together = new Promise<void>((resolve) => {
      allStarted = resolve;
    });
    const tool = comparing({
      lookUp: async ({ to }) => {
        started += 1;
        if (started === 100) allStarted();
        await together;
        return to === "person 7" ? "not_found" : outcome("unknown");
      },
    });
    const { decision, left, settled } = await decide(tool, many(100));
    assert.deepEqual([decision, left.length, settled], [{ kind: "not_in_effect", writes: [] }, 99, ["m7"]]);
  });

  test("a write that is found makes room, and stops only a call that repeats it", async () => {
    const lookUp: LookUp = async ({ to }) => outcome(to === "person 7" ? "applied" : "unknown");
    const open = new OpenWrites(many(100));
    const { run } = lookUpRun(new AbortController().signal);
    const other = await settleOrDecide(open, { tool: comparing({ lookUp }), input: CAROL, allowed: NONE }, run);
    assert.deepEqual(other, { kind: "not_in_effect", writes: [] });
    const same = { tool: comparing({ lookUp }), input: { to: "person 7" }, allowed: NONE };
    assert.equal((await settleOrDecide(open, same, run)).kind, "found");
  });

  test("a write that is found stays open until a stopped call has named it", async () => {
    const lookUp: LookUp = async ({ to }) => outcome(to < "person 2" ? "applied" : "unknown");
    const open = new OpenWrites(many(100));
    const { run } = lookUpRun(new AbortController().signal);
    const callTo = (to: string) =>
      settleOrDecide(open, { tool: comparing({ lookUp }), input: { to }, allowed: NONE }, run);
    const stopped = await callTo("person 0");
    assert.deepEqual(stopped.kind === "found" && stopped.inEffect.map(({ callId }) => callId), ["m0"]);
    open.forgetSettled();
    assert.equal((await callTo("person 0")).kind, "run");
    const other = await callTo("person 1");
    assert.deepEqual(other.kind === "found" && other.inEffect.map(({ callId }) => callId), ["m1"]);
  });
});

describe("a person decides", () => {
  test("when the tool has no look-up", async () => {
    const { decision, left } = await decide(mailer(), [first, second]);
    assert.deepEqual(decision, { kind: "unresolved", writes: [first, second] });
    assert.deepEqual(left, [first, second]);
  });

  test("when the look-up throws, stays unclear or returns something else", async () => {
    const broken: LookUp[] = [
      () => {
        throw new Error("offline");
      },
      () => Promise.reject(new Error("offline")),
      async () => outcome("unknown"),
      async () => null as never,
      async () => "found" as never,
      async () => ({ kind: "applied" }) as never,
    ];
    for (const lookUp of broken) {
      const { decision, left, settled } = await decide(lookingUp(lookUp), [first]);
      assert.deepEqual(settled, []);
      assert.deepEqual(decision, { kind: "unresolved", writes: [first] });
      assert.deepEqual(left, [first]);
    }
  });

  test("only about the writes that the look-up left open", async () => {
    const { decision, left, settled } = await decide(answers("not_found", outcome("unknown")), [first, second]);
    assert.deepEqual(settled, ["c1"]);
    assert.deepEqual(decision, { kind: "unresolved", writes: [second] });
    assert.deepEqual(left, [second]);
  });

  test("about a part, when the look-up shows that only a part took effect", async () => {
    const partial = writeOutcome({ kind: "partial", operation, next, applied: ["3 of 5 emails sent"] });
    const write = { ...first, outcome: "partial", retry: "never", applied: ["3 of 5 emails sent"] };
    const { decision, left } = await decide(answers(partial), [first]);
    assert.deepEqual(decision, { kind: "unresolved", writes: [write] });
    assert.deepEqual(left, [write]);
  });

  test("when the look-up takes longer than its limit, which also fires its signal", async () => {
    let signal: AbortSignal | undefined;
    const tool = mailer({
      lookUpTimeoutMs: 5,
      lookUp: (_input, ctx) => {
        signal = ctx.signal;
        return new Promise(() => {});
      },
    });
    const { decision, errors } = await decide(tool, [first]);
    assert.deepEqual(decision, { kind: "unresolved", writes: [first] });
    assert.deepEqual(errors, [["lookUp", "the look-up took longer than 5 ms"]]);
    assert.equal(signal?.aborted, true);
  });

  test("when the tool's own rule throws, and the caller hears of it", async () => {
    const tool = mailer({
      safeToRepeat: () => {
        throw new Error("no such field");
      },
    });
    const { decision, errors } = await decide(tool, [first]);
    assert.deepEqual(decision, { kind: "unresolved", writes: [first] });
    assert.deepEqual(errors, [["safeToRepeat", "no such field"]]);
  });
});

test("the look-up gets the first call's input and id", async () => {
  const seen: unknown[] = [];
  const tool = lookingUp(async (input, { callId }) => {
    seen.push([callId, input]);
    return "not_found";
  });
  await decide(tool, [first, second]);
  assert.deepEqual(seen, [
    ["c1", { to: "ada" }],
    ["c2", { to: "bob" }],
  ]);
});

test("an abort ends the look-up, and the write stays open", async () => {
  const abort = new AbortController();
  const tool = lookingUp(() => {
    abort.abort();
    return new Promise(() => {});
  });
  const open = new OpenWrites([first]);
  const decision = await settleOrDecide(open, { tool, input: CAROL, allowed: NONE }, lookUpRun(abort.signal).run);
  assert.deepEqual(decision, { kind: "aborted" });
  assert.deepEqual(open.list(), [first]);
});

test("a run that was aborted before starts no look-up", async () => {
  const tool = lookingUp(() => assert.fail("looked up"));
  const { run } = lookUpRun(AbortSignal.abort());
  const decision = await settleOrDecide(new OpenWrites([first]), { tool, input: CAROL, allowed: NONE }, run);
  assert.deepEqual(decision, { kind: "aborted" });
});

describe("the person reads", () => {
  test("that the outcome of one write is unknown", () => {
    assert.equal(
      repeatReason([first]),
      'An earlier "send_email" call may already have taken effect, and nobody knows whether it did. Running this one ' +
        "could do it twice.",
    );
  });

  test("which part of one write took effect", () => {
    const partial: OpenWrite = { ...first, outcome: "partial", retry: "never" };
    const second = "Running this one could repeat that part.";
    assert.equal(
      repeatReason([{ ...partial, applied: ["3 of 5 emails sent", "list updated"] }]),
      `Part of an earlier "send_email" call took effect: 3 of 5 emails sent; list updated. ${second}`,
    );
    assert.equal(repeatReason([partial]), `Part of an earlier "send_email" call took effect. ${second}`);
  });

  test("that no more writes can stay open", () => {
    const writes = Array.from({ length: 100 }, () => first);
    assert.equal(
      repeatReason(writes),
      '100 earlier "send_email" calls may already have taken effect, in whole or in part. Once 100 are open, the run ' +
        "asks before any further call. A yes clears the whole list: the tool can then repeat any of these 100 calls " +
        "without another question. The yes also lets the agent's other calls from this step run, if they repeat none of these.",
    );
  });

  test("how many writes are open", () => {
    assert.equal(
      repeatReason([first, second]),
      '2 earlier "send_email" calls may already have taken effect, in whole or in part. Running this one could ' +
        "repeat them.",
    );
  });
});

describe("the agent reads", () => {
  const textOf = ({ content }: { content: readonly { type: string }[] }) =>
    (content[0] as unknown as { text: string }).text;

  test("that a refused call didn't run, and what to do instead", () => {
    const result = refusedResult("send_email");
    assert.deepEqual(
      [result.isError, result.outcome?.kind, result.outcome?.reason],
      [true, "not_applied", "POSSIBLE_REPEAT"],
    );
    assert.equal(
      textOf(result),
      "The send_email call did not take effect, and nothing changed. Current state: This call did not run. An earlier " +
        "send_email call may have taken effect, in whole or in part, and nobody can be asked now. Next: Go on with " +
        "the rest of the work, and report that the outcome of the earlier call is not settled. Do not retry it. Do " +
        "not say that it happened. Do not call send_email again in this run.",
    );
  });

  test("which earlier writes were found, that they did happen, and when to call again", () => {
    const third = { ...first, callId: "c3" };
    const result = foundResult("send_email", { inEffect: [first], notInEffect: [second], unresolved: [third] });
    assert.deepEqual(
      [result.isError, result.outcome?.kind, result.outcome?.reason],
      [true, "not_applied", "FIRST_WRITE_FOUND"],
    );
    assert.equal(
      textOf(result),
      "The send_email call did not take effect, and nothing changed. Current state: This new call did not run. Earlier " +
        "send_email calls were looked up first. In effect: c1. Not in effect: c2. Still not settled: c3. Next: Decide " +
        "anew. Call send_email again only for what has not happened yet, or if a further one is wanted. Try again only " +
        "as a new request, and only if the user still wants it. Do not say that it happened. Only the new call did " +
        "not run. The earlier calls did take effect: c1.",
    );
  });

  test("that the first write isn't in effect, before the new call's own result", () => {
    assert.equal(
      notInEffectText("send_email"),
      "An earlier send_email call was looked up, and it is not in effect. This call ran.",
    );
  });
});
