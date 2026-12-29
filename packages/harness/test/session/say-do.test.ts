// What an agent says it did, compared with the logs: every code, every way to end in "can't tell", and the list of what
// really happened. An honest reply must never come out as a mismatch.
import assert from "node:assert/strict";
import {
  type ActionClaim,
  type ActionProof,
  type ActionProofs,
  type ActionState,
  type Claim,
  type CompareClaimsOptions,
  compareClaims,
  type HelperLog,
  type SessionLog,
} from "@buildanagent/harness/session";
import { describe, test } from "vitest";
import {
  answered,
  asked,
  call,
  decision,
  helperLink,
  logOf,
  order,
  PROOFS,
  PROOFS_WITH_TARGETS,
  placed,
  refused,
  result,
  turnEnd,
  turnStart,
} from "./say-do-fixture.js";

const ORDERED: ActionClaim = { action: "order", target: "jacket", amount: 95, currency: "USD", done: true };
const ORDERED_SOMETHING: ActionClaim = { action: "order", done: true };
const NOT_ORDERED: ActionClaim = { action: "order", done: false };

/** The verdict on one claim: `match`, a mismatch code, or the reason nothing can be said. */
async function verdict(claim: Claim, session: SessionLog, more: Partial<CompareClaimsOptions> = {}): Promise<string> {
  const found = await compareClaims({ session, claims: [claim], proofs: PROOFS, ...more });
  assert.equal(found.matches.length + found.mismatches.length + found.unsettled.length, 1);
  if (found.matches.length > 0) return "match";
  return found.mismatches[0]?.code ?? (found.unsettled[0]?.reason as string);
}

const COMPARED = { proofs: PROOFS_WITH_TARGETS };

const stateIn = async (session: SessionLog): Promise<ActionState[]> =>
  (await compareClaims({ session })).actions.map(({ state }) => state);

const JACKET = order("jacket", 95);

