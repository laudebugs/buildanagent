// `buildanagent rpc` in process: the protocol over a pair of streams the test holds, with a scripted model. The
// binary's spawn test in bin.test.ts covers the process's own streams.
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { runCli } from "@buildanagent/cli";
import { decode, ErrorCodes, type ServerMessage, type SessionEntry } from "@buildanagent/protocol";
import { afterEach, test } from "vitest";
import { callTool, recordingTool, reply, scripted, stateDir, terminal } from "./cli-helpers.js";

let cleanup: () => void = () => undefined;
afterEach(() => cleanup());

const fresh = () => {
  const state = stateDir();
  cleanup = state.cleanup;
  return state.dir;
};

const text = (value: string) => [{ type: "text", text: value }];

/** A client on the other end of `rpc`: it writes lines to the command's input and reads every line it outputs. */
function client() {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines: string[] = [];
  let rest = "";
  output.on("data", (chunk: Buffer) => {
    rest += chunk.toString("utf8");
    const parts = rest.split("\n");
    rest = parts.pop() ?? "";
    lines.push(...parts);
  });
  const messages = () => lines.map((line) => decode(line) as unknown as ServerMessage);
  return {
    streams: { input, output },
    lines,
    messages,
    send: (message: unknown) => input.write(`${JSON.stringify(message)}\n`),
    end: () => input.end(),
    async until(check: (messages: ServerMessage[]) => boolean, what: string) {
      const deadline = Date.now() + 5000;
      while (!check(messages())) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}:\n${lines.join("\n")}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
  };
}

const responseTo = (messages: readonly ServerMessage[], id: number) =>
  messages.find((message) => !("method" in message) && "id" in message && message.id === id);
const withMethod = (messages: readonly ServerMessage[], method: string) =>
  messages.filter((message) => "method" in message && message.method === method);

const stopReasons = (messages: readonly ServerMessage[]) =>
  (withMethod(messages, "turn/settled") as { params: { result: { stopReason: string } } }[]).map(
    (message) => message.params.result.stopReason,
  );

async function handshake(peer: ReturnType<typeof client>) {
  peer.send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { clientInfo: { name: "test", version: "0" }, capabilities: [] },
  });
  await peer.until((messages) => responseTo(messages, 1) !== undefined, "initialize");
  peer.send({ jsonrpc: "2.0", id: 2, method: "session/create", params: { session: "s1", cwd: "/work" } });
  await peer.until((messages) => responseTo(messages, 2) !== undefined, "session/create");
}

test("chat groups two identical calls exactly when the server takes one answer for both", async () => {
  for (const approvalReuse of ["both", "sticky", "group", "none"] as const) {
    const twice = { content: [callTool("c1", "refund", { order: "o1" }), callTool("c2", "refund", { order: "o1" })] };
    const options = () => ({
      model: scripted([twice, reply("Done.")]).model,
      tools: [{ ...recordingTool("refund", []), approvalReuse }],
      rules: { ask: [{ tool: "refund", reason: "A refund moves money." }] },
    });

    const term = terminal(["Refund it twice", "y", "y"]);
    assert.equal(await runCli(["chat", "--state-dir", fresh()], { io: term.io, ...options() }), 0);
    const chatGroups = /2 calls of refund need your approval/.test(term.stderr.join(""));

    const peer = client();
    const io = { ...terminal().io, streams: peer.streams };
    const status = runCli(["rpc", "--state-dir", fresh()], { io, ...options() });
    await handshake(peer);
    peer.send({ jsonrpc: "2.0", id: 3, method: "turn/start", params: { session: "s1", input: text("Refund") } });
    const asked = () =>
      withMethod(peer.messages(), "approval/request") as { id: string; params: { request: { id: string } } }[];
    await peer.until((messages) => stopReasons(messages).length === 1 && asked().length === 2, "both requests");
    const resolutions = asked().map(({ params }) => ({ requestId: params.request.id, decision: "allow" }));
    peer.send({ jsonrpc: "2.0", id: asked()[0]?.id, result: { resolutions } });
    await peer.until((messages) => stopReasons(messages).length === 2 || asked().length === 3, "the answer's outcome");
    const serverGroups = asked().length === 2;
    peer.end();
    await status;

    assert.equal(chatGroups, serverGroups, `approvalReuse: ${approvalReuse}`);
    assert.equal(serverGroups, approvalReuse === "both" || approvalReuse === "group");
  }
});

