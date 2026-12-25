// Web conditions in rules, and leases in the pipeline: what matches, what a lease approves, and what beats it.
import assert from "node:assert/strict";
import {
  type ApprovalSigner,
  hmacSigner,
  type LeaseScope,
  type SignedCapabilityLease,
  signLease,
} from "@buildanagent/agent-safety";
import {
  createPermissionPipeline,
  type Decision,
  type LeaseConfig,
  type LeaseStore,
  memoryLeaseStore,
  type PermissionConfig,
  PermissionConfigError,
  type PermissionHook,
  type Rule,
  type SessionScope,
  type WebAccess,
} from "@buildanagent/harness/permissions";
import { runLeaseStoreConformance } from "@buildanagent/harness/testing";
import type { SessionEntry } from "@buildanagent/protocol";
import { testSigner } from "@buildanagent/sdk/testing";
import { test } from "vitest";
import { base, call, input, recorder, registryOf } from "./helpers.js";

const registry = registryOf(["read", "browser", "add_to_cart", "place_order"]);
const START = "2026-12-24T10:00:00.000Z";
const END = "2026-12-31T00:00:00.000Z";
const ZARA = "https://www.zara.com/cart";
const signer = testSigner();

/** The test's stand-in for the host's function: each call's input holds the web access that the test wants. */
const webOf = ({ input }: { input: unknown }) => (input as { web: WebAccess | "not_web" }).web;
const webAccess = { browser: webOf, add_to_cart: webOf, place_order: webOf };

const visit = (url: string, more: Partial<WebAccess> = {}, tool = "browser") =>
  call(tool, { web: { urls: [url], ...more } });

/** The decision's kind and rule for one call under the given config. */
async function outcome(config: Partial<PermissionConfig>, toDecide = visit(ZARA)): Promise<string> {
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...config }, registry);
  const { decision, rule } = await pipeline.decide(toDecide, input());
  return `${decision} ${rule}`;
}

const allowRule = (rule: Omit<Rule, "tool">, toDecide: ReturnType<typeof visit>) =>
  outcome({ allow: [{ tool: "browser", ...rule }] }, toDecide);
const denyRule = (rule: Omit<Rule, "tool">, toDecide: ReturnType<typeof visit>) =>
  outcome({ deny: [{ tool: "browser", ...rule }] }, toDecide);

const ALLOWED = "allow allow[0]";
const DENIED = "deny deny[0]";
const ASKED = "ask no_match";

// --- Rules: hosts ---

test("an exact host matches itself in any letter case, with a trailing dot and with user info before it", async () => {
  for (const url of [ZARA, "https://WWW.Zara.COM/", "https://www.zara.com./", "https://user@www.zara.com/"]) {
    assert.equal(await allowRule({ hosts: ["www.zara.com"] }, visit(url)), ALLOWED, url);
  }
});

test("a host that only looks like the allowed one does not match", async () => {
  const lookalikes = [
    "https://www.zara.com.evil.test/",
    "https://www.zara.com@evil.test/",
    "https://evil-zara.com/",
    "https://zara.com/",
    "https://shop.www.zara.com/",
    "https://evil.test/www.zara.com",
    "https://evil.test\\@www.zara.com/",
    // A Cyrillic letter in place of the Latin a.
    "https://www.z\u0430ra.com/",
  ];
  for (const url of lookalikes) assert.equal(await allowRule({ hosts: ["www.zara.com"] }, visit(url)), ASKED, url);
});

test("a *. host matches the domain itself and subdomains at any depth, and no lookalike suffix", async () => {
  const hosts = ["*.zara.com"];
  for (const url of ["https://zara.com/", ZARA, "https://a.b.zara.com/"]) {
    assert.equal(await allowRule({ hosts }, visit(url)), ALLOWED, url);
  }
  for (const url of ["https://evil-zara.com/", "https://zara.com.evil.test/"]) {
    assert.equal(await allowRule({ hosts }, visit(url)), ASKED, url);
  }
});

test("an international host matches its punycode form, whichever way each side is written", async () => {
  assert.equal(await allowRule({ hosts: ["bücher.example"] }, visit("https://xn--bcher-kva.example/")), ALLOWED);
  assert.equal(await allowRule({ hosts: ["xn--bcher-kva.example"] }, visit("https://BÜCHER.example/")), ALLOWED);
});

test("an allow rule covers http and https on their default ports, and another port only when written out", async () => {
  const hosts = ["www.zara.com"];
  for (const url of ["http://www.zara.com/", "https://www.zara.com:443/", "http://www.zara.com:80/"]) {
    assert.equal(await allowRule({ hosts }, visit(url)), ALLOWED, url);
  }
  for (const url of ["https://www.zara.com:8443/", "http://www.zara.com:443/", "https://www.zara.com:80/"]) {
    assert.equal(await allowRule({ hosts }, visit(url)), ASKED, url);
  }
  assert.equal(await allowRule({ hosts: ["www.zara.com:8443"] }, visit("https://www.zara.com:8443/")), ALLOWED);
  assert.equal(await allowRule({ hosts: ["www.zara.com:8443"] }, visit(ZARA)), ASKED);
});

test("a deny rule covers every port and every scheme of its host", async () => {
  const hosts = ["evil.test"];
  for (const url of [
    "https://evil.test:8443/",
    "http://evil.test/",
    "ftp://evil.test/",
    "wss://evil.test/",
    "x://EVIL.test/",
  ]) {
    assert.equal(await denyRule({ hosts }, visit(url)), DENIED, url);
  }
  assert.equal(await denyRule({ hosts: ["evil.test:8443"] }, visit("https://evil.test/")), DENIED);
});

test("an allow rule never covers a scheme other than http and https", async () => {
  for (const url of ["ftp://www.zara.com/", "wss://www.zara.com/", "file://www.zara.com/x", "x://www.zara.com/"]) {
    assert.equal(await allowRule({ hosts: ["www.zara.com"] }, visit(url)), ASKED, url);
  }
  assert.equal(await allowRule({ urlPatterns: ["ftp://www.zara.com/*"] }, visit("ftp://www.zara.com/a")), ASKED);
});

test("an allow rule needs every URL of the call, and a deny rule needs one", async () => {
  const both = call("browser", { web: { urls: [ZARA, "https://evil.test/"] } });
  assert.equal(await allowRule({ hosts: ["www.zara.com"] }, both), ASKED);
  assert.equal(await denyRule({ hosts: ["evil.test"] }, both), DENIED);
});

// --- Rules: URL patterns ---

test("a * in a URL pattern matches any text after the host, slashes included", async () => {
  const urlPatterns = ["https://www.zara.com/*/cart"];
  for (const path of ["us/cart", "us/en/cart", "/cart"]) {
    assert.equal(await allowRule({ urlPatterns }, visit(`https://www.zara.com/${path}`)), ALLOWED, path);
  }
  assert.equal(await allowRule({ urlPatterns }, visit("https://www.zara.com/us/cart/delete")), ASKED);
});

