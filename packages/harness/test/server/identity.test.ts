// A connection bound to a user: the dispatcher checks each approval's `by` and each command against that identity,
// refuses a mismatch with IdentityMismatch and writes nothing, and a connection with no identity behaves as before.
import assert from "node:assert/strict";
import { PassThrough, Writable } from "node:stream";
import { isHarnessError } from "@buildanagent/harness";
import { type InProcessClient, inProcessTransport, RpcFailure, stdioTransport } from "@buildanagent/harness/server";
import {
  CLIENT_METHODS,
  decode,
  ErrorCodes,
  type ServerMessage,
  type ServerRequest,
  type SessionEntry,
} from "@buildanagent/protocol";
import { describe, test } from "vitest";
import { memoryBackend } from "../session/memory-backend.js";
import { approvalSetup, callTool, init, reply, requestsOf, settledCount, text, until } from "./server-helpers.js";
import { initParams, methodsOf, wsRun } from "./websocket-helpers.js";

const REFUND = [{ content: [callTool("c1", "refund", { id: "o1" })] }, reply("Refunded.")];

const answer = (request: ServerRequest, by?: string) => ({
  resolutions: [
    {
      requestId: (request.params as { request: { id: string } }).request.id,
      decision: "allow" as const,
      ...(by === undefined ? {} : { by }),
    },
  ],
});

/** A client of `dispatcher` bound to `userId`, or unbound, with every message it gets. */
function bound(dispatcher: ReturnType<typeof approvalSetup>["dispatcher"], userId?: string) {
  const client = inProcessTransport(dispatcher, userId === undefined ? {} : { identity: { userId } });
  const seen: ServerMessage[] = [];
  client.onMessage((message) => seen.push(message));
  return { client, seen };
}

async function logOf(
  setup: ReturnType<typeof approvalSetup>,
  session: string,
  userId = "ada",
): Promise<SessionEntry[]> {
  const out: SessionEntry[] = [];
  for await (const entry of setup.backend.store.load({ userId, sessionId: session })) out.push(entry);
  return out;
}

const resolvedBy = (log: readonly SessionEntry[]) =>
  log.flatMap((entry) => (entry.type === "approval_resolved" ? [entry.resolution.by] : []));

const refusals = (seen: readonly ServerMessage[]) =>
  seen.flatMap((message) =>
    "method" in message && message.method === "event" && message.params.event.type === "answer_refused"
      ? [message.params.event]
      : [],
  );

/** Starts a turn that pauses for the refund's approval, and returns the session and the request. */
async function paused(client: InProcessClient, seen: ServerMessage[]) {
  await init(client);
  const { session } = await client.request("session/create", { cwd: "/work" });
  await client.request("turn/start", { session, input: text("Refund o1") });
  await until(() => requestsOf(seen, "approval/request").length === 1 && settledCount(seen) === 1, "the pause");
  const [asked] = requestsOf(seen, "approval/request");
  assert.ok(asked !== undefined);
  return { session, asked };
}

async function refusedWith(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof RpcFailure, String(error));
    return error.rpc.code;
  }
  assert.fail("the request was not refused");
}

describe("an approval's by on a bound connection", () => {
  test("a by that names another user is refused with IdentityMismatch, writes nothing, and is asked again", async () => {
    const setup = approvalSetup(REFUND);
    const { client, seen } = bound(setup.dispatcher, "ada");
    const { session, asked } = await paused(client, seen);
    client.respond(asked, answer(asked, "eve"));
    await until(() => refusals(seen).length === 1, "the refusal");
    const [refused] = refusals(seen);
    assert.equal(refused?.requestId, (asked.params as { request: { id: string } }).request.id);
    assert.equal(refused?.error.code, ErrorCodes.IdentityMismatch);
    await until(() => requestsOf(seen, "approval/request").length === 2, "the request asked again");
    assert.deepEqual(setup.resolved, []);
    assert.deepEqual(setup.refunds, []);
    assert.deepEqual(resolvedBy(await logOf(setup, session)), []);
    assert.equal((await client.request("approval/list", { session })).pending.length, 1);
    assert.equal(settledCount(seen), 1);

    // The same request answered again with the bound user's own name goes through.
    const again = requestsOf(seen, "approval/request")[1] as ServerRequest;
    client.respond(again, answer(again, "ada"));
    await until(() => settledCount(seen) === 2, "the resume");
    assert.deepEqual(setup.refunds, [{ id: "o1" }]);
    assert.deepEqual(resolvedBy(await logOf(setup, session)), ["ada"]);
  });

  test("a by left out is written as the bound user", async () => {
    const setup = approvalSetup(REFUND);
    const { client, seen } = bound(setup.dispatcher, "ada");
    const { session, asked } = await paused(client, seen);
    client.respond(asked, answer(asked));
    await until(() => settledCount(seen) === 2, "the resume");
    assert.deepEqual(resolvedBy(await logOf(setup, session)), ["ada"]);
    assert.deepEqual(refusals(seen), []);
  });

  test("a refused answer leaves the request to another client, whose answer counts", async () => {
    const setup = approvalSetup(REFUND);
    const ada = bound(setup.dispatcher, "ada");
    const { session, asked } = await paused(ada.client, ada.seen);
    const other = bound(setup.dispatcher, "ada");
    await init(other.client);
    await other.client.request("session/open", { session, cwd: "/work" });
    await until(() => requestsOf(other.seen, "approval/request").length === 1, "the second client's request");
    ada.client.respond(asked, answer(asked, "eve"));
    await until(() => refusals(ada.seen).length === 1, "the refusal");
    // Only the client that answered hears of the refusal.
    assert.deepEqual(refusals(other.seen), []);
    const theirs = requestsOf(other.seen, "approval/request")[0] as ServerRequest;
    other.client.respond(theirs, answer(theirs, "ada"));
    await until(() => settledCount(other.seen) === 1, "the resume");
    assert.deepEqual(resolvedBy(await logOf(setup, session)), ["ada"]);
  });
});