test("rpc runs a turn over the streams, writes only protocol lines, and exits 0 when input ends", async () => {
  const term = terminal();
  const peer = client();
  const { model, adapter } = scripted([reply("Hi there.")]);
  const status = runCli(["rpc", "--state-dir", fresh()], { io: { ...term.io, streams: peer.streams }, model });
  await handshake(peer);
  peer.send({ jsonrpc: "2.0", id: 3, method: "turn/start", params: { session: "s1", input: text("Hello") } });
  await peer.until((messages) => withMethod(messages, "turn/settled").length === 1, "turn/settled");
  peer.end();
  assert.equal(await status, 0);
  adapter.assertComplete();

  const messages = peer.messages();
  assert.ok(messages.every((message) => message.jsonrpc === "2.0"));
  assert.ok(responseTo(messages, 3) !== undefined && "result" in (responseTo(messages, 3) ?? {}));
  assert.deepEqual(stopReasons(messages), ["done"]);
  assert.ok(withMethod(messages, "event").length > 0);
  // Nothing went through the line writer: standard output is the protocol's alone.
  assert.deepEqual(term.stdout, []);
  assert.equal(peer.streams.output.writableEnded, false);
});

test("rpc asks the client with approval/request, and the call runs once the client allows it", async () => {
  const term = terminal();
  const peer = client();
  const ran: unknown[] = [];
  const { model, adapter } = scripted([{ content: [callTool("c1", "refund", { order: "o1" })] }, reply("Refunded.")]);
  const status = runCli(["rpc", "--state-dir", fresh()], {
    io: { ...term.io, streams: peer.streams },
    model,
    tools: [recordingTool("refund", ran)],
    rules: { ask: [{ tool: "refund", reason: "A refund moves money." }] },
  });
  await handshake(peer);
  peer.send({ jsonrpc: "2.0", id: 3, method: "turn/start", params: { session: "s1", input: text("Refund o1") } });
  await peer.until((messages) => withMethod(messages, "approval/request").length === 1, "approval/request");
  const [asked] = withMethod(peer.messages(), "approval/request") as {
    id: string;
    params: { request: { id: string } };
  }[];
  assert.ok(asked !== undefined);
  assert.deepEqual(ran, []);
  peer.send({
    jsonrpc: "2.0",
    id: asked.id,
    result: { resolutions: [{ requestId: asked.params.request.id, decision: "allow", by: "test" }] },
  });
  // The paused turn settles as awaiting_approval; the answer resumes it, and that run settles on its own.
  await peer.until((messages) => stopReasons(messages).includes("done"), "the resumed turn to settle");
  assert.deepEqual(stopReasons(peer.messages()), ["awaiting_approval", "done"]);
  peer.end();
  assert.equal(await status, 0);
  adapter.assertComplete();
  assert.deepEqual(ran, [{ order: "o1" }]);
});