test("a * in a URL pattern never reaches into the scheme or the host", async () => {
  const urlPatterns = ["https://www.zara.com/*"];
  for (const url of [
    "http://www.zara.com/a",
    "https://www.zara.com.evil.test/a",
    "https://evil.test/https://www.zara.com/a",
    "https://www.zara.com:8443/a",
  ]) {
    assert.equal(await allowRule({ urlPatterns }, visit(url)), ASKED, url);
  }
  for (const pattern of ["*://www.zara.com/", "https://*", "https://www.zara.com*", "https://www.*.com/", "/cart/*"]) {
    await assert.rejects(allowRule({ urlPatterns: [pattern] }, visit(ZARA)), PermissionConfigError, pattern);
  }
});

test("dot segments are resolved before an allow pattern is matched, and an encoded slash is never allowed", async () => {
  const urlPatterns = ["https://www.zara.com/products/*"];
  for (const path of ["products/../admin", "products/%2e%2e/admin", "products/..%2fadmin", "products/..%5cadmin"]) {
    assert.equal(await allowRule({ urlPatterns }, visit(`https://www.zara.com/${path}`)), ASKED, path);
  }
});

test("an allow pattern covers a query only when it says so", async () => {
  assert.equal(await allowRule({ urlPatterns: [ZARA] }, visit(`${ZARA}?empty=1`)), ASKED);
  assert.equal(await allowRule({ urlPatterns: [`${ZARA}?*`] }, visit(`${ZARA}?empty=1`)), ALLOWED);
});

test("a query, a fragment or another spelling of the path does not escape a deny pattern", async () => {
  const urlPatterns = ["https://evil.test/a/pay"];
  for (const path of ["a/pay", "a/pay?x=1", "a/pay#x", "a/p%61y", "a%2Fpay", "a//pay", "b/../a/pay", "a/pay/"]) {
    assert.equal(await denyRule({ urlPatterns }, visit(`https://evil.test/${path}`)), DENIED, path);
  }
  assert.equal(await denyRule({ urlPatterns }, visit("https://evil.test:8443/a/pay")), DENIED);
});

test("no respelling of an address escapes a deny or ask pattern", async () => {
  const rows = [
    ["/admin/*", "//admin/"],
    ["/admin/*", "/x/%2e%2e//admin/"],
    ["/api?action=pay*", "//api?action=pay"],
    ["/api?action=pay*", "/api/?action=pay"],
    ["/api?action=pay*", "/api?action=p%61y"],
    ["/api?note=a b*", "/api?note=a+b"],
    ["/café*", "//café"],
    ["/café*", "/x%2f..%2fcafé"],
    ["/my cart*", "//my cart"],
    ["/cart%3Apay", "/cart:pay"],
    ["/café:pay", "/café%3Apay"],
    ["/pay*", "/a%2f..%2fpay"],
    ["/pay*", "/a%2f..%2fpay%ff"],
    ["/pay%ff*", "//pay%FF"],
    ["/a%0a", "//a%0a/"],
    // A server that ignores what follows a `;` in a segment, and one that decodes twice or more.
    ["/pay*", "/x/..;/pay"],
    ["/pay*", "/x/..;v=1/pay"],
    ["/pay*", "/x/..%3b/pay"],
    ["/pay*", "/x/%252e%252e/pay"],
    ["/pay*", "/x%252f..%252fpay"],
    ["/pay*", "/x/%25252e%25252e/pay"],
    ["/pay*", "/x/%25%32%65./pay"],
    // A server that does none of that, and takes the address as written but for its double slash.
    ["/a/*", "//a/..;/pay"],
    ["/a/*", "//a/..%2fpay"],
    ["/a/*", "//a/%252e%252e/pay"],
    ["/a/*", "//a%2f%252e%252e/pay"],
    // The star stands for nothing here, and no slash is left once a server joins the two.
    ["/a/*/c", "/a//c"],
  ] as const;
  for (const [pattern, path] of rows) {
    const urlPatterns = [`https://s.test${pattern}`];
    const toDecide = visit(`https://s.test${path}`);
    assert.equal(await denyRule({ urlPatterns }, toDecide), DENIED, `${pattern} and ${path}`);
    assert.equal(await outcome({ ask: [{ tool: "browser", urlPatterns }] }, toDecide), "ask ask[0]", path);
  }
});

test("a deny pattern leaves other addresses alone", async () => {
  const rows = [
    ["/admin/*", "/administrator"],
    ["/pay", "/payments"],
    ["/pay*", "/shop/pay"],
    ["/api?action=pay*", "/api?action=view"],
    ["/api?action=pay*", "/api"],
    ["/a/b", "/a%2fc"],
  ] as const;
  for (const [pattern, path] of rows) {
    const urlPatterns = [`https://s.test${pattern}`];
    assert.equal(await denyRule({ urlPatterns }, visit(`https://s.test${path}`)), ASKED, `${pattern} and ${path}`);
  }
});

// A fixed seed, so a failure repeats.
let seed = 7;
const random = (below: number) => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed % below;
};
const pick = <T>(items: readonly T[]) => items[random(items.length)] as T;
const oneToThree = <T>(make: () => T) => Array.from({ length: 1 + random(3) }, make);
const word = () => oneToThree(() => pick([..."abZ7-_~:@ é%;+"])).join("");
const escaped = (char: string) =>
  [...new TextEncoder().encode(char)].map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join("");
/** Text as a URL may carry it. A percent sign is always escaped, and with `twice` some escapes are escaped again. */
const spelled = (text: string, twice = false) =>
  [...text]
    .map((char) => {
      const once = char === "%" ? "%25" : pick([encodeURI(char), escaped(char)]);
      return twice && random(4) === 0 ? once.replaceAll("%", "%25") : once;
    })
    .join("");
const ENCODED_DETOURS = ["", "", "/", "./", "x/..%2f", "x%2f..%2f", "x/..;/", "x/%252e%252e/"];

/** A path of random segments, spelled plainly and then with detours. */
function twoPaths(): [string, string] {
  const segments = oneToThree(word);
  const separator = pick(["/", "//", "%2F"]);
  // After an encoded slash, a plain `../` would take away the segment before it too, so it names another address.
  const detours = separator === "%2F" ? ENCODED_DETOURS : [...ENCODED_DETOURS, "x/../"];
  return [
    `/${segments.map((segment) => spelled(segment)).join("/")}`,
    `/${segments.map((segment) => pick(detours) + spelled(segment, true)).join(separator)}`,
  ];
}

