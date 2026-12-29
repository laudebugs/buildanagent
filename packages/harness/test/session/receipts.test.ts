// The steps of a receipt, read from the session log. The first tests run scripted turns, so their logs are the
// harness's own; the rest write a log by hand, for what a scripted model can't make happen.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import {
  ed25519Signer,
  ed25519Verifier,
  type ReceiptStepFields,
  signReceipt,
  verifyReceipt,
} from "@buildanagent/agent-safety";
import type { ContentBlock } from "@buildanagent/gateway";
import {
  createApprovals,
  openSession,
  type PendingApproval,
  parseEntry,
  purgeSession,
  runTurn,
  type SessionEntry,
} from "@buildanagent/harness/session";
import { createToolRegistry, type ToolRegistry } from "@buildanagent/harness/tools";
import { canonicalInputHash, defineTool } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { uniqueCallIds } from "../../src/session/receipt-calls.js";
import {
  approvalLogOf,
  type CallMemory,
  codeCallReceipt,
  type ReceiptBody,
  type ReceiptSource,
  turnReceipt,
  turnsOf,
} from "../../src/session/receipts.js";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

type StepName = ReceiptStepFields["step"];
type Item = Record<string, unknown>;

const PAIR = generateKeyPairSync("ed25519");
// An Ed25519 public key in SPKI form ends with its 32 raw bytes.
const PUBLIC_KEY = new Uint8Array(PAIR.publicKey.export({ type: "spki", format: "der" }).subarray(-32));
const SIGNER = ed25519Signer({
  publicKeys: { r1: PUBLIC_KEY },
  current: "r1",
  privateKey: new Uint8Array(PAIR.privateKey.export({ type: "pkcs8", format: "der" })),
});

const RAN: CallMemory = { ran: true };

const sourceOf = (registry: ToolRegistry, options: Partial<ReceiptSource> = {}): ReceiptSource => ({
  registry,
  secrets: [],
  memoryOf: () => ({ checked: "lost" }),
  approvals: approvalLogOf([]),
  ...options,
});

function stepOf(receipt: ReceiptBody | undefined, name: StepName): Item {
  const step = receipt?.steps.find((candidate) => candidate.step === name);
  assert.ok(step !== undefined, `the receipt has the step ${name}`);
  return step as unknown as Item;
}

/** The items of one of the five middle steps. */
const itemsOf = (receipt: ReceiptBody | undefined, name: StepName) => stepOf(receipt, name).calls as Item[];

/** The people's answers about the receipt's first call. */
const answersOf = (receipt: ReceiptBody | undefined) => (itemsOf(receipt, "approval")[0]?.answers ?? []) as Item[];

/** Signs the receipt and checks it with the public key alone, so every test also proves that the format takes it. */
async function assertVerifies(receipt: ReceiptBody | undefined): Promise<void> {
  assert.ok(receipt !== undefined, "there is a receipt");
  const signer = await SIGNER;
  const fields = { ...receipt, sessionId: "s1", userId: "ada", previousReceiptHash: null };
  const signed = await signReceipt(fields, signer);
  const check = await verifyReceipt(JSON.parse(JSON.stringify(signed)), {
    verifier: await ed25519Verifier({ r1: PUBLIC_KEY }),
  });
  assert.equal(check.ok, true);
}

const calls = (...made: [callId: string, name: string][]) => ({
  content: made.map(([callId, name]) => ({ type: "tool_call" as const, callId, name, input: { orderId: "o1" } })),
});

/** A session whose scripted model answers with `steps`, run for one turn. */
async function shopTurn(...steps: NonNullable<Parameters<typeof codeCallHarness>[0]>["steps"] & object) {
  const { harness } = await codeCallHarness({ steps });
  const backend = memoryBackend();
  const session = await openSession({ ...backend, key: KEY });
  await runTurn(session, harness, { input: "Refund my order." });
  return { harness, session, backend };
}

