// A signed lease beside approval cards, a second decision after an approval or right before the call, sticky allowances
// and the denial lockout.
import assert from "node:assert/strict";
import type { SignedCapabilityLease } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import {
  createPermissionPipeline,
  type LeaseConfig,
  type LeaseFailure,
  type LeaseStore,
  memoryLeaseStore,
  type PermissionConfig,
  type Rule,
} from "@buildanagent/harness/permissions";
import { type ApprovalCardFunction, createHarness } from "@buildanagent/harness/server";
import {
  type ApprovalsOptions,
  createApprovals,
  openSession,
  quorumOf,
  type ResolveOptions,
  runTurn,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import {
  type AgentEvent,
  blockingApprovals,
  composeInterceptors,
  continueRun,
  type Interceptors,
  run,
} from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { base, call, recorder, tool } from "../permissions/helpers.js";
import { END, leaseOf, leasing, START, signer, tampered, webOf, ZARA } from "../permissions/web-helpers.js";
import { KEY, memoryBackend, say } from "./session-helpers.js";

const by = "ada";

/** A step with one `add_to_cart` for each address, with call ids from `c<first>` on. */
const buys = (first: number, ...urls: string[]) => ({
  content: urls.map((url, index) => ({
    type: "tool_call" as const,
    callId: `c${first + index}`,
    name: "add_to_cart",
    input: { web: { urls: [url], method: "POST" } },
  })),
});
/** A step that reads a page as `c<first>`, then makes one `add_to_cart` for each address. */
const readsThenBuys = (first: number, ...urls: string[]) => ({
  content: [
    { type: "tool_call" as const, callId: `c${first}`, name: "read", input: {} },
    ...buys(first + 1, ...urls).content,
  ],
});
const OFF_LEASE = "https://other.example/cart";

interface ShopOptions {
  readonly approvals?: ApprovalsOptions;
  readonly approvalCard?: ApprovalCardFunction;
  /** Called each time `add_to_cart` runs. */
  readonly onRun?: () => void;
  /** Called each time `read` runs. */
  readonly onRead?: () => void;
  readonly permissions?: Partial<PermissionConfig>;
  readonly leaseConfig?: Partial<LeaseConfig>;
  readonly interceptors?: Interceptors;
}

/** A session with a cart and a page to read, and the leases in force, which a test can change while a turn runs. */
async function shop(steps: ConstructorParameters<typeof ScriptedModel>[0], options: ShopOptions = {}) {
  const leases: SignedCapabilityLease[] = [];
  const memory = memoryLeaseStore();
  /** The key of every count a lease was asked for, in order. */
  const countedKeys: string[] = [];
  /** For each lease and call, the decisions that count it now. */
  const holds = new Map<string, Set<string>>();
  const holdersOf = (leaseId: string, callKey: string) => {
    const key = `${leaseId} ${callKey}`;
    const holders = holds.get(key) ?? new Set<string>();
    holds.set(key, holders);
    return holders;
  };
  /** Each count that was given back, as its lease and its decision, in order. */
  const undone: string[] = [];
  const store: LeaseStore = {
    ...memory,
    async reserveOperation(operation) {
      countedKeys.push(operation.callKey);
      const reservation = await memory.reserveOperation(operation);
      if (reservation === "reserved") holdersOf(operation.leaseId, operation.callKey).add(operation.decisionId);
      return reservation;
    },
    async undoReservation(operation) {
      await memory.undoReservation(operation);
      undone.push(`${operation.leaseId} ${operation.decisionId}`);
      holdersOf(operation.leaseId, operation.callKey).delete(operation.decisionId);
    },
  };
  let runs = 0;
  const definition = tool("add_to_cart", () => {
    runs += 1;
    options.onRun?.();
  });
  const registry = createToolRegistry();
  registry.register({ name: "add_to_cart", source: "builtin", definition });
  registry.register({ name: "read", source: "builtin", definition: tool("read", options.onRead) });
  const pipeline = createPermissionPipeline(
    {
      ...base,
      allow: [{ tool: "read" }],
      webAccess: { add_to_cart: webOf },
      ...options.permissions,
      ...leasing(leases, { store, ...options.leaseConfig }),
    },
    registry,
  );
  const model = createModel({ adapter: new ScriptedModel(steps), id: "scripted-model", retries: 0 }) as Model;
  const { approvalCard, interceptors } = options;
  const events: AgentEvent[] = [];
  const harness = createHarness({
    registry,
    model,
    system: "You shop.",
    signer,
    pipeline,
    observers: [(event: AgentEvent) => void events.push(event)],
    ...(interceptors === undefined ? {} : { interceptors }),
    ...(approvalCard === undefined ? {} : { approvalCard }),
  });
  const { store: sessions, index, lock } = memoryBackend();
  const session = await openSession({ store: sessions, index, lock, key: KEY });
  const approvals = createApprovals(harness, options.approvals);
  return {
    leases,
    countedKeys,
    undone,
    store,
    events,
    /** How many calls a lease counts now. */
    counted: (leaseId = "lease-1") =>
      [...holds].filter(([key, holders]) => key.startsWith(`${leaseId} `) && holders.size > 0).length,
    session,
    harness,
    approvals,
    runs: () => runs,
    turn: async () => (await runTurn(session, harness, { input: "go on" })).stopReason,
    /** Gives every waiting request the same answer, in the name of `answeredBy`, or of nobody when it is `null`. */
    async answer(decision: "allow" | "deny", resolveOptions: ResolveOptions = {}, answeredBy: string | null = by) {
      const waiting = await approvals.pending(session);
      const named = answeredBy === null ? {} : { by: answeredBy };
      const answers = waiting.map(({ request }) => ({ requestId: request.id, decision, ...named }));
      return approvals.resolve(session, answers, resolveOptions);
    },
    /** What the model reads as a call's result. */
    async resultOf(callId: string) {
      const path = await session.path();
      const result = path.findLast((entry) => entry.type === "tool_result" && entry.callId === callId);
      assert.ok(result?.type === "tool_result");
      return result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    },
    /** The rule of each decision on a call, in order. */
    async rulesFor(callId: string) {
      const path = await session.path();
      return path.flatMap((entry) =>
        entry.type === "permission_decision" && entry.callId === callId
          ? [entry.rule?.replace(/^sticky:.*/, "sticky")]
          : [],
      );
    },
  };
}

test("a call a lease covers runs without a card, even when its card can't be built", async () => {
  let cardsBuilt = 0;
  const approvalCard: ApprovalCardFunction = () => {
    cardsBuilt += 1;
    throw new Error("the shop is down");
  };
  const { leases, turn, runs, rulesFor, approvals, session } = await shop([buys(1, ZARA), say("Added.")], {
    approvalCard,
  });
  leases.push(await leaseOf());
  assert.equal(await turn(), "done");
  assert.equal(runs(), 1);
  assert.equal(cardsBuilt, 0);
  assert.deepEqual(await rulesFor("c1"), ["lease:lease-1", "lease:lease-1"]);
  assert.deepEqual(await approvals.pending(session), []);
  await session.close();
});

test("a call that is approved, held for a changed card and approved again takes no count of a lease", async () => {
  const price = { amount: "49.90" };
  const approvalCard: ApprovalCardFunction = () => ({
    action: "buy",
    merchantOrTarget: "Example Shop",
    amount: price.amount,
    currency: "EUR",
  });
  const { leases, countedKeys, turn, answer, runs, rulesFor, approvals, session } = await shop(
    [buys(1, ZARA, ZARA), say("Added."), buys(3, ZARA), say("Added."), buys(4, ZARA), say("Added.")],
    {
      approvalCard,
      onRun: () => {
        price.amount = "59.90";
      },
    },
  );
  assert.equal(await turn(), "awaiting_approval");
  // The lease arrives while both calls wait, so it covers each when the resume decides it again.
  leases.push(await leaseOf({ scope: { maxDailyOps: 1 } }));
  await answer("allow");
  assert.equal(runs(), 1, "the first call changed the second one's card, so the second is held");
  assert.deepEqual(
    (await approvals.pending(session)).map(({ request, card }) => [request.callId, card?.amount]),
    [["c2", "59.90"]],
  );
  await answer("allow");
  assert.equal(runs(), 2);
  const decisions = (await rulesFor("c2")).filter((rule) => rule === "lease:lease-1").length;
  assert.ok(decisions >= 2, "the lease decided the held call more than once");
  assert.deepEqual(countedKeys, [], "a person decided both calls");
  assert.equal(await turn(), "done", "the lease's one count is free, so the third call runs");
  assert.equal(await turn(), "awaiting_approval", "no count is left for a fourth");
  await session.close();
});

test("a sticky allowance covers a call only when no lease does, and a changed lease beats it", async () => {
  const steps = [1, 2, 3, 4, 5].flatMap((first) => [buys(first, ZARA), say("Added.")]);
  const { leases, countedKeys, turn, answer, runs, rulesFor, session } = await shop(steps);
  leases.push(await leaseOf({ scope: { maxDailyOps: 1 } }));
  assert.equal(await turn(), "done");
  assert.equal(await turn(), "awaiting_approval", "the lease is used up");
  await answer("allow", { sticky: "session" });
  assert.equal(await turn(), "done");
  assert.deepEqual(await rulesFor("c3"), ["no_match", "sticky"]);
  assert.equal(new Set(countedKeys).size, 1, "the sticky allowance takes no count");

  leases.splice(0, 1, await leaseOf({ id: "lease-2", scope: { maxDailyOps: 1 } }));
  assert.equal(await turn(), "done");
  assert.deepEqual(await rulesFor("c4"), ["lease:lease-2", "lease:lease-2"]);
  assert.equal(new Set(countedKeys).size, 2);

  leases.splice(0, 1, tampered(await leaseOf()));
  assert.equal(await turn(), "done");
  assert.deepEqual(await rulesFor("c5"), ["lease:lease-1"]);
  assert.equal(runs(), 4, "the changed lease refused the fifth call");
  await session.close();
});

test("a call a lease covers runs while its tool is locked, and the tool stays locked", async () => {
  const { leases, turn, answer, runs, session } = await shop(
    [buys(1, OFF_LEASE), say("No."), buys(2, ZARA), say("Added."), buys(3, OFF_LEASE)],
    { approvals: { lockoutOwners: ["olive"], maxConsecutiveDenials: 1 } },
  );
  leases.push(await leaseOf());
  assert.equal(await turn(), "awaiting_approval");
  await answer("deny");
  assert.equal(await turn(), "done");
  assert.equal(runs(), 1);
  assert.equal(await turn(), "awaiting_approval");
  const { locked } = await answer("allow");
  assert.deepEqual(
    locked?.map(({ caseId, code }) => [caseId, code]),
    [["add_to_cart", "APPROVAL_DENIAL_FLOOD"]],
  );
  assert.equal(runs(), 1);
  await session.close();
});

describe("a lease is checked again right before the call it covers", () => {
  const CAP = { scope: { maxUnitPriceUsd: 50 } } as const;
  const SHOP_RULE = { tool: "add_to_cart", hosts: ["www.zara.com"] } as const;
  const READ_RULE = { tool: "read" } as const;

  /** A price that `read` raises from $10 to $999, and a lease config that gives it. */
  function risingPrice() {
    let amount = 10;
    const prices: number[] = [];
    return {
      prices,
      set: (next: number) => {
        amount = next;
      },
      onRead: () => {
        amount = 999;
      },
      leaseConfig: {
        unitPrice: () => {
          prices.push(amount);
          return { amount, currency: "USD" };
        },
      } satisfies Partial<LeaseConfig>,
    };
  }

  test("a price that an earlier call raised past the cap stops the purchase, and a person is asked", async () => {
    const price = risingPrice();
    const { leases, turn, runs, rulesFor, approvals, session } = await shop([readsThenBuys(1, ZARA)], price);
    leases.push(await leaseOf(CAP));
    assert.equal(await turn(), "awaiting_approval");
    assert.equal(runs(), 0);
    assert.deepEqual(price.prices, [10, 999]);
    assert.deepEqual(await rulesFor("c2"), ["lease:lease-1", "no_match"]);
    assert.deepEqual(
      (await approvals.pending(session)).map(({ request }) => [request.callId, request.policyVersion]),
      [["c2", "p1"]],
    );
    await session.close();
  });

  test("the purchase runs when an allow rule covers it, and the log names the rule", async () => {
    const { leases, turn, runs, rulesFor, counted, session } = await shop([readsThenBuys(1, ZARA), say("Added.")], {
      ...risingPrice(),
      permissions: { allow: [READ_RULE, SHOP_RULE] },
    });
    leases.push(await leaseOf({ scope: { ...CAP.scope, maxDailyOps: 1 } }));
    assert.equal(await turn(), "done");
    assert.equal(runs(), 1);
    assert.deepEqual(await rulesFor("c2"), ["lease:lease-1", "allow[1]"]);
    assert.equal(counted(), 0, "the lease didn't approve the call that ran");
    await session.close();
  });

  test("the purchase is refused when no rule covers it and nobody can be asked", async () => {
    const { leases, turn, runs, rulesFor, approvals, session } = await shop([readsThenBuys(1, ZARA), say("No.")], {
      ...risingPrice(),
      permissions: { interactive: false },
    });
    leases.push(await leaseOf(CAP));
    assert.equal(await turn(), "done");
    assert.equal(runs(), 0);
    assert.deepEqual(await rulesFor("c2"), ["lease:lease-1", "no_match"]);
    assert.deepEqual(await approvals.pending(session), []);
    await session.close();
  });

  test("the purchase runs under a sticky allowance, whose card is compared again", async () => {
    const price = risingPrice();
    let merchantOrTarget = "Example Shop";
    const steps = [buys(1, ZARA), say("Added."), readsThenBuys(2, ZARA), say("Added."), readsThenBuys(4, ZARA)];
    const { leases, turn, answer, runs, rulesFor, session } = await shop(steps, {
      ...price,
      approvalCard: () => ({ action: "buy", merchantOrTarget }),
    });
    assert.equal(await turn(), "awaiting_approval");
    await answer("allow", { sticky: "session" });
    assert.equal(runs(), 1);

    leases.push(await leaseOf(CAP));
    assert.equal(await turn(), "done");
    assert.equal(runs(), 2);
    assert.deepEqual(await rulesFor("c3"), ["lease:lease-1", "no_match", "sticky"]);

    price.set(10);
    merchantOrTarget = "Another Shop";
    assert.equal(await turn(), "awaiting_approval", "the card is no longer the one a person approved");
    assert.equal(runs(), 2);
    assert.deepEqual(await rulesFor("c5"), ["lease:lease-1", "no_match"]);
    await session.close();
  });

  test("a lease that expires or is revoked while an earlier call runs leaves the call to the other rules", async () => {
    for (const end of ["expired", "revoked"] as const) {
      let now = new Date(START);
      const opened = await shop([readsThenBuys(1, ZARA)], {
        leaseConfig: { clock: () => now },
        onRead: () => {
          if (end === "expired") now = new Date(END);
          else void opened.store.revokeLease("lease-1");
        },
      });
      const { leases, turn, runs, rulesFor, counted, session } = opened;
      leases.push(await leaseOf({ scope: { maxDailyOps: 5 } }));
      assert.equal(await turn(), "awaiting_approval", end);
      assert.equal(runs(), 0);
      assert.deepEqual(await rulesFor("c2"), ["lease:lease-1", "no_match"]);
      assert.equal(counted(), 0, `the ${end} lease gets its count back`);
      await session.close();
    }
  });

  test("a stored lease that is changed while an earlier call runs refuses the call", async () => {
    const lease = await leaseOf({ scope: { maxDailyOps: 5 } });
    const { leases, turn, runs, resultOf, counted, session } = await shop([readsThenBuys(1, ZARA), say("No.")], {
      onRead: () => void leases.splice(0, 1, tampered(lease)),
      permissions: { allow: [READ_RULE, SHOP_RULE] },
    });
    leases.push(lease);
    assert.equal(await turn(), "done");
    assert.equal(runs(), 0, "a refusal beats the allow rule");
    assert.match(await resultOf("c2"), /the lease lease-1 is not what was signed/);
    assert.equal(counted(), 0);
    await session.close();
  });

  test("a price, check or store that fails the second time leaves the call to the other rules, and onError hears", async () => {
    for (const source of ["unitPrice", "checkVerdicts", "store"] as const) {
      let isDown = false;
      const failures: LeaseFailure[] = [];
      const unlessDown = <T>(name: string, value: T) => {
        if (isDown && source === name) throw new Error("down");
        return value;
      };
      const memory = memoryLeaseStore();
      const { leases, turn, runs, rulesFor, session } = await shop([readsThenBuys(1, ZARA)], {
        onRead: () => {
          isDown = true;
        },
        leaseConfig: {
          store: { ...memory, isRevoked: async (id) => unlessDown("store", await memory.isRevoked(id)) },
          unitPrice: () => unlessDown("unitPrice", { amount: 10, currency: "USD" }),
          checkVerdicts: () => unlessDown("checkVerdicts", { stock: "YES" as const }),
          onError: (_error, failure) => void failures.push(failure),
        },
      });
      leases.push(await leaseOf({ scope: { ...CAP.scope, requireCheckPass: ["stock"] } }));
      assert.equal(await turn(), "awaiting_approval", source);
      assert.equal(runs(), 0);
      assert.deepEqual(await rulesFor("c2"), ["lease:lease-1", "no_match"]);
      assert.deepEqual(failures, [{ source, tool: "add_to_cart", leaseId: "lease-1" }]);
      await session.close();
    }
  });

  test("a call the lease still covers runs and takes one count, with room for one call that day", async () => {
    const price = risingPrice();
    let verdicts = 0;
    const { leases, turn, runs, rulesFor, counted, countedKeys, session } = await shop(
      [buys(1, ZARA), say("Added."), buys(2, ZARA)],
      {
        leaseConfig: {
          ...price.leaseConfig,
          checkVerdicts: () => {
            verdicts += 1;
            return { stock: "YES" as const };
          },
        },
      },
    );
    leases.push(await leaseOf({ scope: { ...CAP.scope, maxDailyOps: 1, requireCheckPass: ["stock"] } }));
    assert.equal(await turn(), "done");
    assert.equal(runs(), 1);
    assert.deepEqual([price.prices.length, verdicts], [2, 2]);
    assert.deepEqual(await rulesFor("c1"), ["lease:lease-1", "lease:lease-1"]);
    assert.equal(counted(), 1);
    assert.equal(new Set(countedKeys).size, 1);
    assert.equal(await turn(), "awaiting_approval", "the day's one call is used up");
    await session.close();
  });

  test("the count of a call the lease no longer covers is given back, and the next call can use it", async () => {
    const price = risingPrice();
    const { leases, turn, answer, runs, counted, rulesFor, session } = await shop(
      [readsThenBuys(1, ZARA), say("No."), buys(3, ZARA), say("Added.")],
      price,
    );
    leases.push(await leaseOf({ scope: { ...CAP.scope, maxDailyOps: 1 } }));
    assert.equal(await turn(), "awaiting_approval");
    assert.equal(counted(), 0);
    await answer("deny");
    price.set(10);
    assert.equal(await turn(), "done");
    assert.equal(runs(), 1);
    assert.deepEqual(await rulesFor("c3"), ["lease:lease-1", "lease:lease-1"]);
    assert.equal(counted(), 1);
    await session.close();
  });

  test("of two leases that counted a call, the one that is revoked gets its count back", async () => {
    const opened = await shop([readsThenBuys(1, ZARA), say("Added.")], {
      onRead: () => void opened.store.revokeLease("lease-1"),
    });
    const { leases, turn, runs, rulesFor, counted, session } = opened;
    for (const id of ["lease-1", "lease-2"]) leases.push(await leaseOf({ id, scope: { maxDailyOps: 5 } }));
    assert.equal(await turn(), "done");
    assert.equal(runs(), 1);
    assert.deepEqual(await rulesFor("c2"), ["lease:lease-1", "lease:lease-2"]);
    assert.deepEqual([counted("lease-1"), counted("lease-2")], [0, 1]);
    await session.close();
  });

  test("a direct user of gate() who names no session runs the call and takes one count", async () => {
    const memory = memoryLeaseStore();
    const registry = createToolRegistry();
    let runs = 0;
    const definition = tool("add_to_cart", () => {
      runs += 1;
    });
    registry.register({ name: "add_to_cart", source: "builtin", definition });
    const lease = await leaseOf({ scope: { maxDailyOps: 1 } });
    const pipeline = createPermissionPipeline(
      { ...base, webAccess: { add_to_cart: webOf }, ...leasing([lease], { store: memory }) },
      registry,
    );
    const session = recorder();
    const context = { session, hostContext: undefined, entries: [] };
    const model = createModel({
      adapter: new ScriptedModel([buys(1, ZARA), say("Added.")]),
      id: "scripted-model",
      retries: 0,
    }) as Model;
    const result = await run({
      model,
      system: "You shop.",
      input: "go on",
      tools: [definition],
      interceptors: pipeline.gate(() => context),
      signer,
    }).result;
    assert.equal(result.stopReason, "done");
    assert.equal(runs, 1);
    assert.equal(session.entries.length, 2, "both decisions are recorded");
    const next = call("add_to_cart", { web: { urls: [ZARA], method: "POST" } });
    assert.equal((await pipeline.decide(next, context)).decision, "ask", "the day's one call is used up");
  });

  test("a second check whose context can't be read refuses the call and gives the count back", async () => {
    const memory = memoryLeaseStore();
    const lease = await leaseOf({ scope: { maxDailyOps: 1 } });
    const registry = createToolRegistry();
    const pipeline = createPermissionPipeline(
      { ...base, webAccess: { add_to_cart: webOf }, ...leasing([lease], { store: memory }) },
      registry,
    );
    const context = { session: recorder(), hostContext: undefined, entries: [] };
    let isDown = false;
    const gate = pipeline.gate(() => {
      if (isDown) throw new Error("the log can't be read");
      return context;
    });
    const buy = call("add_to_cart", { web: { urls: [ZARA], method: "POST" } });
    const decision = await gate.beforeToolCall?.({ ...buy, callId: "c1" } as never);
    assert.ok(decision?.decision === "allow" && decision.confirm !== undefined);
    isDown = true;
    const second = await decision.confirm();
    assert.ok(second?.decision === "deny");
    assert.match(second.reason, /the log can't be read/);
    assert.equal((await pipeline.decide(buy, context)).decision, "allow", "the day's one count is free again");
  });

  test("only an allow that a lease gave is checked again", async () => {
    const registry = createToolRegistry();
    const context = { session: recorder(), hostContext: undefined, entries: [] };
    // The callback's extra field looks like what the pipeline keeps for a lease.
    const spoofed = { decision: "allow", reason: "fine", by: "lease", leased: { callKey: "k" } } as const;
    for (const config of [{ allow: [READ_RULE] }, { hostCallback: async () => spoofed }]) {
      const gate = createPermissionPipeline({ ...base, ...config }, registry).gate(() => context);
      const decision = await gate.beforeToolCall?.(call("read") as never);
      assert.ok(decision?.decision === "allow");
      assert.equal(decision.confirm, undefined);
    }
  });

  test("under blockingApprovals(), a second check that asks waits for the handler, whose answer decides", async () => {
    for (const decision of ["allow", "deny"] as const) {
      const asked: string[] = [];
      const { leases, turn, runs, counted, session } = await shop([readsThenBuys(1, ZARA), say("Fine.")], {
        ...risingPrice(),
        interceptors: blockingApprovals(async (request) => {
          asked.push(request.callId);
          return { requestId: request.id, decision, by };
        }),
      });
      leases.push(await leaseOf({ scope: { ...CAP.scope, maxDailyOps: 1 } }));
      assert.equal(await turn(), "done");
      assert.deepEqual(asked, ["c2"]);
      assert.equal(runs(), decision === "allow" ? 1 : 0);
      assert.equal(counted(), 0, "a person decided the call, and not the lease");
      await session.close();
    }
  });

  test("a second check that refuses stops the call, and the model reads the rule's reason", async () => {
    let isClosed = false;
    const { leases, turn, runs, resultOf, rulesFor, events, counted, session } = await shop(
      [readsThenBuys(1, ZARA), say("No.")],
      {
        onRead: () => {
          isClosed = true;
        },
        permissions: {
          hooks: [
            async ({ tool: name }) =>
              isClosed && name === "add_to_cart" ? { decision: "deny", reason: "The shop is closed." } : undefined,
          ],
        },
      },
    );
    leases.push(await leaseOf({ scope: { maxDailyOps: 1 } }));
    assert.equal(await turn(), "done");
    assert.equal(runs(), 0);
    assert.match(await resultOf("c2"), /The shop is closed\./);
    assert.deepEqual(await rulesFor("c2"), ["lease:lease-1", "hook[0]"]);
    assert.ok(!events.some((event) => event.type === "hook_error"));
    assert.equal(counted(), 0);
    await session.close();
  });

  test("a second check that refuses beats the ask of an app's own confirm, and nobody is asked", async () => {
    const lease = await leaseOf();
    const handled: string[] = [];
    const handler = blockingApprovals(async (request) => {
      handled.push(request.callId);
      return { requestId: request.id, decision: "allow", by };
    });
    const appGate: Interceptors = {
      beforeToolCall: () => ({
        decision: "allow",
        confirm: () => ({ decision: "ask", reason: "The app wants a person." }),
      }),
    };
    for (const interceptors of [appGate, composeInterceptors(appGate, handler)]) {
      const { leases, turn, runs, resultOf, approvals, session } = await shop([buys(1, ZARA), say("No.")], {
        interceptors: {
          ...interceptors,
          // The lease is changed once every call of the step is decided, right before the app's confirm asks.
          beforeToolCall: async (event) => {
            const decision = await interceptors.beforeToolCall?.(event);
            assert.ok(decision?.decision === "allow");
            const confirm = () => {
              leases.splice(0, 1, tampered(lease));
              return decision.confirm?.();
            };
            return { ...decision, confirm };
          },
        },
      });
      leases.push(lease);
      assert.equal(await turn(), "done");
      assert.equal(runs(), 0);
      assert.deepEqual(handled, []);
      assert.match(await resultOf("c1"), /the lease lease-1 is not what was signed/);
      assert.deepEqual(await approvals.pending(session), []);
      await session.close();
    }
  });

  test("a step with two covered calls and a read runs one call at a time, in order", async () => {
    const order: string[] = [];
    const { leases, turn, runs, events, session } = await shop([readsThenBuys(1, ZARA, ZARA), say("Added.")], {
      onRead: () => void order.push("read"),
      onRun: () => void order.push("buy"),
      leaseConfig: {
        unitPrice: () => {
          order.push("price");
          return { amount: 10, currency: "USD" };
        },
      },
    });
    leases.push(await leaseOf(CAP));
    assert.equal(await turn(), "done");
    assert.equal(runs(), 2);
    assert.deepEqual(order, ["price", "price", "read", "price", "buy", "price", "buy"]);
    assert.deepEqual(
      events.flatMap((event) => (event.type === "tool_call_end" ? [event.callId] : [])),
      ["c1", "c2", "c3"],
    );
    await session.close();
  });
});

describe("a call that a person allowed under blockingApprovals() is decided again right before it runs", () => {
  const CLOSED = { decision: "deny", reason: "The shop is closed." } as const;

  /** Answers every question with `decision`, after `whileThinking` has run. `asked` lists the calls, in order. */
  const person = (whileThinking: () => void = () => {}, decision: "allow" | "deny" = "allow") => {
    const asked: string[] = [];
    const interceptors = blockingApprovals(async (request) => {
      asked.push(request.callId);
      whileThinking();
      return { requestId: request.id, decision, by };
    });
    return { asked, interceptors };
  };

  test("a deny rule that arrives while the person thinks refuses the call", async () => {
    const deny: Rule[] = [];
    const { asked, interceptors } = person(() => {
      deny.push({ tool: "add_to_cart", reason: "The owner forbids this." });
    });
    const { turn, runs, resultOf, rulesFor, session } = await shop([buys(1, ZARA), say("No.")], {
      interceptors,
      permissions: { deny },
    });
    assert.equal(await turn(), "done");
    assert.deepEqual(asked, ["c1"]);
    assert.equal(runs(), 0);
    assert.match(await resultOf("c1"), /The owner forbids this\./);
    assert.deepEqual(await rulesFor("c1"), ["no_match", "deny[0]"]);
    await session.close();
  });

  test("another rule that asks then is covered by the answer, and the person isn't asked twice", async () => {
    const ask: Rule[] = [];
    const { asked, interceptors } = person(() => {
      ask.push({ tool: "add_to_cart" });
    });
    const { turn, runs, rulesFor, session } = await shop([buys(1, ZARA), say("Added.")], {
      interceptors,
      permissions: { ask },
    });
    assert.equal(await turn(), "done");
    assert.deepEqual(asked, ["c1"]);
    assert.equal(runs(), 1);
    assert.deepEqual(await rulesFor("c1"), ["no_match", "ask[0]"]);
    await session.close();
  });

  test("it sees what an earlier call of the step changed after the person answered", async () => {
    let isClosed = false;
    const { asked, interceptors } = person();
    const { turn, runs, resultOf, session } = await shop([readsThenBuys(1, ZARA), say("No.")], {
      interceptors,
      onRead: () => {
        isClosed = true;
      },
      permissions: { hooks: [async ({ tool: name }) => (isClosed && name === "add_to_cart" ? CLOSED : undefined)] },
    });
    assert.equal(await turn(), "done");
    assert.deepEqual(asked, ["c2"]);
    assert.equal(runs(), 0);
    assert.match(await resultOf("c2"), /The shop is closed\./);
    await session.close();
  });

  test("it also follows a question that a lease's second check asked", async () => {
    let price = 10;
    let isClosed = false;
    const { asked, interceptors } = person(() => {
      isClosed = true;
    });
    const { leases, turn, runs, resultOf, counted, session } = await shop([readsThenBuys(1, ZARA), say("No.")], {
      interceptors,
      onRead: () => {
        price = 60;
      },
      leaseConfig: { unitPrice: () => ({ amount: price, currency: "USD" }) },
      permissions: { hooks: [async ({ tool: name }) => (isClosed && name === "add_to_cart" ? CLOSED : undefined)] },
    });
    leases.push(await leaseOf({ scope: { maxUnitPriceUsd: 50, maxDailyOps: 1 } }));
    assert.equal(await turn(), "done");
    assert.deepEqual(asked, ["c2"]);
    assert.equal(runs(), 0);
    assert.match(await resultOf("c2"), /The shop is closed\./);
    assert.equal(counted(), 0);
    await session.close();
  });

  test("a lease that was changed while the person thought refuses the call, and one that ended leaves it to the yes", async () => {
    for (const ends of [false, true]) {
      let now = new Date(START);
      let isInDoubt = true;
      const lease = await leaseOf();
      const { asked, interceptors } = person(() => {
        isInDoubt = false;
        if (ends) now = new Date(END);
        else leases.splice(0, 1, tampered(lease));
      });
      const { leases, turn, runs, rulesFor, session } = await shop([buys(1, ZARA), say("Fine.")], {
        interceptors,
        leaseConfig: { clock: () => now },
        permissions: { hooks: [async () => (isInDoubt ? { decision: "ask", reason: "Is this right?" } : undefined)] },
      });
      leases.push(lease);
      assert.equal(await turn(), "done");
      assert.deepEqual(asked, ["c1"]);
      assert.equal(runs(), ends ? 1 : 0);
      assert.deepEqual(await rulesFor("c1"), ["hook[0]", ends ? "no_match" : "lease:lease-1"]);
      await session.close();
    }
  });

  test("a call that the person denied isn't decided again", async () => {
    const { asked, interceptors } = person(undefined, "deny");
    const { turn, runs, rulesFor, session } = await shop([buys(1, ZARA), say("No.")], { interceptors });
    assert.equal(await turn(), "done");
    assert.deepEqual(asked, ["c1"]);
    assert.equal(runs(), 0);
    assert.deepEqual(await rulesFor("c1"), ["no_match"]);
    await session.close();
  });
});

describe("a call that a person approved takes no count of the lease that covers it", () => {
  const ONE_A_DAY = { scope: { maxDailyOps: 1 } } as const;

  /** A shop whose hook asks about the first decision on `c1` alone, so that the lease covers the second one. */
  async function doubtfulShop(options: Pick<ShopOptions, "interceptors" | "permissions"> = {}) {
    let isInDoubt = true;
    const steps = [buys(1, ZARA), say("Added."), buys(2, ZARA), say("Added."), buys(3, ZARA)];
    const opened = await shop(steps, {
      ...options,
      permissions: {
        ...options.permissions,
        hooks: [
          async () => {
            if (!isInDoubt) return undefined;
            isInDoubt = false;
            return { decision: "ask", reason: "Is this right?" };
          },
        ],
      },
    });
    opened.leases.push(await leaseOf(ONE_A_DAY));
    return opened;
  }
  const saysYes = () => blockingApprovals(async (request) => ({ requestId: request.id, decision: "allow", by }));

  test("under blockingApprovals()", async () => {
    // The second question, about `c3`, gets a no.
    const answers = ["allow", "deny"] as const;
    const asked: string[] = [];
    const interceptors = blockingApprovals(async (request) => {
      asked.push(request.callId);
      return { requestId: request.id, decision: answers[asked.length - 1] ?? "deny", by };
    });
    const { turn, runs, countedKeys, counted, rulesFor, session } = await doubtfulShop({ interceptors });
    assert.equal(await turn(), "done");
    assert.equal(runs(), 1);
    assert.deepEqual(await rulesFor("c1"), ["hook[0]", "lease:lease-1"]);
    assert.deepEqual(countedKeys, []);
    assert.equal(await turn(), "done");
    assert.deepEqual([runs(), counted()], [2, 1], "the lease's one count is there for the second call");
    await turn().catch(() => undefined);
    assert.deepEqual(asked, ["c1", "c3"], "no count is left for the third");
    assert.equal(runs(), 2);
    await session.close();
  });

  test("on a resumed turn", async () => {
    const { turn, answer, runs, countedKeys, counted, rulesFor, session } = await doubtfulShop();
    assert.equal(await turn(), "awaiting_approval");
    await answer("allow");
    assert.equal(runs(), 1);
    assert.deepEqual(await rulesFor("c1"), ["hook[0]", "lease:lease-1"]);
    assert.deepEqual(countedKeys, []);
    assert.equal(await turn(), "done");
    assert.deepEqual([runs(), counted()], [2, 1]);
    assert.equal(await turn(), "awaiting_approval", "no count is left for the third");
    await session.close();
  });

  test("on a call of the app's own code", async () => {
    const { harness, answer, runs, countedKeys, session } = await doubtfulShop();
    const input = { web: { urls: [ZARA], method: "POST" } };
    const waiting = await harness.invokeTool(session, { tool: "add_to_cart", input });
    assert.equal(waiting.status, "awaiting_approval");
    await answer("allow");
    assert.equal(runs(), 1);
    assert.deepEqual(countedKeys, []);
    assert.equal((await harness.invokeTool(session, { tool: "add_to_cart", input })).status, "done");
    assert.equal((await harness.invokeTool(session, { tool: "add_to_cart", input })).status, "awaiting_approval");
    await session.close();
  });

  test("but a later call of the same resumed turn, which nobody approved, takes one", async () => {
    const { leases, turn, answer, runs, counted, approvals, session } = await shop([
      buys(1, OFF_LEASE),
      buys(2, ZARA),
      buys(3, ZARA),
    ]);
    leases.push(await leaseOf(ONE_A_DAY));
    assert.equal(await turn(), "awaiting_approval");
    await answer("allow");
    assert.deepEqual([runs(), counted()], [2, 1]);
    assert.deepEqual(
      (await approvals.pending(session)).map(({ request }) => request.callId),
      ["c3"],
      "the limit holds",
    );
    await session.close();
  });

  test("but another call that a hook decides with the same context takes one", async () => {
    const registry = createToolRegistry();
    let other: string | undefined;
    const pipeline = createPermissionPipeline(
      {
        ...base,
        webAccess: { add_to_cart: webOf },
        hooks: [
          async (judged) => {
            if (judged.callId !== "c1" || other !== undefined) return undefined;
            return { decision: "ask", reason: "Is this right?" };
          },
          async (judged, ctx) => {
            if (judged.callId === "c1") other = (await pipeline.decide({ ...judged, callId: "c2" }, ctx)).rule;
            return undefined;
          },
        ],
        ...leasing([await leaseOf(ONE_A_DAY)]),
      },
      registry,
    );
    const buy = { ...call("add_to_cart", { web: { urls: [ZARA], method: "POST" } }), callId: "c1" };
    const context = { session: recorder(), hostContext: undefined, entries: [] };
    const decision = await pipeline.gate(() => context).beforeToolCall?.(buy as never);
    assert.ok(decision?.decision === "ask");
    assert.equal(other, "lease:lease-1", "the other call took the one count");
    assert.equal(await decision.recheck?.({} as never, buy.input), "allow");
    assert.equal(other, "no_match", "and the approved call's context gives it no second one");
  });

  test("and a lease that is used up doesn't cover it", async () => {
    const refuses = async () => ({ decision: "deny", reason: "The host refuses." }) as const;
    const { store, turn, runs, resultOf, session } = await doubtfulShop({
      interceptors: saysYes(),
      permissions: { allow: [], hostCallback: refuses },
    });
    const { reserveOperation } = store;
    const operation = { leaseId: "lease-1", expiresAt: END, day: START.slice(0, 10), limit: 1 };
    assert.equal(await reserveOperation({ ...operation, callKey: "another", decisionId: "d1" }), "reserved");
    assert.equal(await turn(), "done");
    assert.equal(runs(), 0);
    assert.match(await resultOf("c1"), /The host refuses\./);
    await session.close();
  });
});

describe("a count that a lease took is given back as soon as a person is asked about the call anyway", () => {
  const ONE_A_DAY = { scope: { maxDailyOps: 1 } } as const;
  const atOnce: Interceptors = { beforeToolCall: () => ({ decision: "ask", reason: "The app wants a person." }) };
  const inConfirm: Interceptors = {
    beforeToolCall: () => ({ decision: "allow", confirm: () => ({ decision: "ask" }) }),
  };
  const asksAboutFirst = (gate: Interceptors): Interceptors => ({
    beforeToolCall: (event) => (event.callId === "c1" ? gate.beforeToolCall?.(event) : undefined) ?? ALLOW,
  });
  const ALLOW = { decision: "allow" } as const;

  for (const [asksWhen, gate] of [
    ["at once", atOnce],
    ["right before the call", inConfirm],
  ] as const) {
    const asks = asksAboutFirst(gate);
    const steps = [buys(1, ZARA), say("Fine."), buys(2, ZARA), say("Added.")];

    /** Runs the second call, which can use the day's one count. */
    const buyAgain = async ({ turn, runs, counted, undone, session }: Awaited<ReturnType<typeof shop>>) => {
      const before = runs();
      assert.equal(await turn(), "done");
      assert.deepEqual([runs(), counted()], [before + 1, 1]);
      assert.equal(undone.length, new Set(undone).size, "each count is given back once");
      await session.close();
    };

    for (const decision of ["allow", "deny"] as const) {
      const approved = decision === "allow" ? 1 : 0;

      test(`when a gate asks ${asksWhen} and blockingApprovals() waits for the ${decision}`, async () => {
        const countsWhenAsked: number[] = [];
        const answers = blockingApprovals(async (request) => {
          countsWhenAsked.push(opened.counted());
          return { requestId: request.id, decision, by };
        });
        const opened = await shop(steps, { interceptors: composeInterceptors(asks, answers) });
        opened.leases.push(await leaseOf(ONE_A_DAY));
        assert.equal(await opened.turn(), "done");
        assert.deepEqual(countsWhenAsked, [0]);
        assert.deepEqual([opened.runs(), opened.counted()], [approved, 0]);
        await buyAgain(opened);
      });

      test(`when a gate asks ${asksWhen} and the turn ends to wait for the ${decision}`, async () => {
        const opened = await shop(steps, { interceptors: asks });
        opened.leases.push(await leaseOf(ONE_A_DAY));
        assert.equal(await opened.turn(), "awaiting_approval");
        assert.equal(opened.counted(), 0);
        await opened.answer(decision);
        assert.deepEqual([opened.runs(), opened.counted()], [approved, 0]);
        await buyAgain(opened);
      });
    }
  }

  test("also when a gate deeper in the app joined the pipeline's gate, without a harness", async () => {
    const memory = memoryLeaseStore();
    const registry = createToolRegistry();
    const definition = tool("add_to_cart", () => {});
    registry.register({ name: "add_to_cart", source: "builtin", definition });
    const pipeline = createPermissionPipeline(
      {
        ...base,
        webAccess: { add_to_cart: webOf },
        ...leasing([await leaseOf(ONE_A_DAY)], { store: memory }),
      },
      registry,
    );
    const context = { session: recorder(), hostContext: undefined, entries: [] };
    const steps = new ScriptedModel([buys(1, ZARA), say("No.")]);
    const joined = composeInterceptors(
      composeInterceptors(
        pipeline.gate(() => context),
        {},
      ),
      atOnce,
    );
    const answers = blockingApprovals(async (request) => ({ requestId: request.id, decision: "deny", by }));
    await run({
      model: createModel({ adapter: steps, id: "scripted-model", retries: 0 }) as Model,
      system: "You shop.",
      input: "go on",
      tools: [definition],
      interceptors: composeInterceptors(joined, answers),
      signer,
    }).result;
    const next = call("add_to_cart", { web: { urls: [ZARA], method: "POST" } });
    assert.equal((await pipeline.decide(next, context)).decision, "allow", "the day's one count is free");
  });

  test("also when a resumed run asks again about a call whose request no longer verifies", async () => {
    const memory = memoryLeaseStore();
    const definition = tool("add_to_cart", () => {});
    const registry = createToolRegistry();
    registry.register({ name: "add_to_cart", source: "builtin", definition });
    const leases = leasing([await leaseOf(ONE_A_DAY)], { store: memory });
    const pipeline = createPermissionPipeline({ ...base, webAccess: { add_to_cart: webOf }, ...leases }, registry);
    const context = { session: recorder(), hostContext: undefined, entries: [] };
    const modelOf = (steps: ConstructorParameters<typeof ScriptedModel>[0]) =>
      createModel({ adapter: new ScriptedModel(steps), id: "scripted-model", retries: 0 }) as Model;
    const shared = { tools: [definition], signer };
    const first = { model: modelOf([buys(1, ZARA)]), system: "You shop.", input: "go on", interceptors: atOnce };
    const paused = await run({ ...shared, ...first }).result;
    assert.ok(paused.stopReason === "awaiting_approval");
    const pending = paused.pending.map((request) => ({ ...request, callId: request.callId, tool: "read" }));
    const resumed = await continueRun(
      { ...paused.context, pending },
      { ...shared, model: modelOf([]), interceptors: pipeline.gate(() => context) },
    ).result;
    assert.equal(resumed.stopReason, "awaiting_approval");
    const next = call("add_to_cart", { web: { urls: [ZARA], method: "POST" } });
    assert.equal((await pipeline.decide(next, context)).decision, "allow", "the day's one count is free");
  });

  // It opens 81 sessions.
  test("and no order of calls lets the lease approve more than its limit", { timeout: 30_000 }, async () => {
    type Kind = "covered" | "asked, yes" | "asked, no";
    const kinds: Kind[] = ["covered", "asked, yes", "asked, no"];
    const orders = kinds.flatMap((a) => kinds.flatMap((b) => kinds.flatMap((c) => kinds.map((d) => [a, b, c, d]))));
    for (const order of orders) {
      const kindOf = (callId: string) => order[Number(callId.slice(1)) - 1];
      const asks: Interceptors = {
        beforeToolCall: ({ callId }) => (kindOf(callId) === "covered" ? ALLOW : { decision: "ask" }),
      };
      // A covered call is asked about only when the limit is reached, and gets a no.
      const answers = blockingApprovals(async ({ id, callId }) => ({
        requestId: id,
        decision: kindOf(callId) === "asked, yes" ? "allow" : "deny",
        by,
      }));
      const { leases, turn, runs, counted, session } = await shop([buys(1, ...order.map(() => ZARA)), say("Fine.")], {
        interceptors: composeInterceptors(asks, answers),
      });
      leases.push(await leaseOf({ scope: { maxDailyOps: 2 } }));
      await turn();
      const byLease = Math.min(2, order.filter((kind) => kind === "covered").length);
      assert.equal(counted(), byLease, order.join("; "));
      assert.equal(runs(), byLease + order.filter((kind) => kind === "asked, yes").length, order.join("; "));
      await session.close();
    }
  });

  test("and a lease that is revoked while the person thinks stays revoked", async () => {
    const interceptors = composeInterceptors(
      asksAboutFirst(atOnce),
      blockingApprovals(async (request) => {
        await opened.store.revokeLease("lease-1");
        return { requestId: request.id, decision: "allow", by };
      }),
    );
    const opened = await shop([buys(1, ZARA), say("Added."), buys(2, ZARA), say("No.")], {
      interceptors,
      permissions: { interactive: false },
    });
    opened.leases.push(await leaseOf(ONE_A_DAY));
    assert.equal(await opened.turn(), "done");
    assert.deepEqual([opened.runs(), opened.counted()], [1, 0]);
    assert.deepEqual(await opened.rulesFor("c1"), ["lease:lease-1", "no_match"]);
    assert.equal(await opened.turn(), "done");
    assert.equal(opened.runs(), 1, "the revoked lease covers no other call");
    await opened.session.close();
  });

  test("and a count that the store can't give back stays, and onError hears", async () => {
    const memory = memoryLeaseStore();
    const failures: LeaseFailure[] = [];
    const undoReservation = async () => {
      throw new Error("down");
    };
    const { leases, turn, runs, session } = await shop([buys(1, ZARA), say("Fine."), buys(2, ZARA)], {
      interceptors: asksAboutFirst(atOnce),
      leaseConfig: { store: { ...memory, undoReservation }, onError: (_error, failure) => void failures.push(failure) },
    });
    leases.push(await leaseOf(ONE_A_DAY));
    assert.equal(await turn(), "awaiting_approval");
    assert.deepEqual(failures, [{ source: "store", tool: "add_to_cart", leaseId: "lease-1" }]);
    assert.equal(runs(), 0);
    await session.close();
  });
});

describe("a classifier's allow isn't a person's yes", () => {
  const classifier = "Classifier: prices";
  const doubtful = (): Partial<PermissionConfig> => {
    let isInDoubt = true;
    const asksOnce = async () => {
      if (!isInDoubt) return undefined;
      isInDoubt = false;
      return { decision: "ask", reason: "Is this right?" } as const;
    };
    return { hooks: [asksOnce] };
  };
  const answers = (answeredBy: string | null) =>
    blockingApprovals(async (request) => ({
      requestId: request.id,
      decision: "allow",
      ...(answeredBy === null ? {} : { by: answeredBy }),
    }));
  const buy = { tool: "add_to_cart", input: { web: { urls: [ZARA], method: "POST" } } };

  /** Asks about one call in one way of waiting, and lets `answeredBy` allow it. */
  async function askAndAllow(
    wait: "blocking" | "resume" | "code",
    answeredBy: string | null,
    permissions: Partial<PermissionConfig> = {},
  ) {
    const opened = await shop([buys(1, ZARA), say("Fine.")], {
      ...(wait === "blocking" ? { interceptors: answers(answeredBy) } : {}),
      permissions: { ...doubtful(), ...permissions },
    });
    const isCovered = permissions.interactive !== false;
    if (isCovered) opened.leases.push(await leaseOf({ scope: { maxDailyOps: 1 } }));
    if (wait === "code") await opened.harness.invokeTool(opened.session, buy);
    else await opened.turn();
    if (wait !== "blocking") await opened.answer("allow", {}, answeredBy);
    const { runs, counted, session } = opened;
    await session.close();
    return { runs: runs(), counted: counted() };
  }

  for (const wait of ["blocking", "resume", "code"] as const) {
    test(`so the call takes a count of the lease that covers it: ${wait}`, async () => {
      assert.deepEqual(await askAndAllow(wait, classifier), { runs: 1, counted: 1 });
      assert.deepEqual(await askAndAllow(wait, "hook:prices"), { runs: 1, counted: 0 });
      assert.deepEqual(await askAndAllow(wait, null), { runs: 1, counted: 0 }, "an answer that names nobody");
    });

    test(`so with interactive: false, a call that no rule covers then is refused: ${wait}`, async () => {
      assert.equal((await askAndAllow(wait, classifier, { interactive: false })).runs, 0);
      assert.equal((await askAndAllow(wait, by, { interactive: false })).runs, 1);
    });
  }
});

describe("one yes of a person makes it a call that a person approved", () => {
  const classifier = "classifier:prices";
  const orders = { "the person first": [by, classifier], "the classifier first": [classifier, by] };
  for (const [order, approvers] of Object.entries(orders)) {
    for (const wait of ["turn", "code"] as const) {
      test(`so the lease counts nothing, with ${order}, for a ${wait} call`, async () => {
        const opened = await shop([buys(1, ZARA), say("Fine.")], { approvals: { quorum: quorumOf(2) } });
        const input = { web: { urls: [ZARA], method: "POST" } };
        if (wait === "turn") await opened.turn();
        else await opened.harness.invokeTool(opened.session, { tool: "add_to_cart", input });
        opened.leases.push(await leaseOf({ scope: { maxDailyOps: 1 } }));
        for (const approver of approvers) await opened.answer("allow", {}, approver);
        assert.deepEqual([opened.runs(), opened.counted()], [1, 0]);
        await opened.session.close();
      });
    }
  }

  test("and two classifiers make none", async () => {
    const opened = await shop([buys(1, ZARA), say("Fine.")], { approvals: { quorum: quorumOf(2) } });
    await opened.turn();
    opened.leases.push(await leaseOf({ scope: { maxDailyOps: 1 } }));
    for (const approver of [classifier, "classifier:taste"]) await opened.answer("allow", {}, approver);
    assert.deepEqual([opened.runs(), opened.counted()], [1, 1]);
    await opened.session.close();
  });
});

test("a request that an app's gate rebuilt for a recheck counts as no person's answer", async () => {
  const { leases, harness, counted, session } = await shop([]);
  leases.push(await leaseOf({ scope: { maxDailyOps: 1 } }));
  const inner = composeInterceptors(
    harness.pipeline?.gate(() => ({ session: recorder(), hostContext: undefined, entries: [] })) ?? {},
    { beforeToolCall: () => ({ decision: "ask" }) },
  );
  const rebuilding: Interceptors = {
    async beforeToolCall(event) {
      const decision = await inner.beforeToolCall?.(event);
      assert.ok(decision?.decision === "ask" && decision.recheck !== undefined);
      const { recheck } = decision;
      return { ...decision, recheck: (request, input) => recheck(structuredClone(request), input) };
    },
  };
  const answers = blockingApprovals(({ id }) => ({ requestId: id, decision: "allow", by: "classifier:prices" }));
  const model = createModel({
    adapter: new ScriptedModel([buys(1, ZARA), say("Fine.")]),
    id: "m",
    retries: 0,
  }) as Model;
  const interceptors = composeInterceptors(rebuilding, answers);
  await run({ model, system: "s", input: "go", tools: [tool("add_to_cart")], signer, interceptors }).result;
  assert.equal(counted(), 1);
  await session.close();
});

describe("every rule that allowed a call looks again after the yes to another gate's question", () => {
  const RULE = { tool: "add_to_cart", hosts: ["www.zara.com"] } as const;
  const APP_ASKS: Interceptors = {
    beforeToolCall: ({ tool: name }) => ({ decision: name === "add_to_cart" ? "ask" : "allow" }),
  };
  /** A shop whose app asks about a purchase, and where `whileThinking` runs before the person says yes. */
  async function askingShop(isBlocking: boolean, whileThinking: () => void, permissions: Partial<PermissionConfig>) {
    const answers = blockingApprovals(async (request) => {
      whileThinking();
      return { requestId: request.id, decision: "allow", by };
    });
    const interceptors = isBlocking ? composeInterceptors(APP_ASKS, answers) : APP_ASKS;
    const opened = await shop([buys(1, ZARA), say("Fine.")], { interceptors, permissions });
    const buyAndAnswer = async () => {
      await opened.turn();
      if (isBlocking) return;
      whileThinking();
      await opened.answer("allow");
    };
    return { ...opened, buyAndAnswer };
  }

  test("an allow rule, the mode and the host callback", async () => {
    const hostCallback = async () => ({ decision: "allow", reason: "The host allows." }) as const;
    for (const isBlocking of [true, false]) {
      for (const [rule, config] of [
        ["allow[0]", { allow: [RULE] }],
        ["mode:accept_edits", { mode: "accept_edits", editTools: ["add_to_cart"] }],
        [undefined, { hostCallback, allow: [] }],
      ] as const) {
        const deny: Rule[] = [];
        const forbid = () => void deny.push({ tool: "add_to_cart", reason: "The owner forbids this." });
        const opened = await askingShop(isBlocking, forbid, { ...config, deny } as Partial<PermissionConfig>);
        await opened.buyAndAnswer();
        assert.equal(opened.runs(), 0);
        assert.match(await opened.resultOf("c1"), /The owner forbids this\./);
        assert.deepEqual(await opened.rulesFor("c1"), [rule, "deny[0]"]);
        await opened.session.close();
      }
    }
  });

  test("an answer that a person gave for the session, with and without a card", async () => {
    for (const cards of [{}, { approvalCard: () => ({ action: "buy", merchantOrTarget: "Example Shop" }) }]) {
      const deny: Rule[] = [];
      let appAsks = false;
      const answers = blockingApprovals(async (request) => {
        if (appAsks) deny.push({ tool: "add_to_cart", reason: "The owner forbids this." });
        return { requestId: request.id, decision: "allow", by };
      });
      const gate: Interceptors = { beforeToolCall: () => ({ decision: appAsks ? "ask" : "allow" }) };
      const opened = await shop([buys(1, ZARA), say("Added."), buys(2, ZARA), say("No.")], {
        ...cards,
        interceptors: gate,
        permissions: { deny },
      });
      assert.equal(await opened.turn(), "awaiting_approval");
      await opened.answer("allow", { sticky: "session" });
      assert.equal(opened.runs(), 1);
      appAsks = true;
      const harness = { ...opened.harness, interceptors: composeInterceptors(gate, answers) };
      await runTurn(opened.session, harness, { input: "go on" });
      assert.equal(opened.runs(), 1);
      assert.deepEqual(await opened.rulesFor("c2"), ["no_match", "sticky", "deny[0]"]);
      await opened.session.close();
    }
  });

  test("a lease, whose end while the person thinks doesn't undo the yes with interactive: false", async () => {
    for (const isBlocking of [true, false]) {
      let now = new Date(START);
      const end = () => {
        now = new Date(END);
      };
      const opened = await shop([buys(1, ZARA), say("Added.")], {
        interceptors: isBlocking
          ? composeInterceptors(
              APP_ASKS,
              blockingApprovals(async (request) => {
                end();
                return { requestId: request.id, decision: "allow", by };
              }),
            )
          : APP_ASKS,
        leaseConfig: { clock: () => now },
        permissions: { interactive: false },
      });
      opened.leases.push(await leaseOf());
      await opened.turn();
      if (!isBlocking) {
        end();
        await opened.answer("allow");
      }
      assert.equal(opened.runs(), 1, `blocking: ${isBlocking}`);
      assert.deepEqual(await opened.rulesFor("c1"), ["lease:lease-1", "no_match"]);
      await opened.session.close();
    }
  });

  test("and each judges the input that the person approved, not the model's", async () => {
    const input = { web: { urls: [OFF_LEASE], method: "POST" } };
    const replaces: Interceptors = { beforeToolCall: () => ({ decision: "ask", input }) };
    const answers = blockingApprovals(async (request) => {
      deny.push({ tool: "add_to_cart", hosts: ["other.example"], reason: "Not this shop." });
      return { requestId: request.id, decision: "allow", by };
    });
    const deny: Rule[] = [];
    for (const usesLease of [true, false]) {
      deny.length = 0;
      const pipelineFirst = await directShop({ deny, ...(usesLease ? {} : { allow: [RULE] }) }, usesLease);
      const { runs } = await pipelineFirst.buy(composeInterceptors(pipelineFirst.gate, replaces, answers));
      assert.equal(runs, 0);
      assert.deepEqual(pipelineFirst.rules().at(-1), "deny[0]");
    }
  });

  /** An app that uses `pipeline.gate()` with the SDK alone, and buys once. */
  async function directShop(config: Partial<PermissionConfig>, usesLease: boolean) {
    const registry = createToolRegistry();
    let runs = 0;
    const definition = tool("add_to_cart", () => {
      runs += 1;
    });
    registry.register({ name: "add_to_cart", source: "builtin", definition });
    const leases = usesLease ? leasing([await leaseOf()]) : {};
    const pipeline = createPermissionPipeline(
      { ...base, webAccess: { add_to_cart: webOf }, ...config, ...leases },
      registry,
    );
    const session = recorder();
    return {
      gate: pipeline.gate(() => ({ session, hostContext: undefined, entries: [] })),
      rules: () => session.entries.map((entry) => (entry.type === "permission_decision" ? entry.rule : undefined)),
      async buy(interceptors: Interceptors) {
        const adapter = new ScriptedModel([buys(1, ZARA), say("Fine.")]);
        const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
        const options = { model, system: "You shop.", input: "go on", tools: [definition], signer };
        await run({ ...options, interceptors }).result;
        return { runs };
      },
    };
  }
});

describe("with interactive: false, a person's yes counts when no rule covers the call at the second look", () => {
  /** A shop where nobody is asked by the rules, but a hook asks about the first call it sees. */
  async function backgroundShop(options: Pick<ShopOptions, "interceptors"> & { hostCallback?: true } = {}) {
    let isInDoubt = true;
    const { hostCallback, ...rest } = options;
    return shop([buys(1, ZARA), say("Fine."), buys(2, ZARA), say("Fine.")], {
      ...rest,
      permissions: {
        interactive: false,
        allow: [],
        ...(hostCallback ? { hostCallback: async () => ({ decision: "deny", reason: "The host refuses." }) } : {}),
        hooks: [
          async () => {
            if (!isInDoubt) return undefined;
            isInDoubt = false;
            return { decision: "ask", reason: "Is this right?" };
          },
        ],
      },
    });
  }
  const saysYes = () => blockingApprovals(async (request) => ({ requestId: request.id, decision: "allow", by }));

  test("under blockingApprovals()", async () => {
    const { turn, runs, rulesFor, resultOf, session } = await backgroundShop({ interceptors: saysYes() });
    assert.equal(await turn(), "done");
    assert.equal(runs(), 1);
    assert.deepEqual(await rulesFor("c1"), ["hook[0]", "no_match"]);
    assert.equal(await turn(), "done");
    assert.equal(runs(), 1);
    assert.match(await resultOf("c2"), /nobody can be asked/, "a call that nobody approved is still refused");
    await session.close();
  });

  test("on a resumed turn", async () => {
    const { turn, answer, runs, resultOf, session } = await backgroundShop();
    assert.equal(await turn(), "awaiting_approval");
    await answer("allow");
    assert.equal(runs(), 1);
    assert.equal(await turn(), "done");
    assert.equal(runs(), 1);
    assert.match(await resultOf("c2"), /nobody can be asked/);
    await session.close();
  });

  test("on a call of the app's own code", async () => {
    const { harness, answer, runs, session } = await backgroundShop();
    const buy = { tool: "add_to_cart", input: { web: { urls: [ZARA], method: "POST" } } };
    assert.equal((await harness.invokeTool(session, buy)).status, "awaiting_approval");
    await answer("allow");
    assert.equal(runs(), 1);
    assert.equal((await harness.invokeTool(session, buy)).status, "denied");
    await session.close();
  });

  test("but a host callback that forbids the call still stops it", async () => {
    const { turn, runs, session } = await backgroundShop({ interceptors: saysYes(), hostCallback: true });
    assert.equal(await turn(), "done");
    assert.equal(runs(), 0);
    await session.close();
  });
});