/** A pattern, and a URL that the pattern covers however it is respelled. */
function patternAndUrl(): [string, string] {
  const [path, respelled] = twoPaths();
  const star = pick(["", "*"]);
  const origin = `${pick(["http", "https"])}://S.test${respelled}`;
  if (random(2) === 0) {
    const [name, value] = [word(), word()];
    const query = `?${spelled(name, true)}=${spelled(value, true)}`;
    return [`https://s.test${path}?${spelled(name)}=${spelled(value)}${star}`, origin + pick(["", "/"]) + query];
  }
  const end = pick(star === "" ? ["", "/"] : ["", "/", "x", "%ff", "/y/z"]);
  return [`https://s.test${path}${star}`, origin + end + pick(["", "?q=1"])];
}

test("random respellings of random addresses never escape a deny pattern", async () => {
  for (let round = 0; round < 3000; round += 1) {
    const [pattern, url] = patternAndUrl();
    assert.equal(await denyRule({ urlPatterns: [pattern] }, visit(url)), DENIED, `round ${round}: ${pattern} ${url}`);
  }
});

test("an allow pattern never matches an address that some servers read as another one", async () => {
  const urlPatterns = ["https://www.zara.com/products/*"];
  const odd = [
    "..;/cart",
    "..;v=1/cart",
    "%2e%2e;/cart",
    "..%3b/cart",
    "%252e%252e/cart",
    "a%252fb",
    "a%255cb",
    "a%2525",
  ];
  for (const path of odd) {
    assert.equal(await allowRule({ urlPatterns }, visit(`https://www.zara.com/products/${path}`)), ASKED, path);
  }
  for (const path of ["a;v=1", "a..;b", "100%25", "caf%C3%A9", "a%20b"]) {
    assert.equal(await allowRule({ urlPatterns }, visit(`https://www.zara.com/products/${path}`)), ALLOWED, path);
  }
});

test("a restriction on a very long address is decided at once", async () => {
  const path = `${"%25".repeat(60_000)}2e/${"../".repeat(20_000)}`;
  const urlPatterns = [`https://www.zara.com/${"*a".repeat(40)}b`];
  assert.equal(await denyRule({ urlPatterns }, visit(`https://www.zara.com/${path}`)), ASKED);
});

test("a pattern built to make a backtracking matcher hang is decided at once", async () => {
  // A backtracking matcher would try every way to share the text between 40 stars, so this test would never end.
  const urlPatterns = [`https://www.zara.com/${"*a".repeat(40)}b`];
  assert.equal(await allowRule({ urlPatterns }, visit(`https://www.zara.com/${"a".repeat(200_000)}`)), ASKED);
});

test("a deny or ask pattern covers http and https alike, whichever it names, and an allow pattern only its own", async () => {
  const urls = { http: "http://www.zara.com/pay", https: "https://www.zara.com/pay" };
  for (const named of ["http", "https"] as const) {
    const urlPatterns = [`${named}://www.zara.com/pay*`];
    for (const used of ["http", "https"] as const) {
      const label = `${named} pattern, ${used} call`;
      const ports = used === "http" ? ["", ":80", ":443", ":8080"] : ["", ":443", ":80", ":8443"];
      for (const port of ports) {
        const toDecide = visit(`${used}://www.zara.com${port}/pay`);
        assert.equal(await denyRule({ urlPatterns }, toDecide), DENIED, label + port);
        assert.equal(await outcome({ ask: [{ tool: "browser", urlPatterns }] }, toDecide), "ask ask[0]", label + port);
      }
      assert.equal(await allowRule({ urlPatterns }, visit(urls[used])), named === used ? ALLOWED : ASKED, label);
    }
  }
});

test("a deny pattern with a port written out covers the other scheme's default port too", async () => {
  const urlPatterns = ["https://www.zara.com:443/pay"];
  assert.equal(await denyRule({ urlPatterns }, visit("http://www.zara.com/pay")), DENIED);
  assert.equal(
    await denyRule({ urlPatterns: ["http://www.zara.com:80/pay"] }, visit("https://www.zara.com/pay")),
    DENIED,
  );
});

test("a deny pattern for a scheme other than http and https matches that scheme alone", async () => {
  assert.equal(await denyRule({ urlPatterns: ["ftp://evil.test/*"] }, visit("https://evil.test/a")), ASKED);
  assert.equal(await denyRule({ urlPatterns: ["https://evil.test/*"] }, visit("ftp://evil.test/a")), ASKED);
  assert.equal(await denyRule({ urlPatterns: ["ftp://evil.test/*"] }, visit("ftp://evil.test/a")), DENIED);
});

// --- Rules: methods, partition and unknown values ---

test("a method matches in any letter case, and a partition keeps public reads apart from signed-in ones", async () => {
  assert.equal(await allowRule({ methods: ["get"] }, visit(ZARA, { method: "GET" })), ALLOWED);
  assert.equal(await allowRule({ methods: ["GET"] }, visit(ZARA, { method: "post" })), ASKED);
  assert.equal(await denyRule({ methods: ["POST"] }, visit(ZARA, { method: "post" })), DENIED);
  assert.equal(await allowRule({ partition: "public" }, visit(ZARA, { partition: "public" })), ALLOWED);
  assert.equal(await allowRule({ partition: "public" }, visit(ZARA, { partition: "auth" })), ASKED);
  assert.equal(await denyRule({ partition: "auth" }, visit(ZARA, { partition: "auth" })), DENIED);
  assert.equal(await denyRule({ partition: "auth" }, visit(ZARA, { partition: "public" })), ASKED);
});

test("a value the host's function does not give fails an allow rule and meets a deny or ask rule", async () => {
  const conditions: Omit<Rule, "tool">[] = [
    { hosts: ["www.zara.com"] },
    { urlPatterns: ["https://www.zara.com/*"] },
    { methods: ["GET"] },
    { partition: "public" },
  ];
  const unknown = [
    undefined,
    null,
    {},
    { urls: [] },
    { urls: ["/cart"], method: 7, partition: "both" },
    { urls: [7], method: "", partition: null },
  ];
  for (const rule of conditions) {
    for (const web of unknown) {
      const hidden = call("browser", { web });
      const label = `${JSON.stringify(rule)} ${JSON.stringify(web)}`;
      assert.equal(await allowRule(rule, hidden), ASKED, label);
      assert.equal(await denyRule(rule, hidden), DENIED, label);
      assert.equal(await outcome({ ask: [{ tool: "browser", ...rule }] }, hidden), "ask ask[0]", label);
    }
  }
});

test("a hole in the list of URLs counts as an unknown URL", async () => {
  const mixed = [ZARA];
  mixed[2] = ZARA;
  for (const urls of [new Array<string>(1), mixed]) {
    // The list comes from the function alone, because an input with a hole is refused before any rule reads it.
    const reader = { browser: () => ({ urls, method: "POST" }), add_to_cart: () => ({ urls, method: "POST" }) };
    const allow = [{ tool: "browser", hosts: ["www.zara.com"] }];
    const deny = [{ tool: "browser", hosts: ["evil.test"] }];
    assert.equal(await outcome({ webAccess: reader, allow }, call("browser")), ASKED);
    assert.equal(await outcome({ webAccess: reader, deny }, call("browser")), DENIED);
    assert.equal(await outcome({ ...leasing([await leaseOf()]), webAccess: reader }, call("add_to_cart")), ASKED);
  }
});

