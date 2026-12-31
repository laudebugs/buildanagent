// Run with `node --test scripts/documented-functions.test.mjs`: which names count as documented functions.
import assert from "node:assert/strict";
import test from "node:test";
import { documentedFunctions } from "./documented-functions.mjs";

test("reads a function from its heading", () => {
  assert.deepEqual(documentedFunctions("### `query()`\n\nRuns the agent.\n"), ["query"]);
});

test("reads every function from a function table", () => {
  const section = `### Alpha functions

| Function | Description |
| :- | :- |
| \`copyTranscriptForFork()\` | Use it in place of [\`forkSession()\`](#forksession) |
| \`readUsageStats()\` | Counts sessions |`;
  assert.deepEqual(documentedFunctions(section), ["copyTranscriptForFork", "readUsageStats"]);
});

test("reads a function whose name in the table is a link", () => {
  const section = `| Function | Description |
| :- | :- |
| [\`forkSession()\`](#forksession) | Copies a session |
`;
  assert.deepEqual(documentedFunctions(section), ["forkSession"]);
});

test("reads headings and tables with CRLF line endings", () => {
  const section = [
    "### `query()`",
    "",
    "| Function | Description |",
    "| :- | :- |",
    "| `readUsageStats()` | Counts sessions |",
    "| `loadRemoteControlHost()` | Serves folders |",
    "",
  ].join("\r\n");
  assert.deepEqual(documentedFunctions(section), ["query", "readUsageStats", "loadRemoteControlHost"]);
});

test("ignores tables of parameters and methods", () => {
  const section = `### \`query()\`

| Parameter | Type |
| :- | :- |
| \`prompt\` | \`string\` |

| Method | Description |
| :- | :- |
| \`interrupt()\` | Stops the query |
`;
  assert.deepEqual(documentedFunctions(section), ["query"]);
});

test("a function table ends at the first line that is not a row", () => {
  const section = `| Function | Description |
| :- | :- |
| \`readUsageStats()\` | Counts sessions |

| Method | Description |
| :- | :- |
| \`interrupt()\` | Stops the query |
`;
  assert.deepEqual(documentedFunctions(section), ["readUsageStats"]);
});

test("lists a function once when it has a heading and a table row", () => {
  const section = `### \`query()\`

| Function | Description |
| :- | :- |
| \`query()\` | Runs the agent |
`;
  assert.deepEqual(documentedFunctions(section), ["query"]);
});