describe("commands on a bound connection", () => {
  test("a connection bound to another user than the dispatcher's is refused on every command and changes nothing", async () => {
    const setup = approvalSetup(REFUND);
    // Ada's session waits for an approval, so a leak would show in initialize's pending list.
    const ada = bound(setup.dispatcher, "ada");
    const { session } = await paused(ada.client, ada.seen);
    const { client } = bound(setup.dispatcher, "eve");
    // Every request method of the protocol gets params that pass its schema, so a new command can't escape the check:
    // the type demands a key per method, and the assertion below fails if the protocol's list grows past it.
    const commands: Record<Exclude<(typeof CLIENT_METHODS)[number], "$/cancelRequest">, unknown> = {
      initialize: { clientInfo: { name: "t", version: "0" }, capabilities: [] },
      "session/create": { session: "eves", cwd: "/work" },
      "session/open": { session, cwd: "/work" },
      "session/list": {},
      "turn/start": { session, input: text("hi") },
      "turn/steer": { session, input: text("hi") },
      "turn/followUp": { session, input: text("hi") },
      "turn/interrupt": { session },
      "approval/list": { session },
      "approval/unlock": { session, caseId: "refund" },
      "session/checkout": { session, entryId: "e1" },
      "session/fork": { session, entryId: "e1" },
    };
    assert.deepEqual(
      Object.keys(commands).sort(),
      CLIENT_METHODS.filter((method) => method !== "$/cancelRequest").sort(),
    );
    for (const [method, params] of Object.entries(commands)) {
      assert.equal(
        await refusedWith(client.request(method as never, params as never)),
        ErrorCodes.IdentityMismatch,
        method,
      );
    }
    // Nothing was created, and Ada's session is as it was.
    const listed = await ada.client.request("session/list", {});
    assert.deepEqual(
      listed.sessions.map((item) => item.session),
      [session],
    );
    assert.equal((await ada.client.request("approval/list", { session })).pending.length, 1);
  });

  test("another user's session id is refused as a missing one, even with the bound user's own name", async () => {
    const backend = memoryBackend();
    const eves = approvalSetup([reply("Hello, Eve.")], [], { userId: "eve" }, backend);
    const eve = bound(eves.dispatcher, "eve");
    await init(eve.client);
    const { session } = await eve.client.request("session/create", { session: "eve-1", cwd: "/work" });
    await eve.client.request("turn/start", { session, input: text("Hi") });
    await until(() => settledCount(eve.seen) === 1, "Eve's turn");
    assert.ok((await logOf(eves, session, "eve")).length > 0);

    const adas = approvalSetup([], [], {}, backend);
    const ada = bound(adas.dispatcher, "ada");
    await init(ada.client);
    const open = ada.client.request("session/open", { session, cwd: "/work" });
    const missing = ada.client.request("session/open", { session: "no-such", cwd: "/work" });
    const [refused, absent] = await Promise.all([open.catch((error) => error), missing.catch((error) => error)]);
    assert.ok(refused instanceof RpcFailure && absent instanceof RpcFailure);
    assert.equal(refused.rpc.code, ErrorCodes.InvalidParams);
    assert.equal(refused.rpc.message, `no session ${JSON.stringify(session)}`);
    assert.equal(absent.rpc.code, ErrorCodes.InvalidParams);
    assert.equal(await refusedWith(ada.client.request("approval/list", { session })), ErrorCodes.InvalidParams);
    assert.deepEqual((await ada.client.request("session/list", {})).sessions, []);
  });

  test("an identity whose userId is not a non-empty string is refused before the client connects", () => {
    const { dispatcher } = approvalSetup([]);
    for (const userId of ["", 7, undefined]) {
      assert.throws(
        () => dispatcher.connect(() => undefined, { identity: { userId } as never }),
        (error: unknown) => isHarnessError(error) && error.code === "invalid_transport_options",
      );
    }
  });
});