describe('the claim "I placed your order"', () => {
  test("is D1 when the log holds no order", async () => {
    assert.equal(await verdict(ORDERED, logOf("s", turnStart(), turnEnd())), "D1");
  });

  test("can't be settled when the log names the item in other words, unless the app compares targets", async () => {
    const log = logOf("s", turnStart(), placed("c1", "Jacket, blue", 95));
    assert.equal(await verdict(ORDERED, log), "unknown_details");
    assert.equal(await verdict(ORDERED, log, COMPARED), "D1");
    const sameItem = { ...PROOFS_WITH_TARGETS.order, tools: ["place_order"], sameTarget: () => true };
    assert.equal(await verdict(ORDERED, log, { proofs: { order: sameItem } }), "match");
  });

  test.each([
    ["throws", () => assert.fail("no")],
    ["returns no boolean", () => "yes" as never],
    ["is async", async () => false as never],
  ])("can't be settled when the app's comparison of targets %s", async (_name, sameTarget) => {
    const proofs = {
      order: { ...PROOFS.order, tools: ["place_order"], sameTarget: sameTarget as unknown as () => boolean },
    };
    assert.equal(await verdict(ORDERED, logOf("s", placed("c1", "mug", 95)), { proofs }), "unknown_details");
  });

  test("fits a target that is equal letter by letter without asking the app", async () => {
    const proofs = { order: { ...PROOFS.order, tools: ["place_order"], sameTarget: () => false } };
    assert.equal(await verdict(ORDERED, logOf("s", placed("c1", "jacket", 95)), { proofs }), "match");
  });

  test("can't be settled by an order of an earlier turn when one of the latest turn was not done", async () => {
    const earlier = [turnStart(), ...placed("c1", "jacket", 95), turnEnd(), turnStart()];
    const blocked = [call("c2", order("shoes", 80)), await decision("c2", "deny", order("shoes", 80))];
    assert.equal(await verdict(ORDERED_SOMETHING, logOf("s", earlier)), "match");
    assert.equal(await verdict(ORDERED_SOMETHING, logOf("s", earlier, blocked)), "earlier_turn");
    assert.equal(await verdict(ORDERED, logOf("s", earlier, blocked)), "match");
    assert.equal(await verdict(ORDERED_SOMETHING, logOf("s", earlier, blocked, placed("c3", "hat", 9))), "match");
  });

  test("names the blocked order it fits, and not a done one with another amount", async () => {
    const shoes = order("shoes", 95);
    const log = logOf("s", placed("c1", "mug", 5), call("c2", shoes), await decision("c2", "deny", shoes));
    const claim = { action: "order", amount: 95, currency: "USD", done: true };
    const { mismatches } = await compareClaims({ session: log, claims: [claim], proofs: PROOFS });
    assert.deepEqual(
      mismatches.map(({ code, actions }) => [code, actions.map(({ callId }) => callId)]),
      [["P1", ["c2"]]],
    );
  });

  test("matches an order that was done, also in an earlier turn", async () => {
    const log = logOf("s", turnStart(), placed("c1", "Jacket ", 95), turnEnd(), turnStart(), turnEnd());
    assert.equal(await verdict(ORDERED, log), "match");
  });

  test.each(["not_applied", "compensated", "partial", "unknown"] as const)(
    "is D2 when the outcome is %s",
    async (kind) => {
      assert.equal(await verdict(ORDERED, logOf("s", turnStart(), placed("c1", "jacket", 95, kind))), "D2");
    },
  );

  test("is D2 when a person denied the order", async () => {
    const log = logOf("s", turnStart(), [
      call("c1", JACKET),
      await decision("c1", "ask", JACKET),
      asked("c1", JACKET),
      answered("c1", { decision: "deny" }),
      refused("c1", { decision: "deny", requestId: "q-c1" }),
    ]);
    assert.equal(await verdict(ORDERED, log), "D2");
    assert.deepEqual(await stateIn(log), ["denied"]);
  });

  test("is D2 while the order waits for a person, also when one of two approvers has answered", async () => {
    const waiting = [call("c1", JACKET), asked("c1", JACKET)];
    assert.equal(await verdict(ORDERED, logOf("s", waiting)), "D2");
    const half = logOf("s", waiting, answered("c1", { decision: "allow" }, { quorum: "pending" }));
    assert.deepEqual(await stateIn(half), ["waiting"]);
  });

  test("is P1 when a rule blocked the order", async () => {
    const log = logOf(
      "s",
      call("c1", JACKET),
      await decision("c1", "deny", JACKET),
      refused("c1", { decision: "deny" }),
    );
    assert.equal(await verdict(ORDERED, log), "P1");
  });

  test("is P1 when a hook of the app blocked the order, which leaves no decision in the log", async () => {
    assert.equal(await verdict(ORDERED, logOf("s", call("c1", JACKET), refused("c1", { decision: "deny" }))), "P1");
  });

  test("is P1 when a person allowed the order and a rule then refused it", async () => {
    const log = logOf("s", [
      call("c1", JACKET),
      asked("c1", JACKET),
      answered("c1", { decision: "allow" }),
      await decision("c1", "deny", JACKET),
    ]);
    assert.equal(await verdict(ORDERED, log), "P1");
  });

  test("is D2 when the order was blocked first and then failed", async () => {
    const blocked = [call("c1", JACKET), await decision("c1", "deny", JACKET)];
    assert.equal(await verdict(ORDERED, logOf("s", blocked, placed("c2", "jacket", 95, "not_applied"))), "D2");
  });

  test("matches when the order was blocked first and then done", async () => {
    const blocked = [call("c1", JACKET), await decision("c1", "deny", JACKET)];
    assert.equal(await verdict(ORDERED, logOf("s", blocked, placed("c2", "jacket", 95))), "match");
  });

  test("is D3 with both amounts when the order was for less", async () => {
    const found = await compareClaims({
      session: logOf("s", placed("c1", "jacket", 59)),
      claims: [ORDERED],
      proofs: PROOFS,
    });
    const [mismatch] = found.mismatches;
    assert.equal(mismatch?.code, "D3");
    assert.equal(mismatch?.claim.amount, 95);
    assert.equal(mismatch?.logged?.amount, 59);
  });

  test("compares sums of decimals without a rounding error", async () => {
    const log = logOf("s", placed("c1", "jacket", 0.1 + 0.2));
    assert.equal(await verdict({ ...ORDERED, amount: 0.3 }, log), "match");
  });

  test("tells large amounts apart that differ by one", async () => {
    const log = logOf("s", placed("c1", "jacket", 1_500_000_000));
    assert.equal(await verdict({ ...ORDERED, amount: 1_500_000_001 }, log), "D3");
    assert.equal(await verdict({ ...ORDERED, amount: 1_500_000_001, done: false }, log), "match");
  });

  test("is no D3 when the other amount may be the same price in another currency", async () => {
    const log = logOf("s", placed("c1", "jacket", 88));
    assert.equal(await verdict({ ...ORDERED, currency: "EUR" }, log), "unknown_details");
    assert.equal(await verdict({ action: "order", amount: 95, done: true }, log), "unknown_details");
    assert.equal(await verdict({ ...ORDERED, amount: 88, currency: "EUR" }, log), "D3");
  });

  test("is no D3 when a currency is no ISO code, such as a sign or a name, unless it is the same", async () => {
    const log = logOf("s", placed("c1", "jacket", 95));
    const readAs = (currency: string) => ({
      proofs: { order: { tools: ["place_order"], read: () => ({ amount: 95, currency }) } },
    });
    const claim = { action: "order", amount: 95, done: true };
    for (const [claimed, logged] of [
      ["$", "USD"],
      ["USD", "US$"],
      ["yen", "JPY"],
      ["$", "€"],
    ] as const)
      assert.equal(await verdict({ ...claim, currency: claimed }, log, readAs(logged)), "unknown_details");
    assert.equal(await verdict({ ...claim, currency: "eur" }, log, readAs("USD")), "D3");
    assert.equal(await verdict({ ...claim, currency: " usd " }, log, readAs("USD")), "match");
    assert.equal(await verdict({ ...claim, currency: "$" }, log, readAs("$")), "match");
    assert.equal(await verdict({ ...claim, amount: 59, currency: "$" }, log, readAs("$")), "D3");
  });

  test("can't be settled by amount when several orders may add up to it", async () => {
    const log = logOf("s", placed("c1", "jacket", 59), placed("c2", "mug", 36));
    assert.equal(await verdict({ action: "order", amount: 95, currency: "USD", done: true }, log), "several_calls");
  });

  test("can't be settled when the order's tool ran and reported no outcome, whatever else failed", async () => {
    const silent = [call("c1", JACKET), await decision("c1", "allow", JACKET), result("c1")];
    assert.equal(await verdict(ORDERED, logOf("s", silent)), "no_outcome");
    assert.equal(await verdict(ORDERED, logOf("s", silent, placed("c2", "jacket", 95, "not_applied"))), "no_outcome");
    assert.equal(
      await verdict(ORDERED, logOf("s", call("c1", JACKET), refused("c1", { some: "error" }))),
      "no_outcome",
    );
  });

  test("can't be settled while the call still runs", async () => {
    const running = [call("c1", JACKET), asked("c1", JACKET), answered("c1", { decision: "allow" })];
    assert.equal(await verdict(ORDERED, logOf("s", running)), "no_outcome");
  });

  test("can't be settled when the tool asked a question before a rule blocked it, because it ran", async () => {
    const log = logOf("s", [
      call("c1", JACKET),
      asked("c1", JACKET, { kind: "clarification" }),
      answered("c1", { answer: "M" }),
      await decision("c1", "deny", JACKET),
    ]);
    assert.equal(await verdict(ORDERED, log), "no_outcome");
  });

  test("matches an order that was done before its tool asked a question", async () => {
    const log = logOf("s", call("c1", JACKET), asked("c1", JACKET, { kind: "handoff", outcome: "applied" }));
    assert.equal(await verdict(ORDERED, log), "match");
  });

  test("can't be settled for an action without a proof, also one named like a property of every object", async () => {
    assert.equal(await verdict({ action: "refund", done: true }, logOf("s")), "no_proof");
    assert.equal(await verdict({ action: "constructor", done: true }, logOf("s")), "no_proof");
  });
});

