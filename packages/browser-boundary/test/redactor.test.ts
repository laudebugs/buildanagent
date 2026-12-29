// The scrubber by itself: which texts of a snapshot it cleans, and which forms of a secret it finds.
import assert from "node:assert/strict";
import type { PageSnapshot } from "@buildanagent/browser-boundary";
import { describe, test } from "vitest";
import { redactSnapshot } from "../src/redactor.js";

const SECRET = 'p@ss"w/rd+=value';
const EVERY_FIELD_FILLED: PageSnapshot = {
  url: "https://shop.example/a",
  nodes: [{ ref: "e1", role: "textbox", name: "Note", value: "hello" }],
  isTruncated: false,
  obstacle: { kind: "oauth", externalUrl: "https://accounts.example/a" },
};

/** The snapshot with `text` added to every field that holds a text. */
function withText(text: string): PageSnapshot {
  const { url, nodes, obstacle } = EVERY_FIELD_FILLED;
  return {
    url: url + text,
    nodes: nodes.map(({ ref, role, name, value }) => ({
      ref: ref + text,
      role: role + text,
      name: name + text,
      value: `${value}${text}`,
    })),
    isTruncated: false,
    obstacle: { kind: "oauth", externalUrl: `${obstacle?.externalUrl}${text}` },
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
