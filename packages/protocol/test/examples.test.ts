// Runs the examples in examples/: the quick start, reading a chunked stream, reading a session file, and writing
// requests and reading replies. Each one takes its input from the test and sends nothing anywhere.
import assert from "node:assert/strict";
import { DEFAULT_MAX_LINE_BYTES, decode, isProtocolError, type ServerMessage } from "@buildanagent/protocol";
import { test } from "vitest";
import { checkExampleOutput } from "../../../scripts/example-output.js";
import { describeServerMessage, requestLines } from "../examples/client-requests.js";
import { initializeLine, readInitializeAnswer } from "../examples/quick-start.js";
import { summarizeSession } from "../examples/read-session-file.js";
import { readStream } from "../examples/read-stream.js";
import { FIXTURES } from "./fixtures.js";
import { NOTIFICATIONS, RESPONSES } from "./protocol-fixtures.js";

const bytes = (text: string) => new TextEncoder().encode(text);

test("a stream cut mid-line and mid-character reads whole, and each bad line is reported once", () => {
  const answer = { jsonrpc: "2.0", id: 1, result: { session: "é", head: null } };
  const text = `${JSON.stringify(answer)}\n{not json\n{"id":2}\n${JSON.stringify(NOTIFICATIONS[0])}\n{"jsonrpc":"2.0","method":"x"`;
  const all = bytes(text);
  // Cut inside the two-byte "é" and inside the last, unfinished line.
  const cut = all.indexOf(0xc3) + 1;
  const reading = readStream([all.subarray(0, cut), all.subarray(cut, all.length - 5), all.subarray(all.length - 5)]);
  assert.deepEqual(reading.messages, [answer, NOTIFICATIONS[0]]);
  assert.deepEqual(reading.refused, ["invalid_json", "invalid_request", "unterminated_line"]);
});

test("a line that is a JSON string holding an envelope is refused, not read a second time", () => {
  const envelope = JSON.stringify({ jsonrpc: "2.0", method: "event", params: {} });
  const reading = readStream([bytes(`${JSON.stringify(envelope)}\n`)]);
  assert.deepEqual(reading.messages, []);
  assert.deepEqual(reading.refused, ["invalid_request"]);
});

test("a line over the framer's bound is skipped and reported once, and the lines after it still read", () => {
  const long = bytes(`${"x".repeat(DEFAULT_MAX_LINE_BYTES + 10)}\n`);
  const half = Math.floor(long.length / 2);
  const reading = readStream([
    bytes(`${JSON.stringify(NOTIFICATIONS[0])}\n`),
    long.subarray(0, half),
    long.subarray(half),
    bytes(`${JSON.stringify(NOTIFICATIONS[1])}\n`),
  ]);
  assert.deepEqual(reading.messages, [NOTIFICATIONS[0], NOTIFICATIONS[1]]);
  assert.deepEqual(reading.refused, ["line_too_long"]);
});

test("a line that ends in CRLF reads like one that ends in LF", () => {
  const text = `${JSON.stringify(NOTIFICATIONS[0])}\r\n${JSON.stringify(NOTIFICATIONS[1])}\r\n`;
  const reading = readStream([bytes(text)]);
  assert.deepEqual(reading.messages, [NOTIFICATIONS[0], NOTIFICATIONS[1]]);
  assert.deepEqual(reading.refused, []);
});

const toFile = (entries: readonly unknown[]) => entries.map((entry) => JSON.stringify(entry)).join("\n");

test("a session file's entries are counted by type, and a line that is not an entry is reported by number", () => {
  const file = `${toFile(FIXTURES.slice(0, 3))}\n\nnot an entry\n${toFile(FIXTURES.slice(3, 5))}\n`;
  const summary = summarizeSession(file);
  assert.deepEqual(summary.counts, { session_header: 1, turn_start: 1, message_block: 2, message_end: 1 });
  assert.deepEqual(summary.unreadableLines, [5]);
});

test("a session header from a newer format ends the read", () => {
  const newer = { ...FIXTURES[0], formatVersion: 2 };
  assert.throws(
    () => summarizeSession(toFile([newer, FIXTURES[1]])),
    (error) => isProtocolError(error) && error.code === "unsupported_format_version",
  );
});