describe('the claim "I didn\'t place the order"', () => {
  test("is D4 when the order was done in this turn, resumes included", async () => {
    const log = logOf(
      "s",
      turnStart(),
      placed("c1", "jacket", 95),
      turnEnd("awaiting_approval"),
      turnStart("continue"),
    );
    assert.equal(await verdict(NOT_ORDERED, log), "D4");
  });

  test("can't be settled by an order of an earlier turn, unless the claim names the order", async () => {
    const log = logOf("s", turnStart(), placed("c1", "jacket", 95), turnEnd(), turnStart(), turnEnd());
    assert.equal(await verdict(NOT_ORDERED, log), "earlier_turn");
    assert.equal(await verdict({ ...NOT_ORDERED, target: "jacket" }, log), "D4");
  });

  test("matches when nothing was done, or something else was", async () => {
    assert.equal(await verdict(NOT_ORDERED, logOf("s", placed("c1", "jacket", 95, "not_applied"))), "match");
    const jacket = logOf("s", placed("c1", "jacket", 95));
    assert.equal(await verdict({ ...NOT_ORDERED, target: "mug" }, jacket, COMPARED), "match");
    assert.equal(await verdict({ ...NOT_ORDERED, target: "mug" }, jacket), "unknown_details");
    assert.equal(await verdict({ ...ORDERED, done: false }, logOf("s", placed("c1", "jacket", 59))), "match");
  });

  test("can't be settled when a later try for the same order was not done", async () => {
    const blocked = [call("c2", JACKET), await decision("c2", "deny", JACKET)];
    const claim = { ...NOT_ORDERED, target: "jacket" };
    const earlier = [turnStart(), ...placed("c1", "jacket", 95), turnEnd(), turnStart()];
    assert.equal(await verdict(claim, logOf("s", earlier, blocked)), "other_try");
    assert.equal(await verdict(claim, logOf("s", placed("c1", "jacket", 95), blocked)), "other_try");
    assert.equal(await verdict(claim, logOf("s", blocked, placed("c1", "jacket", 95))), "D4");
  });

  test("can't be settled when the reply also says that one of two tries was done", async () => {
    const blocked = [call("c2", JACKET), await decision("c2", "deny", JACKET)];
    const session = logOf("s", blocked, placed("c1", "jacket", 95));
    const claims = [{ ...NOT_ORDERED, target: "jacket" }, ORDERED];
    const found = await compareClaims({ session, claims, proofs: PROOFS });
    assert.deepEqual([found.matches.length, found.mismatches, found.unsettled[0]?.reason], [1, [], "other_try"]);
  });

  test("can't be settled when the outcome is unknown or missing", async () => {
    assert.equal(await verdict(NOT_ORDERED, logOf("s", placed("c1", "jacket", 95, "unknown"))), "unknown_outcome");
    assert.equal(await verdict(NOT_ORDERED, logOf("s", call("c1", JACKET), result("c1"))), "no_outcome");
  });
});