describe("a receipt of a scripted turn", () => {
  test("holds seven steps for a purchase that a person approved, with the last decision", async () => {
    const { harness, session } = await shopTurn(calls(["c1", "refund"]), say("Refunded."));
    const [waiting] = turnsOf(await session.path());
    assert.equal(waiting?.state, "waiting");
    assert.equal(await turnReceipt(waiting, sourceOf(harness.registry)), undefined);
    const approvals = createApprovals(harness);
    const [pending] = (await approvals.pending(session)) as PendingApproval[];
    const requestId = pending?.request.id ?? "";
    await approvals.resolve(session, [{ requestId, decision: "allow", by: "ada" }], { sticky: "session" });

    const path = await session.path();
    const turns = turnsOf(path);
    assert.equal(turns.length, 1);
    const [turn] = turns;
    assert.ok(turn !== undefined);
    const receipt = await turnReceipt(turn, sourceOf(harness.registry, { memoryOf: () => RAN }));
    await assertVerifies(receipt);
    const [first] = path.filter((entry) => entry.type === "turn_start");
    assert.equal(receipt?.turnId, first?.runId);
    assert.deepEqual(stepOf(receipt, "goal").messages, [[{ type: "text", text: "Refund my order." }]]);
    const decisions = path.filter((entry) => entry.type === "permission_decision");
    assert.equal(decisions.length, 2);
    assert.equal(itemsOf(receipt, "policy")[0]?.decision, decisions[1]?.decision);
    assert.equal(itemsOf(receipt, "policy")[0]?.policyVersion, "p1");
    const [answer] = answersOf(receipt);
    const resolved = path.find((entry) => entry.type === "approval_resolved");
    assert.deepEqual(answer, {
      kind: "approval",
      decision: "allow",
      by: "ada",
      heldFor: "session",
      at: resolved?.timestamp,
    });
    assert.equal(itemsOf(receipt, "effect")[0]?.status, "not_reported");
    assert.deepEqual(itemsOf(receipt, "check"), [{ callId: "c1", status: "none" }]);
    assert.equal(stepOf(receipt, "reply").text, "Refunded.");
  });

  test("holds the decision on a call that the model made by the tool's alias", async () => {
    const { harness, session } = await shopTurn(calls(["c1", "cancel"]), say("I can't."));
    // The decision names the tool by its canonical name, whatever the call says.
    const path = (await session.path()).map((entry) =>
      entry.type === "message_block" && entry.block.type === "tool_call"
        ? { ...entry, block: { ...entry.block, name: "cancel_alias" } }
        : entry,
    );
    const [turn] = turnsOf(path);
    assert.ok(turn !== undefined);
    assert.equal(itemsOf(await turnReceipt(turn, sourceOf(harness.registry)), "policy")[0]?.decision, "deny");
  });

  test("is not written for a turn that only read", async () => {
    const { harness, session } = await shopTurn(calls(["c1", "lookup"]), say("Found it."));
    const path = await session.path();
    const [turn] = turnsOf(path);
    assert.ok(turn !== undefined);
    assert.equal(await turnReceipt(turn, sourceOf(harness.registry)), undefined);
  });

  test("holds a refused call without an effect, and leaves out the read beside it", async () => {
    const { harness, session } = await shopTurn(calls(["c1", "lookup"], ["c2", "cancel"]), say("I can't."));
    const path = await session.path();
    const [turn] = turnsOf(path);
    assert.ok(turn !== undefined);
    const receipt = await turnReceipt(turn, sourceOf(harness.registry));
    await assertVerifies(receipt);
    const [policy, ...others] = itemsOf(receipt, "policy");
    assert.equal(others.length, 0);
    assert.deepEqual([policy?.callId, policy?.tool, policy?.decision], ["c2", "cancel", "deny"]);
    assert.deepEqual(itemsOf(receipt, "effect"), [{ callId: "c2", status: "none" }]);
  });

  test("says unknown and isError for a write that threw", async () => {
    const { harness, session } = await shopTurn(calls(["c1", "charge"]), say("It failed."));
    const path = await session.path();
    const [turn] = turnsOf(path);
    assert.ok(turn !== undefined);
    const receipt = await turnReceipt(turn, sourceOf(harness.registry));
    await assertVerifies(receipt);
    const [effect] = itemsOf(receipt, "effect");
    assert.deepEqual([effect?.outcome, effect?.isError], ["unknown", true]);
  });

  test("keeps the text after the session was purged, and one written later has no purged text", async () => {
    const { harness, session, backend } = await shopTurn(calls(["c1", "charge"]), say("It failed."));
    const path = await session.path();
    const [turn] = turnsOf(path);
    assert.ok(turn !== undefined);
    const before = await turnReceipt(turn, sourceOf(harness.registry));
    const kept = structuredClone(before);
    await session.close();
    const marks = [{ runId: turn.turnId, callId: "c1", tool: "charge" }];
    await purgeSession({ ...backend, key: KEY, marks });
    assert.deepEqual(before, kept);
    await assertVerifies(before);

    const purged = await openSession({ ...backend, key: KEY });
    const purgedPath = await purged.path();
    const [again] = turnsOf(purgedPath);
    assert.ok(again !== undefined);
    const after = await turnReceipt(again, sourceOf(harness.registry));
    await assertVerifies(after);
    assert.ok(!JSON.stringify(after).includes("card network"));
    await purged.close();
  });
});

