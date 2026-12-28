import assert from "node:assert/strict";
import {
  headerSecretParts,
  REDACTED,
  scrubCutString,
  scrubString,
  scrubValue,
  secretForms,
} from "@buildanagent/agent-safety/secrets";
import { test } from "vitest";

const SECRET = "live-credential-9f8e7d6c5b4a39281706";

test("a secret is replaced in each form a copy of it takes", () => {
  const odd = 'p@ss"w/rd+=value\\x';
  // `btoa()` keeps this test free of Node's Buffer, so it runs on Cloudflare's runtime too.
  const base64 = btoa(odd).replace(/=+$/, "");
  const forms = [
    odd,
    encodeURIComponent(odd),
    JSON.stringify(odd).slice(1, -1),
    base64,
    base64.replaceAll("+", "-").replaceAll("/", "_"),
  ];
  for (const form of forms) assert.equal(scrubString(`x ${form} y`, [odd]), `x ${REDACTED} y`);
});

test("a secret inside longer base64 leaves none of its own groups", () => {
  for (const prefix of ["user:", "x-access-token:", "a:"]) {
    const encoded = btoa(`${prefix}${SECRET}:and-more`);
    const start = Math.ceil(prefix.length / 3) * 4;
    assert.ok(!scrubString(encoded, [SECRET]).includes(encoded.slice(start, start + 16)), prefix);
  }
});

test("the longest secret goes first, and an empty one is ignored", () => {
  assert.equal(scrubString("abcdefgh-LONGER-abcdefgh", ["abcdefgh", "abcdefgh-LONGER-abcdefgh", ""]), REDACTED);
  assert.equal(scrubString("nothing to hide", [""]), "nothing to hide");
  assert.deepEqual(secretForms(["", ""]), []);
});

/** A secret as the runtime's own URL code writes it, so the test follows whatever the runtime does. */
function inUrl(write: (url: URL) => void): string {
  const url = new URL("https://shop.example/");
  write(url);
  return url.href;
}

test("a secret is found in every way that a URL spells it", () => {
  const odd = "p@ss wörd/+1!'(x)^y&z=\"#?{}";
  const spellings = [
    inUrl((url) => url.searchParams.set("q", odd)),
    inUrl((url) => {
      url.search = `?q=${odd}`;
    }),
    inUrl((url) => {
      url.pathname = `/q/${odd}`;
    }),
    `https://shop.example/?q=${encodeURIComponent(odd)}`,
    `https://shop.example/?q=${encodeURI(odd)}`,
    `https://shop.example/?q=${encodeURIComponent(odd).replaceAll("%20", "+")}`,
  ];
  for (const spelling of spellings) {
    const lowerHex = spelling.replace(/%[0-9A-F]{2}/g, (escaped) => escaped.toLowerCase());
    for (const url of [spelling, lowerHex]) {
      assert.match(scrubString(url, [odd]), /^https:\/\/shop\.example\/(\?q=|q\/)\[REDACTED\]$/, url);
    }
  }
});

test("a secret is found as the password, the user name or the fragment of a URL", () => {
  const odd = "p@ss&word=1 it's`x`{y}^|[z]:;/?#$,+";
  const database = new URL("postgres://app:x@db.example/main");
  database.password = odd;
  assert.equal(scrubString(database.href, [odd]), `postgres://app:${REDACTED}@db.example/main`);
  database.username = odd;
  assert.equal(scrubString(database.href, [odd]), `postgres://${REDACTED}:${REDACTED}@db.example/main`);
  const inFragment = inUrl((url) => {
    url.hash = `key=${odd}`;
  });
  assert.equal(scrubString(inFragment, [odd]), `https://shop.example/#key=${REDACTED}`);
});

test("a secret is found in the query of an address that isn't a web address", () => {
  const odd = "it's `my` key";
  const database = new URL("postgres://db.example/main");
  database.search = `?password=${odd}`;
  assert.equal(scrubString(database.href, [odd]), `postgres://db.example/main?password=${REDACTED}`);
});

test("a backslash that a path turns into a slash hides no secret", () => {
  const url = inUrl((shop) => {
    shop.pathname = "/q/domain\\user-key";
  });
  assert.equal(scrubString(url, ["domain\\user-key"]), `https://shop.example/q/${REDACTED}`);
});

test("overlapping secrets are removed together, and neighbours each get their mark", () => {
  assert.equal(scrubString("x abcdefghi y", ["abcdef", "defghi"]), `x ${REDACTED} y`);
  assert.equal(scrubString("x ababa y", ["aba"]), `x ${REDACTED} y`);
  assert.equal(scrubString("onetwo", ["one", "two"]), REDACTED + REDACTED);
});

test("a secret never matches inside the mark of another", () => {
  assert.equal(scrubString("key-12345", ["key-12345", "RED"]), REDACTED);
});

test("a cut text loses the start of a secret at its end", () => {
  assert.equal(scrubCutString(`page ${SECRET.slice(0, 12)}`, [SECRET]), "page ");
  assert.equal(scrubString(`page ${SECRET.slice(0, 12)}`, [SECRET]), `page ${SECRET.slice(0, 12)}`);
  assert.equal(scrubCutString(`${SECRET} page`, [SECRET]), `${REDACTED} page`);
});

