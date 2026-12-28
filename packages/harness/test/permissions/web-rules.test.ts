// Web conditions in rules: which addresses, methods and partitions a rule matches.
import assert from "node:assert/strict";
import {
  createPermissionPipeline,
  type Decision,
  type PermissionConfig,
  PermissionConfigError,
  type Rule,
} from "@buildanagent/harness/permissions";
import { test, vi } from "vitest";
import { base, call } from "./helpers.js";
import {
  ALLOWED,
  ASKED,
  allowRule,
  DENIED,
  denyRule,
  leaseOf,
  leasing,
  outcome,
  registry,
  visit,
  ZARA,
} from "./web-helpers.js";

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

test("a host written with an empty port is the host itself", async () => {
  assert.equal(await allowRule({ hosts: ["www.zara.com:"] }, visit(ZARA)), ALLOWED);
  assert.equal(await denyRule({ hosts: ["www.zara.com:"] }, visit("https://www.zara.com:8443/")), DENIED);
});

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

test("a URL pattern's host may start with *., as in hosts", async () => {
  const urlPatterns = ["https://*.zara.com/admin/*"];
  for (const url of ["https://zara.com/admin/users", "https://a.b.zara.com/admin/users"]) {
    assert.equal(await allowRule({ urlPatterns }, visit(url)), ALLOWED, url);
    assert.equal(await denyRule({ urlPatterns }, visit(url)), DENIED, url);
  }
  for (const url of [
    "https://a.zara.com/cart",
    "https://evil-zara.com/admin/users",
    "https://zara.com.evil.test/admin/users",
  ]) {
    assert.equal(await allowRule({ urlPatterns }, visit(url)), ASKED, url);
    assert.notEqual(await denyRule({ urlPatterns }, visit(url)), DENIED, url);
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
    // A server that ignores every parameter after a `;`.
    ["/admin/*", "/admin;x/users"],
    ["/admin/*", "/admin;x=1/users"],
    ["/admin/users", "/admin;x/users;y=2;z"],
    ["/admin/users", "/admin%3Bx/users"],
    ["/admin/users", "/admin;x%2fy/users"],
    ["/shop/admin/users", "/shop%2fadmin;x%2fy/users"],
    ["/a;b/*", "/a;b/users"],
    ["/admin;v=1/*", "/x/..;/admin;v=1/users"],
    // One that ignores the letter case of the path.
    ["/admin/*", "/Admin/users"],
    ["/ADMIN/*", "/admin/users"],
    ["/café*", "/CAF%C3%89"],
    ["/*/Pay", "/shop/pAY"],
    ["/ΟΔΟΣ", "/οδος"],
    ["/api?Action=Pay", "/API?Action=Pay"],
    ["/api*Action=Pay", "/API?x=1&Action=Pay"],
    ["/api*Action=Pay*", "/API?x=1&Action=Pay&y"],
    ["/api*Action*Pay", "/API?x=1&Action=Pay"],
    // And one that ignores the letter case of the query.
    ["/api?action=pay", "/api?Action=PAY"],
    ["/api?ACTION=Pay&b=é", "/api?b=%C3%89&action=pay"],
    ["/api*ACTION=pay*", "/api?action=PAY&x"],
    // One that shows the same page with a slash at the end and without it.
    ["/admin/*", "/admin"],
    ["/admin/*", "/admin?q=1"],
    ["/admin/", "/admin"],
    ["/admin", "/admin/"],
    ["/api/?action=pay", "/api?action=pay"],
    // All of it at once.
    ["/admin/*", "//x/%2e%2e/ADMIN;x=1?q=1"],
    ["/shop/admin/", "/x%2f..%2fShop;v//%41dmin%3by"],
    ["/a/*/c", "/A//C;x"],
    // A server that ignores dots, spaces and control characters at the end of a segment.
    ["/admin/*", "/admin./users"],
    ["/admin/*", "/admin%20/"],
    ["/admin/*", "/admin%00/users"],
    ["/admin", "/admin.%20.%09"],
    ["/admin", "/admin%252e"],
    ["/admin/users", "/admin./users%20"],
    ["/admin.x/y.z", "/admin.x./y.z."],
    ["/admin/*", "//x/%2e%2e/ADMIN.;v=1./users"],
    ["/admin/*", "/admin%20;x/users"],
    ["/admin/*", "/x/..%20/admin/users"],
    ["/admin/*", "/x/..%00%2fadmin/users"],
    ["/admin/*", "/.../admin/users"],
    ["/admin./*", "/admin./users"],
    // A server that reads a parameter with no value and one with an empty value alike.
    ["/api?delete", "/api?delete="],
    ["/api?delete=", "/api?delete"],
    ["/api?delete=*", "/api?delete"],
    ["/api?del*=", "/api?delete"],
    ["/api?del*=", "/api?delete="],
    ["/api?del*=*", "/api?delete"],
    ["/api?del*=*", "/api?delete=1"],
    ["/api*delete=", "/api?a=1&delete"],
    ["/api*delete", "/api?a=1&delete="],
    ["/api?*lete", "/api?x=1&DELETE="],
    ["/api?delete&a=1", "/api?a=1&b&delete="],
    ["/api?a=1*3&delete", "/api?a=1&c=3&delete="],
    // A server that takes `;` for `&`.
    ["/api?a=1", "/api?x=2;a=1"],
    ["/api?a=1&b=2", "/api?b=2;c;a=1&d"],
    ["/api?a=1;b=2", "/api?a=1;b=2"],
    ["/api?a=1;b=2", "/api?b=2&a=1"],
    ["/api?a=1*3&b=2", "/api?a=1;c=3;b=2"],
    ["/api?note=a;b", "/api?c=3&note=a;b"],
    ["/api?delete", "//API./?x=2;DELETE="],
    // Nothing that matched as written is lost: a second slash, a `+` that a star reaches, and an encoded `?`.
    ["/*/", "//"],
    ["/*b+", "/a?x=b+"],
    ["/a%3FB", "/a?B"],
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
    ["/admin/*", "/Administrator"],
    ["/admin/*", "/administrator;/admin"],
    ["/admin/", "/admin/users"],
    ["/admin;x/*", "/admin/users"],
    // Two pieces of a pattern can't share text.
    ["/aba*ba", "/aba"],
    ["/a*bc*c", "/a/bc"],
    ["/admin/*", "/admin.x/users"],
    ["/admin/*", "/.admin/users"],
    ["/admin/*", "/%20admin/users"],
    ["/admin./*", "/admin/users"],
    ["/api?delete", "/api?delete=1"],
    ["/api?*=", "/api?delete=1"],
    ["/api?del*=", "/api?delete=1"],
    ["/api?a=1", "/api?a=1.;b=2"],
    ["/api?a=*&a=*", "/api?a=1&b=2&c=3"],
    // An encoded `;` belongs to the value, as an encoded `&` does.
    ["/api?a=1", "/api?x=2%3Ba=1"],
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

const inAnyCase = (text: string) =>
  [...text].map((char) => (random(2) === 0 ? char.toUpperCase() : char.toLowerCase())).join("");

/** A path of random segments, spelled plainly and then with detours, parameters and other letter cases. */
function twoPaths(): [string, string] {
  const segments = oneToThree(word);
  const separator = pick(["/", "//", "%2F"]);
  // After an encoded slash, a plain `../` would take away the segment before it too, so it names another address.
  const detours = separator === "%2F" ? ENCODED_DETOURS : [...ENCODED_DETOURS, "x/../"];
  // A pattern that has a `;` of its own is compared with the parameters in place, so nothing is added to them.
  const parameters = segments.some((segment) => segment.includes(";")) ? [""] : ["", ";", ";v=1", "%3Bx;y", "%253bx"];
  // The same for a segment that ends in a space of its own.
  const ends = segments.some((segment) => segment.endsWith(" ")) ? [""] : ["", "", ".", "%20", "%2E%09.", "%252e%00"];
  const respelled = segments.map(
    (segment) => pick(detours) + spelled(inAnyCase(segment), true) + pick(ends) + pick(parameters),
  );
  return [`/${segments.map((segment) => spelled(segment)).join("/")}`, `/${respelled.join(separator)}`];
}

const shuffled = <T>(items: readonly T[]) =>
  items
    .map((item) => ({ item, place: random(1000) }))
    .sort((one, other) => one.place - other.place)
    .map(({ item }) => item);

/** A query of random parts, one of which may end in a star, and the same parts respelled among others in any order. */
function twoQueries(star: string): [string, string] {
  const parts = oneToThree(() => ({ name: word(), value: pick([word(), ""]), star: "", more: "" }));
  if (star !== "") Object.assign(pick(parts), { star, more: pick(["", "x"]) });
  /** An empty value may lose its `=`. */
  const pair = (name: string, value: string) => (value === "" ? name + pick(["", "="]) : `${name}=${value}`);
  // A pattern's own `;` may be spelled `%3B`, which separates nothing, so a `;` then separates no parts either.
  const hasSemicolon = parts.some(({ name, value }) => (name + value).includes(";"));
  const separator = hasSemicolon ? "&" : pick(["&", ";"]);
  return [
    parts.map((part) => pair(spelled(part.name), spelled(part.value) + part.star)).join("&"),
    shuffled([
      ...parts.map((part) =>
        pair(spelled(inAnyCase(part.name), true), spelled(inAnyCase(part.value), true) + part.more),
      ),
      ...pick([[], [""], ["c"], [`${spelled(word(), true)}=${spelled(word(), true)}`, "c=3"]]),
    ]).join(separator),
  ];
}

/** A pattern, and a URL that the pattern covers however it is respelled. */
function patternAndUrl(): [string, string] {
  const [path, respelled] = twoPaths();
  const star = pick(["", "*"]);
  const lastSlash = pick(["", "/"]);
  const origin = `${pick(["http", "https"])}://S.test${respelled}`;
  if (random(2) === 0) {
    const [written, address] = twoQueries(star);
    return [`https://s.test${path}${lastSlash}?${written}`, `${origin}${pick(["", "/"])}?${address}`];
  }
  const below = lastSlash === "/" ? ["/x", "/y/z", "/%ff"] : ["x", "%ff", "/y/z"];
  const end = pick(["", "/", ...(star === "" ? [] : below)]);
  return [`https://s.test${path}${lastSlash}${star}`, origin + end + pick(["", "?q=1"])];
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

test("a deny pattern with no path covers its whole site, and an allow pattern only the home page", async () => {
  const urlPatterns = ["https://s.test"];
  for (const path of ["", "/", "/pay", "/a/b?x=1", "?x=1"]) {
    assert.equal(await denyRule({ urlPatterns }, visit(`https://s.test${path}`)), DENIED, path);
  }
  assert.equal(await denyRule({ urlPatterns }, visit("http://s.test:8443/pay")), DENIED);
  assert.equal(await denyRule({ urlPatterns }, visit("https://a.s.test/pay")), ASKED);
  assert.equal(await allowRule({ urlPatterns }, visit("https://s.test/")), ALLOWED);
  assert.equal(await allowRule({ urlPatterns }, visit("https://s.test/pay")), ASKED);
  // A slash or a query is a path of its own, so these cover the home page alone.
  for (const pattern of ["https://s.test/", "https://s.test?x=1"]) {
    assert.equal(await denyRule({ urlPatterns: [pattern] }, visit("https://s.test/?x=1")), DENIED, pattern);
    assert.equal(await denyRule({ urlPatterns: [pattern] }, visit("https://s.test/pay?x=1")), ASKED, pattern);
  }
});

test("a deny pattern matches the parts of a query in any order", async () => {
  const swapped = [
    ["/api?a=1&b=2", "/api?b=2&a=1"],
    ["/api?a=1&b=2&c=3", "/api?c=3&a=1&b=2"],
    ["/api?a=1&b=2", "//x/../API;v/?b=%32&%61=1"],
    ["/api*?a=1&b=2", "/api/v2?b=2&a=1"],
    ["/api?a=x y&b=2", "/api?b=2&a=x+y"],
    ["/api?a=1%262&b=2", "/api?b=2&a=1%262"],
    ["/api?a=1*&b=2", "/api?b=2&a=15"],
    ["/api?a=1&b=2*", "/api?b=25&a=1"],
    ["/api?a=1&a=2", "/api?a=2&a=1"],
    // The star takes `a=2`, because only `a=1` is left for the other part.
    ["/api?a=*&a=1", "/api?a=1&a=2"],
    ["/api?a=*&a=1*&a=12", "/api?a=12&a=13&a=2"],
    ["/api?a=*&a=*", "/api?b=2&a=1&a=1"],
  ] as const;
  for (const [pattern, path] of swapped) {
    const urlPatterns = [`https://s.test${pattern}`];
    const toDecide = visit(`https://s.test${path}`);
    assert.equal(await denyRule({ urlPatterns }, toDecide), DENIED, `${pattern} and ${path}`);
    assert.equal(await allowRule({ urlPatterns }, toDecide), ASKED, `allow ${pattern} and ${path}`);
  }
});

test("a deny pattern with a query needs each part it names, whatever other parts the address has", async () => {
  const rows = [
    ["/api?a=1", "/api?a=1&c=3", DENIED],
    ["/api?a=1&b=2", "/api?b=2&a=1&c=3", DENIED],
    ["/api?a=1&b=2", "/api?b=2&a=1&a=1", DENIED],
    ["/api?a=1&b=2", "/api?b=2&a=1&", DENIED],
    ["/api?a=1&b=2", "/api?b=2&&x&a=1", DENIED],
    ["https://s.test?x=1", "/?c=3&x=1", DENIED],
    ["https://s.test?x=1", "/pay?c=3&x=1", ASKED],
    ["/api?a=1&b=2", "/api?b=2&a=3", ASKED],
    ["/api?a=1&b=2", "/api?a=1", ASKED],
    ["/api?a=1&b=2", "/api", ASKED],
    ["/api?a=1&b=2", "/pay?b=2&a=1", ASKED],
    // An encoded `&` belongs to the value.
    ["/api?a=1&b=2", "/api?b=2%26a=1", ASKED],
    // A part with no `=` is a part like any other.
    ["/api?a=1&flag", "/api?flag&a=1", DENIED],
    ["/api?a=1&flag", "/api?flag=1&a=1", ASKED],
    // A name given twice needs two parts.
    ["/api?a=1&a=2", "/api?c&a=2&a=1", DENIED],
    ["/api?a=1&a=1", "/api?a=1&b=2", ASKED],
    ["/api?a=1&a=1", "/api?a=1&b=2&a=1", DENIED],
    ["/api?a=1*&a=12", "/api?a=12&b=2", ASKED],
    // A `*` alone is any one part, and there must be one.
    ["/api?a=1&*", "/api?b=2&a=1", DENIED],
    ["/api?a=1&*", "/api?a=1", ASKED],
    ["/api?*", "/api", ASKED],
    ["/api*", "/api", DENIED],
    ["/api*", "/api?a=1", DENIED],
    // A `*` stands for text inside one part, and for several parts in the order written.
    ["/api?a=1*&b=2", "/api?b=2&c=3&a=1", DENIED],
    ["/api?a=1*&b=2", "/api?a=1&c=3&b=2", DENIED],
    ["/api?a=1*3&b=2", "/api?a=1&c=3&b=2", DENIED],
    ["/api?a=1*3&b=2", "/api?b=2&a=1&c=3", ASKED],
    // An empty part names nothing, so a pattern of those alone is read in the order written.
    ["/api?a=1&", "/api?c=3&a=1", DENIED],
    ["/api?&", "/api?a=1", ASKED],
  ] as const;
  for (const [pattern, path, expected] of rows) {
    const urlPatterns = [pattern.startsWith("https") ? pattern : `https://s.test${pattern}`];
    const toDecide = visit(`https://s.test${path}`);
    assert.equal(await denyRule({ urlPatterns }, toDecide), expected, `${pattern} and ${path}`);
  }
});

test("a query with very many parts is decided at once", async () => {
  const parts = (count: number, value: string) => Array.from({ length: count }, () => value).join("&");
  const urlPatterns = [`https://s.test/api?${parts(200, "a=*")}&b=1`];
  // As many parts as the pattern has, so each star is tried with each part, and about as many as an address may hold.
  for (const query of [parts(201, "a=1"), parts(16_000, "a=1")]) {
    assert.equal(await denyRule({ urlPatterns }, visit(`https://s.test/api?${query}`)), ASKED);
  }
});

test("an allow pattern matches neither another letter case, nor a parameter or a last slash it leaves out", async () => {
  const rows = [
    ["/admin/*", "/Admin/users"],
    ["/admin/*", "/admin;x/users"],
    ["/admin/users", "/admin/users;x"],
    ["/admin/*", "/admin"],
    ["/admin/", "/admin"],
    ["/admin", "/admin/"],
    ["/admin/*", "/admin./users"],
    ["/admin/*", "/admin%20/users"],
    ["/api?delete", "/api?delete="],
    ["/api?a=1", "/api?x=2;a=1"],
    ["/api?a=1&b=2", "/api?a=1;b=2"],
  ] as const;
  for (const [pattern, path] of rows) {
    const urlPatterns = [`https://s.test${pattern}`];
    assert.equal(await allowRule({ urlPatterns }, visit(`https://s.test${path}`)), ASKED, `${pattern} and ${path}`);
  }
});

test("a restriction on the longest address that is still read is decided at once", async () => {
  const path = `${"%25".repeat(15_000)}2e/${"../".repeat(6000)}`;
  const urlPatterns = [`https://www.zara.com/${"*a".repeat(40)}b`];
  assert.equal(await denyRule({ urlPatterns }, visit(`https://www.zara.com/${path}`)), ASKED);
  const parameters = `${"A;x/".repeat(8000)}?${"a".repeat(30_000)}`;
  assert.equal(await denyRule({ urlPatterns }, visit(`https://www.zara.com/${parameters}`)), ASKED);
});

test("a pattern built to make a backtracking matcher hang is decided at once", async () => {
  // A backtracking matcher would try every way to share the text between 40 stars, so this test would never end.
  const urlPatterns = [`https://www.zara.com/${"*a".repeat(40)}b`];
  assert.equal(await allowRule({ urlPatterns }, visit(`https://www.zara.com/${"a".repeat(65_000)}`)), ASKED);
});

/** An address of so many characters, all of it spelled so that no server reads another one. */
const addressOf = (length: number, start = "https://www.zara.com/cart?q=") => start + "a".repeat(length - start.length);
const LONGEST = 65_536;

test("an address over 65,536 characters meets each deny and ask rule for its site, and no allow rule", async () => {
  const [read, tooLong] = [visit(addressOf(LONGEST)), visit(addressOf(LONGEST + 1))];
  const elsewhere = { urlPatterns: ["https://www.zara.com/pay*"] };
  assert.deepEqual([await denyRule(elsewhere, read), await denyRule(elsewhere, tooLong)], [ASKED, DENIED]);
  const ask = [{ tool: "browser", ...elsewhere }];
  assert.deepEqual([await outcome({ ask }, read), await outcome({ ask }, tooLong)], [ASKED, "ask ask[0]"]);
  for (const rule of [{ hosts: ["www.zara.com"] }, { urlPatterns: ["https://www.zara.com/*"] }]) {
    assert.deepEqual([await allowRule(rule, read), await allowRule(rule, tooLong)], [ALLOWED, ASKED]);
    assert.equal(await denyRule(rule, tooLong), DENIED);
  }
  // Nor does an allow rule that names only a method or a partition.
  const get = { method: "GET", partition: "public" } as const;
  for (const rule of [{ methods: ["GET"] }, { partition: "public" }] as const) {
    assert.equal(await allowRule(rule, visit(addressOf(LONGEST), get)), ALLOWED);
    assert.equal(await allowRule(rule, visit(addressOf(LONGEST + 1), get)), ASKED);
  }
});

test("the addresses of one call share the limit", async () => {
  const visitAll = (urls: unknown[]) => call("browser", { web: { urls } });
  const half = addressOf(LONGEST / 2);
  const other = (length: number) => addressOf(length, "https://other.test/");
  const [read, tooLong] = [visitAll([half, other(LONGEST / 2)]), visitAll([half, other(LONGEST / 2 + 1)])];
  for (const host of ["www.zara.com", "other.test"]) {
    const urlPatterns = [`https://${host}/pay*`];
    assert.deepEqual(
      [await denyRule({ urlPatterns }, read), await denyRule({ urlPatterns }, tooLong)],
      [ASKED, DENIED],
    );
  }
  assert.equal(await denyRule({ urlPatterns: ["https://evil.test/*"] }, tooLong), ASKED);
  const hosts = ["www.zara.com", "other.test"];
  assert.deepEqual([await allowRule({ hosts }, read), await allowRule({ hosts }, tooLong)], [ALLOWED, ASKED]);
  const many = Array.from({ length: 30 }, () => addressOf(2185));
  assert.deepEqual(
    [await allowRule({ hosts }, visitAll(many.slice(1))), await allowRule({ hosts }, visitAll(many))],
    [ALLOWED, ASKED],
  );
});

test("an address over the limit leaves the rules for other sites alone, unless its host can't be read", async () => {
  const tooLong = visit(addressOf(LONGEST + 1), { method: "GET" });
  for (const rule of [
    { hosts: ["evil.test"] },
    { urlPatterns: ["https://evil.test/*"] },
    { urlPatterns: ["https://evil.test"] },
    { hosts: ["www.zara.com"], methods: ["POST"] },
  ]) {
    assert.equal(await denyRule(rule, tooLong), ASKED, JSON.stringify(rule));
  }
  // The host stands at the end of the address, after user info that looks like another host.
  const hidden = `https://www.zara.com${"a".repeat(LONGEST)}@evil.test/`;
  assert.equal(await denyRule({ hosts: ["evil.test"] }, visit(hidden)), DENIED);
  assert.equal(await denyRule({ hosts: ["evil.test"] }, visit("a".repeat(LONGEST + 1))), DENIED);
});

test("the limit counts the characters that the host's function returned", async () => {
  const urlPatterns = ["https://www.zara.com/pay*"];
  const start = "https://www.zara.com/";
  // Longer once it is encoded, and still read.
  assert.equal(await denyRule({ urlPatterns }, visit(start + "é".repeat(LONGEST - start.length))), ASKED);
  // Shorter once it is decoded, or once its fragment is dropped, and still too long.
  assert.equal(await denyRule({ urlPatterns }, visit(start + "%61".repeat(LONGEST / 3))), DENIED);
  assert.equal(await denyRule({ urlPatterns }, visit(`${ZARA}#${"a".repeat(LONGEST)}`)), DENIED);
});

test("an address is decoded and split once, however many patterns and rules it is compared with", async () => {
  const url = `https://s.test/${"中".repeat(5000)}?${"q=%78&".repeat(1000)}`;
  /** How often a decision works through a text as long as the address, for so many patterns in each kind of rule. */
  const passesFor = async (patterns: number) => {
    const urlPatterns = Array.from({ length: patterns }, (_, n) => `https://s.test/*?z${n}=1&y=2`);
    const rules = [
      { tool: "browser", urlPatterns },
      { tool: "*", urlPatterns },
    ];
    const spies = (["replace", "split", "toUpperCase"] as const).map((name) => vi.spyOn(String.prototype, name));
    try {
      assert.equal(await outcome({ deny: rules, ask: rules, allow: rules }, visit(url)), ASKED);
      const texts = spies.flatMap((spy) => spy.mock.contexts.map(String));
      return texts.filter((text) => text.length > 4000).length;
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  };
  const forOne = await passesFor(1);
  assert.ok(forOne > 0);
  assert.equal(await passesFor(20), forOne);
});

test("an address over the limit is not searched, so its length adds no steps", async () => {
  // Every part of the address holds the pattern's `q=`, so a search compares each part.
  const urlPatterns = [`https://www.zara.com/cart?${Array.from({ length: 200 }, () => "q=*x*y*").join("&")}`];
  const stepsFor = async (parts: number) => {
    const url = `${ZARA}?${Array.from({ length: parts }, (_, n) => `q=%78x${n}`).join("&")}`;
    const steps = vi.spyOn(String.prototype, "startsWith");
    try {
      const decided = await denyRule({ urlPatterns }, visit(url));
      return { decided, steps: steps.mock.calls.length };
    } finally {
      steps.mockRestore();
    }
  };
  const [read, tooLong, farTooLong] = [await stepsFor(1000), await stepsFor(8000), await stepsFor(80_000)];
  assert.equal(read.decided, ASKED);
  assert.ok(read.steps > 1000, `a search takes ${read.steps} steps`);
  assert.deepEqual([tooLong.decided, farTooLong.decided], [DENIED, DENIED]);
  assert.equal(farTooLong.steps, tooLong.steps);
  assert.ok(tooLong.steps < 1000, `no search takes ${tooLong.steps} steps`);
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
    { hosts: ["s.test:008443"] },
    { urlPatterns: ["https://s.test:008443/*"] },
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