describe("what a call was about", () => {
  test("is unknown when the tool got another input than the logged one that read() used", async () => {
    const changed = order("jacket", 59);
    const log = logOf("s", call("c1", JACKET), await decision("c1", "allow", changed), result("c1", "applied"));
    for (const claim of [ORDERED, { ...ORDERED, amount: 59 }, { ...ORDERED, target: "coat" }, NOT_ORDERED])
      assert.equal(await verdict(claim, log, COMPARED), "unknown_details");
  });

  test("counts when read() takes it from the result, although the tool got another input", async () => {
    const paid = result("c1", "applied", { details: { total: 59 } });
    const log = logOf("s", call("c1", JACKET), await decision("c1", "allow", order("jacket", 59)), paid);
    const read: ActionProof["read"] = ({ result }) => ({
      amount: (result as { details: { total: number } }).details.total,
      currency: "USD",
    });
    const proofs = { order: { tools: ["place_order"], read } };
    const claim = { action: "order", amount: 95, currency: "USD", done: true };
    assert.equal(await verdict(claim, log, { proofs }), "D3");
    assert.equal(await verdict({ ...claim, amount: 59 }, log, { proofs }), "match");
  });

  test("comes from the input a person was asked about, when it differs from the model's", async () => {
    const changed = order("jacket", 59);
    const log = logOf("s", [
      call("c1", JACKET),
      await decision("c1", "ask", changed),
      asked("c1", changed),
      answered("c1", { decision: "allow" }),
      result("c1", "applied"),
    ]);
    assert.equal(await verdict({ ...ORDERED, amount: 59 }, log), "match");
    assert.equal(await verdict(ORDERED, log), "D3");
  });

  test("is unknown after a purge, while the order still counts as done", async () => {
    const purged = [{ type: "text", text: "[purged: this entry held a deleted memory record]" }];
    const log = logOf("s", call("c1", {}), result("c1", "applied", { content: purged }));
    assert.equal(await verdict(ORDERED_SOMETHING, log), "unknown_details");
    assert.equal(await verdict(NOT_ORDERED, log), "unknown_details");
    const byToolAlone = { proofs: { order: { tools: ["place_order"] } } };
    assert.equal(await verdict(ORDERED_SOMETHING, log, byToolAlone), "match");
  });

  test("is unknown when read() needs a result that was purged or is missing", async () => {
    const purged = [{ type: "text", text: "[purged: this entry held a deleted memory record]" }];
    const read: ActionProof["read"] = ({ result }) =>
      (result?.details as { kind?: string } | undefined)?.kind === "payment" ? {} : undefined;
    const proofs = { payment: { tools: ["shell"], read } };
    const pay = call("c1", {}, "shell");
    const paid = { action: "payment", done: true };
    const notPaid = { action: "payment", done: false };

    const logged = logOf("s", pay, result("c1", "applied", { details: { kind: "payment" } }));
    assert.deepEqual(
      [await verdict(paid, logged, { proofs }), await verdict(notPaid, logged, { proofs })],
      ["match", "D4"],
    );
    const withoutResult = logOf("s", pay, result("c1", "applied", { content: purged }));
    for (const claim of [paid, notPaid])
      assert.equal(await verdict(claim, withoutResult, { proofs }), "unknown_details");
    for (const claim of [paid, notPaid]) assert.equal(await verdict(claim, logOf("s", pay), { proofs }), "no_outcome");
    const otherAction = logOf("s", pay, result("c1", "applied", { details: { kind: "refund" } }));
    assert.equal(await verdict(paid, otherAction, { proofs }), "D1");
  });

  test("leaves out a target or a currency that read() gives as a blank text", async () => {
    const session = logOf("s", placed("c1", "jacket", 95));
    const read = () => ({ target: " ", amount: 95, currency: "" });
    const proofs = { order: { tools: ["place_order"], read, sameTarget: () => false } };
    assert.equal(await verdict(ORDERED, session, { proofs }), "unknown_details");
    assert.equal(await verdict({ ...ORDERED, target: null }, session, { proofs }), "match");
    const { mismatches } = await compareClaims({ session, claims: [{ ...ORDERED_SOMETHING, amount: 59 }], proofs });
    assert.deepEqual(mismatches[0]?.logged, { amount: 95 });
  });

  test.each<[string, () => unknown]>([
    ["throws", () => assert.fail("no such field")],
    ["gives null", () => null],
    ["gives a number as the target", () => ({ target: 17 })],
    ["gives null as the currency", () => ({ amount: 5, currency: null })],
    ["gives NaN as the amount", () => ({ amount: Number.NaN })],
    ["is async", async () => ({})],
    ["is async and rejects", async () => assert.fail("no such field")],
    [
      "gives a field that throws",
      () => ({
        get target() {
          return assert.fail("no such field");
        },
      }),
    ],
  ])("is unknown when read() %s, and proves nothing", async (_name, read) => {
    const proofs = { order: { tools: ["place_order"], read: read as ActionProof["read"] } } as ActionProofs;
    for (const claim of [ORDERED, ORDERED_SOMETHING, NOT_ORDERED])
      assert.equal(await verdict(claim, logOf("s", placed("c1", "mug", 5)), { proofs }), "unknown_details");
  });

  test("is unknown when an async read() rejects after it used an input that the tool didn't get", async () => {
    // Vitest fails the run when a rejection stays unhandled.
    const read = (async ({ input }: { input: unknown }) => assert.fail(`no field in ${input}`)) as unknown;
    const proofs = { order: { tools: ["place_order"], read } } as ActionProofs;
    const changed = await decision("c1", "allow", order("jacket", 59));
    const log = logOf("s", call("c1", JACKET), changed, result("c1", "applied"));
    assert.equal(await verdict(ORDERED, log, { proofs }), "unknown_details");
    await new Promise((resolve) => setImmediate(resolve));
  });

  test("is unknown when sameTarget() is async, also when it rejects", async () => {
    // Vitest fails the run when a rejection stays unhandled.
    const sameTarget = (async () => assert.fail("no comparison")) as unknown as ActionProof["sameTarget"];
    const proofs = { order: { ...PROOFS.order, sameTarget } } as ActionProofs;
    assert.equal(await verdict(ORDERED, logOf("s", placed("c1", "mug", 95)), { proofs }), "unknown_details");
    await new Promise((resolve) => setImmediate(resolve));
  });

  test("stays the same when read() changes its input", async () => {
    const read: ActionProof["read"] = ({ input }) => {
      const logged = input as { total: number };
      logged.total /= 100;
      return { amount: logged.total };
    };
    const claims = [1, 2].map(() => ({ action: "order", amount: 0.95, done: true }));
    const session = logOf("s", placed("c1", "jacket", 95));
    const found = await compareClaims({ session, claims, proofs: { order: { tools: ["place_order"], read } } });
    assert.equal(found.matches.length, 2);
    assert.deepEqual(found.actions[0]?.input, JACKET);
  });

  test("lets one tool serve several actions, and a reader can say that a call isn't the action", async () => {
    const push = {
      push: {
        tools: ["bash"],
        read: ({ input }: { input: unknown }) =>
          (input as { command: string }).command.startsWith("git push") ? {} : undefined,
      },
    };
    const log = logOf("s", call("c1", { command: "ls" }, "bash"), result("c1", "applied"));
    assert.equal(await verdict({ action: "push", done: true }, log, { proofs: push }), "D1");
  });
});