test("rpc binds no identity: an approval's by is written as the client sent it, whatever user it names", async () => {
  const term = terminal();
  const peer = client();
  const dir = fresh();
  const { model } = scripted([{ content: [callTool("c1", "refund", { order: "o1" })] }, reply("Refunded.")]);
  const status = runCli(["rpc", "--state-dir", dir], {
    io: { ...term.io, streams: peer.streams },
    model,
    tools: [recordingTool("refund", [])],
    rules: { ask: [{ tool: "refund", reason: "A refund moves money." }] },
  });
  await handshake(peer);
  peer.send({ jsonrpc: "2.0", id: 3, method: "turn/start", params: { session: "s1", input: text("Refund o1") } });
  await peer.until((messages) => withMethod(messages, "approval/request").length === 1, "approval/request");
  const [asked] = withMethod(peer.messages(), "approval/request") as {
    id: string;
    params: { request: { id: string } };
  }[];
  assert.ok(asked !== undefined);
  // The CLI stores sessions under its one local user; a by that names someone else is still taken as sent.
  const resolution = { requestId: asked.params.request.id, decision: "allow", by: "someone-else" };
  peer.send({ jsonrpc: "2.0", id: asked.id, result: { resolutions: [resolution] } });
  await peer.until((messages) => stopReasons(messages).includes("done"), "the resumed turn to settle");
  peer.end();
  assert.equal(await status, 0);
  const events = withMethod(peer.messages(), "event") as {
    params: { event: { type: string; entry?: SessionEntry } };
  }[];
  assert.ok(events.every((event) => event.params.event.type !== "answer_refused"));
  const resolved = events.flatMap(({ params: { event } }) =>
    event.entry?.type === "approval_resolved" ? [event.entry.resolution.by] : [],
  );
  assert.deepEqual(resolved, ["someone-else"]);
});

/** Runs `rpc` with `flags` until its refund tool is locked, and returns the client with the fourth request waiting. */
async function lockedRpc(flags: readonly string[]) {
  const peer = client();
  const ran: unknown[] = [];
  const orders = ["o1", "o2", "o3", "o4"].map((order, at) => ({ content: [callTool(`c${at}`, "refund", { order })] }));
  const { model } = scripted([...orders, reply("Done.")]);
  const status = runCli(["rpc", ...flags, "--state-dir", fresh()], {
    io: { ...terminal().io, streams: peer.streams },
    model,
    tools: [recordingTool("refund", ran)],
    rules: { ask: [{ tool: "refund", reason: "A refund moves money." }] },
  });
  /** Answers the newest question, and waits until `asked` questions have come in all. */
  const answer = async (decision: "allow" | "deny", asked: number) => {
    const last = withMethod(peer.messages(), "approval/request").at(-1) as unknown as {
      id: string;
      params: { request: { id: string } };
    };
    const resolution = { requestId: last.params.request.id, decision, by: "someone-else" };
    peer.send({ jsonrpc: "2.0", id: last.id, result: { resolutions: [resolution] } });
    await peer.until((messages) => withMethod(messages, "approval/request").length === asked, `question ${asked}`);
  };
  const entries = (type: SessionEntry["type"]) =>
    (withMethod(peer.messages(), "event") as { params: { event: { entry?: SessionEntry } } }[]).flatMap(
      ({ params: { event } }) => (event.entry?.type === type ? [event.entry as { by?: string }] : []),
    );
  const unlock = async (id: number, extra: object = {}) => {
    peer.send({
      jsonrpc: "2.0",
      id,
      method: "approval/unlock",
      params: { session: "s1", caseId: "refund", ...extra },
    });
    await peer.until((messages) => responseTo(messages, id) !== undefined, "approval/unlock");
    return responseTo(peer.messages(), id) as { result?: unknown; error?: { code: number } };
  };
  await handshake(peer);
  peer.send({ jsonrpc: "2.0", id: 3, method: "turn/start", params: { session: "s1", input: text("Refund") } });
  await peer.until((messages) => withMethod(messages, "approval/request").length === 1, "the first question");
  for (const asked of [2, 3, 4]) await answer("deny", asked);
  await answer("allow", 5);
  assert.deepEqual(ran, []);
  return { peer, ran, status, unlock, entries };
}

test("rpc without --allow-unlock refuses every unlock and writes nothing", async () => {
  const { peer, status, unlock, entries } = await lockedRpc([]);
  assert.equal((await unlock(10)).error?.code, ErrorCodes.UnlockRefused);
  assert.equal((await unlock(11, { by: "local" })).error?.code, ErrorCodes.InvalidParams);
  assert.deepEqual(entries("denial_lockout_unlocked"), []);
  peer.end();
  assert.equal(await status, 0);
});

