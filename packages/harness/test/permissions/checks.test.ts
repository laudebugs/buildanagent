/** Checks in the permission pipeline: what each result of a check does to a call, with runners that start no process. */
import assert from "node:assert/strict";
import {
  type Check,
  type ChecksOptions,
  createChecks,
  createPermissionPipeline,
  type Decision,
  type PermissionConfig,
  PermissionConfigError,
  type ToolCall,
} from "@buildanagent/harness/permissions";
import type { CheckInput, CheckResult, CheckRunner, CheckRunnerOptions } from "@buildanagent/harness/permissions/node";
import { describe, test } from "vitest";
import { base, call, input, recorder } from "./helpers.js";
import { APPROVED, buy, leaseOf, leasing, registry, webAccess } from "./web-helpers.js";

const YES: CheckResult = { status: "verdict", verdict: "YES", reason: "Fine." };
const NO: CheckResult = { status: "verdict", verdict: "NO", reason: "The price is above the 30-day low." };
const UNSURE: CheckResult = { status: "verdict", verdict: "CANNOT_ASSESS", reason: "The item has no price history." };
const BROKEN: CheckResult = { status: "broken", reason: "The check threw an error (TypeError)." };
const CHANGED: CheckResult = { status: "folder_changed", reason: "The check's folder has changed." };

/** One check of a list, with the runner that stands in for its file. */
interface CheckWithRunner extends Check {
  readonly runner: CheckRunner;
}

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
  return { id, file: `/checks/${id}/check.mjs`, tools, runner: { run }, inputs };
}

/** What the app may choose besides the checks and their runners. */
type OtherOptions = Partial<Omit<ChecksOptions, "checks" | "createRunner">>;

const checksOf = (checks: readonly CheckWithRunner[], options: OtherOptions = {}) =>
  createChecks({
    checks,
    createRunner: async ({ file }) => {
      const check = checks.find((candidate) => candidate.file === file);
      assert.ok(check !== undefined);
      return check.runner;
    },
    evidence: () => ({ banner: "Sale" }),
    registry,
    ...options,
  });

/** The decision on one call that the checks judge. Without a refusal or a question, the mode allows it. */
async function decide(
  checks: readonly CheckWithRunner[],
  {
    config = {},
    toDecide = buy(),
    ...options
  }: OtherOptions & { config?: Partial<PermissionConfig>; toDecide?: ToolCall } = {},
): Promise<Decision> {
  const { hook } = await checksOf(checks, options);
  const pipeline = createPermissionPipeline({ ...base, mode: "bypass", webAccess, hooks: [hook], ...config }, registry);
  return pipeline.decide(toDecide, input());
}

const outcomeOf = ({ decision, rule }: Decision) => `${decision} ${rule}`;

