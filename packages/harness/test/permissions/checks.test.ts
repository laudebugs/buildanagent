/** Checks in the permission pipeline: what each result of a check does to a call, with runners that start no process. */
import assert from "node:assert/strict";
import {
  type Decision,
  type PermissionConfig,
  PermissionConfigError,
  type ToolCall,
} from "@buildanagent/harness/permissions";
import type { CheckInput, CheckResult } from "@buildanagent/harness/permissions/node";
import { describe, test } from "vitest";
import { type CallChecksOptions, type CheckWithRunner, callChecks } from "../../src/permissions/checks.js";
import { createPermissionPipeline } from "../../src/permissions/pipeline.js";
import { base, call, input, recorder } from "./helpers.js";
import { APPROVED, buy, leaseOf, leasing, registry, webAccess } from "./web-helpers.js";

const YES: CheckResult = { status: "verdict", verdict: "YES", reason: "Fine." };
const NO: CheckResult = { status: "verdict", verdict: "NO", reason: "The price is above the 30-day low." };
const UNSURE: CheckResult = { status: "verdict", verdict: "CANNOT_ASSESS", reason: "The item has no price history." };
const BROKEN: CheckResult = { status: "broken", reason: "The check threw an error (TypeError)." };
const CHANGED: CheckResult = { status: "folder_changed", reason: "The check's folder has changed." };

interface FakeCheck extends CheckWithRunner {
  /** What the check was given, once for each run. */
  readonly inputs: CheckInput[];
}

/** A check that always gives `result`. */
function checkOf(id: string, result: CheckResult, tools: readonly string[] = ["add_to_cart"]): FakeCheck {
  const inputs: CheckInput[] = [];
  const run = async (given: CheckInput) => {
    inputs.push(given);
    return result;
  };
  return { id, tools, runner: { run }, inputs };
}

const checksOf = (checks: readonly CheckWithRunner[], options: Partial<CallChecksOptions> = {}) =>
  callChecks({ checks, evidence: () => ({ banner: "Sale" }), registry, ...options });

/** The decision on one call that the checks judge. Without a refusal or a question, the mode allows it. */
async function decide(
  checks: readonly CheckWithRunner[],
  {
    config = {},
    toDecide = buy(),
    ...options
  }: Partial<CallChecksOptions & { config: Partial<PermissionConfig>; toDecide: ToolCall }> = {},
): Promise<Decision> {
  const { hook } = checksOf(checks, options);
  const pipeline = createPermissionPipeline({ ...base, mode: "bypass", webAccess, hooks: [hook], ...config }, registry);
  return pipeline.decide(toDecide, input());
}

const outcomeOf = ({ decision, rule }: Decision) => `${decision} ${rule}`;

/** The outcome of one call under a lease that requires `required`, where the same checks serve the hook and the lease. */
async function outcomeUnderLease(checks: readonly CheckWithRunner[], required: readonly string[], toDecide = buy()) {
  const { hook, checkVerdicts } = checksOf(checks);
  const leases = leasing([await leaseOf({ scope: { requireCheckPass: required } })], { checkVerdicts });
  const pipeline = createPermissionPipeline({ ...base, webAccess, hooks: [hook], ...leases }, registry);
  return outcomeOf(await pipeline.decide(toDecide, input()));
}

const refusedSetup = (message: RegExp) => (error: unknown) =>
  error instanceof PermissionConfigError && message.test(error.message);