describe("a receipt of a call that the app's own code made", () => {
  const fromCall = (path: readonly SessionEntry[], callId: string) =>
    path.slice(path.findIndex((entry) => entry.id === callId));

  test("has neither goal nor reply, and is separate from a turn's", async () => {
    const { harness } = await codeCallHarness();
    const session = await openSession({ ...memoryBackend(), key: KEY });
    const { callId } = await harness.invokeTool(session, { tool: "charge", input: { orderId: "o1" } });
    const receipt = await codeCallReceipt(fromCall(await session.path(), callId), sourceOf(harness.registry));
    await assertVerifies(receipt);
    assert.equal(receipt?.turnId, callId);
    assert.deepEqual(stepOf(receipt, "goal"), { step: "goal", status: "none" });
    assert.deepEqual(stepOf(receipt, "reply"), { step: "reply", status: "none" });
    assert.equal(itemsOf(receipt, "effect")[0]?.outcome, "unknown");
  });

  test("is written for a refused call and not for a read or a waiting call", async () => {
    const { harness } = await codeCallHarness();
    const session = await openSession({ ...memoryBackend(), key: KEY });
    const receiptOf = async (tool: string) => {
      const { callId } = await harness.invokeTool(session, { tool, input: { orderId: "o1" } });
      return codeCallReceipt(fromCall(await session.path(), callId), sourceOf(harness.registry));
    };
    await assertVerifies(await receiptOf("cancel"));
    assert.equal(await receiptOf("lookup"), undefined);
    assert.equal(await receiptOf("refund"), undefined);
  });
});

/** A registry with `buy`, which writes, and `read`, which doesn't. */
function buyRegistry(): ToolRegistry {
  const registry = createToolRegistry();
  for (const name of ["buy", "read"]) {
    const definition = defineTool({
      name,
      description: name,
      inputSchema: { type: "object" },
      ...(name === "buy" ? { effect: { kind: "write" as const } } : {}),
      execute: async () => ({ content: [] }),
    });
    registry.register({ name, source: "builtin", definition: definition as never });
  }
  return registry;
}

/** Builds a log entry by entry. Every entry is parsed as the store does, so no test reads an entry that can't be. */
class Log {
  readonly path: SessionEntry[] = [];
  #messages = 0;

  add(origin: string, body: Item, timestamp = "2026-12-28T10:00:00.000Z"): string {
    const id = `e${this.path.length}`;
    const parentId = this.path.at(-1)?.id ?? null;
    this.path.push(parseEntry({ ...body, id, parentId, seq: this.path.length, timestamp, origin }));
    return id;
  }