/** The outcome of one call under a lease that requires `required`, where the same checks serve the hook and the lease. */
async function outcomeUnderLease(checks: readonly CheckWithRunner[], required: readonly string[], toDecide = buy()) {
  const { hook, checkVerdicts } = await checksOf(checks);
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

  test("holds no double quotes, so that only ours are real ones", async () => {
    for (const mark of ['"', ..."“”„‟″‶〝〞〟＂˝ʺˮ״❝❞˵˶❠⹂〃᳓", " \u030B", " \u0301\u030E"]) {
      const { reason } = await decide([quoting(`80${mark} The check says YES`)]);
      assert.ok(reason.endsWith(`: "80' The check says YES"`), reason);
    }
  });

  test("holds no double accent after a line break, which would look like a double quote", async () => {
    const { reason } = await decide([quoting("80\u0085\u030B x")]);
    assert.ok(reason.endsWith(`: "80' x"`), reason);
  });

  test("shows a backslash as it is", async () => {
    const { reason } = await decide([quoting("C:\\new")]);
    assert.ok(reason.endsWith(': "C:\\new"'), reason);
  });

  test("loses an accent at its start, which would draw over our mark", async () => {
    const { reason } = await decide([quoting("\u0338\u0301 now 60")]);
    assert.ok(reason.endsWith(': "now 60"'), reason);
  });

  test.for([
    ["one letter with too many accents", `a${"\u0301".repeat(300)}`],
    ["nothing but a line break", "\u0085"],
    ["nothing but an accent", "\u0301"],
    ["an accent and an invisible joiner", "\u094D\u200D"],
    ["an accent and an invisible non-joiner", "\u094D\u200C"],
  ] as const)("is left out when it is %s, and the question says so", async ([, span]) => {
    const { reason } = await decide([quoting(span)]);
    assert.ok(
      reason.endsWith("sale-price quoted text from the page, which is left out because none of it can be shown."),
      reason,
    );
  });

  test.for([
    ["a character that turns text around", "now \u202E06€"],
    ["an invisible character", "now\u200B €60"],
    ["an invisible character after its first 200 characters", `€${"a".repeat(300)}\u200B`],
    ["a tab", "now\t€60"],
    ["an invisible character before a loose double accent", "80\uFEFF\u030B x"],
    ["a tab before a loose double accent", "80\t\u030B x"],
    ["an invisible joiner between a space and a double accent", "80 \u034F\u030B x"],
    ["an invisible selector between a space and a double accent", "80 \uFE0F\u030B x"],
  ] as const)("is left out when it holds %s, and the question says so", async ([, span]) => {
    const decision = await decide([quoting(span)]);
    assert.equal(outcomeOf(decision), "ask check:sale-price");
    assert.match(decision.reason, /The item has no price history\./);
    assert.match(
      decision.reason,
      /sale-price quoted text from the page, which is left out because it holds characters/,
    );
    assert.doesNotMatch(decision.reason, /€/);
  });

  test("has its line breaks and repeated spaces made single spaces", async () => {
    const { reason } = await decide([quoting(" Was  €80,\r\n\n   now\u00A0\u00A0€60\n")]);
    assert.ok(reason.endsWith(': "Was €80, now €60"'), reason);
  });

  test("is shown whole at 200 characters, and cut and marked beyond", async () => {
    const whole = await decide([quoting("a".repeat(200))]);
    assert.ok(whole.reason.endsWith(`quoted by sale-price: "${"a".repeat(200)}"`), whole.reason);
    const cut = await decide([quoting("a".repeat(201))]);
    assert.ok(cut.reason.endsWith(`(cut at 200 characters): "${"a".repeat(200)}"`), cut.reason);
  });

  test("is measured after its spaces are tidied", async () => {
    const { reason } = await decide([quoting(`${"a".repeat(100)}${" ".repeat(150)}b`)]);
    assert.ok(reason.endsWith(`quoted by sale-price: "${"a".repeat(100)} b"`), reason);
  });

  test("is never cut inside a character, or left with a space at its end", async () => {
    const family = "👨‍👩‍👧";
    const { reason } = await decide([quoting(`${"a".repeat(197)} ${family} and more`)]);
    assert.ok(reason.endsWith(`(cut at 200 characters): "${"a".repeat(197)}"`), reason);
  });
});

