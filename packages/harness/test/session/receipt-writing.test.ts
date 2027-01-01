// When a session writes its receipts, and in which order: at the end of a turn, after a crash, for a helper's session
// and for a copied one.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { setImmediate, setTimeout as setTimeoutPromise } from "node:timers/promises";
import { type ApprovalSigner, receiptHash, type SignedReceipt } from "@buildanagent/agent-safety";
import { createChecks, createPermissionPipeline } from "@buildanagent/harness/permissions";
import type { CheckResult } from "@buildanagent/harness/permissions/node";
import { createHarness, type Harness, type ReceiptSettings } from "@buildanagent/harness/server";
import {
  createApprovals,
  memoryLock,
  openSession,
  purgeSession,
  rerunFrom,
  runTurn,
  type Session,
  type SessionEntry,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { defineTool, hmacSigner } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { newTurnWaits, withReceiptHost } from "../../src/session/receipt-host.js";
import { codeCallHarness, FIXTURE_KEYS } from "../permissions/code-call-fixture.js";
import type { Backend } from "./memory-backend.js";
import {
  answer,
  calls,
  cutBefore,
  exporting,
  go,
  input,
  loadAll,
  movedTo,
  type Steps,
  setUp,
  withChecks,
} from "./receipt-harness.js";
import { assertSeries, itemsOf, notesIn, receiptSigner, receiptSignerOf, receiptStore } from "./receipt-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

describe("at the end of a turn", () => {
  test("each turn with an action gets a receipt that names the one before it", async () => {
    const { session, harness, all, failures } = await setUp([...exporting("c1"), ...exporting("c2")]);
    const first = await go(session, harness);
    assert.equal(first.stopReason, "done");
    const path = await session.path();
    const [note] = notesIn(path);
    assert.equal(path.at(-1), note);
    assert.equal(first.lastEntryId, note?.id);
    await go(session, harness);

    const receipts = all();
    assert.equal(receipts.length, 2);
    await assertSeries(receipts);
    const [one, two] = receipts;
    assert.equal(one?.previousReceiptHash, null);
    assert.deepEqual([one?.sessionId, one?.userId, one?.parent], ["s1", "ada", undefined]);
    assert.equal(note?.receiptId, one?.receiptId);
    assert.equal(note?.hash, two?.previousReceiptHash);
    assert.equal(note?.stored, true);
    assert.equal(itemsOf(one, "effect")[0]?.outcome, "applied");
    assert.deepEqual(failures, []);
  });

  test("a turn that only read gets none, and the log says once that receipts are on", async () => {
    const reading = [calls(["c1", "lookup"]), say("Found.")];
    const { session, harness, all } = await setUp([...reading, ...reading]);
    await go(session, harness);
    await go(session, harness);
    assert.deepEqual(all(), []);
    const switches = (await session.path()).filter((entry) => entry.type === "receipts_switched");
    assert.deepEqual(
      switches.map(({ on }) => on),
      [true],
    );
  });

  test("without the setting, the log holds no word about receipts", async () => {
    const { session, plain } = await setUp(exporting());
    await go(session, plain);
    assert.ok((await session.path()).every(({ type }) => type !== "receipts_switched" && type !== "receipt_written"));
  });

  test("a turn that waits gets its receipt when it ends, and one receipt holds all of it", async () => {
    const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Both done.")];
    const { session, harness, all } = await setUp(steps);
    const waiting = await go(session, harness);
    assert.equal(waiting.stopReason, "awaiting_approval");
    assert.deepEqual(all(), []);
    await answer(session, harness);
    const receipts = all();
    assert.equal(receipts.length, 1);
    await assertSeries(receipts);
    assert.deepEqual(
      itemsOf(receipts[0], "effect").map(({ callId, outcome, status }) => [callId, outcome ?? status]),
      [
        ["c1", "applied"],
        ["c2", "not_reported"],
      ],
    );
    const checks = itemsOf(receipts[0], "check").map(({ status }) => status);
    assert.deepEqual(checks, ["none", "none"], "this process saw both decisions");
    const reason = itemsOf(receipts[0], "policy")[0]?.reason;
    assert.equal(typeof reason, "string");
  });

  test("the receipt holds the input that a hook changed, and an id for each of two calls that the model gave one", async () => {
    const { session, harness, all } = await setUp([calls(["c1", "export"], ["c1", "cancel"]), say("Done.")]);
    const changing: Harness = {
      ...harness,
      interceptors: {
        beforeToolCall: async ({ tool }) =>
          tool === "export" ? { decision: "allow", input: { orderId: "o2" } } : { decision: "allow" },
      },
    };
    await go(session, changing);
    const [receipt] = all();
    const effects = itemsOf(receipt, "effect");
    assert.deepEqual(
      effects.map(({ outcome, status }) => outcome ?? status),
      ["applied", "none"],
    );
    assert.equal(new Set(effects.map(({ callId }) => callId)).size, 2);
    // The tool changes the object it was given, and the receipt still holds what it was given.
    const { harness: plain } = await codeCallHarness({
      steps: exporting(),
      exportBytes: 100,
      onExport: (input) => {
        input.orderId = "changed by the tool";
      },
    });
    const kept = receiptStore();
    const other = await openSession({ ...memoryBackend(), key: KEY });
    await go(other, { ...plain, interceptors: changing.interceptors ?? {}, receipts: kept.settings });
    assert.deepEqual(itemsOf(kept.all()[0], "policy")[0]?.input, { orderId: "o2" });
  });

  test("the receipt holds the evidence and the verdicts of the last decision, with secrets blanked out", async () => {
    const steps = [calls(["c1", "refund"]), say("Refunded.")];
    const kept = receiptStore();
    const { harness: plain } = await codeCallHarness({ steps });
    const results: CheckResult[] = [
      { status: "verdict", verdict: "CANNOT_ASSESS", reason: "No price yet." },
      { status: "verdict", verdict: "YES", reason: "The total is pw-12345.", span: "pw-12345" },
    ];
    const evidence = { page: "Total: pw-12345", seen: 0 };
    const { hook } = await createChecks({
      checks: [{ id: "price", file: "/checks/price.mjs", tools: ["refund"] }],
      createRunner: async () => ({ run: async () => results.shift() as CheckResult }),
      evidence: () => {
        evidence.seen += 1;
        return evidence;
      },
      registry: plain.registry,
    });
    const pipeline = createPermissionPipeline(
      { mode: "default", interactive: true, policyVersion: "p1", hooks: [hook], allow: [{ tool: "refund" }] },
      plain.registry,
    );
    const receipts = { ...kept.settings, secrets: () => ["pw-12345"] };
    const harness: Harness = { ...plain, pipeline, receipts };
    const session = await openSession({ ...memoryBackend(), key: KEY });
    await go(session, harness);
    await answer(session, harness);
    evidence.page = "changed later";
    assert.deepEqual(kept.failures, []);
    const [receipt] = kept.all();
    assert.deepEqual(itemsOf(receipt, "evidence"), [
      { callId: "c1", evidence: { page: "Total: [REDACTED]", seen: 2 } },
    ]);
    assert.deepEqual(itemsOf(receipt, "check"), [
      {
        callId: "c1",
        checks: [{ id: "price", verdict: "YES", reason: "The total is [REDACTED].", span: "[REDACTED]" }],
      },
    ]);
  });

  test("a call that an earlier answer covers keeps the verdict that made the check ask", async () => {
    const steps = [calls(["c1", "refund"]), say("Done."), calls(["c2", "refund"]), say("Done.")];
    const kept = receiptStore();
    const { harness: plain } = await codeCallHarness({ steps });
    const { hook } = await createChecks({
      checks: [{ id: "price", file: "/checks/price.mjs", tools: ["refund"] }],
      createRunner: async () => ({
        run: async () => ({ status: "verdict", verdict: "CANNOT_ASSESS", reason: "No price." }),
      }),
      evidence: () => "the page",
      registry: plain.registry,
    });
    const pipeline = createPermissionPipeline(
      { mode: "default", interactive: true, policyVersion: "p1", hooks: [hook], allow: [{ tool: "refund" }] },
      plain.registry,
    );
    const harness: Harness = { ...plain, pipeline, receipts: kept.settings };
    const session = await openSession({ ...memoryBackend(), key: KEY });
    await go(session, harness);
    await answer(session, harness, "allow", { sticky: "session" });
    await go(session, harness);
    assert.deepEqual(kept.failures, []);
    assert.equal(kept.all().length, 2);
    assert.deepEqual(itemsOf(kept.all()[1], "check"), [
      { callId: "c2", checks: [{ id: "price", verdict: "CANNOT_ASSESS", reason: "No price." }] },
    ]);
  });

  test("a check without a verdict, and evidence with no JSON form, still give a receipt", async () => {
    const kept = receiptStore();
    const { harness: plain } = await codeCallHarness({ steps: exporting(), exportBytes: 100 });
    const { hook } = await createChecks({
      checks: [{ id: "price", file: "/checks/price.mjs", tools: ["export"] }],
      createRunner: async () => ({ run: async () => ({ status: "broken", reason: "exit 1" }) }),
      evidence: () => ({ total: 1n }),
      registry: plain.registry,
    });
    const pipeline = createPermissionPipeline(
      { mode: "bypass", interactive: true, policyVersion: "p1", hooks: [hook] },
      plain.registry,
    );
    const session = await openSession({ ...memoryBackend(), key: KEY });
    await go(session, { ...plain, pipeline, receipts: kept.settings });
    assert.deepEqual(kept.failures, []);
    const [receipt] = kept.all();
    assert.deepEqual(itemsOf(receipt, "check")[0]?.checks, [{ id: "price", failure: "broken", reason: "exit 1" }]);
    assert.match(String(itemsOf(receipt, "evidence")[0]?.evidence), /no JSON form/);
    assert.equal(itemsOf(receipt, "effect")[0]?.status, "none");
  });

  test("a receipt after the app changed its key continues the series", async () => {
    const { session, harness, backend, all } = await setUp(exporting());
    await go(session, harness);
    const [first] = all();
    const crashed = await cutBefore(backend, (entry) => entry.type === "receipt_written");
    const next = await setUp(exporting("c2"));
    const newSigner = await receiptSignerOf(
      generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    );
    const reopened = await openSession({ ...crashed, key: KEY });
    const receipts = { ...next.harness.receipts, signer: newSigner } as ReceiptSettings;
    await go(reopened, { ...next.harness, receipts });
    const [again, second] = next.all();
    assert.ok(again !== undefined && second !== undefined);
    assert.equal(again.receiptId, first?.receiptId);
    assert.notEqual(again.signature, first?.signature);
    assert.equal(second.previousReceiptHash, await receiptHash(again));
  });

  test("a text that the app wrote is marked in the goal", async () => {
    const { session, harness, all } = await setUp(exporting());
    await runTurn(session, harness, { input: "Every Monday, export.", inputOrigin: "operator" });
    assert.deepEqual(all()[0]?.steps[0], {
      step: "goal",
      messages: [[{ type: "text", text: "Every Monday, export.", writtenBy: "app" }]],
      previousHash: null,
    });
  });
});

test("a text that the app sends during the turn is marked too, and one without the mark is the person's", async () => {
  const { session, harness, all } = await setUp(exporting());
  await runTurn(session, harness, {
    input: "Export my orders.",
    onRun: (run) => {
      void run.steer("The shop closes in an hour.", { inputOrigin: "operator" });
      void run.steer("Hurry.");
    },
  });
  const goal = all()[0]?.steps[0] as { messages?: unknown } | undefined;
  assert.deepEqual(goal?.messages, [
    [{ type: "text", text: "Export my orders." }],
    [{ type: "text", text: "The shop closes in an hour.", writtenBy: "app" }],
    [{ type: "text", text: "Hurry." }],
  ]);
});

describe("a call that was refused after a question", () => {
  const effectOf = (receipt: SignedReceipt | undefined) => itemsOf(receipt, "effect")[0];

  test("by the person has no effect", async () => {
    const { session, harness, runs, all } = await setUp([calls(["c1", "refund"]), say("Not refunded.")]);
    await go(session, harness);
    await answer(session, harness, "deny");
    assert.deepEqual(runs, []);
    assert.deepEqual(effectOf(all()[0]), { callId: "c1", status: "none" });
  });

  test("by a rule from after the person's yes has no effect", async () => {
    const { session, harness, runs, all } = await setUp([calls(["c1", "refund"]), say("Not refunded.")]);
    await go(session, harness);
    const pipeline = createPermissionPipeline(
      { mode: "default", interactive: true, policyVersion: "p2", deny: [{ tool: "refund" }] },
      harness.registry,
    );
    await answer(session, { ...harness, pipeline });
    assert.deepEqual(runs, []);
    assert.deepEqual(effectOf(all()[0]), { callId: "c1", status: "none" });
  });
});

describe("a known secret", () => {
  const SECRET = "sk-very-secret-key";
  const halves = [
    { type: "text" as const, text: "It is sk-very-" },
    { type: "text" as const, text: "secret-key, and no more." },
  ];

  test("is blanked out of the goal and the reply when it stands across two blocks", async () => {
    const steps = [calls(["c1", "export"]), { content: halves }];
    const { session, harness, all } = await setUp(steps, { secrets: () => [SECRET] });
    await runTurn(session, harness, { input: halves });
    const text = "It is [REDACTED], and no more.";
    const [goal, reply] = [all()[0]?.steps[0], all()[0]?.steps[6]];
    assert.deepEqual(goal, { step: "goal", messages: [[{ type: "text", text }]], previousHash: null });
    assert.equal((reply as { text?: string }).text, text);
  });

  test("leaves no start of itself in the reason of a check, however long that is", async () => {
    const reason = `${"a".repeat(187)} ${SECRET} is the price.`;
    const { session, harness, all } = await setUp([calls(["c1", "refund"]), say("No.")], { secrets: () => [SECRET] });
    await go(session, await withChecks(harness, ["refund"], [{ status: "verdict", verdict: "NO", reason }]));
    const shown = String(itemsOf(all()[0], "policy")[0]?.reason);
    assert.ok(!shown.includes("sk-"), shown);
    assert.ok(shown.endsWith("[REDACTED] is the price."), "the receipt holds the whole reason");
  });
});

describe("a pause that is answered on two branches", () => {
  const steps = () => [calls(["c1", "export"], ["c2", "refund"]), say("Not refunded."), say("Refunded.")];

  test.each(["checkout", "revert"] as const)("after a %s, a second receipt holds only what is new", async (goBack) => {
    const { session, harness, all } = await setUp(steps());
    const { lastEntryId } = await go(session, harness);
    await answer(session, harness, "deny");
    await session[goBack](lastEntryId);
    await answer(session, harness, "allow");
    assert.deepEqual(
      all().map((receipt) => itemsOf(receipt, "effect").map((item) => [item.callId, item.outcome ?? item.status])),
      [
        [
          ["c1", "applied"],
          ["c2", "none"],
        ],
        [["c2", "not_reported"]],
      ],
    );
    assert.equal(all()[0]?.turnId, all()[1]?.turnId);
    await assertSeries(all());
  });

  test.each(["checkout", "revert"] as const)("a code call's second end gets its receipt after a %s", async (goBack) => {
    const { session, harness, runs, all } = await setUp([]);
    await harness.invokeTool(session, { tool: "refund", input });
    const paused = session.head() ?? "";
    await answer(session, harness, "deny");
    await session[goBack](paused);
    await answer(session, harness, "allow");
    assert.equal(runs.length, 1);
    assert.deepEqual(
      all().map((receipt) => itemsOf(receipt, "effect")[0]?.status),
      ["none", "not_reported"],
    );
    await assertSeries(all());
  });

  test("a code call that is stopped after a person's yes gets no receipt, because its tool never ran", async () => {
    const stop = new AbortController();
    const { session, harness, runs, all } = await setUp([]);
    const stopping: Harness["wrap"] = ({ definition }) => ({
      ...definition,
      async execute(given, ctx) {
        stop.abort();
        return definition.execute(given, ctx);
      },
    });
    const stopped = createHarness({ ...harness, wrap: stopping });
    await stopped.invokeTool(session, { tool: "refund", input });
    const approvals = createApprovals(stopped);
    const [pending] = await approvals.pending(session);
    const yes = { requestId: pending?.request.id ?? "", decision: "allow" as const, by: "ada" };
    const result = await approvals.resolve(session, [yes], { signal: stop.signal });
    assert.equal("status" in result ? result.status : undefined, "not_run");
    assert.deepEqual([runs, all()], [[], []]);
  });

  test.each([false, true])(
    "a call held back by a question isn't in the turn's receipt (another process answers: %s)",
    async (isAnsweredElsewhere) => {
      const { session, harness, backend, runs, all } = await setUp([
        calls(["c1", "export"], ["c2", "export"]),
        say("Done."),
      ]);
      const asking: Harness = {
        ...harness,
        interceptors: {
          // A step with a confirm runs its calls one at a time.
          beforeToolCall: () => ({ decision: "allow", confirm: async () => undefined }),
          afterToolCall: ({ callId }) =>
            callId === "c1" ? { pause: { kind: "clarification", question: "Which format?" } } : undefined,
        },
      };
      await go(session, asking);
      assert.equal(runs.length, 1);
      const next = await setUp([say("Done.")]);
      const [answering, on, receipts] = isAnsweredElsewhere
        ? [next.harness, await openSession({ ...(await movedTo(backend)), key: KEY }), next.all]
        : [asking, session, all];
      const approvals = createApprovals(answering);
      const [pending] = await approvals.pending(on);
      await approvals.resolve(on, [{ requestId: pending?.request.id ?? "", answer: "CSV", by: "ada" }]);
      assert.deepEqual(
        receipts().map((receipt) => itemsOf(receipt, "effect").map(({ callId }) => callId)),
        [["c1"]],
      );
    },
  );

  test("a turn that goes on from the middle of an ended one doesn't record its calls again", async () => {
    const { session, harness, all } = await setUp([...exporting(), say("Hello.")]);
    await go(session, harness);
    const decided = (await session.path()).find((entry) => entry.type === "permission_decision");
    await session.checkout(decided?.id ?? "");
    await go(session, harness);
    assert.equal(all().length, 1);
  });
});

test("without the setting, a check's evidence is not copied", async () => {
  const { session, plain } = await setUp(exporting());
  let copies = 0;
  const evidence = { toJSON: () => ++copies };
  const yes: CheckResult = { status: "verdict", verdict: "YES", reason: "Fine." };
  await go(session, await withChecks(plain, ["export"], [yes], () => evidence));
  assert.equal(copies, 0);
});

describe("when something fails", () => {
  test("the turn succeeds when the store fails, and the app gets the error and the receipt", async () => {
    let isDown = true;
    const kept = receiptStore();
    const { session, harness } = await setUp([...exporting("c1"), ...exporting("c2")], {
      ...kept.settings,
      store: async (receipt) => {
        if (isDown) throw new Error("the disk is full");
        return kept.settings.store(receipt);
      },
    });
    assert.equal((await go(session, harness)).stopReason, "done");
    const [failure, ...others] = kept.failures;
    assert.equal(others.length, 0);
    assert.match(String(failure?.error), /the disk is full/);
    assert.ok(failure?.receipt !== undefined);
    const [note] = notesIn(await session.path());
    assert.deepEqual([note?.stored, note?.hash], [false, await receiptHash(failure.receipt)]);

    isDown = false;
    await go(session, harness);
    assert.equal(kept.all().length, 2);
    assert.deepEqual(kept.all()[0], failure.receipt);
    await assertSeries(kept.all());
  });

  test("nothing is stored when the secrets can't be read, and the next turn writes the missing receipt", async () => {
    let isBroken = true;
    const { session, harness, all, failures } = await setUp([...exporting("c1"), say("Hello.")], {
      secrets: () => {
        if (isBroken) throw new Error("the vault is locked");
        return ["o1"];
      },
    });
    assert.equal((await go(session, harness)).stopReason, "done");
    assert.deepEqual(all(), []);
    assert.equal(failures.length, 1);
    assert.match(String(failures[0]?.error), /the vault is locked/);
    assert.equal(failures[0]?.receipt, undefined);

    isBroken = false;
    await go(session, harness);
    const receipts = all();
    assert.equal(receipts.length, 1);
    assert.ok(!JSON.stringify(receipts[0]?.steps).includes('"o1"'));
    assert.equal(itemsOf(receipts[0], "check")[0]?.status, "none", "this process still knows what was checked");
  });

  test("two missing receipts are one failure in a turn, and join the series once the secrets can be read", async () => {
    let isBroken = true;
    const steps = [...exporting("c1"), ...exporting("c2"), say("Hello.")];
    const { session, harness, all, failures } = await setUp(steps, {
      secrets: () => {
        if (isBroken) throw new Error("the vault is locked");
        return [];
      },
    });
    await go(session, harness);
    await go(session, harness);
    failures.length = 0;
    // The turn's start and its end each look for what is missing, and each failure to read the secrets is one failure.
    await go(session, harness);
    assert.equal(failures.length, 2);
    isBroken = false;
    await go(session, harness);
    assert.equal(all().length, 2);
    await assertSeries(all());
  });

  test("a secrets function that returns something else stores nothing", async () => {
    const { session, harness, all, failures } = await setUp(exporting(), { secrets: () => [undefined as never] });
    await go(session, harness);
    assert.deepEqual(all(), []);
    assert.equal(failures[0]?.receipt, undefined);
  });

  test("an onError that throws doesn't fail the turn", async () => {
    const { session, harness } = await setUp(exporting(), {
      store: () => Promise.reject(new Error("down")),
      onError: () => {
        throw new Error("and so is the log");
      },
    });
    assert.equal((await go(session, harness)).stopReason, "done");
  });

  test("a store that answers with another receipt is a failure", async () => {
    const { session, harness, failures } = await setUp(exporting(), {
      store: async (receipt) => ({ ...receipt, receiptId: "another" }),
    });
    await go(session, harness);
    assert.equal(failures.length, 1);
    assert.equal(notesIn(await session.path())[0]?.stored, false);
  });

  test("createHarness refuses a signer that isn't marked Ed25519", async () => {
    const { plain } = await setUp([]);
    const receipts = { ...receiptStore().settings, signer: hmacSigner(FIXTURE_KEYS) as ApprovalSigner };
    assert.throws(() => createHarness({ ...plain, receipts }), /receipts.signer/);
  });
});

describe("after a crash", () => {
  test("the next turn writes the missing receipt first, and says that the checks were lost", async () => {
    const { session, harness, backend, all } = await setUp(exporting());
    await go(session, harness);
    const [whole] = all();
    const crashed = await cutBefore(backend, (entry) => entry.type === "receipt_written");

    const next = await setUp(exporting("c2"));
    const reopened = await openSession({ ...crashed, key: KEY });
    await go(reopened, next.harness);
    const receipts = next.all();
    assert.equal(receipts.length, 2);
    await assertSeries(receipts);
    assert.equal(receipts[0]?.receiptId, whole?.receiptId, "a store that has the first one can tell");
    assert.equal(itemsOf(receipts[0], "check")[0]?.status, "lost");
    assert.equal(itemsOf(receipts[0], "evidence")[0]?.status, "lost");
    assert.deepEqual(receipts[0]?.steps[6], { ...whole?.steps[6], previousHash: receipts[0]?.steps[6]?.previousHash });
    assert.equal(itemsOf(receipts[1], "check")[0]?.status, "none");
  });

  test("the series goes on from the receipt that the store already had", async () => {
    const { session, harness, backend, all } = await setUp(exporting());
    await go(session, harness);
    const held = new Map(all().map((receipt) => [receipt.receiptId, receipt]));
    const crashed = await cutBefore(backend, (entry) => entry.type === "receipt_written");
    const next = await setUp(exporting("c2"), {
      store: async (receipt) => {
        const first = held.get(receipt.receiptId) ?? receipt;
        held.set(receipt.receiptId, first);
        return first;
      },
    });
    await go(await openSession({ ...crashed, key: KEY }), next.harness);
    assert.equal(held.size, 2);
    await assertSeries([...held.values()]);
  });

  test("a call that a crash cut off is unknown, and the reply is lost", async () => {
    const { session, harness, backend } = await setUp(exporting());
    await go(session, harness);
    const crashed = await cutBefore(backend, (entry) => entry.type === "tool_result");
    const next = await setUp([say("Hello.")]);
    await go(await openSession({ ...crashed, key: KEY }), next.harness);
    const [receipt, ...others] = next.all();
    assert.equal(others.length, 0);
    assert.equal(itemsOf(receipt, "effect")[0]?.outcome, "unknown");
    assert.deepEqual(receipt?.steps[6], {
      step: "reply",
      status: "lost",
      previousHash: receipt?.steps[6]?.previousHash,
    });
  });

  test("a turn that was stopped on purpose has no reply, and none is lost", async () => {
    const stop = new AbortController();
    const kept = receiptStore();
    const { harness: plain } = await codeCallHarness({
      steps: exporting(),
      exportBytes: 100,
      onExport: () => stop.abort(),
    });
    const session = await openSession({ ...memoryBackend(), key: KEY });
    const harness: Harness = { ...plain, receipts: kept.settings };
    const result = await runTurn(session, harness, { input: "Go.", signal: stop.signal });
    assert.equal(result.stopReason, "aborted");
    const [receipt] = kept.all();
    assert.ok(receipt !== undefined);
    assert.equal((receipt.steps[6] as { status?: string }).status, "none");
  });

  test("a turn that waits keeps what was checked when the app opens the session again in the same process", async () => {
    const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Both done.")];
    const { session, harness, backend, all } = await setUp(steps);
    await go(session, harness);
    await session.close();
    await answer(await openSession({ ...backend, key: KEY }), harness);
    assert.deepEqual(
      itemsOf(all()[0], "check").map(({ status }) => status),
      ["none", "none"],
    );
  });

  test("a program that died while a turn ran loses what its checks said, and one that waited doesn't", async () => {
    const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Both done.")];
    const { session, harness, backend } = await setUp(steps);
    await go(session, harness);
    const statusesAfter = async (left: Backend) => {
      const next = await setUp([say("Both done.")]);
      await answer(await openSession({ ...left, key: KEY }), next.harness);
      return itemsOf(next.all()[0], "check").map(({ status }) => status);
    };
    assert.deepEqual(await statusesAfter(await movedTo(backend)), ["none", "none"]);
  });

  test("a turn that a re-run left behind gets its receipt too", async () => {
    const { session, harness, backend } = await setUp(exporting());
    await go(session, harness);
    const crashed = await cutBefore(backend, (entry) => entry.type === "tool_result");
    const next = await setUp([say("Hello.")]);
    const reopened = await openSession({ ...crashed, key: KEY });
    const start = (await reopened.path()).find((entry) => entry.type === "message_block");
    await rerunFrom(reopened, next.harness, start?.parentId ?? "", { input: "Again." });
    const [receipt, ...others] = next.all();
    assert.equal(others.length, 0);
    assert.equal(itemsOf(receipt, "effect")[0]?.outcome, "unknown");
  });
});

describe("two processes with one session", () => {
  test("that write the same missing receipt leave one, and the slower one's turn still succeeds", async () => {
    const steps = exporting("c1");
    const kept = receiptStore();
    const { harness: plain } = await codeCallHarness({ steps, exportBytes: 100 });
    const { harness: otherPlain } = await codeCallHarness({ steps: [say("Hello.")], exportBytes: 100 });
    const other: Harness = { ...otherPlain, receipts: kept.settings };
    const backend = memoryBackend();
    const { store } = backend;
    // The other process has its own lock, because the first one's has lapsed, and its own view of the same log.
    const otherStore = {
      load: store.load.bind(store),
      append: store.append.bind(store),
      list: store.list.bind(store),
      delete: store.delete.bind(store),
    };
    let isFirst = true;
    const harness: Harness = {
      ...plain,
      receipts: {
        ...kept.settings,
        store: async (receipt) => {
          if (isFirst) {
            isFirst = false;
            const session = await openSession({ ...backend, store: otherStore, lock: memoryLock(), key: KEY });
            await go(session, other);
          }
          return kept.settings.store(receipt);
        },
      },
    };
    const session = await openSession({ ...backend, key: KEY });
    assert.equal((await go(session, harness)).stopReason, "done");
    assert.equal(kept.all().length, 1);
    await assertSeries(kept.all());
    assert.equal(notesIn(await loadAll(backend)).length, 1);
    // The slower one could neither note its receipt nor save what a later try needs.
    assert.deepEqual(
      kept.failures.map(({ error }) => (error as { code?: unknown }).code),
      ["session_conflict", "session_conflict"],
    );
  });
});

describe("which turns and calls count", () => {
  test("a turn from before the setting gets none, and neither does one that ran without it", async () => {
    const { session, harness, plain, all } = await setUp([...exporting("c1"), ...exporting("c2"), ...exporting("c3")]);
    await go(session, plain);
    await go(session, harness);
    assert.equal(all().length, 1);
    await go(session, plain);
    assert.equal(all().length, 1);
    const { harness: later } = await codeCallHarness({ steps: [say("Hello.")], exportBytes: 100 });
    await go(session, { ...later, receipts: harness.receipts } as Harness);
    assert.deepEqual(
      all().map((receipt) => itemsOf(receipt, "effect")[0]?.callId),
      ["c2"],
    );
  });

  test("a waiting turn is written when the session goes on without its answer", async () => {
    const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Hello.")];
    const { session, harness, all } = await setUp(steps);
    await go(session, harness);
    const start = (await session.path()).find((entry) => entry.type === "message_block");
    await rerunFrom(session, harness, start?.parentId ?? "", { input: "Never mind." });
    const receipts = all();
    assert.equal(receipts.length, 1);
    assert.deepEqual(
      itemsOf(receipts[0], "effect").map(({ callId }) => callId),
      ["c1"],
    );
  });

  test("a waiting turn that someone answers after it was left behind gets a receipt of what is new", async () => {
    const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Hello."), say("Refunded.")];
    const { session, harness, all } = await setUp(steps);
    const { lastEntryId } = await go(session, harness);
    const start = (await session.path()).find((entry) => entry.type === "message_block");
    await rerunFrom(session, harness, start?.parentId ?? "", { input: "Never mind." });
    await session.checkout(lastEntryId);
    await answer(session, harness);
    const receipts = all();
    assert.equal(receipts.length, 2);
    await assertSeries(receipts);
    assert.equal(receipts[0]?.turnId, receipts[1]?.turnId);
    assert.deepEqual(
      itemsOf(receipts[1], "effect").map(({ callId }) => callId),
      ["c2"],
    );
  });

  test("a code call that a crash cut off gets its receipt when the next code call settles it", async () => {
    const { session, harness, backend } = await setUp([]);
    await harness.invokeTool(session, { tool: "export", input });
    const crashed = await cutBefore(backend, (entry) => entry.type === "tool_result");
    const next = await setUp([]);
    const reopened = await openSession({ ...crashed, key: KEY });
    await next.harness.invokeTool(reopened, { tool: "lookup", input });
    assert.deepEqual(
      next.all().map((receipt) => itemsOf(receipt, "effect")[0]?.outcome),
      ["unknown"],
    );
  });

  test("a call by the app's own code gets a receipt when it ends", async () => {
    const { session, harness, all } = await setUp(exporting());
    const waiting = await harness.invokeTool(session, { tool: "refund", input });
    assert.equal(waiting.status, "awaiting_approval");
    assert.deepEqual(all(), []);
    await answer(session, harness);
    await harness.invokeTool(session, { tool: "cancel", input });
    await harness.invokeTool(session, { tool: "lookup", input });
    await go(session, harness);
    const receipts = all();
    assert.equal(receipts.length, 3);
    await assertSeries(receipts);
    assert.equal(receipts[0]?.turnId, waiting.callId);
    assert.deepEqual(
      receipts.map((receipt) => itemsOf(receipt, "policy")[0]?.tool),
      ["refund", "cancel", "export"],
    );
  });

  test("a turn in a reverted session continues the series, and so does one after a purge", async () => {
    const { session, harness, backend, all } = await setUp([
      ...exporting("c1"),
      ...exporting("c2"),
      ...exporting("c3"),
      ...exporting("c4"),
    ]);
    const first = await go(session, harness);
    await go(session, harness);
    await session.revert(first.lastEntryId);
    await go(session, harness);
    await session.close();
    const runId = all()[0]?.turnId ?? "";
    const purged = await purgeSession({ ...backend, key: KEY, marks: [{ runId, callId: "c1", tool: "export" }] });
    assert.ok(purged.purged);
    await go(await openSession({ ...backend, key: KEY }), harness);
    assert.equal(all().length, 4);
    await assertSeries(all());
    assert.ok(JSON.stringify(all()[0]).includes("eee"), "the receipt keeps the text");
  });
});

describe("a copied session", () => {
  test("starts its own series, and leaves what ran before the copy to the original", async () => {
    const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Done."), say("Done too.")];
    const { session, harness, all } = await setUp(steps);
    await go(session, harness);
    const copy = await session.fork(session.head() ?? "");
    await answer(copy, harness);
    await answer(session, harness);
    const [copied, original] = all();
    assert.equal(all().length, 2);
    assert.deepEqual([copied?.sessionId, original?.sessionId], [copy.key.sessionId, "s1"]);
    const idsOf = (receipt: SignedReceipt | undefined) => itemsOf(receipt, "effect").map(({ callId }) => callId);
    assert.deepEqual([idsOf(copied), idsOf(original)], [["c2"], ["c1", "c2"]]);
    assert.deepEqual([copied?.previousReceiptHash, original?.previousReceiptHash], [null, null]);
  });

  test("of a crashed session doesn't record what the original may have done", async () => {
    const { session, harness, backend } = await setUp(exporting());
    await go(session, harness);
    const crashed = await cutBefore(backend, (entry) => entry.type === "tool_result");
    const next = await setUp([say("Hello."), say("Hello.")]);
    const original = await openSession({ ...crashed, key: KEY });
    const copy = await original.fork(original.head() ?? "");
    await go(copy, next.harness);
    assert.deepEqual(next.all(), []);
    await go(original, next.harness);
    assert.equal(next.all().length, 1);
  });
});

/** A tool that starts a helper with a session of its own, and what a test does with that session. */
async function withHelper(
  help: (child: Session, harness: Harness) => Promise<unknown>,
  steps: Steps,
  spawningCallId = (callId: string) => callId,
) {
  const kept = receiptStore();
  const { harness: helperPlain } = await codeCallHarness({
    exportBytes: 100,
    steps: [...exporting("h1"), ...exporting("h2"), ...exporting("h3")],
  });
  const helper: Harness = { ...helperPlain, receipts: kept.settings };
  const registry = createToolRegistry();
  let session: Session | undefined;
  const children: Session[] = [];
  registry.register({
    name: "delegate",
    source: "builtin",
    definition: defineTool({
      name: "delegate",
      description: "Starts a helper.",
      inputSchema: { type: "object" },
      effect: { kind: "write" },
      async execute(_input, ctx) {
        // `child()` writes to the log too, so it waits until the turn has written the message that made this call.
        while ((await (session as Session).path()).at(-1)?.type !== "usage") await setImmediate();
        const child = await (session as Session).child({ spawningCallId: spawningCallId(ctx.callId) });
        children.push(child);
        await help(child, helper);
        return { content: [{ type: "text", text: "The helper is done." }] };
      },
    }) as never,
  });
  const { harness: plain } = await codeCallHarness({ steps, exportBytes: 100 });
  const harness = createHarness({ registry, model: plain.model, system: "s", receipts: kept.settings });
  const backend = memoryBackend();
  session = await openSession({ ...backend, key: KEY });
  return { ...kept, session, harness, helper, backend, children };
}

const delegating = (...ids: string[]) => ({
  content: ids.map((callId) => ({ type: "tool_call" as const, callId, name: "delegate", input: {} })),
});

describe("a helper's session", () => {
  test("gets its receipts when the turn that started it ends, with the id that the parent's receipt gives", async () => {
    let storedDuringTheTurn = -1;
    const kept: { all?: () => SignedReceipt[] } = {};
    const set = await withHelper(
      async (child, helper) => {
        await go(child, helper);
        await child.close();
        storedDuringTheTurn = kept.all?.().length ?? -1;
      },
      [delegating("call_0"), delegating("call_0"), say("Done.")],
    );
    kept.all = set.all;
    await go(set.session, set.harness);
    assert.equal(storedDuringTheTurn, 0);
    assert.deepEqual(set.failures, []);
    const own = set.all().filter(({ parent }) => parent === undefined);
    const helpers = set.all().filter(({ parent }) => parent !== undefined);
    assert.equal(own.length, 1);
    const ids = itemsOf(own[0], "policy").map(({ callId }) => callId);
    assert.deepEqual([ids[0], new Set(ids).size], ["call_0", 2]);
    assert.deepEqual(
      helpers.map(({ parent }) => parent),
      ids.map((callId) => ({ sessionId: "s1", callId })),
    );
    for (const receipt of helpers) await assertSeries([receipt]);
  });

  test("that a step started names the step, without the known secrets", async () => {
    const { session, harness, all } = await setUp([say("Hello."), ...exporting()], { secrets: () => ["pw-12345"] });
    await go(session, harness);
    const child = await session.child({ stepId: "buy with pw-12345" });
    await go(child, harness);
    assert.deepEqual(
      all().map(({ parent }) => parent),
      [{ sessionId: "s1", stepId: "buy with [REDACTED]" }],
    );
  });

  test("tries again with the parent's next turn when the store refused its receipt", async () => {
    const set = await withHelper((child, helper) => go(child, helper), [delegating("d1"), say("Done."), say("Hello.")]);
    const { store } = set.harness.receipts as ReceiptSettings;
    let isDown = true;
    const flaky: ReceiptSettings["store"] = async (receipt) => {
      if (isDown) throw new Error("the disk is full");
      return store(receipt);
    };
    // The helper's harness has the same settings, so that both use one store.
    Object.assign(set.harness.receipts as object, { store: flaky });
    await go(set.session, set.harness);
    assert.deepEqual([set.all().length, set.failures.length], [0, 2]);
    isDown = false;
    await go(set.session, set.harness);
    assert.deepEqual(
      set.all().map(({ parent }) => parent === undefined),
      [false, true],
    );
    assert.equal(set.failures.length, 2);
  });

  test("has what its checks said in its log while the parent's turn goes on", async () => {
    const left = memoryBackend();
    const copyOf = async (sessionId: string) =>
      left.store.append(
        { userId: KEY.userId, sessionId },
        (await loadAll(set.backend, sessionId)).map(({ seq: _seq, ...entry }) => entry),
      );
    const set = await withHelper(
      async (child, helper) => {
        await go(child, await withChecks(helper, ["export"], [{ status: "verdict", verdict: "YES", reason: "Fine." }]));
        await copyOf(KEY.sessionId);
        await copyOf(child.key.sessionId);
      },
      [delegating("d1"), say("Done.")],
    );
    await go(set.session, set.harness);
    const next = await setUp([say("Hello.")]);
    await go(await openSession({ ...left, key: KEY }), next.harness);
    const [receipt] = next.all().filter(({ parent }) => parent !== undefined);
    assert.deepEqual(itemsOf(receipt, "evidence"), [{ callId: "h1", evidence: "the page" }]);
  });

  test("holds nothing that a purge deleted from its log before the parent's turn ended", async () => {
    let isLocked = true;
    const secrets = () => {
      if (isLocked) throw new Error("the vault is locked");
      return [];
    };
    const set = await withHelper(
      async (child, helper) => {
        const receipts = { ...(helper.receipts as ReceiptSettings), secrets };
        const verdict: CheckResult = { status: "verdict", verdict: "YES", reason: "A private reason." };
        const checked = await withChecks(helper, ["export"], [verdict], () => "a private page");
        await go(child, { ...checked, receipts });
        const start = (await child.path()).find((entry) => entry.type === "turn_start");
        const runId = start?.type === "turn_start" ? start.runId : "";
        await child.close();
        const marks = [{ runId, callId: "h1", tool: "export" }];
        assert.ok((await purgeSession({ ...set.backend, key: child.key, marks })).purged);
        isLocked = false;
      },
      [delegating("d1"), say("Done.")],
    );
    await go(set.session, set.harness);
    const [receipt] = set.all().filter(({ parent }) => parent !== undefined);
    assert.deepEqual(itemsOf(receipt, "evidence"), [{ callId: "h1", status: "lost" }]);
    assert.ok(!JSON.stringify(set.all()).includes("private"));
  });

  describe("when a function of the app never answers", () => {
    const VERDICT: CheckResult = { status: "verdict", verdict: "YES", reason: "Fine." };

    /** A function that never answers, and how often it was called. Each call costs the turn a wait. */
    function unanswered() {
      const calls = { count: 0 };
      const never = () => {
        calls.count += 1;
        return new Promise<never>(() => undefined);
      };
      return { calls, never };
    }

    /** A turn that starts three helpers one after another, each with settings and checks of its own. */
    async function turnWithHelpers(broken: Partial<ReceiptSettings>, stopMs?: number) {
      const hanging = () => ({ ...receiptStore().settings, ...broken }) as ReceiptSettings;
      const stop = new AbortController();
      const help = async (child: Session, helper: Harness) => {
        const checked = await withChecks(helper, ["export"], [VERDICT]);
        await runTurn(child, { ...checked, receipts: hanging() }, { input: "Go.", signal: stop.signal });
      };
      const set = await withHelper(help, [delegating("d1"), delegating("d2"), delegating("d3"), say("Done.")]);
      if (stopMs !== undefined) setTimeout(() => stop.abort(), stopMs);
      await runTurn(set.session, { ...set.harness, receipts: hanging() }, { input: "Go.", signal: stop.signal });
      return { ...set, help };
    }

    test.each([
      ["store", (never: () => Promise<never>) => ({ store: never })],
      ["secrets", (never: () => Promise<never>) => ({ secrets: never })],
      ["the signer", (never: () => Promise<never>) => ({ signer: { ...receiptSigner, sign: never } })],
    ])("the turn and its helpers wait for %s once", async (_name, brokenBy) => {
      const { calls, never } = unanswered();
      await turnWithHelpers({ ...brokenBy(never), timeoutMs: 300 });
      assert.equal(calls.count, 1);
    });

    test("a helper that runs again after that turn waits anew", async () => {
      const { calls, never } = unanswered();
      const { children, helper, help } = await turnWithHelpers({ secrets: never, timeoutMs: 300 });
      await help(children[0] as Session, helper);
      assert.equal(calls.count, 2);
    });

    test("a stopped turn and its helpers wait one second in all", async () => {
      const { calls, never } = unanswered();
      const start = performance.now();
      await turnWithHelpers({ secrets: never, timeoutMs: 60_000 }, 300);
      assert.equal(calls.count, 1);
      assert.ok(performance.now() - start < 30_000, "the stop ended the wait");
    });

    test("a stopped turn's second passes once while several helpers write at the same time", async () => {
      const waits = newTurnWaits();
      const writing = async (startMs: number) => {
        await setTimeoutPromise(startMs);
        await withReceiptHost(receiptStore().settings, AbortSignal.abort(), waits, () => setTimeoutPromise(200));
      };
      const { leftMs } = waits;
      const start = Date.now();
      await Promise.all([writing(0), writing(0), writing(100)]);
      const passedMs = Date.now() - start;
      const usedMs = leftMs - waits.leftMs;
      assert.ok(usedMs >= passedMs - 50 && usedMs <= passedMs, `used ${usedMs} of ${passedMs} ms`);
    });
  });

  test("a code call made while a turn runs gets its receipt when the turn ends", async () => {
    let storedDuring = -1;
    const set = await withHelper(
      async (_child, helper) => {
        await helper.invokeTool(set.session, { tool: "cancel", input });
        storedDuring = set.all().length;
      },
      [delegating("d1"), say("Done.")],
    );
    await go(set.session, set.harness);
    assert.equal(storedDuring, 0);
    assert.deepEqual(set.failures, []);
    assert.deepEqual(
      set.all().map((receipt) => itemsOf(receipt, "policy")[0]?.tool),
      ["cancel", "delegate"],
    );
    await assertSeries(set.all());
  });

  test("that outlives the turn writes its later receipts itself", async () => {
    const set = await withHelper((child, helper) => go(child, helper), [delegating("d1"), say("Done.")]);
    await go(set.session, set.harness);
    assert.equal(set.all().length, 2);
    const [child] = set.children;
    assert.ok(child !== undefined);
    await go(child, set.helper);
    const helpers = set.all().filter(({ sessionId }) => sessionId === child.key.sessionId);
    assert.equal(helpers.length, 2);
    await assertSeries(helpers);
  });

  test("of a helper is written when that helper's turn ends, down to the last one", async () => {
    let grandchild: Session | undefined;
    const set = await withHelper(
      async (child, helper) => {
        await go(child, helper);
        grandchild = await child.child({ spawningCallId: "h1" });
        await go(grandchild, helper);
      },
      [delegating("d1"), say("Done.")],
    );
    await go(set.session, set.harness);
    const parents = set.all().map(({ parent }) => parent);
    assert.equal(parents.length, 3);
    const child = set.children[0]?.key.sessionId;
    assert.ok(parents.some((parent) => parent?.sessionId === child));
    assert.ok(parents.some((parent) => parent?.sessionId === "s1"));
  });

  test("gets its receipt from the parent's next turn after a crash", async () => {
    const set = await withHelper(
      async (child, helper) => {
        await go(child, helper);
        await child.close();
      },
      [delegating("d1"), say("Done.")],
    );
    await go(set.session, set.harness);
    const child = set.children[0]?.key.sessionId ?? "";
    const isNote = (entry: SessionEntry) => entry.type === "receipt_written";
    const crashed = await cutBefore(set.backend, isNote);
    const childLog = (await loadAll(set.backend, child)).filter((entry) => !isNote(entry));
    await crashed.store.append(
      { userId: KEY.userId, sessionId: child },
      childLog.map(({ seq: _seq, ...entry }) => entry),
    );
    const next = await setUp([say("Hello.")]);
    await go(await openSession({ ...crashed, key: KEY }), next.harness);
    assert.deepEqual(next.failures, []);
    assert.deepEqual(
      next.all().map(({ sessionId }) => sessionId),
      [child, "s1"],
    );
  });

  test("that a crash cut off in its tool shows the input that the app's code changed", async () => {
    // The wrapper changes it after the call was decided, right before the tool runs.
    const wrap: Harness["wrap"] = (tool) => ({
      ...tool.definition,
      execute: (_input, ctx) => tool.definition.execute({ orderId: "o9" }, ctx),
    });
    const set = await withHelper(
      async (child, helper) => {
        await go(child, { ...helper, wrap });
        await child.close();
      },
      [delegating("d1"), say("Done.")],
    );
    await go(set.session, set.harness);
    const child = set.children[0]?.key.sessionId ?? "";
    const crashed = await cutBefore(set.backend, (entry) => entry.type === "receipt_written");
    const childLog = await loadAll(set.backend, child);
    const end = childLog.findIndex((entry) => entry.type === "tool_result");
    await crashed.store.append(
      { userId: KEY.userId, sessionId: child },
      childLog.slice(0, end).map(({ seq: _seq, ...entry }) => entry),
    );
    const next = await setUp([say("Hello.")]);
    await go(await openSession({ ...crashed, key: KEY }), next.harness);
    assert.deepEqual(itemsOf(next.all()[0], "policy")[0]?.input, { orderId: "o9" });
  });

  test("that a crash cut off says that its reply is lost", async () => {
    const set = await withHelper(
      async (child, helper) => {
        await go(child, helper);
        await child.close();
      },
      [delegating("d1"), say("Done.")],
    );
    await go(set.session, set.harness);
    const child = set.children[0]?.key.sessionId ?? "";
    const crashed = await cutBefore(set.backend, (entry) => entry.type === "receipt_written");
    const childLog = await loadAll(set.backend, child);
    const end = childLog.findIndex((entry) => entry.type === "tool_result");
    await crashed.store.append(
      { userId: KEY.userId, sessionId: child },
      childLog.slice(0, end + 1).map(({ seq: _seq, ...entry }) => entry),
    );
    const next = await setUp([say("Hello.")]);
    await go(await openSession({ ...crashed, key: KEY }), next.harness);
    const reply = next.all()[0]?.steps[6];
    assert.equal(next.all()[0]?.sessionId, child);
    assert.equal(reply !== undefined && "status" in reply ? reply.status : reply, "lost");
  });

  test("writes at once when the parent's turn gets no receipt", async () => {
    let written = 0;
    const kept: { all?: () => SignedReceipt[] } = {};
    const set = await withHelper(
      async (child, helper) => {
        await go(child, helper);
        written = kept.all?.().length ?? 0;
      },
      [delegating("d1"), say("Done.")],
    );
    kept.all = set.all;
    const { receipts: _off, ...without } = set.harness;
    await go(set.session, without as Harness);
    assert.equal(written, 1);
    assert.deepEqual(set.all()[0]?.parent, { sessionId: "s1", callId: "d1" });
  });
});