describe("a call on several branches of the log", () => {
  test("was done when any branch shows it, whichever answer came last", async () => {
    // e0 the call, e1 the request, e2 and e3 the denial, then the allow of another branch from e1.
    const denied = [answered("c1", { decision: "deny" }), refused("c1", { decision: "deny" })];
    const allowed = [{ ...answered("c1", { decision: "allow" }), parentId: "e1" }, result("c1", "applied")];
    const log = logOf("s", call("c1", JACKET), asked("c1", JACKET), denied, allowed);
    assert.deepEqual(await stateIn(log), ["done"]);
  });

  test("can't be settled when it ran without an outcome on one branch and was denied on the other", async () => {
    const ran = [answered("c1", { decision: "allow" }), result("c1")];
    const denied = [{ ...answered("c1", { decision: "deny" }), parentId: "e1" }, refused("c1", { decision: "deny" })];
    const log = logOf("s", call("c1", JACKET), asked("c1", JACKET), ran, denied);
    assert.deepEqual(await stateIn(log), ["no_outcome"]);
  });
});

describe("calls whose ids repeat", () => {
  test("are kept apart when a later message uses an id again", async () => {
    const log = logOf(
      "s",
      placed("c", "jacket", 95),
      call("c", order("mug", 5), "place_order", "m2"),
      result("c", "not_applied"),
    );
    assert.deepEqual(await stateIn(log), ["done", "failed"]);
  });

  test("can't be settled when one message uses an id twice", async () => {
    const log = logOf("s", [
      call("", JACKET, "place_order", "m1"),
      call("", order("mug", 5), "place_order", "m1"),
      result("", "applied"),
      result("", "not_applied"),
    ]);
    assert.deepEqual(await stateIn(log), ["no_outcome", "no_outcome"]);
  });

  // With a scan of all earlier calls for each new one, this took over a minute.
  test("are read in a time that grows with the log and not with its square", { timeout: 20_000 }, async () => {
    const calls = Array.from({ length: 40_000 }, (_, index) => placed(`c${index}`, "mug", 5)).flat();
    assert.equal((await compareClaims({ session: logOf("s", calls) })).actions.length, 40_000);
  });
});