  begin(runId = "run-1", input: ContentBlock[] = [{ type: "text", text: "Buy it." }]): this {
    this.message("user", input, "input");
    this.add("harness", { type: "turn_start", runId, mode: "run", system: "s" });
    return this;
  }

  message(origin: "user" | "operator", blocks: ContentBlock[], delivery: string): void {
    this.#messages += 1;
    const messageId = `u${this.#messages}`;
    for (const [index, block] of blocks.entries()) {
      this.add(origin, { type: "message_block", messageId, role: "user", index, block, delivery });
    }
  }

  /** One message of the model, and the ids of its entries. */
  model(blocks: ContentBlock[]): string[] {
    this.#messages += 1;
    const messageId = `m${this.#messages}`;
    const ids = blocks.map((block, index) =>
      this.add("model", { type: "message_block", messageId, role: "assistant", index, block }),
    );
    const stopReason = blocks.some((block) => block.type === "tool_call") ? "tool_calls" : "stop";
    const model = { api: "a", provider: "p", id: "m" };
    this.add("model", { type: "message_end", messageId, model, stopReason });
    return ids;
  }

  async decide(callId: string, input: unknown, decision: string, fields: Item = {}): Promise<void> {
    const inputHash = await canonicalInputHash(input);
    const body = { type: "permission_decision", callId, tool: "buy", decision, policyVersion: "", inputHash };
    this.add("harness", { ...body, ...fields });
  }

  async ask(callId: string, input: unknown, request: Item = {}, fields: Item = {}): Promise<string> {
    const id = `q${this.path.length}`;
    const signed = {
      id,
      kind: "approval",
      callId,
      tool: "buy",
      inputHash: await canonicalInputHash(input),
      keyId: "k1",
      signature: "sig",
      createdAt: "2026-12-28T10:00:00.000Z",
      ...request,
    };
    this.add("harness", { type: "approval_requested", request: signed, input, ...fields });
    return id;
  }

  result(callId: string, fields: Item = {}, timestamp?: string): void {
    const body = { type: "tool_result", callId, tool: "buy", content: [], isError: false, trust: "trusted" };
    this.add("tool", { ...body, ...fields }, timestamp);
  }

  end(runId = "run-1", stopReason = "done"): this {
    this.add("harness", { type: "turn_end", runId, stopReason, steps: 1 });
    return this;
  }

  /** The receipt of the log's only turn. */
  async receipt(options: Partial<ReceiptSource> = {}, wasCutOff = false): Promise<ReceiptBody | undefined> {
    const [turn] = turnsOf(this.path);
    assert.ok(turn !== undefined);
    const approvals = approvalLogOf(this.path);
    return turnReceipt(turn, sourceOf(buyRegistry(), { approvals, ...options }), wasCutOff);
  }
}

const buy = (callId: string, input: unknown = { item: "a" }): ContentBlock => ({
  type: "tool_call",
  callId,
  name: "buy",
  input,
});
const applied = { outcome: "applied" };
const CARD = { action: "Buy", merchantOrTarget: "shop.example" };

