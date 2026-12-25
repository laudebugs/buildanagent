// The denial lockout over the protocol: every watching client hears that a tool is locked, only an owner the host bound
// to the connection may unlock it, and one answer to several identical calls counts once.
import assert from "node:assert/strict";
import { isHarnessError } from "@buildanagent/harness";
import { type InProcessClient, inProcessTransport, RpcFailure } from "@buildanagent/harness/server";
import { ErrorCodes, type ServerMessage, type ServerRequest, type SessionEntry } from "@buildanagent/protocol";
import { describe, test } from "vitest";
import { memoryBackend } from "../session/session-helpers.js";
import {
  approvalSetup,
  callTool,
  fixedTool,
  init,
  reply,
  requestsOf,
  settledCount,
  text,
  until,
} from "./server-helpers.js";

type Setup = ReturnType<typeof approvalSetup>;
type ApprovalRequest = Extract<ServerRequest, { method: "approval/request" }>;

const OWNED = { approvals: { lockoutOwners: ["ada"] } };
const refund = (callId: string, id = callId) => callTool(callId, "refund", { id });

/** A client bound to `userId`, or to nobody, with every message it gets. */
function clientOf(setup: Setup, userId?: string) {
  const client = inProcessTransport(setup.dispatcher, userId === undefined ? {} : { identity: { userId } });
  const seen: ServerMessage[] = [];
  client.onMessage((message) => seen.push(message));
  return { client, seen };
}

const approvals = (seen: readonly ServerMessage[]) => requestsOf(seen, "approval/request") as ApprovalRequest[];
const lockouts = (seen: readonly ServerMessage[]) =>
  seen.flatMap((message) =>
    "method" in message && message.method === "event" && message.params.event.type === "denial_lockout"
      ? [message.params.event]
      : [],
  );

async function logOf(setup: Setup, session: string): Promise<SessionEntry[]> {
  const out: SessionEntry[] = [];
  for await (const entry of setup.backend.store.load({ userId: "ada", sessionId: session })) out.push(entry);
  return out;
}

/** Answers the newest request on `client` and waits for its resume to settle. */
async function answer(client: InProcessClient, seen: readonly ServerMessage[], decision: "allow" | "deny") {
  const settled = settledCount(seen);
  const asked = approvals(seen).at(-1) as ApprovalRequest;
  client.respond(asked, { resolutions: [{ requestId: asked.params.request.id, decision }] });
  await until(() => settledCount(seen) === settled + 1, "the resume");
}

/** A session whose `refund` tool has just been locked by an answer to its fourth call, which still waits. */
async function locked(settings: Parameters<typeof approvalSetup>[4], userId?: string) {
  const steps = ["c1", "c2", "c3", "c4"].map((callId) => ({ content: [refund(callId)] }));
  const setup = approvalSetup([...steps, reply("Done.")], [], {}, memoryBackend(), settings);
  const { client, seen } = clientOf(setup, userId);
  await init(client);
  const { session } = await client.request("session/create", { cwd: "/work" });
  await client.request("turn/start", { session, input: text("Refund everything") });
  await until(() => settledCount(seen) === 1, "the turn");
  for (let denial = 0; denial < 3; denial += 1) await answer(client, seen, "deny");
  assert.deepEqual(lockouts(seen), []);
  await answer(client, seen, "allow");
  await until(() => approvals(seen).length === 5, "the locked request to be asked again");
  return { setup, client, seen, session };
}

async function codeOf(command: Promise<unknown>): Promise<number | undefined> {
  try {
    await command;
    return undefined;
  } catch (error) {
    assert.ok(error instanceof RpcFailure);
    return error.rpc.code;
  }
}

const unlocks = (log: readonly SessionEntry[]) =>
  log.flatMap((entry) => (entry.type === "denial_lockout_unlocked" ? [{ caseId: entry.caseId, by: entry.by }] : []));

