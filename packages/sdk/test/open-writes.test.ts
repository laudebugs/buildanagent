// The open writes of a run: which calls leave one, what settles it, and which later call may repeat it.
import assert from "node:assert/strict";
import { writeOutcome } from "@buildanagent/agent-safety";
import { defineTool, type ToolDefinition, type ToolEffect } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { OpenWrites, type WriteRun } from "../src/open-writes.js";

type Input = { readonly to: string };

function mailer(effect: ToolEffect<Input> | undefined = { kind: "write" }, name = "send_email") {
  return defineTool<Input>({
    name,
    description: "Sends an email.",
    inputSchema: { type: "object", properties: { to: { type: "string" } }, required: ["to"] },
    ...(effect === undefined ? {} : { effect }),
    execute: async () => ({ content: [{ type: "text", text: "Sent." }] }),
  }) as ToolDefinition<unknown, unknown>;
}

const next = "Check the outbox.";
const operation = "send_email";
const unknown = writeOutcome({ kind: "unknown", operation, next });
const safeToRetry = writeOutcome({ kind: "unknown", operation, next, retry: "same_key", effectKey: "k1" });
const partial = writeOutcome({ kind: "partial", operation, next, applied: ["3 of 5 emails sent"] });

const run = (over: Partial<WriteRun> = {}): WriteRun => ({
  tool: mailer(),
  callId: "c1",
  input: { to: "ada" },
  startedAt: "2026-12-29T00:00:00.000Z",
  ended: { kind: "returned", isError: true, outcome: unknown },
  ...over,
});

function openAfter(...runs: readonly Partial<WriteRun>[]): OpenWrites {
  const open = new OpenWrites();
  for (const over of runs) open.note(run(over));
  return open;
}

const idsOf = (open: OpenWrites, tool = mailer(), input: unknown = { to: "bob" }) =>
  open.repeatedBy(tool, input).writes.map(({ callId }) => callId);

describe("a call leaves an open write", () => {
  test("when it threw", () => {
    const open = openAfter({ ended: { kind: "threw" } });
    assert.deepEqual(open.list(), [
      {
        callId: "c1",
        tool: "send_email",
        input: { to: "ada" },
        outcome: "unknown",
        retry: "reconcile_first",
        at: "2026-12-29T00:00:00.000Z",
      },
    ]);
  });

  test("when its outcome is unknown or partial, with the effects that hold", () => {
    const open = openAfter({}, { callId: "c2", ended: { kind: "returned", isError: true, outcome: partial } });
    assert.deepEqual(
      open.list().map(({ callId, outcome, retry, applied }) => ({ callId, outcome, retry, applied })),
      [
        { callId: "c1", outcome: "unknown", retry: "reconcile_first", applied: undefined },
        { callId: "c2", outcome: "partial", retry: "never", applied: ["3 of 5 emails sent"] },
      ],
    );
  });

  test("when it says that it failed, but not whether the write took effect", () => {
    const [write, ...others] = openAfter({ ended: { kind: "returned", isError: true } }).list();
    assert.deepEqual([write?.outcome, write?.retry, others], ["unknown", "reconcile_first", []]);
  });

  test("but not when its outcome is known, or it succeeded without one", () => {
    const applied = writeOutcome({ kind: "applied", operation, next: "Tell the user." });
    const notApplied = writeOutcome({ kind: "not_applied", operation, next });
    const open = openAfter(
      { callId: "c1", ended: { kind: "returned", isError: false, outcome: applied } },
      { callId: "c2", ended: { kind: "returned", isError: true, outcome: notApplied } },
      { callId: "c3", ended: { kind: "returned", isError: false } },
    );
    assert.deepEqual(open.list(), []);
  });

  test("but not for a tool that only reads, has a business key or is marked as safe to repeat", () => {
    const readOnly = defineTool({ ...mailer(), effect: undefined as never });
    const keyed = mailer({ kind: "write", businessKey: ({ to }) => to });
    const safe = mailer({ kind: "write", safeToRepeat: true });
    for (const tool of [readOnly, keyed, safe]) assert.deepEqual(openAfter({ tool }).list(), []);
  });

  test("and keeps the input as it was, whatever the tool does to it later", () => {
    const input = { to: "ada" };
    const open = openAfter({ input });
    input.to = "eve";
    assert.deepEqual(open.list()[0]?.input, { to: "ada" });
  });
});

test("an open write survives JSON whatever its input was, and the run keeps the input itself", () => {
  for (const input of [{ to: 1n }, undefined, { at: new Date(0) }, { count: Number.NaN }, { tags: new Set(["a"]) }]) {
    const open = openAfter({ input });
    const [write] = open.list();
    assert.ok(write);
    assert.equal("input" in write, false);
    assert.deepEqual(JSON.parse(JSON.stringify(write)), write);
    assert.deepEqual(open.inputOf(write), { value: input });
    assert.equal(new OpenWrites([write]).inputOf(write), undefined);
  }
});

