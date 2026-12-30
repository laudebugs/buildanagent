// The scrubber by itself: which texts of a snapshot it cleans, and which forms of a secret it finds.
import assert from "node:assert/strict";
import type { PageSnapshot } from "@buildanagent/browser-boundary";
import { describe, test } from "vitest";
import { cleanedError, redactSnapshot } from "../src/redactor.js";

const SECRET = 'p@ss"w/rd+=value';
const EVERY_FIELD_FILLED: PageSnapshot = {
  url: "https://shop.example/a",
  nodes: [{ ref: "e1", role: "textbox", name: "Note", value: "hello" }],
  isTruncated: false,
  obstacles: [
    { kind: "oauth", externalUrl: "https://accounts.example/a" },
    { kind: "payment", externalUrl: "https://pay.example/a" },
  ],
};

/** The snapshot with `text` added to every field that holds a text. */
function withText(text: string): PageSnapshot {
  const { url, nodes, obstacles } = EVERY_FIELD_FILLED;
  return {
    url: url + text,
    nodes: nodes.map(({ ref, role, name, value }) => ({
      ref: ref + text,
      role: role + text,
      name: name + text,
      value: `${value}${text}`,
    })),
    isTruncated: false,
    obstacles: obstacles.map(({ kind, externalUrl }) => ({ kind, externalUrl: `${externalUrl}${text}` })),
  };
}

describe("a known secret", () => {
  test.each([
    ["as written", SECRET],
    ["percent-encoded", encodeURIComponent(SECRET)],
    ["in base64", btoa(SECRET).replace(/=+$/, "")],
  ])("is replaced in every field, %s", (_form, text) => {
    assert.deepEqual(redactSnapshot(withText(text), [SECRET]), withText("[REDACTED]"));
  });

  test("that is a field's own name leaves the snapshot's shape alone", () => {
    const { nodes } = redactSnapshot(EVERY_FIELD_FILLED, ["value", "nodes", "Note"]);
    assert.deepEqual(nodes, [{ ref: "e1", role: "textbox", name: "[REDACTED]", value: "hello" }]);
  });
});

test("a snapshot without secrets comes back equal, and the original stays as it is", () => {
  const original = structuredClone(EVERY_FIELD_FILLED);
  assert.deepEqual(redactSnapshot(original, [SECRET, ""]), EVERY_FIELD_FILLED);
  redactSnapshot(original, ["hello"]);
  assert.deepEqual(original, EVERY_FIELD_FILLED);
});

test("a password field keeps its mark and loses its value, and an ordinary field keeps both", () => {
  const nodes = [
    { ref: "e1", role: "textbox", name: "Password", value: "anything", isPassword: true },
    { ref: "e2", role: "textbox", name: "Email", value: "ada@example.com", isPassword: false },
  ];
  assert.deepEqual(redactSnapshot({ ...EVERY_FIELD_FILLED, nodes }, []).nodes, [
    { ref: "e1", role: "textbox", name: "Password", isPassword: true },
    { ref: "e2", role: "textbox", name: "Email", value: "ada@example.com", isPassword: false },
  ]);
});

test("the sites of the frames around an element are cleaned too", () => {
  const nodes = [{ ref: "e1", role: "textbox", name: "Note", frames: ["https://hunter2.example", "null"] }];
  assert.deepEqual(redactSnapshot({ ...EVERY_FIELD_FILLED, nodes }, ["hunter2"]).nodes[0]?.frames, [
    "https://[REDACTED].example",
    "null",
  ]);
});

describe("the code of a cleaned error", () => {
  const codeOf = (error: Error, secrets = ["hunter", SECRET]) =>
    (cleanedError(error, secrets) as { readonly code?: unknown }).code;
  const errorWith = (code: unknown) => Object.assign(new Error("failed"), { code });

  test.each(["keychain_refused", "ENOENT", "ERR_INVALID_ARG_TYPE", "x".repeat(40)])("stays when it is %s", (code) => {
    assert.equal(codeOf(errorWith(code)), code);
  });

  test.each<[string, unknown]>([
    ["a secret", "hunter"],
    ["a word with a secret in it", "bad_hunter_code"],
    ["a secret in capitals", "BAD_HUNTER"],
    ["a secret in base64", "aHVudGVy"],
    ["a sentence", "keychain refused"],
    ["a text with a line break at its end", "ENOENT\n"],
    ["a word with a digit", "hunger2"],
    ["empty", ""],
    ["longer than 40 characters", "x".repeat(41)],
    ["a number", 42],
    ["an object", { toString: () => "ENOENT" }],
  ])("is dropped when it is %s", (_name, code) => {
    assert.ok(!("code" in cleanedError(errorWith(code), ["hunter"])));
  });

  test("is dropped when the secret has capitals and the code doesn't", () => {
    assert.equal(codeOf(errorWith("bad_hunter"), ["HunTer"]), undefined);
  });

  test("is missing when the error had none", () => {
    assert.ok(!("code" in cleanedError(new Error("failed"), [SECRET])));
  });

  test("is missing when it can't be read, and the message stays", () => {
    const error = Object.defineProperty(new Error("failed"), "code", {
      get: () => {
        throw new Error(SECRET);
      },
    });
    assert.equal(codeOf(error), undefined);
    assert.equal(cleanedError(error, [SECRET]).message, "failed");
  });

  test("is read once, so it can't change after the check", () => {
    let reads = 0;
    const error = Object.defineProperty(new Error("failed"), "code", {
      get: () => (reads++ === 0 ? "ENOENT" : "hunter"),
    });
    assert.equal(codeOf(error), "ENOENT");
  });
});