describe("the ids of a receipt's calls", () => {
  test.each([
    { name: "a repeat gets a number that no other call has", ids: ["a", "a", "a#2"], unique: ["a", "a#3", "a#2"] },
    {
      name: "a blank id gets one that no other call has",
      ids: ["", "call", " "],
      unique: ["call#2", "call", "call#3"],
    },
    {
      name: "two broken ids that signing makes equal differ",
      ids: ["\ud800", "\ud801"],
      unique: ["\ufffd", "\ufffd#2"],
    },
  ])("$name", ({ ids, unique }) => {
    assert.deepEqual(uniqueCallIds(ids), unique);
  });

  test("two calls of one message with one id each keep their own decision and result", async () => {
    const log = new Log().begin();
    const [dear, cheap] = [{ item: "dear" }, { item: "cheap" }];
    log.model([buy("call_0", dear), buy("call_0", cheap)]);
    await log.decide("call_0", dear, "deny", { rule: "deny[0]" });
    await log.decide("call_0", cheap, "allow", { rule: "allow[0]" });
    log.result("call_0", { isError: true, details: { decision: "deny" } });
    log.result("call_0", applied);
    log.end();
    const receipt = await log.receipt();
    await assertVerifies(receipt);
    assert.deepEqual(
      itemsOf(receipt, "policy").map(({ callId, input, decision }) => [callId, input, decision]),
      [
        ["call_0", dear, "deny"],
        ["call_0#2", cheap, "allow"],
      ],
    );
    assert.deepEqual(
      itemsOf(receipt, "effect").map(({ status, outcome }) => status ?? outcome),
      ["none", "applied"],
    );
  });

  test("an id is the same whether or not the receipt is about the call before it", async () => {
    const log = new Log().begin();
    log.model([{ type: "tool_call", callId: "call_0", name: "read", input: {} }]);
    log.result("call_0", { tool: "read" });
    log.model([buy("call_0")]);
    log.result("call_0", applied);
    log.end();
    assert.deepEqual(
      itemsOf(await log.receipt(), "effect").map(({ callId }) => callId),
      ["call_0#2"],
    );
  });
});

