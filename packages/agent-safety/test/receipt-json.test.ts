// The writer that receipts use: the same text as canonicalJson(), at any depth, and names that never replace another.
import assert from "node:assert/strict";
import { isSafetyError } from "@buildanagent/agent-safety";
import { test } from "vitest";
import { canonicalJson } from "../src/hash.js";
import { plainCopy, receiptJson, repairedCopy } from "../src/receipt-json.js";

const refusal = (write: () => unknown): string => {
  try {
    write();
  } catch (error) {
    assert.ok(isSafetyError(error), String(error));
    assert.equal(error.code, "invalid_input");
    return error.message;
  }
  throw new assert.AssertionError({ message: "nothing was refused" });
};

test("the text is the one that canonicalJson() writes", () => {
  const shared = { twice: true };
  const samples: unknown[] = [
    null,
    "",
    'a "quoted" \\ line\n\u2028 😀',
    -0,
    1e21,
    5e-324,
    [],
    {},
    [[], {}, [null]],
    { b: 1, a: [true, false], "10": 1, "9": 2, "": 0, é: 1, "😀": 1, "\ufb33": 1 },
    { left: undefined, kept: null },
    [shared, shared, { shared }],
    Object.assign(Object.create(null), { bare: 1 }),
    JSON.parse('{"__proto__":{"a":1},"constructor":2}'),
  ];
  for (const sample of samples) assert.equal(receiptJson(sample), canonicalJson(sample));
});

test("a value without a JSON form is refused with its path", () => {
  const cycle: { list: unknown[] } = { list: [0] };
  cycle.list.push(cycle);
  const refused: [unknown, RegExp][] = [
    [undefined, /at \$ is undefined/],
    [{ a: [1, { b: Number.NaN }] }, /at \$\.a\[1\]\.b is NaN/],
    [[1, undefined], /at \$\[1\] is undefined/],
    // biome-ignore lint/suspicious/noSparseArray: a hole is what this case is about.
    [[1, , 3], /at \$\[1\] is undefined/],
    [{ n: 1n }, /at \$\.n is a bigint/],
    [{ at: new Date(0) }, /at \$\.at is an object that isn't plain/],
    [["\ud800"], /at \$\[0\] holds a lone surrogate/],
    [{ "\ud800": 1 }, /has a lone surrogate in its name/],
    [cycle, /at \$\.list\[1\] refers back/],
  ];
  for (const [value, message] of refused) {
    assert.match(
      refusal(() => receiptJson(value)),
      message,
    );
    refusal(() => canonicalJson(value));
  }
});

test("a list is read by its indexes, and no further than its first hole", () => {
  const list = [1, 2];
  list[Symbol.iterator] = () => [9][Symbol.iterator]();
  assert.equal(receiptJson(list), "[1,2]");
  assert.match(
    refusal(() => receiptJson(new Array(4_000_000_000))),
    /at \$\[0\] is undefined/,
  );
});

test("a copy reads each property once and keeps a property named __proto__", () => {
  let reads = 0;
  const source = {
    get price() {
      reads += 1;
      return reads;
    },
  };
  assert.deepEqual(plainCopy(source), { price: 1 });
  assert.equal(reads, 1);
  assert.equal(JSON.stringify(plainCopy(JSON.parse('{"__proto__":1}'))), '{"__proto__":1}');
});

test("a repaired copy changes only broken characters", () => {
  const source = { "\ud800": "a\udc00", "\ufffd#1": "intact", deep: [{ "x\ud800": 1, x: 2 }] };
  assert.deepEqual(repairedCopy(source), {
    "\ufffd#2": "a\ufffd",
    "\ufffd#1": "intact",
    deep: [{ "x\ufffd#1": 1, x: 2 }],
  });
  assert.match(
    refusal(() => repairedCopy([Number.NaN])),
    /is NaN/,
  );
});
