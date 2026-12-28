// The second connection behind `rpc --allow-unlock`: it carries the client's unlocks as the owner's and nothing else.
import assert from "node:assert/strict";
import type { Connection, ConnectOptions, Dispatcher } from "@buildanagent/harness/server";
import type { ToolRegistration } from "@buildanagent/harness/tools";
import { type ClientMessage, ErrorCodes, type ServerMessage, type ServerRequest } from "@buildanagent/protocol";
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
  const ran: unknown[] = [];
  const pick: ToolRegistration = { ...recordingTool("pick", []), pattern: "client_request" };
  const host: Host = await openHost({
    paths: statePaths(state.dir),
    cwd: "/work",
    model: scripted(steps).model,
    tools: [recordingTool("refund", ran), pick],
    rules: { ask: [{ tool: "refund" }], allow: [{ tool: "pick" }] },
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
  return { host, connection, client, owner, seen, ran, send, answersTo, closes: () => closes };
}

/** A dispatcher that answers each command at once, except `approval/list`, which waits for `release()`. */
function slowLists() {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const connect = (send: (message: ServerMessage) => void | PromiseLike<void>): Connection => ({
    async receive(message) {
      if (!("method" in message) || !("id" in message)) return;
      if (message.method === "approval/list") await released;
      const session = (message.params as { session?: string } | undefined)?.session;
      await send({ jsonrpc: "2.0", id: message.id, result: { session, head: null } } as unknown as ServerMessage);
    },
    close: () => {},
  });
  return { dispatcher: { connect, close: async () => {} } satisfies Dispatcher, release: () => release() };
}

/** A turn whose one call asks about a refund. */
const REFUND: Steps = [{ content: [callTool("c1", "refund", { order: "o1" })] }, reply("Done.")];

/** The first request of `method` the server sent the client. */
const requestIn = (seen: readonly ServerMessage[], method: "approval/request" | "tool/call") =>
  seen.find((message): message is ServerRequest => "method" in message && message.method === method);

/** Runs a turn in `s1` until it asks about the refund, and returns the answer that allows it. */
async function askedAbout({ send, seen }: Pick<Awaited<ReturnType<typeof connected>>, "send" | "seen">) {
  await send(2, "turn/start", { session: "s1", input: [{ type: "text", text: "Refund" }] });
  const settled = () => seen.some((message) => "method" in message && message.method === "turn/settled");
  await until(() => settled() && requestIn(seen, "approval/request") !== undefined, "the request");
  const asked = requestIn(seen, "approval/request");
  assert.ok(asked?.method === "approval/request");
  const resolutions = [{ requestId: asked.params.request.id, decision: "allow" }];
  return { jsonrpc: "2.0", id: asked.id, result: { resolutions } } as ClientMessage;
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

  test("keeps commands and notifications sent right behind an unlock behind it, in order", async () => {
    const { client, connection, send, answersTo, seen } = await connected([reply("Hi.")]);
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const cancel = { jsonrpc: "2.0", method: "$/cancelRequest", params: { id: 99 } } as const;
    await Promise.all([
      send(2, "approval/unlock", unlock("s1")),
      connection.receive(cancel),
      send(3, "approval/unlock", unlock("s1")),
      send(4, "turn/start", { session: "s1", input: [{ type: "text", text: "Hello" }] }),
    ]);
    assert.deepEqual(answersTo(2), [{ jsonrpc: "2.0", id: 2, result: { unlocked: "refund" } }]);
    assert.deepEqual(answersTo(3), [{ jsonrpc: "2.0", id: 3, result: { unlocked: "refund" } }]);
    assert.equal((answersTo(4)[0]?.result as { accepted?: boolean } | undefined)?.accepted, true);
    assert.deepEqual(methodsOf(client).slice(1), [
      "approval/unlock",
      "$/cancelRequest",
      "approval/unlock",
      "turn/start",
    ]);
    await until(() => seen.some((message) => "method" in message && message.method === "turn/settled"), "the turn");
    const sent = client.received.length;
    const later = send(5, "approval/list", { session: "s1" });
    assert.equal(client.received.length, sent + 1, "with no unlock on its way, a command goes on at once");
    await later;
  });

  test("keeps an answer sent right behind an unlock behind it, so the unlock is not refused", async () => {
    const { client, connection, send, answersTo, seen, ran } = await connected(REFUND);
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const allow = await askedAbout({ send, seen });
    client.received.length = 0;
    await Promise.all([send(3, "approval/unlock", unlock("s1")), connection.receive(allow), send(4, "approval/list")]);
    assert.deepEqual(answersTo(3), [{ jsonrpc: "2.0", id: 3, result: { unlocked: "refund" } }]);
    assert.deepEqual(methodsOf(client), ["approval/unlock", "an answer", "approval/list"]);
    await until(() => ran.length > 0, "the approved call");
    assert.equal(ran.length, 1);
  });

  test("needs no answer from the client to finish an unlock, even while a turn waits for one", async () => {
    const { connection, send, answersTo, seen } = await connected([
      { content: [callTool("c1", "pick", {})] },
      reply("Done."),
    ]);
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    await send(2, "turn/start", { session: "s1", input: [{ type: "text", text: "Pick" }] });
    await until(() => requestIn(seen, "tool/call") !== undefined, "the client's tool call");
    // The owner's connection opens the session here for the first time, and the turn can't end before the answer.
    await send(3, "approval/unlock", unlock("s1"));
    assert.equal(answersTo(3)[0]?.error?.code, ErrorCodes.SessionLocked);
    const answer = { jsonrpc: "2.0", id: requestIn(seen, "tool/call")?.id, result: { content: [], isError: false } };
    await Promise.all([send(4, "approval/unlock", unlock("s1")), connection.receive(answer as ClientMessage)]);
    assert.equal(answersTo(4)[0]?.error?.code, ErrorCodes.SessionLocked, "the answer came after the unlock");
    await until(() => seen.some((message) => "method" in message && message.method === "turn/settled"), "the turn");
  });

  test("ignores, as a plain connection does, an answer the server is not waiting for", async () => {
    const { client, connection, send, seen } = await connected(REFUND);
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const allow = await askedAbout({ send, seen });
    client.received.length = 0;
    const unlocking = send(3, "approval/unlock", unlock("s1"));
    const unasked = { jsonrpc: "2.0", id: "x", result: {} } as ClientMessage;
    await Promise.all([unlocking, ...[unasked, allow, allow, allow].map((answer) => connection.receive(answer))]);
    assert.deepEqual(methodsOf(client), ["approval/unlock", "an answer"]);
  });

  test("ignores an answer to a request the server has withdrawn", async () => {
    const { host, client, connection, send, seen } = await connected(REFUND);
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const allow = await askedAbout({ send, seen });
    host.client.onMessage((message) => {
      if (!("method" in message) || message.method !== "approval/request") return;
      host.client.respond(message, { resolutions: [{ requestId: message.params.request.id, decision: "deny" }] });
    });
    await host.client.request("session/open", { session: "s1", cwd: "/work" });
    const sentBy = (method: string) => seen.filter((message) => "method" in message && message.method === method);
    await until(() => sentBy("$/cancelRequest").length === 1 && sentBy("turn/settled").length === 2, "the withdrawal");
    client.received.length = 0;
    await Promise.all([send(3, "approval/unlock", unlock("s1")), connection.receive(allow)]);
    assert.deepEqual(methodsOf(client), ["approval/unlock"]);
  });

  test("a command behind an unlock is not held until an earlier held command is answered", async () => {
    const { dispatcher, release } = slowLists();
    const seen: ServerMessage[] = [];
    const connection = withOwnerUnlock(dispatcher).connect((message) => void seen.push(message));
    const send = (id: number, method: string, params: unknown) =>
      connection.receive({ jsonrpc: "2.0", id, method, params } as ClientMessage);
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const unlocking = send(2, "approval/unlock", unlock("s1"));
    const listing = send(3, "approval/list", {});
    await Promise.all([unlocking, send(4, "session/create", { session: "s2", cwd: "/work" })]);
    release();
    await listing;
  });

  test("answers an unlock and lets the commands behind it go when the owner's connection closes", async () => {
    const { client, owner, send, answersTo } = await connected();
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const sent = [send(2, "approval/unlock", unlock("s1")), send(3, "approval/list", { session: "s1" })];
    owner.connection.close();
    await Promise.all(sent);
    assert.equal(answersTo(2)[0]?.error?.code, ErrorCodes.InternalError);
    assert.ok(answersTo(3)[0]?.result !== undefined);
    assert.equal(client.open, true);
    await send(4, "approval/unlock", unlock("s1"));
    assert.equal(answersTo(4)[0]?.error?.code, ErrorCodes.InternalError, "a later unlock is answered too");
  });

  test("settles the commands behind an unlock that a close interrupts", async () => {
    const { connection, send, seen } = await connected();
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const sent = [send(2, "approval/unlock", unlock("s1")), send(3, "approval/list", { session: "s1" })];
    connection.close();
    await Promise.all(sent);
    assert.equal(seen.length, 1);
  });

  test("settles an unlock that a close interrupts, and sends nothing after it", async () => {
    const { connection, client, owner, send, seen } = await connected();
    await send(1, "session/create", { session: "s1", cwd: "/work" });
    const interrupted = send(2, "approval/unlock", unlock("s1"));
    connection.close();
    await interrupted;
    assert.deepEqual([client.open, owner.open, seen.length], [false, false, 1]);
  });

  describe("the limit of 128 unanswered commands", () => {
    /** One client that creates a session, then sends an unlock and `count` commands behind it in one go. */
    async function burst(connect: (host: Host) => Dispatcher, count: number, options: { reads: boolean }) {
      const { host } = await connected();
      const seen: ServerMessage[] = [];
      let closed = false;
      let reads = true;
      const owner = connect(host) === host.dispatcher ? { identity: { userId: USER_ID } } : {};
      const connection = connect(host).connect(
        (message) => {
          seen.push(message);
          return reads ? undefined : new Promise<void>(() => {});
        },
        {
          ...owner,
          onClose: () => {
            closed = true;
          },
        },
      );
      const send = (id: number, method: string, params: unknown) =>
        connection.receive({ jsonrpc: "2.0", id, method, params } as ClientMessage);
      await send(0, "session/create", { session: "burst", cwd: "/work" });
      reads = options.reads;
      const sent = [send(1, "approval/unlock", unlock("burst"))];
      for (let id = 2; id < count + 2; id += 1) sent.push(send(id, "approval/list", { session: "burst" }));
      const closedAtOnce = closed;
      await Promise.all(sent);
      return { seen, send, closedAtOnce, refused: seen.filter(isRefusal) };
    }
    const isRefusal = (message: ServerMessage) => "error" in message && message.error.code === ErrorCodes.QueueFull;
    const plain = (host: Host) => host.dispatcher;
    const wrapped = (host: Host) => withOwnerUnlock(host.dispatcher);

    test("covers the commands behind an unlock, and refuses the rest as a plain connection does", async () => {
      const expected = await burst(plain, 200, { reads: true });
      const { refused, seen, send } = await burst(wrapped, 200, { reads: true });
      assert.equal(refused.length, 73, "the unlock and 127 commands are within the limit");
      assert.deepEqual(refused, expected.refused);
      assert.equal(seen.length, 202, "every message got one answer");
      await send(900, "approval/list", { session: "burst" });
      assert.equal(seen.filter(isRefusal).length, 73, "the places are free again");
      const more = [send(1000, "approval/unlock", unlock("burst"))];
      for (let id = 1001; id < 1256; id += 1) more.push(send(id, "approval/list", { session: "burst" }));
      await Promise.all(more);
      assert.equal(seen.length, 203 + 256, "refusals the client has read don't close the connection");
    });

    test("closes the connection of a client that leaves 128 refusals unread, as a plain connection does", async () => {
      for (const connect of [plain, wrapped]) {
        assert.equal((await burst(connect, 255, { reads: false })).closedAtOnce, false);
        assert.equal((await burst(connect, 256, { reads: false })).closedAtOnce, true);
      }
    });

    test("counts the commands that waited for a response before the unlock", async () => {
      const { dispatcher, release } = slowLists();
      const seen: ServerMessage[] = [];
      const connection = withOwnerUnlock(dispatcher).connect((message) => void seen.push(message));
      const send = (id: number, method: string, params: unknown) =>
        connection.receive({ jsonrpc: "2.0", id, method, params } as ClientMessage);
      await send(0, "session/create", { session: "s1", cwd: "/work" });
      const sent = Array.from({ length: 126 }, (_, at) => send(at + 1, "approval/list", {}));
      sent.push(send(127, "approval/unlock", unlock("s1")), send(128, "approval/list", {}));
      await send(129, "approval/list", {});
      assert.deepEqual(
        seen.filter(isRefusal).map((message) => "id" in message && message.id),
        [129],
      );
      release();
      await Promise.all(sent);
      assert.equal(seen.length, 130);
    });

    test("never drops an answer, however many commands wait", async () => {
      const { connection, send, seen, ran } = await connected(REFUND);
      await send(1, "session/create", { session: "s1", cwd: "/work" });
      const allow = await askedAbout({ send, seen });
      const sent = [send(3, "approval/unlock", unlock("s1"))];
      for (let id = 4; id < 204; id += 1) sent.push(send(id, "approval/list", { session: "s1" }));
      sent.push(connection.receive(allow));
      await Promise.all(sent);
      await until(() => ran.length > 0, "the approved call");
    });

    test("closes the connection once more than 128 notifications wait behind an unlock", async () => {
      const cancel = { jsonrpc: "2.0", method: "$/cancelRequest", params: { id: 99 } } as const;
      for (const [count, open] of [
        [128, true],
        [129, false],
      ] as const) {
        const { client, connection, send } = await connected();
        await send(1, "session/create", { session: "s1", cwd: "/work" });
        const sent = [send(2, "approval/unlock", unlock("s1"))];
        for (let at = 0; at < count; at += 1) sent.push(connection.receive(cancel));
        assert.equal(client.open, open);
        await Promise.all(sent);
        if (!open) continue;
        await Promise.all(Array.from({ length: 200 }, () => connection.receive(cancel)));
        assert.equal(client.open, true, "with no unlock on its way, nothing waits");
        const again = [send(3, "approval/unlock", unlock("s1"))];
        for (let at = 0; at < count; at += 1) again.push(connection.receive(cancel));
        assert.equal(client.open, true, "the notifications of the first unlock no longer count");
        await Promise.all(again);
      }
    });

    test("sends nothing that still waits once the connection closes", async () => {
      const { host } = await connected();
      const seen: ServerMessage[] = [];
      let read = () => {};
      let slow = false;
      const connection = withOwnerUnlock(host.dispatcher).connect((message) => {
        seen.push(message);
        if (!slow) return undefined;
        return new Promise<void>((resolve) => {
          read = resolve;
        });
      });
      const send = (id: number, method: string, params: unknown) =>
        connection.receive({ jsonrpc: "2.0", id, method, params } as ClientMessage);
      await send(0, "session/create", { session: "s1", cwd: "/work" });
      slow = true;
      const sent = [send(1, "approval/unlock", unlock("s1"))];
      for (let id = 2; id < 140; id += 1) sent.push(send(id, "approval/list", {}));
      assert.equal(seen.length, 2, "the first refusal is being written, and the others wait");
      connection.close();
      read();
      await Promise.all(sent);
      await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(seen.length, 2);
    });

    test("writes one message at a time to a client that is slow to read", async () => {
      const { host } = await connected();
      let writing = false;
      let overlapped = false;
      const seen: ServerMessage[] = [];
      const connection = withOwnerUnlock(host.dispatcher).connect(async (message) => {
        overlapped ||= writing;
        writing = true;
        await new Promise((resolve) => setTimeout(resolve, 1));
        writing = false;
        seen.push(message);
      });
      const send = (id: number, method: string, params: unknown) =>
        connection.receive({ jsonrpc: "2.0", id, method, params } as ClientMessage);
      await send(0, "session/create", { session: "slow", cwd: "/work" });
      await until(() => seen.length === 1, "the session");
      const sent = [send(1, "approval/unlock", unlock("slow"))];
      for (let id = 2; id < 151; id += 1) sent.push(send(id, "approval/list", { session: "slow" }));
      await Promise.all(sent);
      await until(() => seen.length === 151, "every answer");
      assert.equal(overlapped, false);
      assert.equal(seen.filter(isRefusal).length, 22);
    });
  });
});
