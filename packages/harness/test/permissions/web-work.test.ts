// The limit on the work of one decision: what counts, what a call over it gets, and that no order changes either.
import assert from "node:assert/strict";
import { createPermissionPipeline, type PermissionConfig, type Rule } from "@buildanagent/harness/permissions";
import { afterEach, test, vi } from "vitest";
import { CallHosts } from "../../src/permissions/call-hosts.js";
import { hasPairing } from "../../src/permissions/pairing.js";
import { MOST_STEPS, StepBudget } from "../../src/permissions/step-budget.js";
import { base, call, input, recorder } from "./helpers.js";
import {
  ALLOWED,
  ASKED,
  buy,
  DENIED,
  leaseOf,
  leasing,
  outcome,
  REFUSED,
  registry,
  tampered,
  visit,
  webAccess,
} from "./web-helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Decides a call, and returns the outcome and the steps it took. */
async function counted(config: Partial<PermissionConfig>, toDecide: ReturnType<typeof call>) {
  const spend = vi.spyOn(StepBudget.prototype, "spend");
  const decided = await outcome(config, toDecide);
  const steps = spend.mock.calls.reduce((sum, [count]) => sum + count, 0);
  spend.mockRestore();
  return { decided, steps };
}

const times = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, n) => make(n));
const visitAll = (urls: string[], more: object = {}) => call("browser", { web: { urls, ...more } });
const SHOP = "https://shop.test";

/** A long address, and a rule with so many patterns that each search all of it for nothing. */
const LONG = `${SHOP}/${"a".repeat(60_000)}`;
const heavy = (count: number, from = 0): Rule => ({
  tool: "browser",
  urlPatterns: times(count, (n) => `${SHOP}/*z${from + n}*`),
});
/** As many patterns as go over the limit in a deny or ask rule, half of them, and as many as an allow rule needs. */
const [OVER, HALF, OVER_IN_ALLOW] = [1000, 500, 2000];
const heavyAllow = heavy(OVER_IN_ALLOW);

test("a call that takes too many steps meets each deny and ask rule for its hosts, and no allow rule", async () => {
  const deny = [heavy(OVER)];
  const { decided, steps } = await counted({ deny }, visit(LONG));
  assert.equal(decided, DENIED);
  assert.ok(steps > MOST_STEPS);
  assert.equal(await outcome({ ask: deny }, visit(LONG)), "ask ask[0]");
  const get = visit(LONG, { method: "GET", partition: "public" });
  const ask = [heavy(OVER)];
  const never = [{ tool: "browser", urlPatterns: [`${SHOP}/never`] }];
  assert.equal(await outcome({ deny: never, ask }, get), DENIED, "a deny rule for the host beats the heavy ask rule");
  assert.equal(await outcome({ deny: [{ tool: "browser", hosts: ["other.test"] }], ask }, get), "ask ask[0]");
  for (const rule of [{ hosts: ["shop.test"] }, { methods: ["GET"] }, { partition: "public" }] as const) {
    const allow = [{ tool: "browser", ...rule }];
    assert.equal(await outcome({ allow }, get), ALLOWED);
    assert.equal(await outcome({ allow: [...allow, heavyAllow] }, get), ASKED, JSON.stringify(rule));
  }
});

test("the hosts of an allow rule are counted against every address", async () => {
  const urls = times(5000, (n) => `https://s.t/${n % 10}`);
  const allowing = (count: number): Rule[] => [
    { tool: "browser", hosts: [...times(count, (n) => `a${n}.test`), "s.t"] },
  ];
  const share = MOST_STEPS / urls.length;
  assert.equal(await outcome({ allow: allowing(share - 100) }, visitAll(urls)), ALLOWED);
  assert.equal(await outcome({ allow: allowing(share) }, visitAll(urls)), ASKED);
});

test("rules for another tool, method or partition cost nothing", async () => {
  const deny: Rule[] = [
    { ...heavy(OVER), tool: "add_to_cart" },
    { ...heavy(OVER), methods: ["POST"] },
    { ...heavy(OVER), partition: "auth" },
  ];
  const { decided, steps } = await counted({ deny }, visit(LONG, { method: "GET", partition: "public" }));
  assert.equal(decided, ASKED);
  assert.equal(steps, 0);
});