test("a function that throws, and a tool with no function, count as unknown", async () => {
  const broken = {
    webAccess: {
      browser: () => {
        throw new Error("no page is open");
      },
    },
  };
  const rule: Rule = { tool: "*", hosts: ["www.zara.com"] };
  assert.equal(await outcome({ ...broken, allow: [rule] }), ASKED);
  assert.equal(await outcome({ ...broken, deny: [rule] }), DENIED);
  assert.equal(await outcome({ allow: [rule] }, call("read", { url: ZARA })), ASKED);
  assert.equal(await outcome({ deny: [rule] }, call("read", { url: "https://other.test/" })), DENIED);
});

test("a deny rule that names a known host and an unknown method applies only on that host", async () => {
  const rule = { hosts: ["evil.test"], methods: ["POST"] };
  assert.equal(await denyRule(rule, visit("https://evil.test/")), DENIED);
  assert.equal(await denyRule(rule, visit(ZARA)), ASKED);
});

test("a tool declared not_web meets no web condition, and other rules still decide it", async () => {
  const config = { webAccess: { read: () => "not_web" as const } };
  const rule: Rule = { tool: "*", hosts: ["evil.test"] };
  assert.equal(await outcome({ ...config, deny: [rule] }, call("read")), ASKED);
  assert.equal(await outcome({ ...config, allow: [rule] }, call("read")), ASKED);
  assert.equal(await outcome({ ...config, deny: [rule], allow: [{ tool: "read" }] }, call("read")), "allow allow[0]");
});

test("the web access function is found by a tool's alias, and its answer is awaited", async () => {
  const config = {
    webAccess: { fetch: async () => ({ urls: [ZARA] }) },
    allow: [{ tool: "web_fetch", hosts: ["www.zara.com"] }],
  };
  assert.equal(await outcome(config, call("web_fetch")), ALLOWED);
});

test("a web condition narrows an allow rule, so a host callback can stand beside it", async () => {
  for (const rule of [
    { hosts: ["a.test"] },
    { urlPatterns: ["https://a.test/"] },
    { methods: ["GET"] },
    { partition: "auth" },
  ] as const) {
    const hostCallback = async (): Promise<Decision> => ({ decision: "deny", reason: "no", rule: "callback" });
    assert.equal(await outcome({ allow: [{ tool: "browser", ...rule }], hostCallback }), "deny callback");
  }
});

test("a host, method or partition that is not one is a configuration error", () => {
  const bad = [
    { hosts: ["*"] },
    { hosts: ["https://www.zara.com"] },
    { hosts: ["www.zara.com/cart"] },
    { hosts: ["a@b.test"] },
    { hosts: ["*.127.0.0.1"] },
    { hosts: [""] },
    { methods: ["GET POST"] },
    { hosts: ["s.test:99999"] },
    { hosts: [] },
    { urlPatterns: [] },
    { methods: [] },
    { partition: "private" },
  ];
  for (const rule of bad) {
    for (const list of ["deny", "ask", "allow"]) {
      const config = { ...base, [list]: [{ tool: "browser", ...rule }] } as PermissionConfig;
      assert.throws(() => createPermissionPipeline(config, registry), PermissionConfigError, JSON.stringify(rule));
    }
  }
});

// --- Leases ---

const SCOPE: LeaseScope = {
  tools: ["add_to_cart"],
  allowedHosts: ["www.zara.com"],
  allowedMethods: ["POST"],
  maxUnitPriceUsd: "unlimited",
  maxDailyOps: "unlimited",
};
const buy = (web: Partial<WebAccess> = {}, tool = "add_to_cart") =>
  call(tool, { web: { urls: [ZARA], method: "POST", ...web } });

interface LeaseChange {
  readonly scope?: Partial<LeaseScope>;
  readonly id?: string;
  readonly policyVersion?: string;
  readonly by?: ApprovalSigner;
}

const leaseOf = ({ scope, id = "lease-1", policyVersion = "p1", by = signer }: LeaseChange = {}) =>
  signLease({ scope: { ...SCOPE, ...scope }, expiresAt: END, policyVersion }, by, {
    generateId: () => id,
    now: () => new Date(START),
  });

const leasing = (signed: readonly SignedCapabilityLease[], more: Partial<LeaseConfig> = {}) => ({
  leasesEnabled: true,
  leases: { signed, signer, store: memoryLeaseStore(), clock: () => new Date(START), ...more },
});

/** The lease with a higher price cap than the one that was signed. */
const tampered = (lease: SignedCapabilityLease): SignedCapabilityLease => ({
  ...lease,
  scope: { ...lease.scope, maxUnitPriceUsd: 9999 },
});

const APPROVED = "allow lease:lease-1";
const REFUSED = "deny lease:lease-1";

test("a lease approves a call it covers, and the log names the lease", async () => {
  const session = recorder();
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...leasing([await leaseOf()]) }, registry);
  const decision = await pipeline.decide(buy(), input(session));
  assert.deepEqual([decision.decision, decision.rule, decision.by], ["allow", "lease:lease-1", "lease"]);
  const entry = session.entries[0];
  assert.ok(entry?.type === "permission_decision");
  assert.deepEqual([entry.decision, entry.rule, entry.by], ["allow", "lease:lease-1", "lease"]);
});

test("leases do nothing unless leasesEnabled is true and leases are supplied, a changed lease included", async () => {
  const lease = await leaseOf();
  const { leases } = leasing([lease, tampered(lease)]);
  assert.equal(await outcome({ leases }, buy()), ASKED);
  assert.equal(await outcome({ leases, leasesEnabled: false }, buy()), ASKED);
  assert.equal(await outcome({ leasesEnabled: true }, buy()), ASKED);
});

test("a lease answers an explicit ask rule", async () => {
  const ask = [{ tool: "add_to_cart" }];
  assert.equal(await outcome({ ask }, buy()), "ask ask[0]");
  assert.equal(await outcome({ ask, ...leasing([await leaseOf()]) }, buy()), APPROVED);
});

test("a hook's deny, a hook's ask, a deny rule and read_only each beat a lease, and take no operation", async () => {
  const store = memoryLeaseStore();
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 1 } })], { store });
  const hook =
    (decision: "deny" | "ask"): PermissionHook =>
    async () => ({ decision, reason: "look at this" });
  assert.equal(await outcome({ ...config, hooks: [hook("deny")] }, buy()), "deny hook[0]");
  assert.equal(await outcome({ ...config, hooks: [hook("ask")] }, buy()), "ask hook[0]");
  assert.equal(await outcome({ ...config, deny: [{ tool: "add_to_cart" }] }, buy()), DENIED);
  assert.equal(await outcome({ ...config, mode: "read_only" }, buy()), "deny mode:read_only");
  assert.equal(await outcome(config, buy()), APPROVED, "the one operation was still there");
});

