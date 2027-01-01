// A handoff over the server: it goes out as `handoff/request`, takes one report, and keeps waiting in the log until a
// client that knows the message answers it.
import assert from "node:assert/strict";
import {
  createDispatcher,
  type HarnessOptions,
  type InProcessClient,
  inProcessTransport,
} from "@buildanagent/harness/server";
import { ErrorCodes, type ServerMessage, type ServerRequest, type SessionEntry } from "@buildanagent/protocol";
import { CAPABILITIES } from "@buildanagent/sdk";
import { test } from "vitest";
import { calls, handoffHarness, LOGIN, type Steps } from "../session/handoff-fixture.js";
import { memoryBackend } from "../session/memory-backend.js";
import {
  cancelsOf,
  init,
  recorded,
  reply,
  requestsOf,
  settledCount,
  settledMessages,
  text,
  until,
} from "./server-helpers.js";

type HandoffRequest = Extract<ServerRequest, { method: "handoff/request" }>;

/** A dispatcher over the tools that hand off, one client that watches a session, and a reader of its log. */
async function paused(steps: Steps, settings: Partial<HarnessOptions> = {}) {
  const backend = memoryBackend();
  const { harness, adapter, ran } = handoffHarness(steps, settings);
  const dispatcher = createDispatcher({ harness, ...backend, userId: "ada" });
  const { client, seen } = recorded(dispatcher);
  await init(client);
  const { session } = await client.request("session/create", { cwd: "/work" });
  await client.request("turn/start", { session, input: text("Buy it.") });
  await until(() => settledCount(seen) === 1, "the paused turn to settle");
  const log = async () => {
    const entries: SessionEntry[] = [];
    for await (const entry of backend.store.load({ userId: "ada", sessionId: session })) entries.push(entry);
    return entries;
  };
  return { dispatcher, client, seen, session, log, adapter, ran };
}

const handoffsOf = (seen: readonly ServerMessage[]) => requestsOf(seen, "handoff/request") as HandoffRequest[];

const report = (request: HandoffRequest, given: "finished" | "cancelled", by?: string) => ({
  resolutions: [{ requestId: request.params.request.id, report: given, ...(by === undefined ? {} : { by }) }],
});

const answersIn = (entries: readonly SessionEntry[]) =>
  entries.flatMap((entry) => (entry.type === "approval_resolved" ? [entry.resolution] : []));

/** Answers `request` with a result that the types refuse, as a client that misreads the protocol would. */
const respondWith = (client: InProcessClient, request: HandoffRequest, result: unknown) =>
  client.respond(request, result as ReturnType<typeof report>);

test("a handoff goes out as handoff/request with the signed request, and its report resumes the session", async () => {
  const { client, seen, session, log, adapter, ran } = await paused([calls("checkout"), reply("Paid.")], {
    checkHandoff: async () => "confirmed",
  });
  assert.equal(settledMessages(seen)[0]?.result.stopReason, "awaiting_handoff");
  assert.deepEqual(
    requestsOf(seen).map(({ method }) => method),
    ["handoff/request"],
  );
  const [asked] = handoffsOf(seen);
  assert.ok(asked);
  const { request, ...rest } = asked.params;
  assert.deepEqual(rest, { session });
  assert.equal(request.kind, "handoff");
  assert.deepEqual(request.handoff, LOGIN);
  client.respond(asked, report(asked, "finished", "ada"));
  await until(() => settledCount(seen) === 2, "the resume to settle");
  assert.equal(settledMessages(seen)[1]?.result.stopReason, "done");
  assert.deepEqual(answersIn(await log()), [{ requestId: request.id, report: "finished", by: "ada" }]);
  assert.match(JSON.stringify(adapter.calls[1]?.context.messages.at(-1)), /and the app confirmed it/);
  assert.deepEqual(ran, ["checkout"]);
});

test("a cancelled handoff resumes the session too", async () => {
  const { client, seen, adapter } = await paused([calls("checkout"), reply("Stopped.")]);
  const [asked] = handoffsOf(seen);
  assert.ok(asked);
  client.respond(asked, report(asked, "cancelled"));
  await until(() => settledCount(seen) === 2, "the resume to settle");
  assert.match(JSON.stringify(adapter.calls[1]?.context.messages.at(-1)), /The person cancelled the step/);
});

test("when two clients answer, the first report counts and the other request is withdrawn", async () => {
  const { dispatcher, client, seen, session, log } = await paused([calls("checkout"), reply("Stopped.")]);
  const other = recorded(dispatcher);
  await init(other.client);
  await other.client.request("session/open", { session, cwd: "/work" });
  await until(() => handoffsOf(other.seen).length === 1, "the second client to be asked");
  const [first] = handoffsOf(seen);
  const [second] = handoffsOf(other.seen);
  assert.ok(first && second);
  client.respond(first, report(first, "cancelled", "ada"));
  other.client.respond(second, report(second, "finished", "bob"));
  await until(() => settledCount(seen) === 2, "the resume to settle");
  assert.deepEqual(cancelsOf(other.seen), [second.id]);
  assert.deepEqual(
    answersIn(await log()).map(({ by }) => by),
    ["ada"],
  );
});

