// The harness's version reaches both places a client or a log can read it: `initialize`'s `serverInfo.version`, and
// the `harnessVersion` of the header on each session the CLI starts.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { runCli } from "@buildanagent/cli";
import { HARNESS_VERSION } from "@buildanagent/harness";
import { afterEach, test } from "vitest";
import { cli, reply, scripted, stateDir, terminal } from "./cli-helpers.js";

let cleanup: () => void = () => undefined;
afterEach(() => cleanup());

test("rpc answers initialize with the harness's version", async () => {
  const state = stateDir();
  cleanup = state.cleanup;
  const input = new PassThrough();
  const output = new PassThrough();
  let received = "";
  output.on("data", (chunk: Buffer) => {
    received += chunk.toString("utf8");
  });
  const { model } = scripted([]);
  const status = runCli(["rpc", "--state-dir", state.dir], {
    io: { ...terminal().io, streams: { input, output } },
    model,
  });
  input.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "test", version: "0" }, capabilities: [] } })}\n`,
  );
  input.end();
  assert.equal(await status, 0);
  const answer = JSON.parse(received.split("\n")[0] ?? "") as { result: { serverInfo: { version: string } } };
  assert.equal(answer.result.serverInfo.version, HARNESS_VERSION);
  assert.notEqual(HARNESS_VERSION, "0.0.0");
});

test("a session the CLI starts records the harness's version in its header", async () => {
  const state = stateDir();
  cleanup = state.cleanup;
  const { model } = scripted([reply("Hello.")]);
  assert.equal(await cli(terminal(), state.dir, ["run", "Hi"], { model }), 0);
  // The store keeps a session in one file under a folder for its user.
  const [file] = readdirSync(join(state.dir, "sessions"), { recursive: true, encoding: "utf8" }).filter((name) =>
    name.endsWith(".jsonl"),
  );
  assert.ok(file !== undefined, "the run wrote a session file");
  const header = JSON.parse(readFileSync(join(state.dir, "sessions", file), "utf8").split("\n")[0] ?? "") as {
    type: string;
    harnessVersion: string;
  };
  assert.equal(header.type, "session_header");
  assert.equal(header.harnessVersion, HARNESS_VERSION);
});