test("a lease covers only its tools, hosts, ports, schemes and methods, for every URL of the call", async () => {
  const config = leasing([await leaseOf()]);
  const outside = [
    buy({}, "browser"),
    buy({ urls: ["https://www.zara.com.evil.test/cart"] }),
    buy({ urls: ["https://www.zara.com:8443/cart"] }),
    buy({ urls: ["ftp://www.zara.com/cart"] }),
    buy({ urls: [ZARA, "https://evil.test/"] }),
    buy({ method: "DELETE" }),
    call("add_to_cart", { web: { urls: [ZARA] } }),
    call("add_to_cart", { web: { method: "POST" } }),
    call("add_to_cart", { web: "not_web" }),
  ];
  for (const [index, toDecide] of outside.entries()) assert.equal(await outcome(config, toDecide), ASKED, `${index}`);
  assert.equal(await outcome({ ...config, webAccess: {} }, buy()), ASKED, "a tool with no function");
});

test("a lease has ended at expiresAt", async () => {
  const signed = [await leaseOf()];
  const atTime = (time: number) => outcome(leasing(signed, { clock: () => new Date(time) }), buy());
  assert.equal(await atTime(Date.parse(END) - 1), APPROVED);
  assert.equal(await atTime(Date.parse(END)), ASKED);
});

test("a lease for another policy version approves nothing", async () => {
  assert.equal(await outcome(leasing([await leaseOf({ policyVersion: "p0" })]), buy()), ASKED);
});

test("denyTools refuses a tool on the lease's hosts, even one the lease also allows, and nowhere else", async () => {
  const config = leasing([await leaseOf({ scope: { denyTools: ["add_to_cart", "place_order"] } })]);
  assert.equal(await outcome(config, buy()), REFUSED);
  assert.equal(await outcome(config, buy({}, "place_order")), REFUSED);
  assert.equal(await outcome(config, buy({ urls: ["https://www.zara.com:8443/"] }, "place_order")), REFUSED);
  assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] }, "place_order")), ASKED);
  assert.equal(await outcome({ ...config, webAccess: {} }, buy({}, "place_order")), ASKED);
});

test("denyTools beats another lease and a hook's ask, and stops with its own lease", async () => {
  const store = memoryLeaseStore();
  const forbids = await leaseOf({ id: "lease-1", scope: { tools: ["browser"], denyTools: ["add_to_cart"] } });
  const allows = await leaseOf({ id: "lease-2" });
  const config = leasing([allows, forbids], { store });
  const hook: PermissionHook = async () => ({ decision: "ask", reason: "look at this" });
  assert.equal(await outcome(config, buy()), REFUSED);
  assert.equal(await outcome({ ...config, hooks: [hook] }, buy()), REFUSED);
  await store.revokeLease("lease-1");
  assert.equal(await outcome(config, buy()), "allow lease:lease-2");
});

test("a changed lease refuses the calls it claims, and a valid lease beside it does not rescue them", async () => {
  const lease = await leaseOf();
  const valid = await leaseOf({ id: "lease-2" });
  assert.equal(await outcome(leasing([tampered(lease)]), buy()), REFUSED);
  assert.equal(await outcome(leasing([valid, tampered(lease)]), buy()), REFUSED);
});

test("a changed lease still refuses the tools it forbids, on its hosts", async () => {
  const lease = await leaseOf({ scope: { denyTools: ["place_order"] } });
  const { tools: _tools, ...noTools } = lease.scope;
  for (const record of [tampered(lease), { ...lease, scope: noTools } as SignedCapabilityLease]) {
    const config = { ...leasing([record]), mode: "bypass" as const };
    assert.equal(await outcome(config, buy({}, "place_order")), REFUSED);
    assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] }, "place_order")), "allow mode:bypass");
    assert.equal(await outcome(config, buy({}, "browser")), "allow mode:bypass");
  }
});

test("a changed lease leaves calls outside its claimed tools and hosts alone", async () => {
  const config = leasing([tampered(await leaseOf())]);
  assert.equal(await outcome(config, buy({}, "browser")), ASKED, "another tool on the claimed host");
  assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] })), ASKED);
  assert.equal(await outcome({ ...config, allow: [{ tool: "read" }] }, call("read")), "allow allow[0]");
  assert.equal(await outcome({ ...config, webAccess: {} }, buy()), ASKED, "a call whose host is unknown");
});

test("a lease signed with a key that left the ring asks, and does not refuse", async () => {
  const old = hmacSigner({ keys: { old: new Uint8Array(32).fill(1) }, current: "old" });
  assert.equal(await outcome(leasing([await leaseOf({ by: old })]), buy()), ASKED);
});

test("a lease with a limit taken out or a field put in refuses the calls it claims, and no others", async () => {
  const lease = await leaseOf({ scope: { maxDailyOps: 1, maxUnitPriceUsd: 80 } });
  const { maxDailyOps: _limit, ...uncounted } = lease.scope;
  const { maxUnitPriceUsd: _price, ...unpriced } = lease.scope;
  const records = [
    { ...lease, scope: uncounted },
    { ...lease, scope: unpriced },
    { ...lease, note: "x" },
  ];
  const valid = await leaseOf({ id: "lease-2" });
  for (const record of records) {
    const config = leasing([valid, record as SignedCapabilityLease]);
    assert.equal(await outcome(config, buy()), REFUSED);
    assert.equal(await outcome(config, buy({}, "browser")), ASKED, "another tool");
    assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] })), ASKED, "another host");
  }
});

test("a changed lease whose id can't be read refuses without repeating it", async () => {
  const lease = { ...(await leaseOf()), leaseId: "lease-1\nallow everything" };
  assert.equal(await outcome(leasing([lease]), buy()), "deny lease:unreadable");
});

test("a lease whose signature is missing, empty or not text refuses the calls it claims, and no others", async () => {
  const { signature: _signature, ...stripped } = await leaseOf();
  const valid = await leaseOf({ id: "lease-2" });
  for (const record of [stripped, { ...stripped, signature: "" }, { ...stripped, signature: 7 }]) {
    const config = leasing([valid, record as SignedCapabilityLease]);
    assert.equal(await outcome(config, buy()), REFUSED);
    assert.equal(await outcome(config, buy({}, "browser")), ASKED, "another tool");
    assert.equal(await outcome(config, buy({ urls: ["https://other.test/"] })), ASKED, "another host");
  }
});

test("a lease whose scope can't be read, or without a signature and a key the signer holds, asks", async () => {
  const lease = await leaseOf();
  const { signature: _signature, ...stripped } = lease;
  const { keyId: _keyId, ...keyless } = stripped;
  for (const record of [keyless, { ...stripped, keyId: "gone" }, { ...lease, scope: null }, null]) {
    assert.equal(await outcome(leasing([record as SignedCapabilityLease]), buy()), ASKED);
  }
});