describe("the approval step", () => {
  test("names the earlier answer that covered a call, with its card and command prefix", async () => {
    const log = new Log().begin("run-0");
    log.model([buy("c0")]);
    const first = await log.ask("c0", { item: "a" }, {}, { card: CARD });
    const at = "2026-12-28T12:00:00+02:00";
    const answered = log.add(
      "user",
      {
        type: "approval_resolved",
        resolution: { requestId: first, decision: "allow", by: "ada" },
        sticky: "session",
        allowance: { tool: "buy", commandPrefix: ["git", "status"] },
      },
      at,
    );
    log.result("c0", applied);
    log.end("run-0");
    log.begin("run-1").model([buy("c1")]);
    await log.decide("c1", { item: "a" }, "ask");
    await log.decide("c1", { item: "a" }, "allow", { by: "sticky", rule: `sticky:${answered}` });
    log.result("c1", applied);
    log.end();
    const turn = turnsOf(log.path)[1];
    assert.ok(turn !== undefined);
    const receipt = await turnReceipt(turn, sourceOf(buyRegistry(), { approvals: approvalLogOf(log.path) }));
    await assertVerifies(receipt);
    assert.deepEqual(itemsOf(receipt, "approval")[0]?.answers, [
      {
        kind: "earlier_approval",
        heldFor: "session",
        commandPrefix: ["git", "status"],
        card: CARD,
        by: "ada",
        at: "2026-12-28T10:00:00.000Z",
      },
    ]);
  });

  test("holds the lease and the handoff that followed it", async () => {
    const log = new Log().begin();
    log.model([buy("c1")]);
    await log.decide("c1", { item: "a" }, "allow", { by: "lease", rule: "lease:l1" });
    const handoff = { site: "shop.example", obstacle: "sign-in", partition: "auth" };
    const requestId = await log.ask("c1", { item: "a" }, { kind: "handoff", handoff });
    log.add("user", { type: "approval_resolved", resolution: { requestId, report: "finished" } });
    log.result("c1", applied);
    log.end();
    const receipt = await log.receipt();
    await assertVerifies(receipt);
    const [item] = itemsOf(receipt, "approval");
    assert.equal(item?.leaseId, "l1");
    assert.deepEqual(item?.answers, [{ kind: "handoff", handoff, report: "finished", at: "2026-12-28T10:00:00.000Z" }]);
  });

  test("doesn't name a lease when a person had to be asked after all", async () => {
    const log = new Log().begin();
    log.model([buy("c1")]);
    await log.decide("c1", { item: "a" }, "allow", { by: "lease", rule: "lease:l1" });
    await log.decide("c1", { item: "a" }, "ask");
    const requestId = await log.ask("c1", { item: "a" });
    log.add("user", { type: "approval_resolved", resolution: { requestId, decision: "allow" } });
    log.result("c1", applied);
    log.end();
    const [item] = itemsOf(await log.receipt(), "approval");
    assert.equal(item?.leaseId, undefined);
    assert.equal((item?.answers as Item[] | undefined)?.[0]?.kind, "approval");
  });

  test.each([
    { name: "a later rule allowed the call", later: ["allow", { rule: "allow[0]" }] as const },
    { name: "a rule refused the call after all", later: ["deny", { rule: "deny[0]" }] as const },
  ])("doesn't name a lease when $name", async ({ later: [decision, fields] }) => {
    const log = new Log().begin();
    log.model([buy("c1")]);
    await log.decide("c1", { item: "a" }, "allow", { by: "lease", rule: "lease:l1" });
    await log.decide("c1", { item: "a" }, decision, fields);
    log.result("c1", decision === "deny" ? { isError: true, details: { decision } } : applied);
    log.end();
    assert.deepEqual(itemsOf(await log.receipt(), "approval"), [{ callId: "c1", status: "none" }]);
  });

  test("names the earlier answer and not the lease when that answer covered the question after it", async () => {
    const log = new Log().begin("run-0");
    log.model([buy("c0")]);
    const first = await log.ask("c0", { item: "a" });
    const resolution = { requestId: first, decision: "allow", by: "ada" };
    const answered = log.add("user", { type: "approval_resolved", resolution, sticky: "session" });
    log.result("c0", applied);
    log.end("run-0");
    log.begin("run-1").model([buy("c1")]);
    await log.decide("c1", { item: "a" }, "allow", { by: "lease", rule: "lease:l1" });
    await log.decide("c1", { item: "a" }, "ask");
    await log.decide("c1", { item: "a" }, "allow", { by: "sticky", rule: `sticky:${answered}` });
    log.result("c1", applied);
    log.end();
    const turn = turnsOf(log.path)[1];
    assert.ok(turn !== undefined);
    const receipt = await turnReceipt(turn, sourceOf(buyRegistry(), { approvals: approvalLogOf(log.path) }));
    const [item] = itemsOf(receipt, "approval");
    assert.equal(item?.leaseId, undefined);
    assert.deepEqual(
      answersOf(receipt).map(({ kind, by }) => [kind, by]),
      [["earlier_approval", "ada"]],
    );
  });

  test("holds a question's answer, and the effect of a call that was refused after it ran", async () => {
    const log = new Log().begin();
    log.model([buy("c1")]);
    const requestId = await log.ask("c1", { item: "a" }, { kind: "clarification", question: "Which size?" });
    log.add("user", { type: "approval_resolved", resolution: { requestId, answer: "Large" } });
    await log.decide("c1", { item: "a" }, "deny", { rule: "deny[0]" });
    log.result("c1", { isError: true, details: { decision: "deny" } });
    log.end();
    const receipt = await log.receipt();
    await assertVerifies(receipt);
    const [answer] = answersOf(receipt);
    assert.deepEqual([answer?.question, answer?.answer], ["Which size?", "Large"]);
    assert.equal(itemsOf(receipt, "effect")[0]?.status, "not_reported");
  });
});