describe("a locked tool", () => {
  test("is announced with its case and the requests whose answers were not applied", async () => {
    const { seen } = await locked(OWNED);
    const id = approvals(seen).at(-1)?.params.request.id;
    assert.deepEqual(lockouts(seen), [{ type: "denial_lockout", caseId: "refund", requestIds: [id] }]);
  });

  test("is unlocked by the owner the connection is bound to, who is then asked again", async () => {
    const { setup, client, seen, session } = await locked(OWNED, "ada");
    const { unlocked } = await client.request("approval/unlock", { session, caseId: "refund" });
    assert.equal(unlocked, "refund");
    assert.deepEqual(unlocks(await logOf(setup, session)), [{ caseId: "refund", by: "ada" }]);
    await answer(client, seen, "allow");
    assert.deepEqual(setup.refunds, [{ id: "c4" }]);
  });

  test("is asked about from a fresh count after an unlock, once the server had stopped asking", async () => {
    const settings = { approvals: { lockoutOwners: ["ada"], maxConsecutiveDenials: 1 } };
    const steps = [{ content: [refund("c1")] }, { content: [refund("c2"), refund("c3")] }, reply("Done.")];
    const setup = approvalSetup(steps, [], {}, memoryBackend(), settings);
    const { client, seen } = clientOf(setup, "ada");
    await init(client);
    const { session } = await client.request("session/create", { cwd: "/work" });
    await client.request("turn/start", { session, input: text("Refund everything") });
    await until(() => settledCount(seen) === 1, "the turn");
    await answer(client, seen, "deny");
    const [second, third] = approvals(seen).slice(-2) as [ApprovalRequest, ApprovalRequest];
    const askedAgain = () => approvals(seen).filter(({ params }) => params.request.id === second.params.request.id);
    const allowSecond = async () => {
      const settled = settledCount(seen);
      const asked = askedAgain().at(-1) as ApprovalRequest;
      client.respond(asked, { resolutions: [{ requestId: second.params.request.id, decision: "allow" }] });
      await until(() => settledCount(seen) === settled + 1, "the refusal");
    };
    for (let count = 2; count <= 4; count += 1) {
      await allowSecond();
      await until(() => askedAgain().length === count, "the request to be asked again");
    }
    await allowSecond();
    const { pending } = await client.request("approval/list", { session });
    assert.equal(pending.length, 2);
    assert.equal(askedAgain().length, 4, "the server stops after three more questions");

    await client.request("approval/unlock", { session, caseId: "refund" });
    await until(() => askedAgain().length === 5, "the question after the unlock");
    // Denying the other call locks the tool again, so this answer is refused too, and the count starts from zero.
    client.respond(third, { resolutions: [{ requestId: third.params.request.id, decision: "deny" }] });
    await until(() => settledCount(seen) === 7, "the denial");
    await allowSecond();
    await until(() => askedAgain().length === 6, "the request to be asked again after the unlock");
  });

  test("stays locked for a connection bound to nobody, whatever owner it names", async () => {
    const { setup, client, session } = await locked(OWNED);
    const plain = { session, caseId: "refund" };
    assert.equal(await codeOf(client.request("approval/unlock", plain)), ErrorCodes.UnlockRefused);
    const named = { ...plain, by: "ada" } as typeof plain;
    assert.equal(await codeOf(client.request("approval/unlock", named)), ErrorCodes.InvalidParams);
    assert.deepEqual(unlocks(await logOf(setup, session)), []);
  });

  test("stays locked for a bound user who is not on the app's owner list", async () => {
    for (const settings of [{}, { approvals: { lockoutOwners: ["olive"] } }]) {
      const { setup, client, session } = await locked(settings, "ada");
      const refused = client.request("approval/unlock", { session, caseId: "refund" });
      assert.equal(await codeOf(refused), ErrorCodes.UnlockRefused);
      assert.deepEqual(unlocks(await logOf(setup, session)), []);
    }
  });

  test("is unlocked on an unbound connection as the host's unlockAs, if that id is an owner", async () => {
    for (const [unlockAs, isOwner] of [
      ["ada", true],
      ["eve", false],
    ] as const) {
      const { setup, session } = await locked(OWNED);
      const client = inProcessTransport({
        ...setup.dispatcher,
        connect: (send, options) => setup.dispatcher.connect(send, { ...options, unlockAs }),
      });
      await init(client);
      await client.request("session/open", { session, cwd: "/work" });
      const code = await codeOf(client.request("approval/unlock", { session, caseId: "refund" }));
      assert.equal(code, isOwner ? undefined : ErrorCodes.UnlockRefused);
      const expected = isOwner ? [{ caseId: "refund", by: "ada" }] : [];
      assert.deepEqual(unlocks(await logOf(setup, session)), expected);
    }
  });

  test("can be unlocked by its owner before the session's first turn, which writes nothing", async () => {
    const setup = approvalSetup([], [], {}, memoryBackend(), OWNED);
    const ada = clientOf(setup, "ada");
    await init(ada.client);
    const { session } = await ada.client.request("session/create", { cwd: "/work" });
    const unlock = { session, caseId: "refund" };
    assert.deepEqual(await ada.client.request("approval/unlock", unlock), { unlocked: "refund" });
    assert.deepEqual(await logOf(setup, session), []);
    const unbound = clientOf(setup);
    await init(unbound.client);
    await unbound.client.request("session/open", { session, cwd: "/work" });
    assert.equal(await codeOf(unbound.client.request("approval/unlock", unlock)), ErrorCodes.UnlockRefused);
  });

  test("is asked about again when the resume that refused its answer then fails", async () => {
    // One case per input: `a` gets locked, and `b` stays open. A malformed result makes the run throw.
    const denialCaseId = ({ input }: { input: unknown }) => (input as { id: string }).id;
    const refundTool = { ...fixedTool("refund"), execute: async () => "not a tool result" as never };
    const steps = [{ content: [refund("c1", "a")] }, { content: [refund("c2", "a"), refund("c3", "b")] }];
    const settings = { approvals: { maxConsecutiveDenials: 1, denialCaseId }, refundTool };
    const setup = approvalSetup(steps, [], {}, memoryBackend(), settings);
    const { client, seen } = clientOf(setup);
    // Answers each request as it arrives, while the turn still runs, so one resume takes both answers of the second
    // step.
    client.onMessage((message) => {
      if (!("method" in message) || message.method !== "approval/request" || approvals(seen).length > 3) return;
      const decision = approvals(seen).length === 1 ? "deny" : "allow";
      client.respond(message, { resolutions: [{ requestId: message.params.request.id, decision }] });
    });
    await init(client);
    const { session } = await client.request("session/create", { cwd: "/work" });
    await client.request("turn/start", { session, input: text("Refund") });
    await until(() => settledCount(seen) === 3, "the failed resume");
    assert.equal(setup.resolved.at(-1)?.length, 2, "one resume took both answers");
    const ids = approvals(seen).map(({ params }) => params.request.id);
    await until(() => approvals(seen).length === 4, "the locked request to be asked again");
    assert.equal(approvals(seen)[3]?.params.request.id, ids[1], "the answer for `b` was applied, so only `a` is asked");
  });

  test("counts a denial only under a person's name, so one signed as the harness itself is refused", async () => {
    const setup = approvalSetup([{ content: [refund("c1")] }, reply("Done.")], [], {}, memoryBackend(), OWNED);
    const { client, seen } = clientOf(setup);
    await init(client);
    const { session } = await client.request("session/create", { cwd: "/work" });
    await client.request("turn/start", { session, input: text("Refund") });
    await until(() => settledCount(seen) === 1, "the turn");
    const [asked] = approvals(seen) as [ApprovalRequest];
    const requestId = asked.params.request.id;
    client.respond(asked, { resolutions: [{ requestId, decision: "deny", by: "policy" }] });
    await until(() => approvals(seen).length === 2, "the request to be asked again");
    const refused = seen.flatMap((message) =>
      "method" in message && message.method === "event" && message.params.event.type === "answer_refused"
        ? [message.params.event]
        : [],
    );
    assert.deepEqual(
      refused.map((event) => [event.requestId, event.error.code]),
      [[requestId, ErrorCodes.InvalidParams]],
    );
    assert.deepEqual(setup.resolved, []);
    assert.ok(!(await logOf(setup, session)).some((entry) => entry.type === "approval_resolved"));
  });

  test("takes no unlockAs that is empty or beside an identity", () => {
    const { dispatcher } = approvalSetup([]);
    for (const options of [{ unlockAs: "" }, { unlockAs: "ada", identity: { userId: "ada" } }]) {
      assert.throws(
        () => dispatcher.connect(() => undefined, options),
        (error) => isHarnessError(error) && error.code === "invalid_transport_options",
      );
    }
  });

  test("can't be unlocked in a session the connection never opened", async () => {
    const { setup, session } = await locked(OWNED, "ada");
    const { client } = clientOf(setup, "ada");
    await init(client);
    const refused = client.request("approval/unlock", { session, caseId: "refund" });
    assert.equal(await codeOf(refused), ErrorCodes.InvalidParams);
    assert.deepEqual(unlocks(await logOf(setup, session)), []);
  });
});