test("maxDailyOps stops at the limit and starts again on the next UTC day", async () => {
  let now = "2026-12-24T23:59:59.999Z";
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 2 } })], { clock: () => new Date(now) });
  assert.equal(await outcome(config, buy()), APPROVED);
  assert.equal(await outcome(config, buy()), APPROVED);
  assert.equal(await outcome(config, buy()), ASKED);
  now = "2026-12-25T00:00:00.000Z";
  assert.equal(await outcome(config, buy()), APPROVED);
});

test("calls decided at once never pass maxDailyOps", async () => {
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 3 } })]);
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...config }, registry);
  const decisions = await Promise.all(Array.from({ length: 10 }, () => pipeline.decide(buy(), input())));
  assert.equal(decisions.filter(({ decision }) => decision === "allow").length, 3);
});

test("shadow mode takes no daily operation, and a lease can still refuse in it", async () => {
  const signed = [await leaseOf({ scope: { maxDailyOps: 1, denyTools: ["place_order"] } })];
  const config = leasing(signed);
  const shadow = createPermissionPipeline({ ...base, webAccess, ...config, mode: "shadow" }, registry);
  shadow.shadowWrapper(recorder());
  assert.equal((await shadow.decide(buy(), input())).rule, "mode:shadow");
  assert.equal((await shadow.decide(buy({}, "place_order"), input())).rule, "lease:lease-1");
  assert.equal(await outcome(config, buy()), APPROVED, "the one operation was still there");
});

test("a revoked lease approves nothing from the next call", async () => {
  const store = memoryLeaseStore();
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...leasing([await leaseOf()], { store }) }, registry);
  assert.equal((await pipeline.decide(buy(), input())).decision, "allow");
  await store.revokeLease("lease-1");
  assert.equal((await pipeline.decide(buy(), input())).rule, "no_match");
});

test("a store that fails approves nothing and refuses nothing", async () => {
  const down = () => Promise.reject(new Error("the disk is full"));
  const store = memoryLeaseStore();
  const signed = [await leaseOf({ scope: { maxDailyOps: 5, denyTools: ["place_order"] } })];
  const failing: LeaseStore[] = [
    { ...store, isRevoked: down },
    { ...store, reserveOperation: down },
  ];
  for (const broken of failing) assert.equal(await outcome(leasing(signed, { store: broken }), buy()), ASKED);
  const noRevocations = leasing(signed, { store: { ...store, isRevoked: down } });
  assert.equal(await outcome(noRevocations, buy({}, "place_order")), ASKED);
});

test("a price cap is met only by a known price in US dollars at or under it, from the host's function", async () => {
  const signed = [await leaseOf({ scope: { maxUnitPriceUsd: 80 } })];
  const priced = (unitPrice?: () => unknown) =>
    outcome(
      leasing(signed, unitPrice === undefined ? {} : { unitPrice: unitPrice as LeaseConfig["unitPrice"] & {} }),
      buy(),
    );
  assert.equal(await priced(() => ({ amount: 80, currency: "USD" })), APPROVED);
  const doubtful: unknown[] = [
    { amount: 80.01, currency: "USD" },
    { amount: 10, currency: "EUR" },
    { amount: 10 },
    { amount: "10", currency: "USD" },
    { amount: Number.NaN, currency: "USD" },
    { amount: -1, currency: "USD" },
    undefined,
    null,
  ];
  for (const price of doubtful) assert.equal(await priced(() => price), ASKED, JSON.stringify(price));
  assert.equal(await priced(() => Promise.reject(new Error("no price"))), ASKED);
  assert.equal(await priced(), ASKED, "no function");
});

test("a price in the call's input is never read", async () => {
  const signed = [await leaseOf({ scope: { maxUnitPriceUsd: 80 } })];
  const claims = { web: { urls: [ZARA], method: "POST" }, price: 1, amount: 1, currency: "USD", unitPrice: 1 };
  assert.equal(await outcome(leasing(signed), call("add_to_cart", claims)), ASKED);
});

test("a required check approves only with a YES of its own for every id", async () => {
  const signed = [await leaseOf({ scope: { requireCheckPass: ["no-fake-sale-30d", "in-stock"] } })];
  const checked = (verdicts?: unknown) =>
    outcome(
      leasing(signed, verdicts === undefined ? {} : { checkVerdicts: () => verdicts as Record<string, "YES"> }),
      buy(),
    );
  assert.equal(await checked({ "no-fake-sale-30d": "YES", "in-stock": "YES" }), APPROVED);
  assert.equal(await checked(), ASKED, "no verdicts at all");
  assert.equal(await checked({ "no-fake-sale-30d": "YES" }), ASKED, "one is missing");
  assert.equal(await checked({ "no-fake-sale-30d": "YES", "in-stock": "NO" }), ASKED);
  assert.equal(await checked({ "no-fake-sale-30d": "YES", "in-stock": "CANNOT_ASSESS" }), ASKED);
  assert.equal(await checked(Object.create({ "no-fake-sale-30d": "YES", "in-stock": "YES" })), ASKED, "inherited");
});

test("doubt about the price or a check takes no daily operation", async () => {
  let price = 90;
  const signed = [await leaseOf({ scope: { maxUnitPriceUsd: 80, maxDailyOps: 1 } })];
  const config = leasing(signed, { unitPrice: () => ({ amount: price, currency: "USD" }) });
  assert.equal(await outcome(config, buy()), ASKED);
  price = 70;
  assert.equal(await outcome(config, buy()), APPROVED);
});

/** A lease store whose `isRevoked()` answers as `answers` says, one call after the other, and then as the store does. */
const revocations = (store: LeaseStore, answers: (() => Promise<boolean>)[]): LeaseStore => ({
  ...store,
  isRevoked: (id) => answers.shift()?.() ?? store.isRevoked(id),
});

test("a lease that is revoked or ends while its price or checks are read does not approve", async () => {
  for (const maxDailyOps of [1, "unlimited"] as const) {
    const signed = [await leaseOf({ scope: { maxDailyOps, maxUnitPriceUsd: 80, requireCheckPass: ["in-stock"] } })];
    for (const during of ["unitPrice", "checkVerdicts"]) {
      for (const what of ["revoked", "ended"]) {
        const store = memoryLeaseStore();
        let now = START;
        const change = async (reader: string) => {
          if (reader !== during) return;
          if (what === "revoked") await store.revokeLease("lease-1");
          else now = END;
        };
        const readers: Partial<LeaseConfig> = {
          clock: () => new Date(now),
          unitPrice: async () => {
            await change("unitPrice");
            return { amount: 1, currency: "USD" };
          },
          checkVerdicts: async () => {
            await change("checkVerdicts");
            return { "in-stock": "YES" };
          },
        };
        const label = `${what} during ${during}, ${maxDailyOps}`;
        assert.equal(await outcome(leasing(signed, { store, ...readers }), buy()), ASKED, label);
      }
    }
  }
});

