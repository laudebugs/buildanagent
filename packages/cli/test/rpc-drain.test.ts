// What `rpc` still writes once its input has ended: every line a plain connection writes, however slow the output is.
import assert from "node:assert/strict";
import { PassThrough, Writable } from "node:stream";
import { type StdioIo, stdioTransport } from "@buildanagent/harness/server";
import type { ClientMessage, ServerMessage } from "@buildanagent/protocol";
import { describe, test } from "vitest";
import { clientOutput } from "../src/client-order.js";
import { openHost, statePaths, USER_ID } from "../src/host.js";
import { withOwnerUnlock } from "../src/owner-unlock.js";
import { stateDir } from "./cli-helpers.js";

const CREATE = { jsonrpc: "2.0", id: 0, method: "session/create", params: { session: "s1", cwd: "/work" } };
const lineOf = (message: object) => `${JSON.stringify(message)}\n`;
const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** An output that takes each line only after a millisecond, and the text it took. */
const OUTPUTS: Record<string, () => { output: StdioIo["output"]; text: () => string }> = {
  "a Web stream": () => {
    let text = "";
    const decoder = new TextDecoder();
    const output = new WritableStream<Uint8Array>({
      write(chunk) {
        text += decoder.decode(chunk, { stream: true });
        return later(1);
      },
    });
    return { output, text: () => text };
  },
  "a Node stream": () => {
    let text = "";
    const output = new Writable({
      highWaterMark: 16,
      write(chunk, _encoding, taken) {
        text += String(chunk);
        setTimeout(taken, 1);
      },
    });
    return { output, text: () => text };
  },
};

/** The lines a client reads that creates a session, sends `count` commands at once and ends its input. */
async function linesOf(kind: "plain" | "wrapped", outputName: string, count: number, unlockAt?: number) {
  const state = stateDir();
  const host = await openHost({ paths: statePaths(state.dir), cwd: "/work", interactive: true, signing: true });
  try {
    const { output, text } = (OUTPUTS[outputName] as (typeof OUTPUTS)[string])();
    const input = new PassThrough();
    const [dispatcher, options] =
      kind === "plain" ? [host.dispatcher, { identity: { userId: USER_ID } }] : [withOwnerUnlock(host.dispatcher), {}];
    const served = stdioTransport(dispatcher, { input, output }, options);
    input.write(lineOf(CREATE));
    while (!text().includes("\n")) await later(1);
    const commands = Array.from({ length: count }, (_, at) => {
      const method = at + 1 === unlockAt ? "approval/unlock" : "approval/list";
      return { jsonrpc: "2.0", id: at + 1, method, params: { session: "s1", caseId: "refund" } };
    });
    input.end(commands.map(lineOf).join(""));
    await served;
    return text().trimEnd().split("\n");
  } finally {
    await host.close();
    state.cleanup();
  }
}

describe.each(Object.keys(OUTPUTS))("once the input ends, rpc --allow-unlock on %s", (outputName) => {
  test.each([
    ["no unlock", 200, undefined],
    ["an unlock first", 200, 1],
    ["an unlock in the middle", 200, 60],
    ["as many commands as the limits allow", 255, 1],
  ] as const)("writes every line a plain connection writes, with %s", async (_label, count, unlockAt) => {
    const expected = await linesOf("plain", outputName, count, unlockAt);
    assert.equal(expected.length, count + 1);
    assert.deepEqual((await linesOf("wrapped", outputName, count, unlockAt)).sort(), expected.sort());
  });
});

describe("the client's output", () => {
  const message = (id: number): ServerMessage => ({ jsonrpc: "2.0", id, result: {} }) as ServerMessage;
  const idOf = (sent: ServerMessage | ClientMessage) => ("id" in sent ? sent.id : undefined);
  const range = (count: number) => Array.from({ length: count }, (_, id) => id);

  test("keeps the order and takes many waiting messages without recursion", async () => {
    const seen: unknown[] = [];
    let release = () => {};
    const output = clientOutput((sent) => {
      seen.push(idOf(sent));
      if (seen.length > 1) return undefined;
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    // Enough to overflow the stack if the output called itself for each message.
    const ids = range(20_000);
    const written = ids.map((id) => output.write(message(id)));
    assert.deepEqual(seen, [0], "the others wait for the first");
    release();
    await Promise.all(written);
    assert.deepEqual(seen, ids);
    assert.equal(output.write(message(1)), undefined, "a message taken at once needs no wait");
  });

  test.each<[string, (id: unknown) => Promise<void> | undefined]>([
    ["rejects", () => Promise.reject(new Error("the output broke"))],
    [
      "throws",
      () => {
        throw new Error("the output broke");
      },
    ],
  ])("goes on after a write that %s", async (_label, fail) => {
    const seen: unknown[] = [];
    let taken = 0;
    const output = clientOutput((sent) => {
      seen.push(idOf(sent));
      return fail(idOf(sent));
    });
    await Promise.all(range(5).map((id) => output.write(message(id), () => (taken += 1))));
    assert.deepEqual([seen, taken], [range(5), 5]);
  });

  test("settles what waits and sends none of it when the connection closes midway", async () => {
    const seen: unknown[] = [];
    let taken = 0;
    const output = clientOutput((sent) => {
      seen.push(idOf(sent));
      return later(1);
    });
    const written = range(5).map((id) => output.write(message(id), () => (taken += 1)));
    output.close();
    await Promise.all(written);
    assert.deepEqual([seen, taken], [[0], 5]);
  });
});