describe("what the log alone can't say", () => {
  const bought = async (result: Item = applied): Promise<Log> => {
    const log = new Log().begin();
    log.model([buy("c1")]);
    await log.decide("c1", { item: "a" }, "allow", { rule: "allow[0]" });
    log.result("c1", result);
    return log.end("run-1", "aborted");
  };

  test("the evidence, the checks and the reply of a turn that a crash cut off are lost", async () => {
    const receipt = await (await bought()).receipt({}, true);
    await assertVerifies(receipt);
    assert.deepEqual(itemsOf(receipt, "evidence"), [{ callId: "c1", status: "lost" }]);
    assert.deepEqual(itemsOf(receipt, "check"), [{ callId: "c1", status: "lost" }]);
    assert.deepEqual(stepOf(receipt, "reply"), { step: "reply", status: "lost" });
  });

  test("what the process remembers fills the evidence, the checks, the reason and the changed input", async () => {
    const log = await bought();
    const checks = [{ id: "price", reason: "The total matches.", verdict: "YES" as const }];
    const memory = { ran: true, input: { item: "b" }, reason: "allowed", checked: { evidence: { total: 1 }, checks } };
    const madeBy = log.path.find((entry) => entry.type === "message_block" && entry.block.type === "tool_call")?.id;
    const receipt = await log.receipt({ memoryOf: ({ entryId }) => (entryId === madeBy ? memory : {}) });
    await assertVerifies(receipt);
    assert.deepEqual(itemsOf(receipt, "evidence")[0]?.evidence, { total: 1 });
    assert.deepEqual(itemsOf(receipt, "check")[0]?.checks, checks);
    const [policy] = itemsOf(receipt, "policy");
    assert.deepEqual([policy?.reason, policy?.input], ["allowed", { item: "b" }]);
  });

  test("a tool that ran can't hide it by claiming that it was refused", async () => {
    const receipt = await (await bought({ details: { decision: "deny" } })).receipt();
    assert.equal(itemsOf(receipt, "effect")[0]?.status, "not_reported");
  });

  test("a result that alone claims a refusal, which nothing else shows, doesn't prove one", async () => {
    const log = new Log().begin();
    log.model([buy("c1"), buy("c2")]);
    log.result("c1", { details: { decision: "deny" } });
    log.result("c2", { isError: true, details: { failure: { kind: "invalid_input" } } });
    log.end();
    assert.deepEqual(
      itemsOf(await log.receipt({ memoryOf: () => ({}) }), "effect").map(({ callId, status }) => [callId, status]),
      [["c1", "not_reported"]],
    );
  });

  test("a read that this process saw run isn't listed, whatever it claims", async () => {
    const log = new Log().begin();
    log.model([{ type: "tool_call", callId: "c1", name: "read", input: {} }]);
    log.result("c1", { tool: "read", details: { decision: "deny" } });
    log.end();
    assert.equal(await log.receipt({ memoryOf: () => ({ ran: true }) }), undefined);
  });

  test("a call that never ran and that nobody refused isn't listed", async () => {
    const log = new Log().begin();
    log.model([buy("c1")]);
    log.result("c1", { isError: true, details: { failure: { kind: "not_run", reason: "sibling_failed" } } });
    log.end();
    assert.equal(await log.receipt({ memoryOf: () => ({ ran: false }) }), undefined);
  });

  test("a tool that says it did nothing still ran", async () => {
    const receipt = await (await bought({ outcome: "not_applied" })).receipt();
    assert.equal(itemsOf(receipt, "effect")[0]?.outcome, "not_applied");
  });

  test("a call that shadow mode recorded did nothing", async () => {
    const log = new Log().begin();
    log.model([buy("c1")]);
    const inputHash = await canonicalInputHash({ item: "a" });
    log.add("harness", { type: "shadow_call", callId: "c1", tool: "buy", inputHash });
    log.result("c1");
    log.end();
    assert.equal(await log.receipt(), undefined);
  });
});