describe("a connection with no identity behaves as before", () => {
  test("its by is passed on as the client sent it, whatever it names", async () => {
    const setup = approvalSetup(REFUND);
    const { client, seen } = bound(setup.dispatcher);
    const { session, asked } = await paused(client, seen);
    client.respond(asked, answer(asked, "eve"));
    await until(() => settledCount(seen) === 2, "the resume");
    assert.deepEqual(resolvedBy(await logOf(setup, session)), ["eve"]);
    assert.deepEqual(refusals(seen), []);
  });

  test("an answer without by is written without one", async () => {
    const setup = approvalSetup(REFUND);
    const { client, seen } = bound(setup.dispatcher);
    const { session, asked } = await paused(client, seen);
    client.respond(asked, answer(asked));
    await until(() => settledCount(seen) === 2, "the resume");
    assert.deepEqual(resolvedBy(await logOf(setup, session)), [undefined]);
  });
});

/** An output that keeps every line written to it. */
function reading(): { output: Writable; messages: () => ServerMessage[] } {
  let written = "";
  const output = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      written += chunk.toString("utf8");
      callback();
    },
  });
  return {
    output,
    messages: () =>
      written
        .split("\n")
        .filter((part) => part !== "")
        .map((part) => decode(part) as unknown as ServerMessage),
  };
}

describe("the transports bind the identity they are given", () => {
  test("stdioTransport() refuses a by that names another user, and takes the bound user's", async () => {
    const setup = approvalSetup(REFUND);
    const input = new PassThrough();
    const { output, messages } = reading();
    const done = stdioTransport(setup.dispatcher, { input, output }, { identity: { userId: "ada" } });
    const send = (message: unknown) => input.write(`${JSON.stringify(message)}\n`);
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: initParams });
    send({ jsonrpc: "2.0", id: 2, method: "session/create", params: { session: "s1", cwd: "/w" } });
    await until(() => messages().some((m) => !("method" in m) && m.id === 2), "session/create");
    send({ jsonrpc: "2.0", id: 3, method: "turn/start", params: { session: "s1", input: text("Refund o1") } });
    await until(() => requestsOf(messages(), "approval/request").length === 1, "approval/request");
    const [asked] = requestsOf(messages(), "approval/request");
    assert.ok(asked !== undefined);
    send({ jsonrpc: "2.0", id: asked.id, result: answer(asked, "eve") });
    await until(() => requestsOf(messages(), "approval/request").length === 2, "the request asked again");
    assert.equal(refusals(messages())[0]?.error.code, ErrorCodes.IdentityMismatch);
    assert.deepEqual(setup.resolved, []);
    const again = requestsOf(messages(), "approval/request")[1] as ServerRequest;
    send({ jsonrpc: "2.0", id: again.id, result: answer(again, "ada") });
    await until(() => settledCount(messages()) === 2, "the resume");
    assert.deepEqual(resolvedBy(await logOf(setup, "s1")), ["ada"]);
    input.end();
    await done;
  });

  test("stdioTransport() bound to another user answers IdentityMismatch, and a bad identity rejects", async () => {
    const setup = approvalSetup([]);
    const input = new PassThrough();
    const { output, messages } = reading();
    const done = stdioTransport(setup.dispatcher, { input, output }, { identity: { userId: "eve" } });
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "session/list", params: {} })}\n`);
    input.end();
    await done;
    const [response] = messages();
    assert.ok(response !== undefined && "error" in response);
    assert.equal(response.error.code, ErrorCodes.IdentityMismatch);
    await assert.rejects(
      stdioTransport(setup.dispatcher, { input: new PassThrough(), output }, { identity: { userId: "" } }),
      (error: unknown) => isHarnessError(error) && error.code === "invalid_transport_options",
    );
  });

  test("webSocketTransport() refuses a by that names another user, and a command for another user", async () => {
    const setup = approvalSetup(REFUND);
    const run = wsRun(setup.dispatcher, { identity: { userId: "ada" } });
    await run.request(1, "initialize", initParams);
    await run.request(2, "session/create", { session: "s1", cwd: "/w" });
    await run.request(3, "turn/start", { session: "s1", input: text("refund o1") });
    await until(() => methodsOf(run.messages()).includes("approval/request"), "approval/request");
    const [asked] = requestsOf(run.messages(), "approval/request");
    assert.ok(asked !== undefined);
    run.send({ jsonrpc: "2.0", id: asked.id, result: answer(asked, "eve") });
    await until(() => refusals(run.messages()).length === 1, "the refusal");
    assert.equal(refusals(run.messages())[0]?.error.code, ErrorCodes.IdentityMismatch);
    assert.deepEqual(setup.resolved, []);
    run.client.close(1000);
    await run.done;

    const eve = wsRun(setup.dispatcher, { identity: { userId: "eve" } });
    const refused = await eve.request(1, "session/list", {});
    assert.ok("error" in refused);
    assert.equal(refused.error.code, ErrorCodes.IdentityMismatch);
    eve.client.close(1000);
    await eve.done;
  });
});
