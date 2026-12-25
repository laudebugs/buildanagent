// The second connection behind `rpc --allow-unlock`: it carries the client's unlocks as the owner's and nothing else.
import assert from "node:assert/strict";
import type { Connection, ConnectOptions, Dispatcher } from "@buildanagent/harness/server";
import { type ClientMessage, ErrorCodes, type ServerMessage } from "@buildanagent/protocol";
import { afterEach, describe, test } from "vitest";
import { type Host, openHost, statePaths, USER_ID } from "../src/host.js";
import { withOwnerUnlock } from "../src/owner-unlock.js";
import { callTool, recordingTool, reply, type Steps, scripted, stateDir } from "./cli-helpers.js";

/** One connection the wrapper made to the host's dispatcher: what it sent, and how to close it from the server's side. */
interface Link {
  readonly identity: string | undefined;
  readonly received: ClientMessage[];
  readonly connection: Connection;
  open: boolean;
}

let cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  cleanups = [];
});

/** `dispatcher`, with every connection made to it recorded. */
function spied(dispatcher: Dispatcher) {
  const links: Link[] = [];
  const connect = (send: (message: ServerMessage) => void | PromiseLike<void>, options: ConnectOptions = {}) => {
    const received: ClientMessage[] = [];
    const inner = dispatcher.connect(send, {
      ...options,
      onClose: () => {
        link.open = false;
        options.onClose?.();
      },
    });
    const connection: Connection = {
      receive(message) {
        received.push(message);
        return inner.receive(message);
      },
      close: () => inner.close(),
    };
    const link: Link = { identity: options.identity?.userId, received, connection, open: true };
    links.push(link);
    return connection;
  };
  return { links, dispatcher: { connect, close: () => dispatcher.close() } satisfies Dispatcher };
}

/** A client connected through the wrapper, and the two connections behind it. */
async function connected(steps: Steps = []) {
  const state = stateDir();
  const host: Host = await openHost({
    paths: statePaths(state.dir),
    cwd: "/work",
    model: scripted(steps).model,
    tools: [recordingTool("refund", [])],
    rules: { ask: [{ tool: "refund" }] },
    interactive: true,
    signing: true,
  });
  cleanups.push(state.cleanup, () => host.close());
  const { links, dispatcher } = spied(host.dispatcher);
  const seen: ServerMessage[] = [];
  let closes = 0;
  const connection = withOwnerUnlock(dispatcher).connect((message) => void seen.push(message), {
    onClose: () => {
      closes += 1;
    },
  });
  const [client, owner] = links as [Link, Link];
  assert.deepEqual([links.length, client.identity, owner.identity], [2, undefined, USER_ID]);
  const send = (id: number | string, method: string, params?: unknown) =>
    connection.receive({ jsonrpc: "2.0", id, method, params } as ClientMessage);
  const answersTo = (id: number | string) =>
    seen.filter((message) => !("method" in message) && message.id === id) as {
      result?: unknown;
      error?: { code: number };
    }[];
  return { host, connection, client, owner, seen, send, answersTo, closes: () => closes };
}

const unlock = (session: string, extra: object = {}) => ({ session, caseId: "refund", ...extra });
const methodsOf = (link: Link) => link.received.map((message) => ("method" in message ? message.method : "an answer"));