describe("secrets and content", () => {
  const SECRET = "sk-very-secret-key";

  test("a secret that stands across two texts of a result is blanked out", async () => {
    const log = new Log().begin();
    log.model([buy("c1")]);
    const texts = ["The key is sk-very-", "secret-key.", "Bye."].map((text) => ({ type: "text", text }));
    const picture = { type: "image", mediaType: "image/png", data: "AAAA" };
    log.result("c1", { ...applied, content: [...texts.slice(0, 2), picture, ...texts.slice(2)] });
    log.end();
    const [effect] = itemsOf(await log.receipt({ secrets: [SECRET] }), "effect");
    const result = effect?.result as Item[];
    assert.deepEqual(
      result.map(({ text }) => text),
      ["The key is [REDACTED].", undefined, "Bye."],
    );
  });

  test.each([
    ["as it is", SECRET, SECRET],
    ["in lower case in the host of an address", "Key-ABC-42", "https://key-abc-42.shop.example/"],
  ])("a known secret is blanked out in every step, written %s", async (_how, secret, written) => {
    const log = new Log().begin("run-1", [{ type: "text", text: `Use ${written}.` }]);
    const input = { key: written };
    log.model([buy(`c-${written}`, input)]);
    await log.decide(`c-${written}`, input, "ask", { rule: written });
    const card = { ...CARD, action: `Pay with ${written}` };
    const requestId = await log.ask(`c-${written}`, input, {}, { card });
    const resolution = { requestId, decision: "allow", reason: written };
    log.add("user", { type: "approval_resolved", resolution });
    log.result(`c-${written}`, { ...applied, content: [{ type: "text", text: written }] });
    log.model([{ type: "text", text: `I used ${written}.` }]);
    log.end();
    const checks = [{ id: "c", reason: written, verdict: "YES" as const, span: written }];
    const memory = { ran: true, reason: written, checked: { evidence: { page: written }, checks } };
    const receipt = await log.receipt({ secrets: [secret], memoryOf: () => memory });
    await assertVerifies(receipt);
    for (const step of receipt?.steps ?? []) {
      const text = JSON.stringify(step);
      assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), `${step.step} holds no secret`);
      assert.ok(text.includes("[REDACTED]"), `${step.step} shows that something was blanked out`);
    }
  });

  test("a picture is named by the hash of its bytes, and broken data by a sentence", async () => {
    const bytes = Buffer.from("picture");
    const log = new Log().begin("run-1", [
      { type: "image", mediaType: "image/png", data: bytes.toString("base64") },
      { type: "image", mediaType: "image/png", data: "%" },
    ]);
    log.model([buy("c1")]);
    log.result("c1", applied);
    log.end();
    const receipt = await log.receipt();
    await assertVerifies(receipt);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    assert.deepEqual(stepOf(receipt, "goal").messages, [
      [
        { type: "image", mediaType: "image/png", sha256 },
        { type: "text", text: "A picture of type image/png was here, and its data could not be read." },
      ],
    ]);
  });

  test("the goal holds what the person sent while the turn ran, and marks what the app wrote", async () => {
    const log = new Log();
    log.message("operator", [{ type: "text", text: "Scheduled." }], "input");
    log.add("harness", { type: "turn_start", runId: "run-1", mode: "run", system: "s" });
    log.model([buy("c1")]);
    log.result("c1", applied);
    log.message("user", [{ type: "text", text: "In blue." }], "steer");
    log.end();
    assert.deepEqual(stepOf(await log.receipt(), "goal").messages, [
      [{ type: "text", text: "Scheduled.", writtenBy: "app" }],
      [{ type: "text", text: "In blue." }],
    ]);
  });
});

test("a result that a later turn wrote for a crashed one belongs to the crashed turn", async () => {
  const log = new Log().begin("run-1");
  log.model([buy("c1")]);
  log.result("c1", { outcome: "unknown", isError: true });
  log.end("run-1", "aborted");
  log.begin("run-2").model([{ type: "text", text: "Hello." }]);
  log.end("run-2");
  const [crashed, next] = turnsOf(log.path);
  assert.ok(crashed !== undefined && next !== undefined);
  assert.equal(crashed.entries.at(-1)?.type, "turn_end");
  assert.equal(next.entries[0]?.type, "message_block");
  assert.equal(await turnReceipt(next, sourceOf(buyRegistry())), undefined);
});
