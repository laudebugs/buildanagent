// What the log keeps for a receipt: what the checks saw and said before a turn waits, and the input that a call ran with
// after the app's code changed it. Another process then writes the receipt that this one would have written.
import assert from "node:assert/strict";
import type { CheckResult } from "@buildanagent/harness/permissions/node";
import { createHarness, type Harness, type ReceiptSettings } from "@buildanagent/harness/server";
import {
  openSession,
  PURGED_TEXT,
  purgeSession,
  type ReceiptDataEntry,
  rerunFrom,
  runTurn,
  type SessionEntry,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { blockingApprovals, defineTool } from "@buildanagent/sdk";
import { describe, test } from "vitest";
import { appendReceiptData } from "../../src/session/receipt-data.js";
import { receiptStateOf } from "../../src/session/receipt-memory.js";
import { DEFAULT_MAX_ENTRY_BYTES } from "../../src/session/store.js";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import type { Backend } from "./memory-backend.js";
import {
  answer,
  calls,
  cutBefore,
  exporting,
  go,
  input,
  movedTo,
  setUp,
  withChecks,
  withSharedIds,
} from "./receipt-harness.js";
import { itemsOf, receiptSigner, receiptStore } from "./receipt-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

const SECRET = "pw-12345";
const YES: CheckResult = { status: "verdict", verdict: "YES", reason: `The total is ${SECRET}.`, span: SECRET };
const UNSURE: CheckResult = { status: "verdict", verdict: "CANNOT_ASSESS", reason: "No price yet." };

type DataEntry = Extract<SessionEntry, { type: "receipt_data" }>;
const dataIn = (path: readonly SessionEntry[]): DataEntry[] => path.filter((entry) => entry.type === "receipt_data");
const typesIn = (path: readonly SessionEntry[]) => path.map(({ type }) => type);

/** A turn in which a checked export runs and a refund asks a person, and a harness that finishes it. */
async function pausedAfterExport(evidence: () => unknown, secrets: () => readonly string[] = () => [SECRET]) {
  const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Both done.")];
  const set = await setUp(steps, { secrets });
  const harness = await withChecks(set.harness, ["export"], [YES], evidence);
  await go(set.session, harness);
  return { ...set, harness };
}

test("every part of a text fits a log entry, however long the id it belongs to", async () => {
  const appended: ReceiptDataEntry[] = [];
  const append = async (body: ReceiptDataEntry) => {
    appended.push(body);
    return { ...body, id: "e1", parentId: null, seq: 1, timestamp: "", origin: "harness" as const };
  };
  const data = { about: "input" as const, subjectId: "\u0001".repeat(4000), json: "x".repeat(200_000) };
  await appendReceiptData(append, data);
  assert.ok(appended.every((body) => JSON.stringify(body).length < DEFAULT_MAX_ENTRY_BYTES));
  assert.equal(appended.map(({ json }) => json).join(""), data.json);
});

test("nothing is remembered of a turn that began before receipts were on", async () => {
  const { session, harness, plain } = await setUp([calls(["c1", "refund"]), say("Done.")]);
  await go(session, plain);
  await answer(session, harness);
  assert.equal(receiptStateOf(session).notes.size, 0);
});

describe("before a turn waits for a person", () => {
  test("what the checks saw and said is saved, and another process shows it in the receipt", async () => {
    const paused = await pausedAfterExport(() => ({ page: `Total: ${SECRET}` }));
    const path = await paused.session.path();
    assert.ok(!JSON.stringify(dataIn(path)).includes(SECRET), "the known secrets are removed before they are saved");
    const types = typesIn(path);
    assert.ok(types.indexOf("receipt_data") < types.indexOf("approval_requested"));

    const next = await setUp([say("Both done.")], { secrets: () => [SECRET] });
    await answer(await openSession({ ...(await movedTo(paused.backend)), key: KEY }), next.harness);
    assert.deepEqual(next.failures, []);
    const [receipt] = next.all();
    assert.deepEqual(itemsOf(receipt, "evidence"), [
      { callId: "c1", evidence: { page: "Total: [REDACTED]" } },
      { callId: "c2", status: "none" },
    ]);
    assert.deepEqual(itemsOf(receipt, "check"), [
      {
        callId: "c1",
        checks: [{ id: "price", verdict: "YES", reason: "The total is [REDACTED].", span: "[REDACTED]" }],
      },
      { callId: "c2", status: "none" },
    ]);
    assert.equal(typeof itemsOf(receipt, "policy")[0]?.reason, "string", "and why the first call was allowed");
  });

  test("each decision is saved once, whatever its call's place in the message, and an approved input isn't", async () => {
    const steps = [calls(["c1", "refund"], ["c2", "export"]), calls(["c3", "refund"]), say("Done.")];
    const { session, harness: plain } = await setUp(steps);
    const harness = await withChecks(plain, ["export"], [YES]);
    await go(session, harness);
    const decided = (await session.path()).filter((entry) => entry.type === "permission_decision");
    const subjectsOf = async () => dataIn(await session.path()).map(({ about, subjectId }) => [about, subjectId]);
    assert.deepEqual((await subjectsOf()).sort(), decided.map(({ id }) => ["checks", id]).sort());
    await answer(session, harness);
    const saved = await subjectsOf();
    assert.equal(new Set(saved.map(String)).size, saved.length);
    assert.ok(saved.every(([about]) => about === "checks"));
  });

  test("a call that one of two answers let run has its checks saved before the turn waits again", async () => {
    const { session, harness: plain } = await setUp([calls(["c1", "refund"], ["c2", "refund"]), say("Done.")]);
    const harness = await withChecks(plain, ["refund"], [YES, YES, YES]);
    await go(session, harness);
    await answer(session, harness);
    const path = await session.path();
    const decided = path.filter((entry) => entry.type === "permission_decision").map(({ id }) => id);
    assert.equal(decided.length, 3, "the answered call was decided again");
    assert.deepEqual(
      dataIn(path).map(({ subjectId }) => subjectId),
      decided,
    );
  });

  test("evidence that is larger than a log entry may be is saved in parts", async () => {
    // Quotes and line breaks grow when the text is written as JSON inside JSON, and the last sign is a character pair.
    const page = `${'"\n'.repeat(60_000)}${"\u{1F6D2}".repeat(20_000)}`;
    const paused = await pausedAfterExport(() => ({ page }));
    assert.ok(dataIn(await paused.session.path()).length > 3);
    const next = await setUp([say("Both done.")]);
    await answer(await openSession({ ...(await movedTo(paused.backend)), key: KEY }), next.harness);
    assert.deepEqual(itemsOf(next.all()[0], "evidence")[0]?.evidence, { page });
  });

  test("nothing is saved when the secrets can't be read, and this process still knows what was checked", async () => {
    let isLocked = true;
    const secrets = () => {
      if (isLocked) throw new Error("the vault is locked");
      return [SECRET];
    };
    const paused = await pausedAfterExport(() => "the page", secrets);
    assert.deepEqual(dataIn(await paused.session.path()), []);
    assert.match(String(paused.failures[0]?.error), /the vault is locked/);
    isLocked = false;
    await answer(paused.session, paused.harness);
    assert.equal(itemsOf(paused.all()[0], "evidence")[0]?.evidence, "the page");
  });

  test("a code call that asks saves what its checks said", async () => {
    const set = await setUp([]);
    const harness = await withChecks(set.harness, ["refund"], [UNSURE, YES]);
    await harness.invokeTool(set.session, { tool: "refund", input });
    const types = typesIn(await set.session.path());
    assert.ok(types.includes("receipt_data"));
    assert.ok(types.indexOf("receipt_data") < types.indexOf("approval_requested"));
  });

  test("a run that waits for the answer saves it too", async () => {
    let requested: () => void = () => undefined;
    const isAsked = new Promise<void>((resolve) => {
      requested = resolve;
    });
    const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Both done.")];
    const { session, harness: plain } = await setUp(steps);
    const checked = await withChecks(plain, ["export"], [YES]);
    let allow: () => void = () => undefined;
    const interceptors = blockingApprovals(async (request) => {
      requested();
      await new Promise<void>((resolve) => {
        allow = resolve;
      });
      return { requestId: request.id, decision: "allow", by: "ada" };
    });
    const turn = go(session, { ...checked, interceptors });
    await isAsked;
    while (!typesIn(await session.path()).includes("approval_requested")) await new Promise(setImmediate);
    assert.equal(dataIn(await session.path()).length > 0, true);
    allow();
    await turn;
  });

  test("a turn that doesn't wait saves nothing", async () => {
    const { session, harness } = await setUp(exporting());
    await go(session, await withChecks(harness, ["export"], [YES]));
    assert.deepEqual(dataIn(await session.path()), []);
  });
});

/** `harness` with a hook that turns every input into `changed`. */
const changing = (harness: Harness, changed: unknown): Harness => ({
  ...harness,
  interceptors: { beforeToolCall: async () => ({ decision: "allow", input: changed }) },
});

const shownInput = (receipt: Parameters<typeof itemsOf>[0]) => itemsOf(receipt, "policy")[0]?.input;

describe("a turn whose receipt can't be signed", () => {
  const signer = { ...receiptSigner, algorithm: "Ed25519" as const, sign: () => Promise.reject(new Error("no key")) };

  /** The receipt that another process writes for the session, after this one ended as it should. */
  async function receiptElsewhere(backend: Backend) {
    const next = await setUp([say("Hello.")]);
    await go(await openSession({ ...(await movedTo(backend)), key: KEY }), next.harness);
    assert.deepEqual(next.failures, []);
    return next.all()[0];
  }

  test("has what its checks said saved, without the known secrets", async () => {
    const { session, harness, backend, failures } = await setUp(exporting(), {
      signer,
      secrets: () => [SECRET, "Key-42X"],
    });
    const evidence = () => `Total: ${SECRET} at https://key-42x.example`;
    await go(session, await withChecks(harness, ["export"], [YES], evidence));
    assert.equal(failures.length, 1);
    assert.ok(!/pw-12345|key-42x/i.test(JSON.stringify(dataIn(await session.path()))));
    const receipt = await receiptElsewhere(backend);
    assert.deepEqual(itemsOf(receipt, "evidence"), [
      { callId: "c1", evidence: "Total: [REDACTED] at https://[REDACTED].example" },
    ]);
    assert.equal(itemsOf(receipt, "check")[0]?.status, undefined);
  });

  test("tells the app too when what its checks said can't be saved, and stays done", async () => {
    const { session, harness, backend, failures } = await setUp(exporting(), { signer });
    const append = backend.store.append.bind(backend.store);
    backend.store.append = async (key, entries, options) => {
      if (entries.some(({ type }) => type === "receipt_data")) throw new Error("the disk is full");
      return append(key, entries, options);
    };
    const { stopReason } = await go(session, await withChecks(harness, ["export"], [YES]));
    assert.equal(stopReason, "done");
    assert.deepEqual(
      failures.map(({ error }) => String(error)),
      ["Error: no key", "Error: the disk is full"],
    );
  });

  test.each([
    ["the signer fails", { signer }],
    ["the secrets can't be read", { secrets: () => Promise.reject(new Error("the vault is locked")) }],
  ])("doesn't call its reply lost when a person stopped it and %s", async (_when, broken) => {
    const stop = new AbortController();
    const { harness: plain } = await codeCallHarness({
      steps: exporting(),
      exportBytes: 100,
      onExport: () => stop.abort(),
    });
    const backend = memoryBackend();
    const session = await openSession({ ...backend, key: KEY });
    const harness = { ...plain, receipts: { ...receiptStore().settings, ...broken } };
    await runTurn(session, harness, { input: "Go.", signal: stop.signal });
    const receipt = await receiptElsewhere(backend);
    const reply = receipt?.steps.find(({ step }) => step === "reply");
    assert.equal((reply as { status?: unknown } | undefined)?.status, "none");
  });

  test("shows elsewhere too that the app's own hook refused a call", async () => {
    const refusing = async (receipts: Partial<ReceiptSettings>) => {
      const { harness, ...set } = await setUp([calls(["c1", "export"]), say("I can't.")], receipts);
      const { pipeline: _pipeline, ...bare } = harness;
      const interceptors: Harness["interceptors"] = {
        beforeToolCall: async () => ({ decision: "deny", reason: "Not today." }),
      };
      await go(set.session, { ...bare, interceptors } as Harness);
      assert.equal(set.runs.length, 0);
      return set;
    };
    const signed = await refusing({});
    const unsigned = await refusing({ signer });
    const receipt = await receiptElsewhere(unsigned.backend);
    assert.deepEqual(itemsOf(receipt, "effect"), itemsOf(signed.all()[0], "effect"));
  });
});

describe("an input that the app's code changes", () => {
  test("runs or not as it does without receipts when it holds half a character", async () => {
    const step = {
      content: [{ type: "tool_call" as const, callId: "c1", name: "export", input: { orderId: "\ud800" } }],
    };
    const outcomeOf = async (isJudged: boolean, hasReceipts: boolean) => {
      const { session, harness, plain, runs, failures } = await setUp([step, say("Done.")]);
      const { pipeline, ...bare } = hasReceipts ? harness : plain;
      const { stopReason } = await go(session, { ...bare, ...(isJudged ? { pipeline } : {}) } as Harness);
      const types = typesIn(await session.path()).filter((type) => !type.startsWith("receipt"));
      return { runs: runs.length, stopReason, failures, types };
    };
    for (const isJudged of [false, true]) {
      assert.deepEqual(await outcomeOf(isJudged, true), await outcomeOf(isJudged, false));
    }
    assert.equal((await outcomeOf(false, true)).runs, 1);
  });

  test("is saved when it differs from the model's only in half a character", async () => {
    const step = {
      content: [{ type: "tool_call" as const, callId: "c1", name: "export", input: { orderId: "\ud800" } }],
    };
    const { session, harness, runs } = await setUp([step, say("Done.")]);
    const { pipeline: _pipeline, ...bare } = harness;
    await go(session, changing(bare as Harness, { orderId: "\ud801" }));
    assert.equal(runs.length, 1);
    assert.deepEqual(
      dataIn(await session.path()).map(({ json }) => json),
      ['{"orderId":"\\ud801"}'],
    );
  });

  test("is saved before the tool runs, so the receipt shows it after a crash", async () => {
    const { session, harness, backend, all } = await setUp(exporting(), { secrets: () => [SECRET] });
    await go(session, changing(harness, { orderId: "o2", note: SECRET }));
    const [data] = dataIn(await session.path());
    assert.deepEqual(
      [data?.about, data?.subjectId, data?.json],
      ["input", "c1", '{"orderId":"o2","note":"[REDACTED]"}'],
    );
    assert.deepEqual(shownInput(all()[0]), { orderId: "o2", note: "[REDACTED]" });
    for (const at of ["receipt_written", "tool_result"]) {
      const crashed = await cutBefore(backend, (entry) => entry.type === at);
      const next = await setUp([say("Hello.")]);
      await go(await openSession({ ...crashed, key: KEY }), next.harness);
      assert.deepEqual(shownInput(next.all()[0]), { orderId: "o2", note: "[REDACTED]" }, at);
    }
  });

  test("is shown when the rules refuse it", async () => {
    const { session, harness, all } = await setUp([calls(["c1", "cancel"]), say("I can't.")]);
    await go(session, changing(harness, { orderId: "o2" }));
    assert.deepEqual(shownInput(all()[0]), { orderId: "o2" });
  });

  test("goes to its own call when the model gives two calls one id", async () => {
    const { session, harness, all } = await setUp([calls(["c1", "cancel"], ["c1", "export"]), say("Done.")]);
    const interceptors: Harness["interceptors"] = {
      beforeToolCall: async ({ tool }) =>
        tool === "export" ? { decision: "allow", input: { orderId: "o2" } } : { decision: "allow" },
    };
    await go(session, { ...harness, interceptors });
    const items = itemsOf(all()[0], "policy");
    assert.deepEqual(
      items.map((item) => [item.tool, item.input]),
      [
        ["cancel", { orderId: "o1" }],
        ["export", { orderId: "o2" }],
      ],
    );
    assert.equal(new Set(items.map(({ callId }) => callId)).size, 2);
  });

  test("is shown when the harness's wrapper changed it, for a turn and for a code call", async () => {
    const { session, harness, runs, all } = await setUp(exporting());
    const wrap: Harness["wrap"] = (tool) => ({
      ...tool.definition,
      execute: (_input, ctx) => tool.definition.execute({ orderId: "o3" }, ctx),
    });
    const wrapped = { ...harness, wrap };
    await go(session, wrapped);
    await createHarness(wrapped).invokeTool(session, { tool: "export", input });
    assert.deepEqual(
      runs.map((run) => run.split(":")[1]),
      ["o3", "o3"],
    );
    assert.deepEqual(all().map(shownInput), [{ orderId: "o3" }, { orderId: "o3" }]);
  });

  test("runs all the same when the secrets can't be read, and the log says only that it changed", async () => {
    let isLocked = true;
    const secrets = () => {
      if (isLocked) throw new Error("the vault is locked");
      return [];
    };
    const { session, harness, backend, runs, all, failures } = await setUp([...exporting(), say("Hello.")], {
      secrets,
    });
    await go(session, changing(harness, { orderId: "o2" }));
    assert.equal(runs.length, 1);
    assert.ok(failures.length > 0);
    assert.deepEqual(
      dataIn(await session.path()).map(({ json }) => json),
      [""],
    );
    const elsewhere = await openSession({ ...(await movedTo(backend)), key: KEY });
    isLocked = false;
    await go(session, harness);
    assert.deepEqual(shownInput(all()[0]), { orderId: "o2" }, "this process still knows it");
    const next = await setUp([say("Hello.")]);
    await go(elsewhere, next.harness);
    assert.match(String(shownInput(next.all()[0])), /app changed this input/);
  });

  test("is not saved when it is the model's, or without the setting", async () => {
    const { session, harness, plain } = await setUp([...exporting(), ...exporting("c2")]);
    await go(session, changing(harness, { orderId: "o1" }));
    await go(session, changing(plain, { orderId: "o2" }));
    assert.deepEqual(dataIn(await session.path()), []);
  });

  test("shows a date as JSON does, without a permission pipeline too", async () => {
    const { session, harness, all } = await setUp(exporting());
    const { pipeline: _pipeline, ...bare } = harness;
    await go(session, changing(bare as Harness, { orderId: "o2", when: new Date(0) }));
    assert.deepEqual(shownInput(all()[0]), { orderId: "o2", when: "1970-01-01T00:00:00.000Z" });
  });
});

test("a purge blanks what the log keeps for the receipt of a marked call", async () => {
  const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Both done.")];
  const { session, harness, backend } = await setUp(steps, { store: () => Promise.reject(new Error("down")) });
  const checked = await withChecks(
    changing(harness, { orderId: "o2-private" }),
    ["export"],
    [YES],
    () => "a private page",
  );
  await go(session, checked);
  await answer(session, checked);
  const abouts = new Set(dataIn(await session.path()).map(({ about }) => about));
  assert.deepEqual([...abouts].sort(), ["checks", "input", "receipt"]);
  const start = (await session.path()).find((entry) => entry.type === "turn_start");
  const runId = start?.type === "turn_start" ? start.runId : "";
  await session.close();
  await purgeSession({ ...backend, key: KEY, marks: [{ runId, callId: "c1", tool: "export" }] });
  const reopened = await openSession({ ...backend, key: KEY });
  const text = JSON.stringify(dataIn(await reopened.path()));
  assert.ok(!text.includes("private page"), text);
  // The receipt that holds the call can't be stored later. The app got it when the store failed.
  const next = await setUp([say("Hello.")]);
  await go(reopened, next.harness);
  assert.deepEqual(next.all(), []);
  const [failure, ...others] = next.failures;
  assert.equal((failure?.error as { code?: unknown } | undefined)?.code, "receipt_purged");
  assert.deepEqual([failure?.receipt, others], [undefined, []]);
  assert.ok(!/private|export/.test(String(failure?.error)), "the message holds nothing of the deleted call");
  // The log notes that the app was told, so another process doesn't tell it again.
  const later = await setUp([say("Hello.")]);
  await reopened.close();
  await go(await openSession({ ...backend, key: KEY }), later.harness);
  assert.deepEqual(later.failures, []);
});

describe("a purge in the process that still knows what was checked", () => {
  const PRIVATE: CheckResult = { status: "verdict", verdict: "YES", reason: "A private reason." };

  /** Runs `steps` while the secrets can't be read, purges the first call of each tool of `purged`, and opens the session again. */
  async function purgedWhileLocked(
    steps: Parameters<typeof setUp>[0],
    tools: string[],
    { isPurged = true, purged = tools, adapt = (harness: Harness) => harness } = {},
  ) {
    let isLocked = true;
    const secrets = () => {
      if (isLocked) throw new Error("the vault is locked");
      return [];
    };
    const set = await setUp(steps, { secrets });
    let page = 0;
    const evidence = () => {
      page += 1;
      return `private page ${page}`;
    };
    const harness = await withChecks(adapt(set.harness), tools, [PRIVATE, PRIVATE], evidence);
    await go(set.session, harness);
    const path = await set.session.path();
    const start = path.find((entry) => entry.type === "turn_start");
    const runId = start?.type === "turn_start" ? start.runId : "";
    await set.session.close();
    const made = path.flatMap((entry) =>
      entry.type === "message_block" && entry.block.type === "tool_call" ? [entry.block] : [],
    );
    const marks = purged.map((tool) => ({ runId, callId: made.find(({ name }) => name === tool)?.callId ?? "", tool }));
    if (isPurged) await purgeSession({ ...set.backend, key: KEY, marks });
    isLocked = false;
    return { ...set, harness, session: await openSession({ ...set.backend, key: KEY }) };
  }

  test("keeps what was deleted out of the receipt and the log, and shows the other calls", async () => {
    const steps = [calls(["c1", "export"], ["c2", "export"]), say("Done."), say("Hello.")];
    const { session, harness, all } = await purgedWhileLocked(steps, ["export"]);
    await go(session, harness);
    assert.deepEqual(itemsOf(all()[0], "evidence"), [
      { callId: "c1", status: "lost" },
      { callId: "c2", evidence: "private page 2" },
    ]);
    assert.equal(itemsOf(all()[0], "policy")[0]?.reason, undefined);
    assert.ok(!JSON.stringify([all(), await session.path()]).includes("private page 1"));
  });

  test("keeps it out when the model gives two calls one id and only the second was purged", async () => {
    const steps = [calls(["c1", "export"], ["c1", "cancel"]), say("Done."), say("Hello.")];
    const { session, harness, all } = await purgedWhileLocked(steps, ["export", "cancel"], { purged: ["cancel"] });
    await go(session, harness);
    const [kept, purged] = itemsOf(all()[0], "policy");
    assert.deepEqual([kept?.tool, purged?.tool], ["export", "cancel"]);
    assert.deepEqual(itemsOf(all()[0], "evidence"), [
      { callId: kept?.callId, evidence: "private page 1" },
      { callId: purged?.callId, status: "lost" },
    ]);
    assert.ok(!JSON.stringify([all(), await session.path()]).includes("private page 2"));
  });

  test("keeps the deleted input of an app's change out too", async () => {
    let isLocked = true;
    const secrets = () => {
      if (isLocked) throw new Error("the vault is locked");
      return [];
    };
    const { session, harness, backend, all } = await setUp([...exporting(), say("Hello.")], { secrets });
    await go(session, changing(harness, { orderId: "o2-private" }));
    const start = (await session.path()).find((entry) => entry.type === "turn_start");
    const runId = start?.type === "turn_start" ? start.runId : "";
    await session.close();
    await purgeSession({ ...backend, key: KEY, marks: [{ runId, callId: "c1", tool: "export" }] });
    isLocked = false;
    await go(await openSession({ ...backend, key: KEY }), harness);
    assert.equal(all().length, 1);
    assert.ok(!JSON.stringify(all()).includes("o2-private"));
  });

  test("holds for a call that still waits when the session leaves it behind", async () => {
    const { session, harness, all } = await purgedWhileLocked([calls(["c1", "refund"]), say("Hello.")], ["refund"]);
    const first = (await session.path()).find((entry) => entry.type === "message_block");
    await rerunFrom(session, harness, first?.parentId ?? "", { input: "Never mind." });
    assert.ok(!JSON.stringify([all(), await session.path()]).includes("private"));
  });

  test("keeps it out of what the log saves when the turn goes on and waits again", async () => {
    const steps = [calls(["c1", "export"], ["c2", "refund"], ["c3", "refund"]), say("Done.")];
    const { session, harness } = await purgedWhileLocked(steps, ["export"]);
    await answer(session, harness);
    const saved = dataIn(await session.path());
    assert.ok(saved.length > 0);
    assert.ok(!JSON.stringify(saved).includes("private"));
  });

  test("lets a waiting call keep its checks when nothing was deleted", async () => {
    const steps = [calls(["c1", "refund"]), say("Done.")];
    const { session, harness, all } = await purgedWhileLocked(steps, ["refund"], { isPurged: false });
    await answer(session, harness, "deny");
    assert.match(String(itemsOf(all()[0], "evidence")[0]?.evidence), /private page/);
  });

  /** A tool whose calls have no input, such as a refund of the last order. Its result is `text`. */
  function withoutInput(harness: Harness, name: "export" | "refund", text = "Done."): Harness {
    const registry = createToolRegistry();
    const definition = defineTool({
      name,
      description: "Takes no input.",
      inputSchema: { type: "object" },
      effect: { kind: "write" },
      execute: async () => ({ content: [{ type: "text", text }] }),
    });
    registry.register({ name, source: "builtin", definition: definition as never });
    return { ...harness, registry };
  }
  const bareCall = (name: string) => ({ content: [{ type: "tool_call" as const, callId: "c1", name, input: {} }] });

  test("finds a waiting call that had no input, though the purge had nothing to empty", async () => {
    const set = await purgedWhileLocked([bareCall("refund"), say("Done.")], ["refund"], {
      adapt: (harness) => withoutInput(harness, "refund"),
    });
    await answer(set.session, set.harness, "deny");
    assert.deepEqual(itemsOf(set.all()[0], "evidence"), [{ callId: "c1", status: "lost" }]);
    assert.ok(!JSON.stringify([set.all(), await set.session.path()]).includes("private"));
  });

  test("isn't seen in a result that only reads like a purged one", async () => {
    const set = await purgedWhileLocked([bareCall("export"), say("Done."), say("Hello.")], ["export"], {
      isPurged: false,
      adapt: (harness) => withoutInput(harness, "export", PURGED_TEXT),
    });
    await go(set.session, set.harness);
    assert.deepEqual(itemsOf(set.all()[0], "evidence"), [{ callId: "c1", evidence: "private page 1" }]);
  });
});

describe("the mark that a purge leaves", () => {
  /** A finished turn whose call c1 a purge can mark, in a session that is closed. */
  async function finished(hasReceipts: boolean) {
    const { session, harness, plain, backend } = await setUp([...exporting(), say("Hello.")]);
    await go(session, hasReceipts ? harness : plain);
    const path = await session.path();
    const start = path.find((entry) => entry.type === "turn_start");
    const made = path.find((entry) => entry.type === "message_block" && entry.block.type === "tool_call");
    await session.close();
    const marks = [{ runId: start?.type === "turn_start" ? start.runId : "", callId: "c1", tool: "export" }];
    const purge = (over: Partial<typeof backend> = {}) => purgeSession({ ...backend, ...over, key: KEY, marks });
    const reopened = async () => {
      const opened = await openSession({ ...backend, key: KEY });
      const path = await opened.path();
      await opened.close();
      return path;
    };
    return { backend, harness, made, purge, reopened };
  }
  const marksOf = (path: readonly SessionEntry[]) => path.filter((entry) => entry.type === "call_purged");

  test("names the entry that made the call and holds nothing of it", async () => {
    const { made, purge, reopened, harness, backend } = await finished(true);
    await purge();
    const session = await openSession({ ...backend, key: KEY });
    const [mark, ...others] = marksOf(await session.path());
    assert.equal(others.length, 0);
    const { id, parentId, seq, timestamp, ...rest } = mark as SessionEntry;
    assert.ok([id, parentId, seq, timestamp].every((value) => value !== undefined));
    assert.deepEqual(rest, { type: "call_purged", origin: "harness", callEntryId: made?.id });
    await go(session, harness);
    await session.close();
    assert.deepEqual(await purge(), { purged: false }, "the call is marked already");
    assert.equal(marksOf(await reopened()).length, 1);
  });

  test("is written for each of several calls, on the session's current branch", async () => {
    const { session, harness, backend } = await setUp([calls(["c1", "export"], ["c2", "export"]), say("Done.")]);
    const { lastEntryId } = await go(session, harness);
    const start = (await session.path()).find((entry) => entry.type === "turn_start");
    const runId = start?.type === "turn_start" ? start.runId : "";
    await session.close();
    const marks = ["c1", "c2"].map((callId) => ({ runId, callId, tool: "export" }));
    await purgeSession({ ...backend, key: KEY, marks });
    const path = await (await openSession({ ...backend, key: KEY })).path();
    assert.equal(marksOf(path).length, 2);
    assert.ok(path.some(({ id }) => id === lastEntryId));
  });

  test("doesn't hide that HEAD was moved, so the next turn records no crash", async () => {
    const { session, harness, backend } = await setUp([...exporting(), say("Hello.")]);
    await go(session, harness);
    const path = await session.path();
    const start = path.find((entry) => entry.type === "turn_start");
    await session.checkout(path.find((entry) => entry.type === "tool_result")?.id as string);
    await session.close();
    const runId = start?.type === "turn_start" ? start.runId : "";
    await purgeSession({ ...backend, key: KEY, marks: [{ runId, callId: "c1", tool: "export" }] });
    const reopened = await openSession({ ...backend, key: KEY });
    await go(reopened, harness);
    const ends = (await reopened.path()).flatMap((entry) => (entry.type === "turn_end" ? [entry.stopReason] : []));
    assert.deepEqual(ends, ["done"]);
  });

  test("isn't written in a session without receipts", async () => {
    const { purge, reopened } = await finished(false);
    assert.equal((await purge()).purged, true);
    assert.deepEqual(marksOf(await reopened()), []);
  });

  test("is written together with the emptied entries, so a purge that fails leaves neither", async () => {
    const { backend, purge, reopened } = await finished(true);
    const before = await reopened();
    const failing = { ...backend.index, set: () => Promise.reject(new Error("the disk is full")) };
    await assert.rejects(purge({ index: failing as typeof backend.index }), /disk is full/);
    assert.deepEqual(await reopened(), before);
    const appends: SessionEntry["type"][][] = [];
    const store: typeof backend.store = Object.create(backend.store);
    store.append = (key, entries, options) => {
      appends.push(entries.map(({ type }) => type));
      return backend.store.append(key, entries, options);
    };
    await purge({ store });
    assert.ok(appends.length > 0);
    assert.ok(appends.every((types) => types.at(-1) === "call_purged" && types.includes("tool_result")));
  });
});

describe("a log of an earlier version, in which two calls of one message share an id", () => {
  test("still gets its receipt, with each call's own tool, decision and outcome", async () => {
    const { session, harness, backend } = await setUp([calls(["c1", "export"], ["c2", "cancel"]), say("Done.")]);
    await go(session, harness);
    const unnoted = await cutBefore(backend, (entry) => entry.type === "receipt_written");
    const next = await setUp([say("Hello.")]);
    await go(await openSession({ ...(await withSharedIds(unnoted, { c2: "c1" })), key: KEY }), next.harness);
    const [receipt, ...others] = next.all();
    assert.equal(others.length, 0);
    assert.deepEqual(
      itemsOf(receipt, "policy").map(({ callId, tool, decision }) => [callId, tool, decision]),
      [
        ["c1", "export", "allow"],
        ["c1#2", "cancel", "deny"],
      ],
    );
    assert.deepEqual(
      itemsOf(receipt, "effect").map(({ outcome, status }) => outcome ?? status),
      ["applied", "none"],
    );
  });

  test("shows no evidence of a purged call", async () => {
    const PRIVATE: CheckResult = { status: "verdict", verdict: "YES", reason: "A private reason." };
    const steps = [calls(["c1", "export"], ["c2", "cancel"], ["c3", "refund"]), say("Done.")];
    const { session, harness: plain, backend, all } = await setUp(steps);
    let page = 0;
    const evidence = () => {
      page += 1;
      return `private page ${page}`;
    };
    const harness = await withChecks(plain, ["export", "cancel"], [PRIVATE, PRIVATE], evidence);
    await go(session, harness);
    const start = (await session.path()).find((entry) => entry.type === "turn_start");
    const runId = start?.type === "turn_start" ? start.runId : "";
    const shared = { ...(await withSharedIds(backend, { c2: "c1" })), key: KEY };
    const before = await openSession(shared);
    assert.ok(JSON.stringify(dataIn(await before.path())).includes("private page 2"));
    await before.close();
    await purgeSession({ ...shared, marks: [{ runId, callId: "c1", tool: "cancel" }] });
    const reopened = await openSession(shared);
    await answer(reopened, harness);
    assert.equal(all().length, 1);
    assert.deepEqual(
      itemsOf(all()[0], "policy").map(({ tool }) => tool),
      ["export", "cancel", "refund"],
    );
    // Nothing in such a log tells the two calls apart, so the export's evidence isn't shown either.
    assert.deepEqual(
      itemsOf(all()[0], "evidence").map(({ status }) => status),
      ["lost", "lost", "none"],
    );
    assert.ok(!JSON.stringify([all(), await reopened.path()]).includes("private page 2"));
  });
});