async function until(check: () => boolean, what: string) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("withOwnerUnlock()", () => {
  test("unlocks in a session the client created or opened, and answers once under the client's id", async () => {
    const { host, send, answersTo, seen } = await connected();
    await send(1, "session/create", { session: "mine", cwd: "/work" });
    await host.client.request("session/create", { session: "other", cwd: "/work" });
    await send(2, "session/open", { session: "other", cwd: "/work" });
    await send("u", "approval/unlock", unlock("mine"));
    await send(3, "approval/unlock", unlock("other"));
    for (const id of ["u", 3])
      assert.deepEqual(answersTo(id), [{ jsonrpc: "2.0", id, result: { unlocked: "refund" } }]);
    assert.equal(seen.length, 4);
  });

  test("refuses a session the client never opened, or failed to open, and the owner's connection never hears of it", async () => {
    const { host, owner, send, answersTo } = await connected();
    await host.client.request("session/create", { session: "other", cwd: "/work" });
    await send(1, "session/open", { session: "missing", cwd: "/work" });
    await send(2, "approval/unlock", unlock("other"));
    await send(3, "approval/unlock", unlock("missing"));
    assert.equal(answersTo(1)[0]?.error?.code, ErrorCodes.InvalidParams);
    for (const id of [2, 3])
      assert.deepEqual(
        answersTo(id).map(({ error }) => error?.code),
        [ErrorCodes.UnlockRefused],
      );
    assert.deepEqual(owner.received, []);
  });

  test("sends the owner's connection its own open and the unlock, and nothing else the client sends", async () => {
    const { client, owner, connection, send, answersTo } = await connected([reply("Hi.")]);
    await send(1, "initialize", { clientInfo: { name: "test", version: "0" }, capabilities: ["session/fork"] });
    await send(2, "session/create", { session: "s1", cwd: "/work" });
    await send(3, "approval/unlock", unlock("s1"));
    await send(4, "turn/start", { session: "s1", input: [{ type: "text", text: "Hello" }] });
    await send(5, "approval/list", { session: "s1" });
    await send(6, "session/fork", { session: "s1", entryId: "none" });
    await send(7, "approval/unlock/", unlock("s1"));
    await connection.receive({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id: 4 } });
    await connection.receive({ jsonrpc: "2.0", method: "approval/unlock", params: unlock("s1") } as never);
    await connection.receive({ jsonrpc: "2.0", id: "x", result: { resolutions: [] } } as ClientMessage);
    await send(8, "approval/unlock", unlock("s1"));
    assert.equal(answersTo(8).length, 1);
    assert.deepEqual(methodsOf(owner), ["session/open", "approval/unlock", "approval/unlock"]);
    assert.ok(client.received.length >= 11);
  });

  test("passes a malformed unlock's own error on", async () => {
    const { send, answersTo } = await connected();
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    await send(2, "approval/unlock", unlock("s1", { by: USER_ID }));
    await send(3, "approval/unlock");
    await send(4, "approval/unlock", { session: ["s1"], caseId: "refund" });
    for (const id of [2, 3, 4]) {
      assert.deepEqual(
        answersTo(id).map(({ error }) => error?.code),
        [ErrorCodes.InvalidParams],
      );
    }
  });

  test("keeps answers apart when the client uses one id for several commands at once", async () => {
    const { client, send, answersTo, seen } = await connected();
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    await Promise.all([
      send(1, "approval/unlock", unlock("s1")),
      send(1, "approval/list", {}),
      send(1, "approval/unlock", unlock("other")),
      send(2, "approval/unlock", { session: "s1", caseId: "charge" }),
    ]);
    const answers = answersTo(1).slice(1);
    assert.equal(answers.filter(({ error }) => error?.code === ErrorCodes.UnlockRefused).length, 1);
    assert.equal(answers.filter(({ result }) => (result as { unlocked?: string })?.unlocked === "refund").length, 1);
    assert.equal(answers.length, 3);
    assert.equal(answersTo(2).length, 1);
    // The two unlocks for s1 went on under ids of their own, which no id the client picks can match.
    const unlockIds = client.received.flatMap((message) =>
      "method" in message && message.method === "approval/unlock" ? [message.id] : [],
    );
    assert.equal(new Set(unlockIds).size, 3);
    assert.deepEqual(
      unlockIds.filter((id) => typeof id === "number"),
      [1],
    );
    assert.equal(seen.length, 5, "no answer of the owner's connection reaches the client by itself");
  });

  test("delivers each event and each approval request once after an unlock", async () => {
    const { send, seen } = await connected([{ content: [callTool("c1", "refund", { order: "o1" })] }]);
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    await send(2, "approval/unlock", unlock("s1"));
    await send(3, "turn/start", { session: "s1", input: [{ type: "text", text: "Refund" }] });
    const withMethod = (method: string) => seen.filter((message) => "method" in message && message.method === method);
    await until(() => withMethod("turn/settled").length > 0 && withMethod("approval/request").length > 0, "the pause");
    const appended = seen.flatMap((message) =>
      "method" in message && message.method === "event" && message.params.event.type === "entry_appended"
        ? [message.params.seq]
        : [],
    );
    assert.ok(appended.length > 0);
    assert.equal(new Set(appended).size, appended.length);
    assert.equal(withMethod("approval/request").length, 1);
    assert.equal(withMethod("turn/settled").length, 1);
  });

  test("closes both connections together, whichever end closes, and tells the transport once", async () => {
    const closers: ((setup: Awaited<ReturnType<typeof connected>>) => void)[] = [
      ({ connection }) => connection.close(),
      ({ client }) => client.connection.close(),
    ];
    for (const close of closers) {
      const setup = await connected();
      close(setup);
      assert.deepEqual([setup.client.open, setup.owner.open, setup.closes()], [false, false, 1]);
      setup.connection.close();
      assert.equal(setup.closes(), 1);
    }
  });

  test("settles an unlock that a close interrupts, and sends nothing after it", async () => {
    const { connection, client, owner, send, seen } = await connected();
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const interrupted = send(2, "approval/unlock", unlock("s1"));
    connection.close();
    await interrupted;
    assert.deepEqual([client.open, owner.open, seen.length], [false, false, 1]);
  });
});