test("neither the order of the rules nor that of the addresses changes the steps or the decision", async () => {
  const light: Rule = { tool: "browser", urlPatterns: [`${SHOP}/pay/*`], reason: "light" };
  const urls = [`${SHOP}/a?b=1`, `${SHOP}/c;d/%2e?e`, LONG, "https://other.test/"];
  const rules = [light, heavy(5), heavy(5, 5), { tool: "browser", hosts: ["none.test", "*.none.test"] }];
  const orders = [rules, rules.toReversed(), [...rules.slice(2), ...rules.slice(0, 2)]];
  const under = new Set<string>();
  for (const deny of orders) {
    for (const list of [urls, urls.toReversed()]) under.add(JSON.stringify(await counted({ deny }, visitAll(list))));
  }
  assert.equal(under.size, 1, [...under].join());
  assert.match([...under].join(), /no_match/);
  const isDenied = async (config: Partial<PermissionConfig>) =>
    (await outcome(config, visitAll(urls))).startsWith("deny");
  // Neither half is over the limit, so each order has to add up both, whichever list a rule is in.
  const [one, two] = [heavy(HALF), heavy(HALF, HALF)];
  for (const half of [one, two]) assert.equal(await isDenied({ deny: [light, half] }), false);
  for (const deny of [
    [light, one, two],
    [two, one, light],
    [one, light, two],
  ])
    assert.ok(await isDenied({ deny }));
  for (const lists of [
    { deny: [light, one], ask: [two] },
    { deny: [light], ask: [two, one] },
  ]) {
    assert.ok(await isDenied(lists));
  }
});

test("a deny rule that matches still denies when the steps run out, wherever it stands", async () => {
  const matching: Rule = { tool: "browser", urlPatterns: [`${SHOP}/a*`] };
  for (const deny of [
    [matching, heavy(OVER)],
    [heavy(OVER), matching],
  ]) {
    assert.match(await outcome({ deny, allow: [{ tool: "browser" }], mode: "bypass" }, visit(LONG)), /^deny /);
  }
  assert.equal(await outcome({ deny: [matching], ask: [heavy(OVER)] }, visit(LONG)), DENIED);
});

test("over the limit, an ask rule for the host never replaces a refusal that would come after it", async () => {
  // The rule doesn't match either address, so without a limit the call is refused in each of these ways.
  const ask: Rule[] = [{ tool: "browser", urlPatterns: [`${SHOP}/never`] }];
  const tooLong = `${SHOP}/${"a".repeat(70_000)}`;
  const callback = (decision: "deny" | "ask" | "allow") => ({
    hostCallback: async () => ({ decision, reason: "host" }),
  });
  const heavyAsk = { ask: [...ask, heavy(OVER)] };
  for (const [config, url] of [
    [{ ask }, tooLong],
    [heavyAsk, LONG],
  ] as const) {
    assert.equal(await outcome({ ...config, interactive: false }, visit(url)), "deny no_match");
    assert.equal(await outcome({ ...config, ...callback("deny") }, visit(url)), "deny undefined");
    for (const more of [{}, callback("ask"), callback("allow"), { mode: "bypass" }] as const) {
      assert.equal(await outcome({ ...config, ...more }, visit(url)), "ask ask[0]");
    }
  }
  const matching = { ask: [{ tool: "browser", urlPatterns: [`${SHOP}/x`] }], interactive: false };
  assert.equal(await outcome(matching, visit(`${SHOP}/x`)), "ask ask[0]", "under the limit, the ask rule comes first");
});

