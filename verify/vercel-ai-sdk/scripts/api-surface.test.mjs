// Run with `node --test scripts/api-surface.test.mjs`. A changed page or package must stop the check, not count as 0.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { diff, problemsIn, tableNames, typeMembers, withChunks } from "./api-surface.mjs";

const PAGE = `### Parameters

<PropertiesTable
  content={[
    {
      name: 'model',
      properties: [{ parameters: [{ name: 'nested' }] }],
    },
    {
      name: 'prompt',
    },
  ]}
/>
`;

const TYPES = `type Settings<T> = {
  model: string;
  /** @deprecated Use \`model\`. */
  engine?: string;
};
`;

const passingChecks = () => ({
  generateText: diff(["model"], ["model"]),
  stopHelpers: { isStepCount: true, isLoopFinished: true },
  agentDefaultStepCap: { documented: 20, actual: 20, match: true },
});

test("reads the top-level names of a documented table", () => {
  assert.deepEqual(tableNames(PAGE, "### Parameters"), ["model", "prompt"]);
});

test("stops when the docs heading is renamed", () => {
  assert.throws(() => tableNames(PAGE.replace("### Parameters", "### Options"), "### Parameters"), /not in the source/);
});

test("stops when the table has no names it can read", () => {
  assert.throws(() => tableNames(PAGE.replaceAll("name:", "title:"), "### Parameters"), /no names in the table/);
});

test("reads a type's members and which are deprecated", () => {
  assert.deepEqual(typeMembers(TYPES, "type Settings<"), { names: ["model", "engine"], deprecated: ["engine"] });
});

test("stops when a type's members are indented differently", () => {
  const reindented = TYPES.replace(/^ {2}/gm, "    ");
  assert.throws(() => typeMembers(reindented, "type Settings<"), /no members/);
});

test("reads the files that the entry file imports", async () => {
  const dir = await mkdtemp(join(tmpdir(), "api-surface-"));
  try {
    await writeFile(join(dir, "index.js"), 'import { a as b } from "./core-C1.js";\nexport { b };\n');
    await writeFile(join(dir, "core-C1.js"), "const a = 1;\n");
    assert.match(await withChunks(join(dir, "index.js"), ".js"), /const a = 1/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("reports nothing when the docs and the package agree", () => {
  assert.deepEqual(problemsIn(passingChecks()), []);
});

test("reports a documented option that the package lacks", () => {
  const checks = { ...passingChecks(), generateText: diff(["model", "gone"], ["model"]) };
  assert.deepEqual(problemsIn(checks), ["generateText: documented, but not in the package: gone"]);
});

test("reports a stop helper that is no longer exported", () => {
  const checks = { ...passingChecks(), stopHelpers: { isStepCount: true, isLoopFinished: false } };
  assert.deepEqual(problemsIn(checks), ["stopHelpers: isLoopFinished is not exported"]);
});

test("reports a default step cap that it could not read", () => {
  const checks = { ...passingChecks(), agentDefaultStepCap: { documented: 20, actual: Number.NaN, match: false } };
  assert.deepEqual(problemsIn(checks), ["agentDefaultStepCap: a value is missing (documented 20, actual NaN)"]);
});

test("reports a default step cap that differs from the docs", () => {
  const checks = { ...passingChecks(), agentDefaultStepCap: { documented: 20, actual: 10, match: false } };
  assert.deepEqual(problemsIn(checks), ["agentDefaultStepCap: documented 20, actual 10"]);
});
