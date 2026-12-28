// What happens when the app's functions for receipts fail or don't answer: the turn goes on, the app hears of it, and
// the same receipt goes to the store again with the next turn.
import assert from "node:assert/strict";
import { receiptHash, type SignedReceipt } from "@buildanagent/agent-safety";
import { createHarness, type Harness } from "@buildanagent/harness/server";
import { openSession, runTurn } from "@buildanagent/harness/session";
import { describe, test } from "vitest";
import { codeCallHarness } from "../permissions/code-call-fixture.js";
import { answer, calls, cutBefore, exporting, go, loadAll, movedTo, setUp } from "./receipt-harness.js";
import { assertSeries, itemsOf, notesIn, receiptSigner, receiptStore } from "./receipt-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

const turnsWith = (...callIds: string[]) => callIds.flatMap((callId) => exporting(callId));
const never = <T>() => new Promise<T>(() => undefined);
const codeOf = (error: unknown) => (error as { code?: unknown }).code;

/** A store that `state.isDown` switches off, with the JSON of every receipt it was asked to store. */
function brokenStore() {
  const kept = receiptStore();
  const state = { isDown: true };
  const asked: string[] = [];
  const store = async (receipt: SignedReceipt) => {
    asked.push(JSON.stringify(receipt));
    if (state.isDown) throw new Error("the disk is full");
    return kept.settings.store(receipt);
  };
  return { ...kept, state, asked, store };
}