test("over the limit, a rule with hosts and URL patterns needs one address on both", async () => {
  const over = { ask: [heavy(OVER)] };
  const urls = [LONG, "https://a.other.test/", "ftp://files.test/"];
  const rows: [string[], string, boolean][] = [
    [["shop.test"], `${SHOP}/no`, true],
    [["*.other.test"], "https://a.other.test/no", true],
    [["a.other.test"], "http://*.other.test/no", true],
    [["*.test"], "https://*.other.test/no", true],
    [["other.test"], "https://*.other.test/no", false],
    [["shop.test"], "https://a.other.test/no", false],
    [["files.test"], "https://files.test/no", false],
    [["files.test"], "ftp://files.test/no", true],
    [["*.a.other.test"], "https://*.other.test/no", true],
    [["*.b.other.test"], "https://*.other.test/no", false],
  ];
  for (const [hosts, pattern, applies] of rows) {
    const deny = [{ tool: "browser", hosts, urlPatterns: [pattern] }];
    assert.equal(
      await outcome({ ...over, deny }, visitAll(urls)),
      applies ? DENIED : "ask ask[0]",
      `${hosts} ${pattern}`,
    );
  }
});

test("over the limit, no lease approves, and a changed lease and denyTools still refuse", async () => {
  const lease = await leaseOf({ scope: { allowedHosts: ["shop.test"], denyTools: ["place_order"] } });
  const heavyFor = (tool: string) => ({ allow: [{ ...heavyAllow, tool }] });
  const urls = [LONG];
  assert.equal(await outcome(leasing([lease]), buy({ urls })), "allow lease:lease-1");
  assert.equal(await outcome({ ...leasing([lease]), ...heavyFor("add_to_cart") }, buy({ urls })), ASKED);
  assert.equal(await outcome({ ...leasing([tampered(lease)]), ...heavyFor("add_to_cart") }, buy({ urls })), REFUSED);
  assert.equal(
    await outcome({ ...leasing([lease]), ...heavyFor("place_order") }, buy({ urls }, "place_order")),
    REFUSED,
  );
});

test("the hosts of the leases count too, and can bring a deny rule for the host into force", async () => {
  const urls = times(5000, (n) => `https://s.t/${n % 10}`);
  const hosts = (name: string, count: number) => times(count, (n) => `${name}${n}.test`);
  const lease = (id: string, count: number) => leaseOf({ id, scope: { allowedHosts: [...hosts(id, count), "s.t"] } });
  const deny = [{ tool: "add_to_cart", urlPatterns: ["https://s.t/never"] }];
  const share = Math.floor(MOST_STEPS / urls.length / 2);
  const [one, two] = [await lease("one", share), await lease("two", share)];
  for (const signed of [[one], [two]])
    assert.match(await outcome({ deny, ...leasing(signed) }, buy({ urls })), /^allow/);
  for (const signed of [
    [one, two],
    [two, one],
  ]) {
    assert.equal(await outcome({ deny, ...leasing(signed) }, buy({ urls })), DENIED);
    assert.equal(await outcome(leasing(signed), buy({ urls })), ASKED);
  }
  const pipeline = createPermissionPipeline(
    { ...base, webAccess, deny, ...leasing([one, two]), mode: "shadow" },
    registry,
  );
  pipeline.shadowWrapper(recorder());
  assert.equal((await pipeline.decide(buy({ urls }), input())).rule, "deny[0]");
});

test("ordinary sets of rules stay more than ten times below the limit", async () => {
  const pattern = (n: number, parts: number) =>
    `${SHOP}/api/v${n % 7}/*?${times(parts, (part) => `p${(n * 3 + part) % 11}=*x${n}*`).join("&")}`;
  const rules = (count: number, parts: number): Rule[] =>
    times(count, (n) => ({ tool: "browser", urlPatterns: [pattern(n, parts)] }));
  const url = (n: number) => `${SHOP}/api/v${n % 7}/items/${n}?p1=x${n}&p${n % 9}=value`;
  for (const [deny, urls] of [
    [rules(20, 2), 1],
    [rules(200, 5), 1],
    [rules(20, 2), 800],
    [rules(200, 5), 800],
  ] as const) {
    const { decided, steps } = await counted({ deny: [...deny] }, visitAll(times(urls, url)));
    assert.equal(decided, ASKED);
    assert.ok(steps > 0 && steps * 10 < MOST_STEPS, `${deny.length} rules and ${urls} addresses take ${steps} steps`);
  }
});