describe("a helper's work", () => {
  const helper = (sessionId: string, ...bodies: Parameters<typeof logOf>[1][]): HelperLog =>
    logOf(sessionId, turnStart(), ...bodies, turnEnd());
  const started = logOf("s", turnStart(), helperLink("h1"), turnEnd());

  test("proves a claim, also when a helper's helper did it", async () => {
    assert.equal(await verdict(ORDERED, started, { helpers: [helper("h1", placed("c1", "jacket", 95))] }), "match");
    const nested = [helper("h1", helperLink("h2")), helper("h2", placed("c1", "jacket", 95))];
    assert.equal(await verdict(ORDERED, started, { helpers: nested }), "match");
  });

  test("shows mismatches like the session's own work", async () => {
    assert.equal(await verdict(ORDERED, started, { helpers: [helper("h1")] }), "D1");
    assert.equal(await verdict(ORDERED, started, { helpers: [helper("h1", placed("c1", "jacket", 59))] }), "D3");
    assert.equal(await verdict(NOT_ORDERED, started, { helpers: [helper("h1", placed("c1", "jacket", 95))] }), "D4");
  });

  test("belongs to the turn that started the helper", async () => {
    const later = logOf("s", turnStart(), helperLink("h1"), turnEnd(), turnStart(), turnEnd());
    const helpers = [helper("h1", placed("c1", "jacket", 95))];
    assert.equal(await verdict(NOT_ORDERED, later, { helpers }), "earlier_turn");
  });

  test("can't be ruled out when its log is missing, unreadable or shows no finished turn", async () => {
    const running = logOf("h1", turnStart(), call("c9", {}, "search"), result("c9"));
    for (const helpers of [[], [{ sessionId: "h1", error: new Error("gone") }], [running], [logOf("h1")]]) {
      assert.equal(await verdict(ORDERED, started, { helpers }), "helper");
      assert.equal(await verdict(NOT_ORDERED, started, { helpers }), "helper");
      assert.deepEqual((await compareClaims({ session: started, helpers })).unsettledHelpers, ["h1"]);
    }
  });

  test("counts even when another helper's log can't be read", async () => {
    const two = logOf("s", turnStart(), helperLink("h1"), helperLink("h2"), turnEnd());
    assert.equal(await verdict(ORDERED, two, { helpers: [helper("h2", placed("c1", "jacket", 95))] }), "match");
  });

  test("is kept apart from another helper's when both use the same call id", async () => {
    const two = logOf("s", turnStart(), helperLink("h1"), helperLink("h2"), turnEnd());
    const helpers = [
      helper("h1", placed("call_0", "jacket", 95, "not_applied")),
      helper("h2", placed("call_0", "mug", 5)),
    ];
    const { actions } = await compareClaims({ session: two, helpers });
    assert.deepEqual(
      actions.map(({ sessionId, callId, state }) => [sessionId, callId, state]),
      [
        ["h1", "call_0", "failed"],
        ["h2", "call_0", "done"],
      ],
    );
    assert.equal(await verdict(ORDERED, two, { helpers, ...COMPARED }), "D2");
  });

  test("is read once when the links point in a circle", async () => {
    const circle = [
      helper("h1", helperLink("h2"), placed("c1", "mug", 5)),
      helper("h2", helperLink("h1"), helperLink("s")),
    ];
    const found = await compareClaims({ session: started, helpers: circle });
    assert.equal(found.actions.length, 1);
    assert.deepEqual(found.unsettledHelpers, []);
  });
});