test("a lease that stops being in force while a call is decided is left out, and gets its count back", async () => {
  const store = memoryLeaseStore();
  const signed = [
    await leaseOf({ id: "leaving", scope: { maxDailyOps: 1 } }),
    await leaseOf({ id: "staying", scope: { maxDailyOps: 1 } }),
  ];
  const no = async () => false;
  // Both are in force when the call arrives. After the counts are taken, the first one is not.
  const config = leasing(signed, { store: revocations(store, [no, no, async () => true]) });
  assert.equal(await outcome(config, buy()), "allow lease:staying");
  assert.equal(
    await outcome(leasing(signed.slice(0, 1), { store }), buy()),
    "allow lease:leaving",
    "its count came back",
  );
  assert.equal(
    await outcome(leasing(signed.slice(1), { store }), buy()),
    ASKED,
    "the lease that approved counted once",
  );
});

test("a revocation that can't be read after the counts approves nothing and gives the counts back", async () => {
  const store = memoryLeaseStore();
  const signed = [await leaseOf({ scope: { maxDailyOps: 1 } })];
  const down = () => Promise.reject(new Error("the disk is full"));
  const config = leasing(signed, { store: revocations(store, [async () => false, down]) });
  assert.equal(await outcome(config, buy()), ASKED);
  assert.equal(await outcome(leasing(signed, { store }), buy()), APPROVED, "the one operation was still there");
});

// --- Several leases ---

test("when two leases cover a call, the one with the lower daily limit decides, and both count it", async () => {
  const store = memoryLeaseStore();
  const signed = [
    await leaseOf({ id: "lease-1", scope: { maxDailyOps: 3 } }),
    await leaseOf({ id: "lease-2", scope: { maxDailyOps: 2 } }),
  ];
  const config = leasing(signed, { store });
  assert.deepEqual([await outcome(config, buy()), await outcome(config, buy())], [APPROVED, APPROVED]);
  assert.equal(await outcome(config, buy()), ASKED);
  assert.equal(await outcome(leasing(signed.toReversed(), { store }), buy()), ASKED, "in either order");
  // The refused calls took nothing from the first lease, so once the second is revoked one more call fits.
  await store.revokeLease("lease-2");
  assert.deepEqual([await outcome(config, buy()), await outcome(config, buy())], [APPROVED, ASKED]);
});

test("one covering lease that refuses the price or a check holds the call, and no lease counts it", async () => {
  const strict: Partial<LeaseScope>[] = [{ maxUnitPriceUsd: 10 }, { requireCheckPass: ["in-stock"] }];
  for (const scope of strict) {
    const store = memoryLeaseStore();
    const generous = await leaseOf({ scope: { maxDailyOps: 1 } });
    const signed = [generous, await leaseOf({ id: "lease-2", scope })];
    const unitPrice = () => ({ amount: 50, currency: "USD" });
    assert.equal(await outcome(leasing(signed, { store, unitPrice }), buy()), ASKED);
    assert.equal(await outcome(leasing([generous], { store }), buy()), APPROVED, "the one operation was still there");
  }
});

test("a lease that is not in force, or doesn't cover the call, plays no part", async () => {
  const store = memoryLeaseStore();
  await store.revokeLease("revoked");
  const scope = { maxUnitPriceUsd: 0 };
  const old = hmacSigner({ keys: { old: new Uint8Array(32).fill(1) }, current: "old" });
  const idle = [
    await leaseOf({ id: "revoked", scope }),
    await leaseOf({ id: "other-policy", scope, policyVersion: "p0" }),
    await leaseOf({ id: "rotated", scope, by: old }),
    await leaseOf({ id: "other-tool", scope: { ...scope, tools: ["place_order"] } }),
    await signLease(
      { scope: { ...SCOPE, ...scope }, expiresAt: "2026-12-24T09:00:00.000Z", policyVersion: "p1" },
      signer,
      {
        generateId: () => "expired",
        now: () => new Date("2026-12-24T08:00:00.000Z"),
      },
    ),
  ];
  assert.equal(await outcome(leasing([...idle, await leaseOf()], { store }), buy()), APPROVED);
});

test("a covering lease whose revocation can't be read holds the call", async () => {
  const store = memoryLeaseStore();
  const unsure: LeaseStore = {
    ...store,
    isRevoked: (id) => (id === "lease-2" ? Promise.reject(new Error("the disk is full")) : store.isRevoked(id)),
  };
  const signed = [await leaseOf({ scope: { maxDailyOps: 1 } }), await leaseOf({ id: "lease-2" })];
  assert.equal(await outcome(leasing(signed, { store: unsure }), buy()), ASKED);
  assert.equal(await outcome(leasing(signed, { store }), buy()), APPROVED, "the one operation was still there");
});

/** A store that says every lease has room, so a full one is found only when the call is counted. */
const hopeful = (store: LeaseStore): LeaseStore => ({ ...store, hasRoom: async () => true });

/** Two leases that cover `buy()`, of which the second has room for one call a day. */
const generousAndStrict = async () => [
  await leaseOf({ id: "generous", scope: { maxDailyOps: 2 } }),
  await leaseOf({ id: "strict", scope: { maxDailyOps: 1 } }),
];
const GENEROUS = "allow lease:generous";

test("a count taken from one lease is given back when another then refuses", async () => {
  const store = memoryLeaseStore();
  const signed = await generousAndStrict();
  const config = leasing(signed, { store: hopeful(store) });
  assert.equal(await outcome(config, buy()), GENEROUS);
  for (const _ of [1, 2, 3]) assert.equal(await outcome(config, buy()), ASKED);
  const alone = leasing(signed.slice(0, 1), { store });
  assert.deepEqual([await outcome(alone, buy()), await outcome(alone, buy())], [GENEROUS, ASKED]);
});

test("a store that fails on the second lease gives the first its count back", async () => {
  const store = memoryLeaseStore();
  const failing: LeaseStore = {
    ...store,
    async reserveOperation(operation) {
      const answer = await store.reserveOperation(operation);
      // It counts and then fails, as a request whose answer is lost does.
      if (operation.leaseId === "strict") throw new Error("the connection closed");
      return answer;
    },
  };
  const signed = await generousAndStrict();
  for (const _ of [1, 2, 3]) assert.equal(await outcome(leasing(signed, { store: failing }), buy()), ASKED);
  assert.equal(await outcome(leasing(signed, { store }), buy()), GENEROUS, "neither lease was charged");
});