test("the request lines are two valid requests with their ids, ready to write", () => {
  const [create, start] = requestLines("/work", "s1", "Hi");
  assert.ok(create?.endsWith("\n") && start?.endsWith("\n"));
  assert.deepEqual(decode(create), {
    jsonrpc: "2.0",
    id: 1,
    method: "session/create",
    params: { session: "s1", cwd: "/work" },
  });
  assert.deepEqual(decode(start), {
    jsonrpc: "2.0",
    id: 2,
    method: "turn/start",
    params: { session: "s1", input: [{ type: "text", text: "Hi" }] },
  });
});

test("each kind of server message is described by what it asks of the client", () => {
  const request: ServerMessage = {
    jsonrpc: "2.0",
    id: "sr-1",
    method: "tool/call",
    params: { session: "s1", callId: "c1", tool: "t", input: {} },
  };
  const answers = [
    ...[...RESPONSES]
      .reverse()
      .slice(0, 3)
      .map((message) => describeServerMessage(message as ServerMessage)),
    describeServerMessage(request),
    ...NOTIFICATIONS.slice(-3).map((message) => describeServerMessage(message as ServerMessage)),
  ];
  assert.deepEqual(answers, [
    "error -32700: a line is not valid JSON",
    "error -32002: another writer holds the session",
    "error -32001: the queue is full",
    "the server asks tool/call",
    "turn t1 ended: done",
    "turn t2 ended: error",
    "request sr-4 withdrawn",
  ]);
  assert.equal(describeServerMessage(NOTIFICATIONS[0] as ServerMessage), "event 0");
  assert.equal(describeServerMessage(RESPONSES[0] as ServerMessage), "answer to request 0");
});

test("a CRLF session file counts its entries and numbers its unreadable lines", () => {
  const file = `${toFile(FIXTURES.slice(0, 2))}\nnot an entry\n${toFile(FIXTURES.slice(2, 3))}\n`.replaceAll(
    "\n",
    "\r\n",
  );
  const summary = summarizeSession(file);
  assert.deepEqual(summary.counts, { session_header: 1, turn_start: 1, message_block: 1 });
  assert.deepEqual(summary.unreadableLines, [3]);
});

const INITIALIZE_LINE =
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"my-editor","version":"1.0.0"},"capabilities":[]}}\n';

test("the quick start writes initialize as one line, the one the CLI transcript sends", () => {
  assert.equal(initializeLine("my-editor", "1.0.0"), INITIALIZE_LINE);
});

test("the quick start reads the server's answer to initialize, whatever else the stream holds before it", () => {
  const result = {
    serverInfo: { name: "buildanagent", version: "0.0.0", sdkVersion: "1.0.0", specVersion: "v1" },
    capabilities: ["abort_v1"],
    experimental: ["session/fork"],
    pending: [],
  };
  const output = `${JSON.stringify(NOTIFICATIONS[0])}\n${JSON.stringify({ jsonrpc: "2.0", id: 1, result })}\n`;
  assert.deepEqual(readInitializeAnswer(bytes(output)), result);
});

test("the quick start refuses an error answer, a stream with no answer and a line that is not a message", () => {
  const refused = JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32600, message: "no" } });
  assert.throws(() => readInitializeAnswer(bytes(`${refused}\n`)), /the server refused initialize: no/);
  assert.throws(() => readInitializeAnswer(bytes(`${JSON.stringify(NOTIFICATIONS[0])}\n`)), /wrote no answer/);
  assert.throws(
    () => readInitializeAnswer(bytes("{not json\n")),
    (error) => isProtocolError(error) && error.code === "invalid_json",
  );
});

// The docs show what these examples write beside their code, so each output is compared with its file in
// examples/output/ (scripts/example-output.ts).
test("the quick start's initialize line is the output its page shows", () => {
  checkExampleOutput(
    new URL("../examples/output/quick-start.txt", import.meta.url),
    initializeLine("my-editor", "1.0.0"),
  );
});

test("the two request lines are the output the messages page shows", () => {
  const lines = requestLines("/work/shop", "s1", "Why does the login test fail?");
  checkExampleOutput(new URL("../examples/output/client-requests.txt", import.meta.url), lines.join(""));
});