describe("a receipt that the store refuses", () => {
  test("goes to it again with the next turn, unchanged and before the new one", async () => {
    const down = brokenStore();
    const { session, harness, failures } = await setUp(turnsWith("c1", "c2", "c3"), { store: down.store });
    await go(session, harness);
    await go(session, harness);
    assert.deepEqual(
      failures.map(({ receipt }) => receipt?.turnId !== undefined),
      [true, true],
      "the app hears once of each receipt, however often it fails",
    );
    down.state.isDown = false;
    down.asked.length = 0;
    await go(session, harness);
    assert.deepEqual(
      down.all().map((receipt) => itemsOf(receipt, "effect")[0]?.callId),
      ["c1", "c2", "c3"],
    );
    assert.deepEqual(
      down.asked.slice(0, 2),
      failures.map(({ receipt }) => JSON.stringify(receipt)),
    );
    await assertSeries(down.all());
    assert.deepEqual(
      notesIn(await session.path()).map(({ stored }) => stored),
      [false, false, true, true, true],
    );
  });

  test("goes to it once more only, after it was stored", async () => {
    const down = brokenStore();
    const { session, harness } = await setUp([...turnsWith("c1"), say("Hello."), say("Hello.")], { store: down.store });
    await go(session, harness);
    down.state.isDown = false;
    await go(session, harness);
    await go(session, harness);
    assert.equal(down.asked.length, 2);
  });

  test("goes to it from another process, byte for byte", async () => {
    const down = brokenStore();
    const { session, harness, backend, failures } = await setUp(turnsWith("c1"), { store: down.store });
    await go(session, harness);
    const next = await setUp(turnsWith("c2"));
    await go(await openSession({ ...(await movedTo(backend)), key: KEY }), next.harness);
    assert.deepEqual(next.failures, []);
    const [first, second] = next.all();
    assert.equal(JSON.stringify(first), JSON.stringify(failures[0]?.receipt));
    assert.equal(second?.previousReceiptHash, await receiptHash(first as SignedReceipt));
    await assertSeries(next.all());
  });

  test("is written anew when the program died before the log held it", async () => {
    const down = brokenStore();
    const { session, harness, backend } = await setUp(turnsWith("c1"), { store: down.store });
    await go(session, harness);
    const crashed = await cutBefore(backend, (entry) => entry.type === "receipt_data" && entry.about === "receipt");
    const next = await setUp(turnsWith("c2"));
    await go(await openSession({ ...crashed, key: KEY }), next.harness);
    assert.equal(next.all().length, 2);
    await assertSeries(next.all());
  });

  test("isn't stored when the log's copy is no longer the one that was signed", async () => {
    const down = brokenStore();
    const { session, harness, backend } = await setUp(turnsWith("c1"), { store: down.store });
    await go(session, harness);
    const changed = memoryBackend();
    const entries = (await loadAll(backend)).map(({ seq: _seq, ...entry }) =>
      entry.type === "receipt_data" ? { ...entry, json: entry.json.replace("Exported.", "Refused.") } : entry,
    );
    await changed.store.append(KEY, entries);
    const next = await setUp([say("Hello.")]);
    await go(await openSession({ ...changed, key: KEY }), next.harness);
    assert.deepEqual(next.all(), []);
    assert.match(String(next.failures[0]?.error), /isn't the one that was signed/);
  });

  test("doesn't hold up the ones after it", async () => {
    const kept = receiptStore();
    let refused: string | undefined;
    const { session, harness } = await setUp(turnsWith("c1", "c2"), {
      store: async (receipt) => {
        refused ??= receipt.receiptId;
        if (receipt.receiptId === refused) throw new Error("this one never fits");
        return kept.settings.store(receipt);
      },
    });
    await go(session, harness);
    await go(session, harness);
    assert.deepEqual(
      kept.all().map((receipt) => itemsOf(receipt, "effect")[0]?.callId),
      ["c2"],
    );
  });

  test("stays with the original session when it was copied", async () => {
    const down = brokenStore();
    const { session, harness } = await setUp([...turnsWith("c1"), say("Hello.")], { store: down.store });
    await go(session, harness);
    const copy = await session.fork(session.head() ?? "");
    down.state.isDown = false;
    await go(copy, harness);
    assert.deepEqual(down.all(), []);
  });
});

/** Runs a turn of `harness` with a short limit and says how long it took. */
async function timed(work: Promise<unknown>): Promise<number> {
  const start = performance.now();
  await work;
  return performance.now() - start;
}

describe("the app's functions that don't answer", () => {
  test.each(["store", "secrets", "signer"] as const)(
    "%s: the turn ends after the limit, and the app hears",
    async (name) => {
      const hanging = {
        store: { store: never<SignedReceipt> },
        secrets: { secrets: never<string[]> },
        signer: { signer: { ...receiptSigner, algorithm: "Ed25519", keyId: receiptSigner.keyId, sign: never<string> } },
      }[name];
      const limited = { ...hanging, timeoutMs: 300 };
      const { session, harness, failures } = await setUp([...exporting(), say("Hello.")], limited);
      assert.ok((await timed(go(session, harness))) < 2000);
      assert.equal(failures.length, 1);
      assert.equal(codeOf(failures[0]?.error), "receipt_timeout");
      assert.match(String(failures[0]?.error), new RegExp(name));
      assert.equal(failures[0]?.receipt !== undefined, name === "store", "a store that hangs gets a finished receipt");
      const kept = receiptStore();
      await go(session, { ...harness, receipts: kept.settings });
      assert.deepEqual([kept.all().length, kept.failures.length], [1, 0]);
    },
  );

  test("a store that answers late leads to one receipt, and isn't asked again", async () => {
    const kept = receiptStore();
    const asked: string[] = [];
    let release: () => void = () => undefined;
    const { session, harness } = await setUp([...turnsWith("c1"), say("Hello.")], {
      timeoutMs: 500,
      store: async (receipt) => {
        asked.push(receipt.receiptId);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return kept.settings.store(receipt);
      },
    });
    await go(session, harness);
    release();
    await new Promise(setImmediate);
    await go(session, harness);
    assert.deepEqual([asked.length, kept.all().length], [1, 1]);
    assert.deepEqual(
      notesIn(await session.path()).map(({ stored }) => stored),
      [false, true],
    );
  });

  test("a store that hangs costs a turn one limit, however many receipts wait", async () => {
    const { session, harness, failures } = await setUp(turnsWith("c1", "c2", "c3"), { store: never, timeoutMs: 1000 });
    await go(session, harness);
    await go(session, harness);
    assert.ok((await timed(go(session, harness))) < 1900);
    assert.equal(failures.length, 3);
  });

  test("a signer that hangs costs a turn one limit, however many receipts are missing", async () => {
    const down = () => Promise.reject(new Error("no key"));
    const signer = { ...receiptSigner, algorithm: "Ed25519" as const, sign: down };
    const steps = [...turnsWith("c1", "c2", "c3"), say("Hello.")];
    const { session, harness } = await setUp(steps, { signer });
    for (const _turn of [1, 2, 3]) await go(session, harness);
    const hanging = receiptStore();
    const receipts = { ...hanging.settings, signer: { ...signer, sign: never<string> }, timeoutMs: 2000 };
    assert.ok((await timed(go(session, { ...harness, receipts }))) < 3800);
    assert.deepEqual(
      hanging.failures.map(({ error }) => codeOf(error)),
      ["receipt_timeout", "receipt_timeout"],
    );
  });

  /** A turn that is stopped while its store has the receipt, and how long the turn took in all. */
  async function stoppedWhileStoring(store: (receipt: SignedReceipt) => Promise<SignedReceipt>) {
    const stop = new AbortController();
    const set = await setUp(exporting(), {
      timeoutMs: 60_000,
      store: (receipt) => {
        stop.abort();
        return store(receipt);
      },
    });
    const time = await timed(runTurn(set.session, set.harness, { input: "Go.", signal: stop.signal }));
    return { ...set, time };
  }

  test("stopping the turn while its receipt is being stored leaves the store a second at most", async () => {
    const { session, failures, time } = await stoppedWhileStoring(never<SignedReceipt>);
    assert.ok(time > 900 && time < 3000, String(time));
    assert.equal(failures.length, 1);
    assert.equal(notesIn(await session.path())[0]?.stored, false);
  });

  /** A session that a crash left without its receipt, and a harness whose next turn needs a receipt too. */
  async function crashedBeforeReceipt(receipts: Parameters<typeof setUp>[1]) {
    const { session, harness, backend } = await setUp(turnsWith("c1"));
    await go(session, harness);
    const crashed = await cutBefore(backend, (entry) => entry.type === "receipt_written");
    const next = await setUp(turnsWith("c2"), receipts);
    return { ...next, session: await openSession({ ...crashed, key: KEY }) };
  }

  test("a store that hangs costs one limit when the turn writes what a crash left, and its own", async () => {
    let asked = 0;
    const store = () => {
      asked += 1;
      return never<SignedReceipt>();
    };
    const { session, harness, failures } = await crashedBeforeReceipt({ store, timeoutMs: 2000 });
    const time = await timed(go(session, harness));
    assert.ok(time > 1900 && time < 3800, String(time));
    assert.equal(asked, 1);
    assert.equal(failures.length, 2, "the app gets both receipts");
    assert.ok(failures.every(({ receipt }) => receipt !== undefined));
    assert.deepEqual(
      notesIn(await session.path()).map(({ stored }) => stored),
      [false, false],
    );
  });

  test("a stop leaves one second in all, however often the turn writes receipts", async () => {
    const down = { ...receiptSigner, algorithm: "Ed25519" as const, sign: () => Promise.reject(new Error("no key")) };
    const { session, harness } = await setUp([...turnsWith("c1", "c2"), say("Hello.")], { signer: down });
    await go(session, harness);
    await go(session, harness);
    const stop = new AbortController();
    const asked: string[] = [];
    const store = () => {
      asked.push("store");
      stop.abort();
      return never<SignedReceipt>();
    };
    const sign: typeof receiptSigner.sign = (...given) => {
      asked.push("signer");
      return receiptSigner.sign(...given);
    };
    const signer = { ...receiptSigner, algorithm: "Ed25519" as const, sign };
    const receipts = { ...receiptStore().settings, store, signer, timeoutMs: 60_000 };
    const turn = runTurn(session, { ...harness, receipts }, { input: "Go.", signal: stop.signal });
    const time = await timed(turn);
    assert.ok(time > 900 && time < 3000, String(time));
    // The turn's end tries again to write both, and has no time left for the second one.
    assert.deepEqual(asked, ["signer", "store"]);
  });

  test("a receipt is stored when its store answers soon after the stop", async () => {
    const { session, failures } = await stoppedWhileStoring(async (receipt) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return receipt;
    });
    assert.deepEqual(failures, []);
    assert.equal(notesIn(await session.path())[0]?.stored, true);
  });

  test("a turn that was stopped still gets its receipt, and waits a second for it at most", async () => {
    const stop = new AbortController();
    const kept = receiptStore();
    const { harness: plain } = await codeCallHarness({
      steps: exporting(),
      exportBytes: 100,
      onExport: () => stop.abort(),
    });
    const session = await openSession({ ...memoryBackend(), key: KEY });
    const receipts = { ...kept.settings, timeoutMs: 60_000, store: never<SignedReceipt> };
    const time = await timed(runTurn(session, { ...plain, receipts }, { input: "Go.", signal: stop.signal }));
    assert.ok(time > 900 && time < 3000, String(time));
    assert.equal(kept.failures.length, 1);
  });

  test("a turn waits for the save before a pause no longer than the limit", async () => {
    const steps = [calls(["c1", "export"], ["c2", "refund"]), say("Both done.")];
    const { session, harness } = await setUp(steps, { timeoutMs: 20, secrets: never<string[]> });
    const paused = await go(session, harness);
    assert.equal(paused.stopReason, "awaiting_approval");
    await answer(session, harness);
  });

  test.each([0, -1, 1.5, 60_001, Number.NaN, "5"])("createHarness refuses the limit %s", async (timeoutMs) => {
    const { plain } = await setUp([]);
    const receipts = { ...receiptStore().settings, timeoutMs } as Harness["receipts"];
    assert.throws(() => createHarness({ ...plain, receipts } as never), /receipts.timeoutMs must be a whole number/);
  });
});
