// Tests for lib/zip.mjs, the starter zips' writer: the same files give the same bytes in any order, and the result
// reads back through stage-dist.mjs's strict reader with every byte intact. Run with `node --test scripts/*.test.mjs`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zip } from "./lib/zip.mjs";
import { readEntries, readEntry } from "./stage-dist.mjs";

const FILES = [
  ["starter/package.json", '{"name":"starter"}\n'],
  ["starter/verify/pi/examples/01-hello.ts", "console.log('hello');\n".repeat(50)],
  ["starter/README.md", "# Starter\n"],
];

test("the same files give the same bytes, whatever order they come in", () => {
  const a = zip(new Map(FILES));
  const b = zip(new Map([...FILES].reverse()));
  assert.deepEqual(a, b);
});

test("entries are sorted, plain files, and read back byte for byte", () => {
  const archive = zip(new Map(FILES));
  const entries = readEntries(archive, { required: [] });
  assert.deepEqual(
    entries.map((entry) => entry.path),
    FILES.map(([name]) => name).sort(),
  );
  for (const entry of entries) {
    const expected = FILES.find(([name]) => name === entry.path)?.[1];
    assert.equal(readEntry(archive, entry).toString("utf8"), expected);
  }
});

test("a path that would leave the folder is refused", () => {
  for (const name of ["/abs.txt", "a/../b.txt", "a\\b.txt", "a//b.txt"]) {
    assert.throws(() => zip(new Map([[name, "x"]])), /not a relative path/, name);
  }
});