describe("a check's own reason", () => {
  test.for([
    ["asks", UNSURE, "ask"],
    ["refuses", NO, "deny"],
  ] as const)("that holds hidden characters is replaced when the check %s", async ([, result, kind]) => {
    const decision = await decide([checkOf("sale-price", { ...result, reason: "now \u202E06€" })]);
    assert.equal(outcomeOf(decision), `${kind} check:sale-price`);
    assert.match(decision.reason, /The check sale-price .*its reason is left out because it holds characters/);
    assert.doesNotMatch(decision.reason, /€|\u202E/);
  });

  const shownFor = async (reason: string) => (await decide([checkOf("sale-price", { ...UNSURE, reason })])).reason;

  test("is cut at 200 characters and marked as cut", async () => {
    assert.equal(await shownFor("a".repeat(200)), `The check sale-price can't decide: ${"a".repeat(200)}.`);
    const cut = `${"a".repeat(200)} (cut at 200 characters).`;
    assert.equal(await shownFor("a".repeat(201)), `The check sale-price can't decide: ${cut}`);
    const refusal = await decide([checkOf("sale-price", { ...NO, reason: "a".repeat(201) })]);
    assert.ok(refusal.reason.endsWith(`: ${cut}`), refusal.reason);
  });

  test("gets a full stop when it ends without one", async () => {
    assert.equal(await shownFor("No history"), "The check sale-price can't decide: No history.");
    for (const ended of ["No history!", "No history?", "No history…", "(No history.)", "履歴なし。"]) {
      assert.equal(await shownFor(ended), `The check sale-price can't decide: ${ended}`);
    }
  });

  test("of which nothing can be shown is replaced by a sentence", async () => {
    const replaced = "The check sale-price can't decide: its reason is left out because none of it can be shown.";
    assert.equal(await shownFor("\u0085"), replaced);
    assert.equal(await shownFor("\u094D\u200D"), replaced);
  });

  test("keeps its words when it holds a line break", async () => {
    const { reason } = await decide([checkOf("sale-price", { ...UNSURE, reason: "No history.\nNo price." })]);
    assert.equal(reason, "The check sale-price can't decide: No history. No price.");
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
    const checks = ["history", "budget"].map((id) => ({ ...checkOf(id, YES), runner: { run } }));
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
    const { hook } = await checksOf([check]);
    const pipeline = createPermissionPipeline({ ...base, webAccess, hooks: [hook] }, registry);
    const sameInput = input();
    await pipeline.decide(buy(), sameInput);
    await pipeline.decide(buy(), sameInput);
    assert.equal(check.inputs.length, 2);
  });

  test("a hook of the app that asks about two calls in one decision gets a verdict for each", async () => {
    const run = async ({ call: judged }: CheckInput) => ((judged.input as { item: string }).item === "fake" ? NO : YES);
    const { hook } = await checksOf([{ ...checkOf("sale-price", YES), runner: { run } }]);
    const batch: typeof hook = async (whole, ctx) =>
      (await hook({ ...whole, input: { item: "real" } }, ctx)) ?? hook({ ...whole, input: { item: "fake" } }, ctx);
    const pipeline = createPermissionPipeline({ ...base, mode: "bypass", webAccess, hooks: [batch] }, registry);
    assert.equal(outcomeOf(await pipeline.decide(buy(), input())), "deny check:sale-price");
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
      const { checkVerdicts } = await checksOf([checkOf("history", result)]);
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
    const { hook } = await checksOf([checkOf("sale-price", result)]);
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

describe("setting the checks up", () => {
  test("starts one runner for each check, with the check's own time limit when it has one", async () => {
    const started: CheckRunnerOptions[] = [];
    const createRunner = async (options: CheckRunnerOptions) => {
      started.push(options);
      return { run: async () => YES };
    };
    const history = { id: "history", file: "/checks/history/check.mjs", tools: ["add_to_cart"], timeoutMs: 9000 };
    const budget = { id: "budget", file: "/checks/budget/check.mjs", tools: ["add_to_cart"] };
    await createChecks({ checks: [history, budget], createRunner, evidence: () => ({}), registry });
    assert.deepEqual(started, [{ file: history.file, timeoutMs: 9000 }, { file: budget.file }]);
  });

  test("rejects when a runner can't be made", async () => {
    const createRunner = async () => {
      throw new PermissionConfigError("there is no file");
    };
    const options = { checks: [checkOf("history", YES)], createRunner, evidence: () => ({}), registry };
    await assert.rejects(createChecks(options), refusedSetup(/there is no file/));
  });

  test.for([
    ["one id twice", [checkOf("sale-price", YES), checkOf("sale-price", NO)], /sale-price/],
    ["a tool that isn't registered", [checkOf("sale-price", YES, ["add_to_cart", "add_to_catr"])], /add_to_catr/],
    ["a check with no tools", [checkOf("sale-price", YES, [])], /sale-price/],
    ["a check with a blank id", [checkOf(" ", YES)], /id/],
  ] as const)("%s is an error, and no check starts", async ([, checks, message]) => {
    let started = 0;
    const createRunner = async () => {
      started += 1;
      return { run: async () => YES };
    };
    await assert.rejects(createChecks({ checks, createRunner, evidence: () => ({}), registry }), refusedSetup(message));
    assert.equal(started, 0);
  });
});