describe("one answer to several calls", () => {
  /** A session that waits on every call in `content`, with a function that answers through the first request. */
  async function waiting(content: ReturnType<typeof refund>[], settings: Parameters<typeof approvalSetup>[4] = {}) {
    const setup = approvalSetup([{ content }, reply("Done.")], [], {}, memoryBackend(), settings);
    const { client, seen } = clientOf(setup);
    await init(client);
    const { session } = await client.request("session/create", { cwd: "/work" });
    await client.request("turn/start", { session, input: text("Refund") });
    await until(() => settledCount(seen) === 1, "the turn");
    const asked = approvals(seen);
    assert.equal(asked.length, content.length);
    const ids = asked.map((request) => request.params.request.id);
    const respond = (resolutions: { requestId: string; decision: "allow" | "deny" }[]) =>
      client.respond(asked[0] as ApprovalRequest, { resolutions });
    return { setup, client, seen, session, ids, respond };
  }

  const resolved = (log: readonly SessionEntry[]) => log.filter((entry) => entry.type === "approval_resolved");
  const deny = (requestId: string) => ({ requestId, decision: "deny" as const });

  test("is applied in one resume, and its entries share a group id", async () => {
    const { setup, seen, session, ids, respond } = await waiting([
      refund("c1", "o1"),
      refund("c2", "o1"),
      refund("c3", "o1"),
    ]);
    respond(ids.map(deny));
    await until(() => settledCount(seen) === 2, "the resume");
    const entries = resolved(await logOf(setup, session));
    assert.equal(entries.length, 3);
    assert.equal(new Set(entries.map((entry) => entry.groupId)).size, 1);
    assert.ok(entries[0]?.groupId !== undefined);
    assert.equal(setup.resolved.length, 1);
  });

  test("is refused for the same call when the cards differ", async () => {
    const amounts = ["49.90", "4999.00"];
    let built = 0;
    const approvalCard = () => {
      built += 1;
      return { action: "refund", merchantOrTarget: "Shop", amount: amounts[built - 1] ?? "1.00", currency: "EUR" };
    };
    const { setup, seen, session, ids, respond } = await waiting([refund("c1", "o1"), refund("c2", "o1")], {
      approvalCard,
    });
    respond(ids.map(deny));
    await until(() => approvals(seen).length === 3, "the first request to be asked again");
    assert.equal(setup.resolved.length, 0);
    assert.equal(resolved(await logOf(setup, session)).length, 0);
  });

  test("covers only the calls it names", async () => {
    const { setup, seen, session, ids, respond } = await waiting([
      refund("c1", "o1"),
      refund("c2", "o1"),
      refund("c3", "o1"),
    ]);
    respond(ids.slice(0, 2).map((requestId) => ({ requestId, decision: "allow" as const })));
    await until(() => settledCount(seen) === 2, "the resume");
    assert.equal(setup.refunds.length, 2);
    assert.equal(resolved(await logOf(setup, session)).length, 2);
  });

  test("is refused whole for calls that differ, for mixed decisions and for a tool that needs an answer per call", async () => {
    const same = [refund("c1", "o1"), refund("c2", "o1")];
    const cases = [
      { content: [refund("c1", "o1"), refund("c2", "o2")], second: "deny" as const, settings: {} },
      { content: same, second: "allow" as const, settings: {} },
      { content: same, second: "deny" as const, settings: { refundReuse: "none" as const } },
    ];
    for (const { content, second, settings } of cases) {
      const { setup, seen, session, ids, respond } = await waiting(content, settings);
      respond([deny(ids[0] as string), { requestId: ids[1] as string, decision: second }]);
      await until(() => approvals(seen).length === 3, "the first request to be asked again");
      assert.equal(approvals(seen).at(-1)?.params.request.id, ids[0]);
      assert.equal(setup.resolved.length, 0);
      assert.equal(resolved(await logOf(setup, session)).length, 0);
    }
  });
});