test("a cut text keeps no rest of a secret that overlaps another", () => {
  const secrets = ["abcdefgh", "efghijkl"];
  assert.equal(scrubCutString("x abcdefghijkl y", secrets), `x ${REDACTED} y`);
  // The cut split the second secret, whose start lies inside the first one.
  assert.equal(scrubCutString("x abcdefghij", secrets), `x ${REDACTED}`);
  // A whole secret inside the start of a longer one goes with it.
  assert.equal(scrubCutString("x a-long-key", ["a-long-key-and-more", "long"]), "x ");
});

test("a header value counts as a secret whole and without its scheme", () => {
  assert.deepEqual(headerSecretParts([`Bearer ${SECRET}`]), [`Bearer ${SECRET}`, SECRET]);
  // A short token would redact ordinary text, so only the whole value counts.
  assert.deepEqual(headerSecretParts(["Basic abc"]), ["Basic abc"]);
});

test("a value is copied with the secret replaced in every string and key", () => {
  const value = { list: [`key=${SECRET}`, 7, null, true], [SECRET]: { deeper: SECRET } };
  const before = JSON.stringify(value);
  assert.deepEqual(scrubValue(value, [SECRET]), {
    list: [`key=${REDACTED}`, 7, null, true],
    [REDACTED]: { deeper: REDACTED },
  });
  assert.equal(JSON.stringify(value), before);
});

// A URL writes its host in lower case, so a secret in a host can lose its capitals there.
const MIXED = "SeCrEtTok123";

test("a secret is found in lower case in the host of an address", () => {
  const url = new URL(`https://${MIXED}.shop.example/${MIXED}`).href;
  assert.equal(url, "https://secrettok123.shop.example/SeCrEtTok123");
  assert.equal(scrubString(url, [MIXED]), `https://${REDACTED}.shop.example/${REDACTED}`);
  for (const [text, clean] of [
    ["see (https://a.secrettok123.example:8443)", `see (https://a.${REDACTED}.example:8443)`],
    ["postgres://app:it's@db.secrettok123.example/x", `postgres://app:it's@db.${REDACTED}.example/x`],
    ["https://a.example/ https://secrettok123.example", `https://a.example/ https://${REDACTED}.example`],
  ] as const) {
    assert.equal(scrubString(text, [MIXED]), clean);
  }
});

test("a secret is found in lower case in the host of an address inside another address", () => {
  const url = new URL("https://accounts.example/authorize");
  url.searchParams.set("redirect_uri", `https://secrettok123.shop.example/done?next=secrettok123`);
  url.searchParams.set("scope", "secrettok123");
  const inner = `https%3A%2F%2F${REDACTED}.shop.example%2Fdone%3Fnext%3Dsecrettok123`;
  const clean = `https://accounts.example/authorize?redirect_uri=${inner}&scope=secrettok123`;
  assert.equal(scrubString(url.href, [MIXED]), clean);
  assert.equal(
    scrubString(url.href.replaceAll("%3A%2F%2F", "%3a%2f%2f"), [MIXED]),
    clean.replace("%3A%2F%2F", "%3a%2f%2f"),
  );
});

test("a secret in lower case stays everywhere but in the host of an address", () => {
  const texts = [
    "secrettok123",
    "secrettok123.shop.example",
    "https://shop.example/secrettok123?q=secrettok123#secrettok123",
    "https://secrettok123:secrettok123@shop.example/",
    '{"url":"https://shop.example","word":"secrettok123"}',
    "https://shop.example secrettok123",
    "a // secrettok123 : / secrettok123",
  ];
  for (const text of texts) assert.equal(scrubString(text, [MIXED]), text);
  assert.equal(
    scrubString("the Apple is an apple at https://apple.example/apple", ["Apple"]),
    `the ${REDACTED} is an apple at https://${REDACTED}.example/apple`,
  );
});

test("a secret in a host is found in a plain value and in a cut text", () => {
  assert.deepEqual(
    scrubValue({ "https://secrettok123.example": ["https://secrettok123.example/a", "secrettok123"] }, [MIXED]),
    {
      [`https://${REDACTED}.example`]: [`https://${REDACTED}.example/a`, "secrettok123"],
    },
  );
  assert.equal(
    scrubCutString("https://secrettok123.example/a secrett", [MIXED]),
    `https://${REDACTED}.example/a secrett`,
  );
  assert.equal(scrubCutString("https://a.example/ https://b.secrett", [MIXED]), "https://a.example/ https://b.");
});

test("a very long host is searched to its end", () => {
  const long = "a".repeat(20_000_000);
  for (const [start, end] of [
    ["https://", "/"],
    ["https://a.example/?u=https%3A%2F%2F", "%2F"],
  ] as const) {
    const text = `${start}${long}secrettok123${end}secrettok123`;
    // `assert.equal()` would print both texts when they differ.
    assert.ok(scrubString(text, [MIXED]) === `${start}${long}${REDACTED}${end}secrettok123`, start);
    assert.ok(scrubString(`${start}${long}`, [MIXED]) === `${start}${long}`, start);
  }
});

test("each of many addresses in a row has a host of its own", () => {
  const plain = "https://ada:x@secrettok123.example,";
  const escaped = "https%3a%2f%2fsecrettok123.example%2F";
  assert.equal(
    scrubString(`${plain} ${escaped}${escaped}%3A%2F%2F%3A%2F%2Fsecrettok123`, [MIXED]),
    `${`${plain} ${escaped}${escaped}%3A%2F%2F%3A%2F%2Fsecrettok123`.replaceAll("secrettok123", REDACTED)}`,
  );
});
