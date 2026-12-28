// Random calls and rules at many step limits: a limit never loosens a decision, and no order changes one.
import assert from "node:assert/strict";
import type { SignedCapabilityLease } from "@buildanagent/agent-safety";
import type { PermissionConfig, Rule } from "@buildanagent/harness/permissions";
import { afterEach, beforeAll, test, vi } from "vitest";
import { MOST_STEPS, OutOfSteps, StepBudget } from "../../src/permissions/step-budget.js";
import { call } from "./helpers.js";
import { leaseOf, leasing, outcome, signer, tampered } from "./web-helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
});

// A fixed seed, so a failure repeats.
let seed = 7;
const random = (below: number) => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed % below;
};
const pick = <T>(items: readonly T[]): T => items[random(items.length)] as T;
const some = <T>(most: number, make: () => T): T[] => Array.from({ length: random(most + 1) }, make);
const oneOrMore = <T>(most: number, make: () => T): T[] => [make(), ...some(most - 1, make)];
const shuffled = <T>(items: readonly T[]): T[] =>
  items
    .map((item) => ({ item, place: random(1_000_000) }))
    .sort((one, other) => one.place - other.place)
    .map(({ item }) => item);

const TOOLS = ["browser", "add_to_cart", "place_order"];
const HOSTS = ["a.test", "b.a.test", "c.test"];
const HOST_PATTERNS = [...HOSTS, "*.a.test", "*.c.test"];
const METHODS = ["GET", "POST"];
const PARTITIONS = ["public", "auth"] as const;

const addressOf = () =>
  `${pick(["https", "https", "http"])}://${pick(HOSTS)}${pick(["", "/", "/x", "/x/y", "/X;p/y", "/x%2fy", "/x/../y", "/é./y"])}${pick(["", "?a=1", "?a=1&b=2", "?b=2;a=1", "?a", "?a=%31&a=2&ab=1"])}`;
const urlPatternOf = () =>
  `https://${pick(HOST_PATTERNS)}${pick(["", "/*", "/x", "/x/*", "/*y", "/y"])}${pick(["", "?a=1", "?a=*", "?a=*&a*", "?*1&*b*", "?*&*"])}`;

function ruleOf(): Rule {
  const conditions: Partial<Rule>[] = [
    {},
    { hosts: oneOrMore(3, () => pick(HOST_PATTERNS)) },
    { urlPatterns: oneOrMore(3, urlPatternOf) },
    { urlPatterns: oneOrMore(3, urlPatternOf) },
    { hosts: oneOrMore(2, () => pick(HOST_PATTERNS)), urlPatterns: oneOrMore(2, urlPatternOf) },
    { methods: [pick(METHODS)] },
    { partition: pick(PARTITIONS) },
    { urlPatterns: [urlPatternOf()], methods: [pick(METHODS)], partition: pick(PARTITIONS) },
  ];
  return { tool: pick(["*", ...TOOLS]), ...pick(conditions) };
}

/** What the host's function answers. Some answers hold an address or a value that can't be read. */
function webOf(): unknown {
  if (random(30) === 0) return pick(["not_web", null]);
  const urls: unknown[] = oneOrMore(4, addressOf);
  if (random(20) === 0) urls.push("no address");
  return {
    urls,
    ...(random(4) === 0 ? {} : { method: pick(METHODS) }),
    ...(random(4) === 0 ? {} : { partition: pick(PARTITIONS) }),
  };
}

let leases: readonly SignedCapabilityLease[] = [];
beforeAll(async () => {
  const signed = await Promise.all(
    Array.from({ length: 60 }, (_, n) => {
      const [tool, other] = shuffled(TOOLS) as [string, string];
      return leaseOf({
        id: `lease-${n}`,
        scope: {
          tools: [tool],
          allowedHosts: random(2) === 0 ? ["*.a.test", "a.test", "c.test"] : oneOrMore(3, () => pick(HOST_PATTERNS)),
          allowedMethods: pick([["GET"], ["POST"], "unlimited"] as const),
          maxDailyOps: pick([1, "unlimited"] as const),
          ...(random(3) === 0 ? { denyTools: [other] } : {}),
        },
      });
    }),
  );
  leases = signed.map((lease, n) => (n % 5 === 0 ? tampered(lease) : lease));
});

interface Setting {
  readonly web: unknown;
  readonly tool: string;
  readonly rules: Pick<PermissionConfig, "deny" | "ask" | "allow">;
  readonly signed: readonly SignedCapabilityLease[];
  readonly more: Partial<PermissionConfig>;
}