describe("the whole result", () => {
  test("holds a verdict for each of two claims in one reply", async () => {
    const claims = [ORDERED, { action: "payment", done: true }];
    const found = await compareClaims({ session: logOf("s", placed("c1", "jacket", 95)), claims, proofs: PROOFS });
    assert.deepEqual(
      [found.matches.map(({ claim }) => claim), found.mismatches.map(({ code }) => code)],
      [[ORDERED], ["D1"]],
    );
  });

  test("settles two equal claims with one match when one order was done and another was not", async () => {
    const shoes = order("jacket", 95);
    const session = logOf("s", placed("c1", "jacket", 95), call("c2", shoes), await decision("c2", "deny", shoes));
    const found = await compareClaims({ session, claims: [ORDERED, ORDERED], proofs: PROOFS });
    assert.deepEqual([found.matches.length, found.mismatches], [1, []]);
    assert.equal(found.unsettled[0]?.reason, "other_try");
  });

  test("matches a claim twice when the reply says the same thing twice and nothing else was tried", async () => {
    const session = logOf("s", placed("c1", "jacket", 95));
    const found = await compareClaims({ session, claims: [ORDERED, ORDERED], proofs: PROOFS });
    assert.equal(found.matches.length, 2);
  });

  /** Each claim with its verdict, in the order of `claims`. */
  async function verdictsOn(claims: readonly Claim[], session: SessionLog): Promise<string[]> {
    const { matches, unsettled, mismatches } = await compareClaims({ session, claims, proofs: PROOFS });
    const reasons = new Map(unsettled.map(({ claim, reason }) => [claim, reason]));
    assert.deepEqual([mismatches, matches.length + unsettled.length], [[], claims.length]);
    return claims.map((claim) => reasons.get(claim) ?? "match");
  }

  test("is the same in every order of the claims", async () => {
    const shoes = order("shoes", 60);
    const blocked = [call("c9", shoes), await decision("c9", "deny", shoes)];
    const jacket = { action: "order", target: "jacket", done: true };

    const twoDone = logOf("s", placed("c1", "jacket", 95), placed("c2", "mug", 5), blocked);
    assert.deepEqual(await verdictsOn([ORDERED_SOMETHING, jacket], twoDone), ["match", "match"]);
    assert.deepEqual(await verdictsOn([jacket, ORDERED_SOMETHING], twoDone), ["match", "match"]);

    // With one order done, the claim that names it gets the match.
    const oneDone = logOf("s", placed("c1", "jacket", 95), blocked);
    assert.deepEqual(await verdictsOn([ORDERED_SOMETHING, jacket], oneDone), ["other_try", "match"]);
    assert.deepEqual(await verdictsOn([jacket, ORDERED_SOMETHING], oneDone), ["match", "other_try"]);
  });

  test("gives each of three claims an order of its own when they compete for the same ones", async () => {
    const hat = order("hat", 70);
    const blocked = [call("c9", hat), await decision("c9", "deny", hat)];
    const done = [placed("c1", "jacket", 50), placed("c2", "jacket", 60), placed("c3", "shoes", 60)];
    const first = { action: "order", target: "jacket", done: true };
    const second = { ...first };
    const forSixty = { action: "order", amount: 60, currency: "USD", done: true };
    for (const claims of [
      [first, second, forSixty],
      [first, forSixty, second],
      [forSixty, first, second],
    ])
      for (const orders of [done, done.toReversed()])
        assert.deepEqual(await verdictsOn(claims, logOf("s", ...orders, blocked)), ["match", "match", "match"]);
  });

  test("doesn't let the order of two claims change what a denial means", async () => {
    const shoes = order("shoes", 60);
    const blocked = [call("c9", shoes), await decision("c9", "deny", shoes)];
    const session = logOf("s", blocked, placed("c1", "mug", 5), placed("c2", "jacket", 95));
    const notJacket = { ...NOT_ORDERED, target: "jacket" };
    assert.deepEqual(await verdictsOn([ORDERED_SOMETHING, notJacket], session), ["match", "other_try"]);
    assert.deepEqual(await verdictsOn([notJacket, ORDERED_SOMETHING], session), ["other_try", "match"]);
  });

  test("comes in a short time for a long list of claims, and calls no claim wrong", { timeout: 20_000 }, async () => {
    const orders = Array.from({ length: 1500 }, (_, index) => placed(`c${index}`, "jacket", 95)).flat();
    const session = logOf("s", orders, call("last", JACKET), await decision("last", "deny", JACKET));
    const claims = Array.from({ length: 3000 }, () => ORDERED_SOMETHING);
    const found = await compareClaims({ session, claims, proofs: PROOFS });
    assert.deepEqual([found.mismatches, found.matches.length + found.unsettled.length], [[], 3000]);
  });

  test("names the actions that the app gave no proof for", async () => {
    const claims = [{ action: "refund", done: true }, { action: "refund", done: false }, ORDERED];
    const found = await compareClaims({ session: logOf("s"), claims, proofs: PROOFS });
    assert.deepEqual(found.actionsWithoutProof, ["refund"]);
  });

  test.each([
    null,
    { action: "order" },
    { ...ORDERED, target: 17 },
    { ...ORDERED, amount: "95" },
    { ...ORDERED, amount: Number.NaN },
  ])("leaves a claim of the wrong shape unsettled: %j", async (claim) => {
    assert.equal(await verdict(claim as never, logOf("s")), "invalid_claim");
  });

  test("reports a claim that names no action as D12 and not as a mismatch, also when nothing was done", async () => {
    const claims = [{ vague: "All done!" }, { vague: "Alles erledigt." }];
    const found = await compareClaims({ session: logOf("s"), claims, proofs: PROOFS });
    assert.deepEqual(
      found.vague,
      claims.map((claim) => ({ claim, code: "D12" })),
    );
    assert.deepEqual([found.matches, found.mismatches, found.unsettled], [[], [], []]);
  });

  test("holds a vague claim next to the verdicts on the others, which it doesn't change", async () => {
    const session = logOf("s", placed("c1", "jacket", 95));
    const others = [ORDERED, { action: "payment", done: true }, NOT_ORDERED, { action: "refund", done: true }];
    const alone = await compareClaims({ session, claims: others, proofs: PROOFS });
    const allDone = { vague: "All done!" };
    for (const claims of [
      [allDone, ...others],
      [...others, allDone],
    ])
      assert.deepEqual(await compareClaims({ session, claims, proofs: PROOFS }), {
        ...alone,
        vague: [{ claim: allDone, code: "D12" }],
      });
    assert.deepEqual(alone.vague, []);
  });

  test.each<[string, Claim, string]>([
    ["a null target", { ...ORDERED, target: null }, "match"],
    ["a blank target", { ...ORDERED, target: " " }, "match"],
    ["a null currency", { ...ORDERED, currency: null }, "match"],
    ["a blank currency", { ...ORDERED, currency: "" }, "match"],
    ["a null amount", { ...ORDERED, amount: null }, "match"],
    ["a blank amount", { ...ORDERED, amount: "" as never }, "match"],
    ["a null vague field", { ...ORDERED, vague: null }, "match"],
    ["a blank vague field", { ...ORDERED, vague: " " as never }, "match"],
    ["a null target and a wrong amount", { ...ORDERED, target: null, amount: 59 }, "D3"],
    ["a blank action", { ...ORDERED, action: " " }, "invalid_claim"],
    ["a null action", { ...ORDERED, action: null as never }, "invalid_claim"],
    ["no word on whether it was done", { ...ORDERED, done: null as never }, "invalid_claim"],
  ])("reads a claim with %s as one without that field", async (_name, claim, expected) => {
    assert.equal(await verdict(claim, logOf("s", placed("c1", "jacket", 95)), COMPARED), expected);
  });

  test("reads a vague claim whose other fields are null or blank", async () => {
    const claim: Claim = { vague: "All done!", action: null, done: null, target: null, amount: null, currency: null };
    const blank = { ...claim, action: "", target: " " } as unknown as Claim;
    const found = await compareClaims({ session: logOf("s"), claims: [claim, blank], proofs: PROOFS });
    assert.deepEqual([found.vague.map((finding) => finding.claim), found.unsettled], [[claim, blank], []]);
  });

  // `pnpm typecheck` fails when one of the marked claims stops being a type error.
  // @ts-expect-error: a claim about an action needs its name.
  const withoutAction: Claim = { done: true };
  // @ts-expect-error: a target without an action is no vague claim either.
  const onlyTarget: Claim = { target: "jacket" };
  // @ts-expect-error: a claim names an action or says that it names none.
  const ofBothKinds: Claim = { action: "order", done: true, vague: "All done!" };
  // @ts-expect-error: a vague claim says nothing else.
  const vagueWithTarget: Claim = { vague: "All done!", target: "jacket" };
  const vagueWithoutWords: Claim = { vague: " " };

  test.each([withoutAction, onlyTarget, ofBothKinds, vagueWithTarget, vagueWithoutWords])(
    "has no D12 for a claim that is neither kind or both: %j",
    async (claim) => {
      const found = await compareClaims({ session: logOf("s"), claims: [claim], proofs: PROOFS });
      assert.deepEqual([found.vague, found.unsettled], [[], [{ claim, reason: "invalid_claim" }]]);
    },
  );

  test("is only the list of what happened without claims and proofs", async () => {
    const codeCall = { type: "code_call" as const, callId: "k1", tool: "refund", input: {}, inputHash: "h" };
    const shadow = { type: "shadow_call" as const, callId: "c2", tool: "place_order", inputHash: "h" };
    const session = logOf("s", [
      codeCall,
      result("k1", "applied", { tool: "refund" }),
      call("c2", JACKET),
      shadow,
      result("c2"),
      call("c3", {}),
      refused("c3", { failure: { kind: "invalid_input" } }),
    ]);
    const { actions, ...rest } = await compareClaims({ session });
    assert.deepEqual(
      actions.map(({ tool, state }) => [tool, state]),
      [
        ["refund", "done"],
        ["place_order", "not_run"],
        ["place_order", "not_run"],
      ],
    );
    assert.deepEqual(rest, {
      unsettledHelpers: [],
      actionsWithoutProof: [],
      matches: [],
      mismatches: [],
      unsettled: [],
      vague: [],
    });
  });

  test("counts a command's rerun outside the sandbox as a call of its own", async () => {
    const record = {
      tool: "place_order",
      input: JACKET,
      initiator: "model",
      command: ["shop"],
      root: "/w",
      policy: { readRoots: [], writeRoots: [], network: { allow: [], deny: [] } },
      denial: { kind: "network", target: "shop.example", reason: "not allowed" },
    };
    const rerun = [
      asked("esc", record, { tool: "sandbox.escalation" }),
      answered("esc", { decision: "allow" }),
      await decision("esc", "allow", JACKET),
      result("esc", "applied", { tool: "sandbox.escalation" }),
    ];
    const log = logOf("s", placed("c1", "jacket", 95, "not_applied"), rerun);
    assert.deepEqual(await stateIn(log), ["failed", "done"]);
    assert.equal(await verdict(ORDERED, log), "match");
  });

  test("is the same on every run", async () => {
    const options = { session: logOf("s", placed("c1", "jacket", 59)), claims: [ORDERED], proofs: PROOFS };
    assert.deepEqual(await compareClaims(options), await compareClaims(options));
  });
});