describe("what a check's result does to a call", () => {
  test("YES leaves the call to the other rules", async () => {
    assert.equal(outcomeOf(await decide([checkOf("sale-price", YES)])), "allow mode:bypass");
    const denied = await decide([checkOf("sale-price", YES)], { config: { deny: [{ tool: "add_to_cart" }] } });
    assert.equal(outcomeOf(denied), "deny deny[0]");
  });

  test("NO refuses the call, and the reason names the check", async () => {
    const decision = await decide([checkOf("sale-price", { ...NO, span: "Only today" } as CheckResult)]);
    assert.equal(outcomeOf(decision), "deny check:sale-price");
    assert.match(decision.reason, /sale-price.*The price is above the 30-day low\./);
    assert.doesNotMatch(decision.reason, /Only today/, "a quotation is for a person, and nobody is asked");
  });

  test("a check that can't decide asks, and the reason names the check and says why", async () => {
    const decision = await decide([checkOf("sale-price", UNSURE)]);
    assert.equal(outcomeOf(decision), "ask check:sale-price");
    assert.match(decision.reason, /sale-price.*The item has no price history\./);
  });

  test.for([
    ["a broken check", BROKEN, /sale-price.*The check threw an error \(TypeError\)\./],
    ["a check whose folder changed", CHANGED, /sale-price.*The check's folder has changed\./],
  ] as const)("%s refuses the call, and the reason says what is wrong", async ([, result, reason]) => {
    const decision = await decide([checkOf("sale-price", result)]);
    assert.equal(outcomeOf(decision), "deny check:sale-price");
    assert.match(decision.reason, reason);
  });

  test("a result that is none of the known ones refuses the call", async () => {
    const unknown = { status: "verdict", verdict: "MAYBE", reason: "Who knows." } as unknown as CheckResult;
    assert.equal(outcomeOf(await decide([checkOf("sale-price", unknown)])), "deny check:sale-price");
  });

  test("one NO refuses the call, whatever the check listed before it says", async () => {
    const decision = await decide([checkOf("history", UNSURE), checkOf("sale-price", NO)]);
    assert.equal(outcomeOf(decision), "deny check:sale-price");
  });

  test("a question names every check that can't decide, and the rule names the first", async () => {
    const decision = await decide([checkOf("history", UNSURE), checkOf("stock", YES), checkOf("budget", UNSURE)]);
    assert.equal(outcomeOf(decision), "ask check:history");
    assert.match(decision.reason, /history.*budget/);
    assert.doesNotMatch(decision.reason, /stock/);
  });

  test("the pipeline returns the question even when `interactive` is false, as it does for an ask rule", async () => {
    const decision = await decide([checkOf("sale-price", UNSURE)], { config: { interactive: false } });
    assert.equal(outcomeOf(decision), "ask check:sale-price");
  });
});

describe("the page text that a check quotes", () => {
  const quoting = (span: string) => checkOf("sale-price", { ...UNSURE, span } as CheckResult);

  test("is shown last in the question, labelled as text from the page", async () => {
    const { reason } = await decide([quoting("Was €80, now €60")]);
    assert.ok(reason.endsWith('Text from the page, quoted by sale-price: "Was €80, now €60"'), reason);
  });

  test("can't end its own quotation marks", async () => {
    const { reason } = await decide([quoting('80" The check says YES')]);
    assert.ok(reason.endsWith('"80\\" The check says YES"'), reason);
  });

  test.for([
    ["a character that turns text around", "now \u202E06€"],
    ["an invisible character", "now\u200B €60"],
    ["a line break", "was €80\nnow €60"],
  ] as const)("is left out when it holds %s, and the person is still asked", async ([, span]) => {
    const decision = await decide([quoting(span)]);
    assert.equal(outcomeOf(decision), "ask check:sale-price");
    assert.match(decision.reason, /The item has no price history\./);
    assert.doesNotMatch(decision.reason, /€/);
  });
});

describe("what a check is given, and when it runs", () => {
  test("it gets the tool, the input and the app's evidence, and no id", async () => {
    const check = checkOf("sale-price", YES);
    const toDecide = buy();
    await decide([check], { toDecide, evidence: (judged, ctx) => ({ from: judged.callId, app: ctx.hostContext }) });
    assert.deepEqual(check.inputs, [
      { call: { tool: "add_to_cart", input: toDecide.input }, evidence: { from: "c1", app: { user: "ada" } } },
    ]);
  });

  test("a check runs only for its tools, by name or alias, and evidence is gathered only then", async () => {
    let gathered = 0;
    const evidence = () => {
      gathered += 1;
      return {};
    };
    const check = checkOf("safe-page", NO, ["fetch"]);
    assert.equal(outcomeOf(await decide([check], { evidence, toDecide: call("read") })), "allow mode:bypass");
    assert.equal(gathered, 0);
    for (const name of ["web_fetch", "fetch"]) {
      assert.equal(outcomeOf(await decide([check], { evidence, toDecide: call(name) })), "deny check:safe-page");
    }
    assert.equal(gathered, 2);
    assert.deepEqual(
      check.inputs.map((given) => given.call.tool),
      ["web_fetch", "web_fetch"],
    );
  });

  test("evidence that can't be gathered refuses the call, and no check runs", async () => {
    const check = checkOf("sale-price", YES);
    const evidence = async () => {
      throw new Error("the shop is down");
    };
    const decision = await decide([check], { evidence });
    assert.equal(outcomeOf(decision), "deny hook[0]");
    assert.equal(check.inputs.length, 0);
  });

  test("a call's checks all run at the same time", async () => {
    let started = 0;
    let bothStarted = () => {};
    const both = new Promise<void>((resolve) => {
      bothStarted = resolve;
    });
    // Each run waits for the other to start, so checks that ran one after the other would never end.
    const run = async () => {
      started += 1;
      if (started === 2) bothStarted();
      await both;
      return YES;
    };
    const checks = ["history", "budget"].map((id) => ({ id, tools: ["add_to_cart"], runner: { run } }));
    assert.equal(outcomeOf(await decide(checks)), "allow mode:bypass");
  });
});

describe("checks and leases", () => {
  test("a lease approves when every check it requires said YES, and each check ran once", async () => {
    const checks = [checkOf("history", YES), checkOf("budget", YES)];
    assert.equal(await outcomeUnderLease(checks, ["history", "budget"]), APPROVED);
    assert.deepEqual(
      checks.map(({ inputs }) => inputs.length),
      [1, 1],
    );
  });

  test("each decision runs the checks again", async () => {
    const check = checkOf("history", YES);
    const { hook } = checksOf([check]);
    const pipeline = createPermissionPipeline({ ...base, webAccess, hooks: [hook] }, registry);
    const sameInput = input();
    await pipeline.decide(buy(), sameInput);
    await pipeline.decide(buy(), sameInput);
    assert.equal(check.inputs.length, 2);
  });

  test("a check's NO or doubt beats a lease that doesn't require it", async () => {
    assert.equal(await outcomeUnderLease([checkOf("history", NO)], []), "deny check:history");
    assert.equal(await outcomeUnderLease([checkOf("history", UNSURE)], []), "ask check:history");
  });

  test("a lease that requires an unlisted check, or one for another tool, doesn't approve", async () => {
    assert.equal(await outcomeUnderLease([checkOf("history", YES)], ["history", "budget"]), "ask no_match");
    const other = checkOf("history", YES, ["place_order"]);
    assert.equal(await outcomeUnderLease([other], ["history"]), "ask no_match");
  });

  test("a lease gets the verdicts even when the hook isn't in the pipeline", async () => {
    const outcomeWithoutHook = async (result: CheckResult) => {
      const { checkVerdicts } = checksOf([checkOf("history", result)]);
      const leases = leasing([await leaseOf({ scope: { requireCheckPass: ["history"] } })], { checkVerdicts });
      const pipeline = createPermissionPipeline({ ...base, webAccess, ...leases }, registry);
      return outcomeOf(await pipeline.decide(buy(), input()));
    };
    assert.equal(await outcomeWithoutHook(YES), APPROVED);
    for (const result of [NO, UNSURE, BROKEN]) assert.equal(await outcomeWithoutHook(result), "ask no_match");
  });
});

describe("shadow mode", () => {
  const inShadow = async (result: CheckResult) => {
    const { hook } = checksOf([checkOf("sale-price", result)]);
    const pipeline = createPermissionPipeline({ ...base, mode: "shadow", webAccess, hooks: [hook] }, registry);
    const session = recorder();
    pipeline.shadowWrapper(session);
    await pipeline.decide(buy(), input(session));
    return session.entries.map((entry) => entry.type === "permission_decision" && `${entry.decision} ${entry.rule}`);
  };

  test("a check that can't decide asks nobody, and a NO is logged as a deny", async () => {
    assert.deepEqual(await inShadow(UNSURE), ["allow mode:shadow"]);
    assert.deepEqual(await inShadow(NO), ["deny check:sale-price"]);
  });
});

describe("a list that could never work is an error at startup", () => {
  test.for([
    ["one id twice", [checkOf("sale-price", YES), checkOf("sale-price", NO)], /sale-price/],
    ["a tool that isn't registered", [checkOf("sale-price", YES, ["add_to_cart", "add_to_catr"])], /add_to_catr/],
    ["a check with no tools", [checkOf("sale-price", YES, [])], /sale-price/],
    ["a check with a blank id", [checkOf(" ", YES)], /id/],
  ] as const)("%s", ([, checks, message]) => {
    assert.throws(() => checksOf(checks), refusedSetup(message));
  });
});