/** A callback and a rule that allows every call to a tool can't be set together. */
const callbackFor = (allow: readonly Rule[]): Pick<PermissionConfig, "hostCallback"> => {
  if (random(3) > 0 || allow.some((rule) => Object.keys(rule).length === 1)) return {};
  const decision = pick(["deny", "ask", "allow"] as const);
  return { hostCallback: async () => ({ decision, reason: "the host", rule: `host:${decision}` }) };
};

function settingOf(): Setting {
  const allow = some(3, ruleOf);
  return {
    web: webOf(),
    tool: pick(TOOLS),
    rules: { deny: some(1, ruleOf), ask: some(2, ruleOf), allow },
    signed: some(3, () => pick(leases)),
    more: {
      mode: pick(["default", "default", "default", "bypass", "accept_edits", "read_only"] as const),
      interactive: random(4) > 0,
      ...callbackFor(allow),
      ...(random(8) === 0 ? { hooks: [async () => ({ decision: "ask" as const, reason: "a hook asks" })] } : {}),
    },
  };
}

/** The same setting with its rules, leases and addresses in another order. */
function reordered({ web, tool, rules, signed, more }: Setting): Setting {
  const { deny = [], ask = [], allow = [] } = rules;
  const urls = (web as { urls?: unknown[] } | null)?.urls;
  return {
    web: urls === undefined ? web : { ...(web as object), urls: shuffled(urls) },
    tool,
    rules: { deny: shuffled(deny), ask: shuffled(ask), allow: shuffled(allow) },
    signed: shuffled(signed),
    more,
  };
}

/** Decides with at most `limit` steps, and returns the decision's kind, its rule and the steps taken. */
async function decideWithin(limit: number, { web, tool, rules, signed, more }: Setting) {
  let steps = 0;
  const spend = vi.spyOn(StepBudget.prototype, "spend").mockImplementation((count) => {
    steps += count;
    if (steps > limit) throw new OutOfSteps();
  });
  const decided = await outcome({ ...rules, ...leasing(signed, { signer }), ...more }, call(tool, { web }));
  spend.mockRestore();
  return { decided, kind: decided.split(" ")[0] as "deny" | "ask" | "allow", steps };
}

const LOOSENESS = { deny: 0, ask: 1, allow: 2 };
const limitsUpTo = (steps: number) => [
  0,
  1,
  Math.max(0, steps - 1),
  ...Array.from({ length: 4 }, () => random(steps + 1)),
];

test("running out of steps never loosens a decision", async () => {
  const seen = { deny: 0, ask: 0, allow: 0, leased: 0, tightened: 0 };
  for (let round = 0; round < 1500; round += 1) {
    const setting = settingOf();
    const free = await decideWithin(MOST_STEPS, setting);
    seen[free.kind] += 1;
    if (free.decided.includes("allow lease")) seen.leased += 1;
    assert.equal((await decideWithin(free.steps, setting)).decided, free.decided);
    for (const limit of limitsUpTo(free.steps)) {
      const { decided, kind } = await decideWithin(limit, setting);
      if (LOOSENESS[kind] < LOOSENESS[free.kind]) seen.tightened += 1;
      const isNoLooser = LOOSENESS[kind] <= LOOSENESS[free.kind];
      assert.ok(isNoLooser, `${free.decided} became ${decided} at ${limit} steps: ${JSON.stringify(setting)}`);
    }
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 50, `${what}: ${count}`);
}, 60_000);

test("no order of the rules, the leases or the addresses changes the steps or, at any limit, the decision", async () => {
  let overLimit = 0;
  for (let round = 0; round < 1500; round += 1) {
    const setting = settingOf();
    const other = reordered(setting);
    const free = await decideWithin(MOST_STEPS, setting);
    const { kind, steps } = await decideWithin(MOST_STEPS, other);
    assert.deepEqual({ kind, steps }, { kind: free.kind, steps: free.steps }, JSON.stringify({ setting, other }));
    for (const limit of limitsUpTo(free.steps)) {
      const [one, two] = [await decideWithin(limit, setting), await decideWithin(limit, other)];
      if (one.steps > limit) overLimit += 1;
      assert.equal(two.kind, one.kind, `at ${limit} steps: ${JSON.stringify({ setting, other })}`);
    }
  }
  assert.ok(overLimit > 1000, `${overLimit}`);
}, 60_000);