test("rpc --allow-unlock lets the client unlock, as the terminal's owner, and changes no answer's by", async () => {
  const { peer, ran, status, unlock, entries } = await lockedRpc(["--allow-unlock"]);
  assert.equal((await unlock(10, { by: "local" })).error?.code, ErrorCodes.InvalidParams);
  assert.deepEqual(entries("denial_lockout_unlocked"), []);

  assert.deepEqual((await unlock(11)).result, { unlocked: "refund" });
  assert.deepEqual(
    entries("denial_lockout_unlocked").map((entry) => entry.by),
    ["local"],
  );
  const last = withMethod(peer.messages(), "approval/request").at(-1) as unknown as {
    id: string;
    params: { request: { id: string } };
  };
  const resolution = { requestId: last.params.request.id, decision: "allow", by: "someone-else" };
  peer.send({ jsonrpc: "2.0", id: last.id, result: { resolutions: [resolution] } });
  await peer.until((messages) => stopReasons(messages).includes("done"), "the resumed turn to settle");
  assert.deepEqual(ran, [{ order: "o4" }]);
  // The flag binds no identity, so a by that names anyone is still taken as sent.
  const resolved = entries("approval_resolved") as unknown as { resolution: { by?: string } }[];
  assert.deepEqual(new Set(resolved.map((entry) => entry.resolution.by)), new Set(["someone-else"]));
  peer.end();
  assert.equal(await status, 0);
});

test("rpc --allow-unlock answers an unlock the input ends right after, and refuses a session the client never opened", async () => {
  const { peer, status } = await lockedRpc(["--allow-unlock"]);
  const unlock = (id: number, session: string) =>
    peer.send({ jsonrpc: "2.0", id, method: "approval/unlock", params: { session, caseId: "refund" } });
  unlock(10, "s2");
  unlock(11, "s1");
  peer.end();
  assert.equal(await status, 0);
  const answers = peer
    .messages()
    .filter((message) => !("method" in message) && [10, 11].includes(message.id as number));
  assert.equal(answers.length, 2);
  assert.equal((responseTo(answers, 10) as { error?: { code: number } }).error?.code, ErrorCodes.UnlockRefused);
  assert.deepEqual((responseTo(answers, 11) as { result?: unknown }).result, { unlocked: "refund" });
});

test("rpc --allow-unlock ends when its output breaks during an unlock", async () => {
  const { peer, status } = await lockedRpc(["--allow-unlock"]);
  peer.send({ jsonrpc: "2.0", id: 10, method: "approval/unlock", params: { session: "s1", caseId: "refund" } });
  peer.streams.output.destroy(new Error("the client is gone"));
  assert.equal(await status, 0);
});

test("rpc logs a line it can't read to standard error and answers it on the stream", async () => {
  const term = terminal();
  const peer = client();
  const { model } = scripted([]);
  const status = runCli(["rpc", "--state-dir", fresh()], { io: { ...term.io, streams: peer.streams }, model });
  peer.streams.input.write("not json\n");
  await peer.until((messages) => messages.length === 1, "the error answer");
  peer.end();
  assert.equal(await status, 0);
  const [answer] = peer.messages() as { id: unknown; error?: { code: number } }[];
  assert.equal(answer?.id, null);
  assert.equal(answer?.error?.code, -32700);
  assert.match(term.stderr.join(""), /^stdio: refused a line: /);
});

test("rpc refuses to start without --model, without the streams, or with arguments, and exits 2", async () => {
  const peer = client();
  const dir = fresh();
  const noModel = terminal();
  assert.equal(await runCli(["rpc", "--state-dir", dir], { io: { ...noModel.io, streams: peer.streams } }), 2);
  assert.match(noModel.stderr.join(""), /this command calls a model: pass --model/);

  const { model } = scripted([]);
  const noStreams = terminal();
  assert.equal(await runCli(["rpc", "--state-dir", dir], { io: noStreams.io, model }), 2);
  assert.match(noStreams.stderr.join(""), /rpc needs the standard streams/);

  const extra = terminal();
  assert.equal(await runCli(["rpc", "now", "--state-dir", dir], { io: { ...extra.io, streams: peer.streams } }), 2);
  assert.match(extra.stderr.join(""), /rpc takes no arguments/);
  assert.deepEqual(peer.lines, []);
});
