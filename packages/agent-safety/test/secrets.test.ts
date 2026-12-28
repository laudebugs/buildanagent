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

test("a cut text loses the start of a secret at its end", () => {
  assert.equal(scrubCutString(`page ${SECRET.slice(0, 12)}`, [SECRET]), "page ");
  assert.equal(scrubString(`page ${SECRET.slice(0, 12)}`, [SECRET]), `page ${SECRET.slice(0, 12)}`);
  assert.equal(scrubCutString(`${SECRET} page`, [SECRET]), `${REDACTED} page`);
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