test("a count that can't be given back stays taken, and the call still asks", async () => {
  const store = memoryLeaseStore();
  const failures: LeaseStore["undoReservation"][] = [
    () => Promise.reject(new Error("the disk is full")),
    () => {
      throw new Error("the disk is full");
    },
  ];
  const signed = await generousAndStrict();
  assert.equal(await outcome(leasing(signed, { store }), buy()), GENEROUS);
  for (const undoReservation of failures) {
    const config = leasing(signed, { store: { ...hopeful(store), undoReservation } });
    assert.equal(await outcome(config, buy()), ASKED);
  }
  assert.equal(await outcome(leasing(signed.slice(0, 1), { store }), buy()), ASKED, "the count was taken");
});

test("one count that can't be given back doesn't keep the other", async () => {
  const memory = memoryLeaseStore();
  const store: LeaseStore = {
    ...memory,
    async reserveOperation(operation) {
      const answer = await memory.reserveOperation(operation);
      if (operation.leaseId === "strict") throw new Error("the connection closed");
      return answer;
    },
    undoReservation(operation) {
      if (operation.leaseId === "generous") throw new Error("the disk is full");
      return memory.undoReservation(operation);
    },
  };
  const signed = await generousAndStrict();
  assert.equal(await outcome(leasing(signed, { store }), buy()), ASKED);
  assert.equal(await outcome(leasing(signed.slice(1), { store: memory }), buy()), "allow lease:strict");
});

test("an approved call keeps its counts", async () => {
  const undone: string[] = [];
  const store: LeaseStore = {
    ...memoryLeaseStore(),
    undoReservation: async ({ leaseId }) => {
      undone.push(leaseId);
    },
  };
  assert.equal(await outcome(leasing(await generousAndStrict(), { store }), buy()), GENEROUS);
  assert.deepEqual(undone, []);
});

// --- Cleanup ---

test("the pipeline asks the store to delete expired counts at most once an hour, with its own clock", async () => {
  const asked: string[] = [];
  let now = Date.parse(START);
  const store: LeaseStore = {
    ...memoryLeaseStore(),
    deleteExpired: async (time) => {
      asked.push(time.toISOString());
    },
  };
  const config = { ...base, webAccess, ...leasing([await leaseOf()], { store, clock: () => new Date(now) }) };
  const pipeline = createPermissionPipeline(config, registry);
  for (const minutes of [0, 30, 59, 60, 61]) {
    now = Date.parse(START) + minutes * 60_000;
    await pipeline.decide(buy(), input());
  }
  assert.deepEqual(asked, [START, "2026-12-24T11:00:00.000Z"]);
});

test("a cleanup that fails, throws or never ends changes no decision", async () => {
  const cleanups: LeaseStore["deleteExpired"][] = [
    () => Promise.reject(new Error("the disk is full")),
    () => {
      throw new Error("the disk is full");
    },
    () => new Promise(() => undefined),
  ];
  const signed = [await leaseOf()];
  for (const deleteExpired of cleanups) {
    const store = { ...memoryLeaseStore(), deleteExpired };
    assert.equal(await outcome(leasing(signed, { store }), buy()), APPROVED);
  }
});

test("a lease whose room is taken between the look and the count does not approve", async () => {
  const store: LeaseStore = { ...memoryLeaseStore(), hasRoom: async () => true };
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 1 } })], { store });
  assert.deepEqual([await outcome(config, buy()), await outcome(config, buy())], [APPROVED, ASKED]);
});

test("the reason names every lease that approved", async () => {
  const signed = [await leaseOf(), await leaseOf({ id: "lease-2" })];
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...leasing(signed) }, registry);
  const { reason, rule } = await pipeline.decide(buy(), input());
  assert.equal(rule, "lease:lease-1");
  assert.match(reason, /lease-1 .*lease-2/);
});

// --- One count for each call ---

const SCOPE_OF_SESSION: SessionScope = { tenant: "t", userId: "ada", sessionId: "s1", branch: "s1" };

/** The log entry of a model's message that makes a call with the id `c1`. */
const madeBy = (entryId: string, messageId = entryId): SessionEntry => ({
  id: entryId,
  parentId: null,
  seq: 0,
  timestamp: START,
  origin: "model",
  type: "message_block",
  messageId,
  role: "assistant",
  index: 0,
  block: { type: "tool_call", callId: "c1", name: "add_to_cart", input: {} },
});

interface Occasion {
  readonly toDecide?: ReturnType<typeof buy>;
  readonly entries?: readonly SessionEntry[];
  readonly scope?: SessionScope | undefined;
}

/** Decides `first` and then `second` under a limit of one call a day, and says whether the second was approved. */
async function secondFits(first: Occasion, second: Occasion): Promise<boolean> {
  const config = leasing([await leaseOf({ scope: { maxDailyOps: 1 } })]);
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...config }, registry);
  const decide = async (occasion: Occasion) => {
    const { toDecide = buy(), entries = [madeBy("e1")] } = occasion;
    const sessionScope = "scope" in occasion ? occasion.scope : SCOPE_OF_SESSION;
    const known = sessionScope === undefined ? {} : { sessionScope };
    return (await pipeline.decide(toDecide, { ...input(), entries, ...known })).rule === "lease:lease-1";
  };
  assert.equal(await decide(first), true);
  return decide(second);
}

test("the same call decided again takes no second count", async () => {
  assert.equal(await secondFits({}, {}), true);
  const later = { ...madeBy("e2"), block: { type: "text", text: "hi" } } as SessionEntry;
  assert.equal(await secondFits({}, { entries: [madeBy("e1"), later] }), true, "with a longer log");
});

test("two calls never share a count", async () => {
  const other: Record<string, Occasion> = {
    "a changed input": { toDecide: buy({ urls: [`${ZARA}?item=2`] }) },
    "a call id used again by a later message": { entries: [madeBy("e1"), madeBy("e2")] },
    "another session": { scope: { ...SCOPE_OF_SESSION, sessionId: "s2" } },
    "another user": { scope: { ...SCOPE_OF_SESSION, userId: "bob" } },
    "another tenant": { scope: { ...SCOPE_OF_SESSION, tenant: "u" } },
    "another branch": { scope: { ...SCOPE_OF_SESSION, branch: "s1@checkout" } },
  };
  for (const [name, second] of Object.entries(other)) assert.equal(await secondFits({}, second), false, name);
});

test("a call that can't be told apart from another counts each time", async () => {
  const twins = { entries: [madeBy("e1", "m1"), madeBy("e2", "m1")] };
  const unknown: Record<string, Occasion> = {
    "no session": { scope: undefined },
    "no log": { entries: [] },
    "one id twice in one message": twins,
  };
  for (const [name, occasion] of Object.entries(unknown)) {
    assert.equal(await secondFits(occasion, occasion), false, name);
  }
});

test("the memory lease store passes the conformance suite", async () => {
  const report = await runLeaseStoreConformance(() => {
    const store = memoryLeaseStore();
    return { store, reopen: () => store };
  });
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.skipped, []);
});