describe("a later call may repeat an open write", () => {
  test("when it calls the same tool, whatever its input", () => {
    assert.deepEqual(idsOf(openAfter({}, { callId: "c2" })), ["c1", "c2"]);
  });

  test("but not when it calls another tool", () => {
    assert.deepEqual(idsOf(openAfter({}), mailer(undefined, "send_sms")), []);
  });

  test("unless the tool's own rule says that this input is safe", () => {
    const tool = mailer({ kind: "write", safeToRepeat: (first, second) => first.to !== second.to });
    const open = openAfter({ tool }, { tool, callId: "c2", input: { to: "bob" } });
    assert.deepEqual(idsOf(open, tool, { to: "bob" }), ["c2"]);
  });

  test("when the tool's own rule throws or answers with something else than true", () => {
    const failure = new Error("no such field");
    const throwing = mailer({
      kind: "write",
      safeToRepeat: () => {
        throw failure;
      },
    });
    const found = openAfter({ tool: throwing }).repeatedBy(throwing, { to: "bob" });
    assert.deepEqual(
      found.writes.map(({ callId }) => callId),
      ["c1"],
    );
    assert.equal(found.ruleError, failure);

    const vague = mailer({ kind: "write", safeToRepeat: () => "yes" as never });
    assert.deepEqual(idsOf(openAfter({ tool: vague }), vague), ["c1"]);
  });

  test("and its rule can't change the first write's input", () => {
    const tool = mailer({
      kind: "write",
      safeToRepeat: (first) => {
        (first as { to: string }).to = "eve";
        return true;
      },
    });
    const open = openAfter({ tool });
    assert.deepEqual(idsOf(open, tool), ["c1"]);
    assert.deepEqual(open.list()[0]?.input, { to: "ada" });
  });
});

describe("a retry with the first call's key", () => {
  const safe = { ended: { kind: "returned", isError: true, outcome: safeToRetry } } as const;
  const retriedBy = (open: OpenWrites, input: unknown) => open.sameKeyRetryOf(open.list(), input)?.callId;

  test("fits when the tool calls it safe and the input is the same, whatever the order of its keys", () => {
    const open = openAfter({ ...safe, input: { to: "ada", cc: "bob" } });
    assert.equal(retriedBy(open, { cc: "bob", to: "ada" }), "c1");
    assert.equal(retriedBy(open, { cc: "bob", to: "Ada" }), undefined);
    assert.equal(retriedBy(openAfter({}), { to: "ada" }), undefined);
  });

  test("never fits an input with no JSON form", () => {
    const open = openAfter({ ...safe, input: { to: 1n } });
    assert.equal(retriedBy(open, { to: 1n }), undefined);
  });

  test("settles the first write when it succeeds, which stays until the step has ended", () => {
    for (const ended of [
      { kind: "returned", isError: false } as const,
      {
        kind: "returned",
        isError: false,
        outcome: writeOutcome({ kind: "applied", operation, next: "Tell the user." }),
      } as const,
    ]) {
      const open = openAfter(safe, { ended });
      assert.equal(open.list()[0]?.settled, "retried");
      open.forgetSettled();
      assert.deepEqual(open.list(), []);
    }
  });

  test("leaves the first write as it was when it changed nothing", () => {
    const outcome = writeOutcome({ kind: "not_applied", operation, next });
    const open = openAfter(safe, { ended: { kind: "returned", isError: true, outcome } });
    assert.equal(open.list()[0]?.retry, "same_key");
  });

  test("keeps one open write, with the first start and the new outcome, when nobody knows how it ended", () => {
    for (const ended of [{ kind: "threw" } as const, { kind: "returned", isError: true } as const]) {
      const open = openAfter(safe, { ended, startedAt: "2026-12-29T00:05:00.000Z" });
      assert.deepEqual(
        open.list().map(({ callId, retry, at }) => ({ callId, retry, at })),
        [{ callId: "c1", retry: "reconcile_first", at: "2026-12-29T00:00:00.000Z" }],
      );
    }
  });
});

test("settling some open writes leaves the others", () => {
  const open = openAfter({}, { callId: "c2" }, { callId: "c3" });
  open.forget(["c1", "c3", "unheard-of"]);
  assert.deepEqual(idsOf(open), ["c2"]);
});

test("a run can start with the open writes of the one it goes on with", () => {
  const open = new OpenWrites(openAfter({}).list());
  assert.deepEqual(idsOf(open), ["c1"]);
});