test("a client that doesn't know the message leaves the handoff waiting, and is asked again when it opens the session", async () => {
  const { dispatcher, client, seen, session, log } = await paused([calls("checkout")]);
  const [asked] = handoffsOf(seen);
  assert.ok(asked);
  client.fail(asked, { code: ErrorCodes.MethodNotFound, message: "no method handoff/request" });
  const { pending } = await client.request("approval/list", { session });
  assert.deepEqual(
    pending.map(({ kind }) => kind),
    ["handoff"],
  );
  assert.deepEqual(answersIn(await log()), []);
  const later = recorded(dispatcher);
  const { capabilities, pending: listed } = await init(later.client);
  assert.deepEqual(capabilities, [...CAPABILITIES], "interactive_handoff_v1 among them");
  assert.deepEqual(
    listed.map(({ request }) => request.id),
    [asked.params.request.id],
  );
  await later.client.request("session/open", { session, cwd: "/work" });
  await until(() => handoffsOf(later.seen).length === 1, "the later client to be asked");
});

test.each<[string, (id: string) => unknown]>([
  ["a denial", (requestId) => ({ resolutions: [{ requestId, decision: "deny" }] })],
  ["an approval", (requestId) => ({ resolutions: [{ requestId, decision: "allow" }] })],
  ["a text", (requestId) => ({ resolutions: [{ requestId, answer: "finished" }] })],
  ["another word", (requestId) => ({ resolutions: [{ requestId, report: "done" }] })],
  ["a report with a reason", (requestId) => ({ resolutions: [{ requestId, report: "cancelled", reason: "no" }] })],
  ["a name that is no text", (requestId) => ({ resolutions: [{ requestId, report: "finished", by: 7 }] })],
  ["a report outside the list", (requestId) => ({ requestId, report: "finished" })],
  [
    "an answer with two reports",
    (requestId) => ({
      resolutions: [
        { requestId, report: "finished" },
        { requestId: "another", report: "finished" },
      ],
    }),
  ],
])("%s is no answer to a handoff: nothing is written, and the client is asked again", async (_name, answer) => {
  const { client, seen, log } = await paused([calls("checkout"), reply("Stopped.")]);
  const [asked] = handoffsOf(seen);
  assert.ok(asked);
  respondWith(client, asked, answer(asked.params.request.id));
  await until(() => handoffsOf(seen).length === 2, "the client to be asked again");
  assert.notEqual(handoffsOf(seen)[1]?.id, asked.id);
  assert.deepEqual(answersIn(await log()), []);
  assert.equal(settledCount(seen), 1);
});

test("a report names the user a connection is bound to, and one that names another is refused", async () => {
  const { dispatcher, session, seen, log } = await paused([calls("checkout"), reply("Stopped.")]);
  const client = inProcessTransport(dispatcher, { identity: { userId: "ada" } });
  const own: ServerMessage[] = [];
  client.onMessage((message) => own.push(message));
  await init(client);
  await client.request("session/open", { session, cwd: "/work" });
  await until(() => handoffsOf(own).length === 1, "the bound client to be asked");
  const [asked] = handoffsOf(own);
  assert.ok(asked);
  client.respond(asked, report(asked, "finished", "eve"));
  await until(() => handoffsOf(own).length === 2, "the bound client to be asked again");
  assert.deepEqual(answersIn(await log()), []);
  const again = handoffsOf(own)[1] as HandoffRequest;
  client.respond(again, report(again, "finished"));
  await until(() => settledCount(seen) === 2, "the resume to settle");
  assert.equal(answersIn(await log())[0]?.by, "ada");
});

test("a step that waits for an approval and a handoff sends both, and goes on once both are answered", async () => {
  const { client, seen, adapter } = await paused([calls("checkout", "refund"), reply("Done.")]);
  assert.deepEqual(
    requestsOf(seen)
      .map(({ method }) => method)
      .sort(),
    ["approval/request", "handoff/request"],
  );
  const [approval] = requestsOf(seen, "approval/request");
  const [handoff] = handoffsOf(seen);
  assert.ok(approval?.method === "approval/request" && handoff);
  client.respond(approval, { resolutions: [{ requestId: approval.params.request.id, decision: "allow" }] });
  await until(() => settledCount(seen) === 2, "the first resume to settle");
  assert.equal(settledMessages(seen)[1]?.result.stopReason, "awaiting_handoff");
  assert.equal(adapter.calls.length, 1);
  client.respond(handoff, report(handoff, "finished"));
  await until(() => settledCount(seen) === 3, "the second resume to settle");
  assert.equal(settledMessages(seen)[2]?.result.stopReason, "done");
});

test("a client isn't asked again about an approval that waits for the end of a handoff", async () => {
  const { client, dispatcher, seen, session, ran } = await paused([calls("checkout", "refund"), reply("Done.")], {
    interceptors: { beforeToolCall: () => ({ decision: "allow", confirm: async () => undefined }) },
  });
  const [asked] = requestsOf(seen, "approval/request");
  const [handoff] = handoffsOf(seen);
  assert.ok(asked?.method === "approval/request" && handoff);
  client.respond(asked, { resolutions: [{ requestId: asked.params.request.id, decision: "allow" }] });
  await until(() => settledCount(seen) === 2, "the resume to settle");
  assert.equal(settledMessages(seen)[1]?.result.stopReason, "awaiting_handoff");
  assert.deepEqual(ran, ["checkout"]);
  const { pending } = await client.request("approval/list", { session });
  assert.deepEqual(
    pending.map(({ kind }) => kind),
    ["handoff"],
  );
  const reconnected = await init(inProcessTransport(dispatcher));
  assert.deepEqual(
    reconnected.pending.map(({ request }) => request.kind),
    ["handoff"],
  );
  assert.equal(requestsOf(seen, "approval/request").length, 1);
  const open = handoffsOf(seen).at(-1);
  assert.ok(open);
  client.respond(open, report(open, "finished"));
  await until(() => settledCount(seen) === 3, "the second resume to settle");
  assert.deepEqual(ran, ["checkout", "refund"]);
});