test("a pattern that many rules name is compared once", async () => {
  const urlPatterns = [`${SHOP}/*?a=*`];
  const once = await counted({ deny: [{ tool: "browser", urlPatterns }] }, visit(`${SHOP}/x?b=1`));
  const often = await counted({ deny: times(50, () => ({ tool: "browser", urlPatterns })) }, visit(`${SHOP}/x?b=1`));
  assert.ok(once.steps > 0);
  assert.equal(often.steps, once.steps);
});

// A fixed seed, so a failure repeats.
let seed = 11;
const random = (below: number) => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed % below;
};

test("a pairing is found exactly when trying every way finds one", () => {
  const byTrying = ([first, ...rest]: readonly (readonly number[])[], room: readonly number[]): boolean =>
    first === undefined ||
    first.some((choice) => (room[choice] ?? 0) > 0 && byTrying(rest, room.with(choice, (room[choice] as number) - 1)));
  const found = { yes: 0, no: 0 };
  for (let round = 0; round < 5000; round += 1) {
    const room = times(1 + random(5), () => random(3));
    const choosers = times(1 + random(6), () => room.map((_, choice) => choice).filter(() => random(2) === 0));
    const expected = byTrying(choosers, room);
    found[expected ? "yes" : "no"] += 1;
    const isPaired = hasPairing(choosers, (choice) => room[choice] as number, new StepBudget());
    assert.equal(isPaired, expected, JSON.stringify({ choosers, room }));
  }
  assert.ok(found.yes > 500 && found.no > 500);
});

/** The steps of looking for a pairing that doesn't exist, where every choice has room for one. */
function stepsWithoutPairing(choosers: readonly (readonly number[])[]): number {
  const spend = vi.spyOn(StepBudget.prototype, "spend");
  const isPaired = hasPairing(choosers, () => 1, new StepBudget());
  const steps = spend.mock.calls.reduce((sum, [count]) => sum + count, 0);
  spend.mockRestore();
  assert.equal(isPaired, false);
  return steps;
}

test("too few choices in all are noticed before any pairing, and too few for some without trying each way", () => {
  const few = times(199, (choice) => choice);
  assert.equal(stepsWithoutPairing(times(200, () => few)), 0);
  // The spare choices hide that 200 choosers share 100 choices.
  const crowded = [...times(200, () => few.slice(0, 100)), times(150, (n) => 1000 + n)];
  const steps = stepsWithoutPairing(crowded);
  assert.ok(steps < 5 * 200 * 100, `${steps} steps`);
});

test("a pairing of a long chain that can't be completed takes far fewer steps than n * n * n", () => {
  const length = 1000;
  // Chooser n wants n or n + 1, and one more at the end leaves the chain one short, which spare choices hide.
  const chain = times(length, (n) => [n, n + 1]).toReversed();
  const choosers = [...chain, [length], [length], times(9, (n) => length + 1 + n)];
  const steps = stepsWithoutPairing(choosers);
  assert.ok(steps < length * length, `${steps} steps`);
});

test("the hosts of a call are covered as comparing each one would say", () => {
  const names = ["test", "a.test", "b.a.test", "xa.test", "c.b.a.test", "[::1]", "127.0.0.1"];
  for (let round = 0; round < 2000; round += 1) {
    const urls = times(random(4), () => ({
      host: names[random(7)] as string,
      scheme: random(2) === 0 ? "web" : "ftp",
    }));
    const hosts = new CallHosts();
    for (const { host, scheme } of urls) hosts.add(host, scheme);
    const pattern = { host: names[random(7)] as string, withSubdomains: random(2) === 0 };
    const scheme = random(2) === 0 ? "ftp" : undefined;
    const expected = urls.some(
      (url) =>
        (scheme === undefined || url.scheme === scheme) &&
        (url.host === pattern.host || (pattern.withSubdomains && url.host.endsWith(`.${pattern.host}`))),
    );
    assert.equal(hosts.hasAny(pattern, scheme), expected, JSON.stringify({ urls, pattern, scheme }));
  }
});
