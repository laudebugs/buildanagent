// A session that waits for a person to take over the browser: the request is in the log, any process answers it, and
// an answer that doesn't fit is refused before anything is written.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { HarnessOptions } from "@buildanagent/harness/server";
import {
  type ApprovalsOptions,
  createApprovals,
  openSession,
  quorumOf,
  runTurn,
  type Session,
  type SessionEntry,
} from "@buildanagent/harness/session";
import type { HandoffCheck, Resolution } from "@buildanagent/sdk";
import { test } from "vitest";
import { testEnv } from "../sandbox/home.js";
import { calls, handoffHarness, LOGIN, type Steps } from "./handoff-fixture.js";
import { type Backend, fileBackend, KEY, memoryBackend, say } from "./session-helpers.js";

const open = (backend: Backend) =>
  openSession({ store: backend.store, index: backend.index, lock: backend.lock, key: KEY });

const ofType = <T extends SessionEntry["type"]>(entries: readonly SessionEntry[], type: T) =>
  entries.filter((entry): entry is Extract<SessionEntry, { type: T }> => entry.type === type);

/** Runs one turn of `steps` in a new session, and gives its approvals and the ids of the requests by call id. */
async function pausedTurn(
  steps: Steps,
  settings: Partial<HarnessOptions> = {},
  { hostContext, approvals: options }: { hostContext?: unknown; approvals?: ApprovalsOptions } = {},
) {
  const session = await open(memoryBackend());
  const made = handoffHarness(steps, settings);
  const turn = await runTurn(session, made.harness, {
    input: "Buy it.",
    ...(hostContext === undefined ? {} : { hostContext }),
  });
  const approvals = createApprovals(made.harness, options);
  const requestFor = async (callId: string): Promise<string> => {
    const found = (await approvals.pending(session)).find(({ request }) => request.callId === callId);
    assert.ok(found, `call ${callId} waits`);
    return found.request.id;
  };
  return { ...made, session, turn, approvals, requestFor };
}

const pathOf = (session: Session): Promise<SessionEntry[]> => session.path();

test("a tool's handoff pauses the session, with its signed request in the log and no result", async () => {
  const { session, turn, approvals, ran } = await pausedTurn([calls("checkout")]);
  assert.equal(turn.stopReason, "awaiting_handoff");
  const path = await pathOf(session);
  const [asked, ...others] = ofType(path, "approval_requested");
  assert.equal(others.length, 0);
  assert.equal(asked?.request.kind, "handoff");
  assert.deepEqual(asked?.request.handoff, LOGIN);
  assert.equal(asked?.outcome, "applied");
  assert.equal(ofType(path, "tool_result").length, 0);
  assert.equal(ofType(path, "turn_end").at(-1)?.stopReason, "awaiting_handoff");
  assert.deepEqual(await approvals.pending(session), [{ request: asked?.request, input: {} }]);
  assert.deepEqual(ran, ["checkout"]);
  await session.close();
});

test("the session header lists the handoff among what a session can do", async () => {
  const { session } = await pausedTurn([calls("checkout")]);
  const [header] = ofType(await pathOf(session), "session_header");
  assert.ok(header?.capabilities.includes("interactive_handoff_v1"));
  await session.close();
});

test("a second process lists the handoff and resumes it, and its app confirms the login", async () => {
  const backend = fileBackend();
  const session = await open(backend);
  const paused = await runTurn(session, handoffHarness([calls("checkout")]).harness, { input: "Buy it." });
  assert.equal(paused.stopReason, "awaiting_handoff");
  await session.close();
  const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  const output = execFileSync(
    process.execPath,
    [
      "--conditions=source",
      "--import",
      file("../permissions/source-condition.mjs"),
      "--import",
      "tsx",
      file("./handoff-resolver.ts"),
      backend.dir as string,
      KEY.userId,
      KEY.sessionId,
    ],
    { cwd: file("../.."), env: testEnv([]), encoding: "utf8" },
  );
  const child = JSON.parse(output.trim().split("\n").at(-1) as string);
  assert.deepEqual(child.waiting, [LOGIN]);
  assert.equal(child.stopReason, "done");
  assert.deepEqual(child.ran, [], "the checkout is not run again");
  assert.match(child.read, /finished the step \\"login\\" at https:\/\/bank\.example, and the app confirmed it/);
});

test("the app's function gets the request, the input and the host context, and its answer reaches the model", async () => {
  const seen: unknown[] = [];
  const checkHandoff: HandoffCheck = async (request, { input, app }) => {
    seen.push([request.handoff, input, app]);
    return "not_done";
  };
  const hostContext = { user: "ada" };
  const { session, approvals, adapter, requestFor } = await pausedTurn(
    [calls("checkout"), say("Not paid.")],
    { checkHandoff },
    { hostContext },
  );
  assert.deepEqual(seen, [], "nobody has finished yet");
  const requestId = await requestFor("c1");
  await approvals.resolve(session, [{ requestId, report: "finished", by: "ada" }], { hostContext });
  assert.deepEqual(seen, [[LOGIN, {}, hostContext]]);
  assert.match(JSON.stringify(adapter.calls[1]?.context.messages.at(-1)), /the app found that it was not done/);
  await session.close();
});

test("a cancelled handoff is told to the model without the app's function, and the log keeps the outcome", async () => {
  let checks = 0;
  const { session, approvals, adapter, requestFor } = await pausedTurn([calls("checkout"), say("Stopped.")], {
    checkHandoff: async () => {
      checks += 1;
      return "confirmed";
    },
  });
  await approvals.resolve(session, [{ requestId: await requestFor("c1"), report: "cancelled" }]);
  assert.equal(checks, 0);
  assert.match(JSON.stringify(adapter.calls[1]?.context.messages.at(-1)), /The person cancelled the step/);
  const [result] = ofType(await pathOf(session), "tool_result");
  assert.equal(result?.tool, "checkout");
  assert.equal(result?.isError, true);
  assert.equal(result?.outcome, "applied", "the tool reported that before it asked");
  await session.close();
});

test("without the app's function, the model reads that nobody confirmed the step", async () => {
  const { session, approvals, adapter, requestFor } = await pausedTurn([calls("checkout"), say("I can't tell.")]);
  await approvals.resolve(session, [{ requestId: await requestFor("c1"), report: "finished" }]);
  assert.match(JSON.stringify(adapter.calls[1]?.context.messages.at(-1)), /but nobody confirmed it/);
  await session.close();
});

test("a handoff that an afterToolCall hook adds pauses the session too", async () => {
  const { session, turn, requestFor } = await pausedTurn([calls("look")], {
    interceptors: { afterToolCall: () => ({ pause: { kind: "handoff", handoff: LOGIN } }) },
  });
  assert.equal(turn.stopReason, "awaiting_handoff");
  await requestFor("c1");
  assert.equal(ofType(await pathOf(session), "tool_result").length, 0);
  await session.close();
});

test("a session that waits for a handoff starts no other turn, and the handoff keeps waiting", async () => {
  const { session, harness, requestFor } = await pausedTurn([calls("checkout")]);
  await assert.rejects(runTurn(session, harness, { input: "Go on." }), /waits on tool calls with no result \(c1\)/);
  await requestFor("c1");
  assert.equal(ofType(await pathOf(session), "tool_result").length, 0);
  await session.close();
});

test("a step that waits for an approval and a handoff asks the model again only when both are answered", async () => {
  const { session, turn, approvals, adapter, ran, requestFor } = await pausedTurn([
    calls("checkout", "refund"),
    say("Done."),
  ]);
  assert.equal(turn.stopReason, "awaiting_approval");
  await approvals.resolve(session, [{ requestId: await requestFor("c2"), decision: "allow", by: "ada" }]);
  assert.deepEqual(ran, ["checkout", "refund"]);
  assert.equal(adapter.calls.length, 1, "the handoff still waits");
  assert.equal(ofType(await pathOf(session), "turn_end").at(-1)?.stopReason, "awaiting_handoff");
  await approvals.resolve(session, [{ requestId: await requestFor("c1"), report: "finished" }]);
  assert.equal(adapter.calls.length, 2);
  assert.equal(ofType(await pathOf(session), "turn_end").at(-1)?.stopReason, "done");
  await session.close();
});

test("a denial of a handoff is refused with nothing written, and the lockout doesn't count it", async () => {
  const options = { lockoutOwners: ["ada"], maxConsecutiveDenials: 1 };
  const { session, approvals, requestFor } = await pausedTurn(
    [calls("checkout"), say("Done.")],
    {},
    {
      approvals: options,
    },
  );
  const requestId = await requestFor("c1");
  const before = await pathOf(session);
  const denial = approvals.resolve(session, [{ requestId, decision: "deny", by: "ada" }]);
  await assert.rejects(denial, { code: "approval_refused" });
  assert.deepEqual(await pathOf(session), before);
  const result = await approvals.resolve(session, [{ requestId, report: "finished", by: "ada" }]);
  assert.deepEqual(result.locked, []);
  await session.close();
});

test("an answer from another host context is refused with nothing written, and the handoff keeps waiting", async () => {
  const { session, approvals, requestFor } = await pausedTurn(
    [calls("checkout")],
    {},
    { hostContext: { user: "ada" } },
  );
  const requestId = await requestFor("c1");
  const before = await pathOf(session);
  const stranger = approvals.resolve(session, [{ requestId, report: "finished" }], { hostContext: { user: "eve" } });
  await assert.rejects(stranger, { code: "approval_refused", message: /app_mismatch/ });
  assert.deepEqual(await pathOf(session), before);
  assert.equal(await requestFor("c1"), requestId);
  await session.close();
});

test("a report on an approval is refused with nothing written, and the call doesn't run", async () => {
  const { session, approvals, ran, requestFor } = await pausedTurn([calls("refund")]);
  const requestId = await requestFor("c1");
  const before = await pathOf(session);
  await assert.rejects(approvals.resolve(session, [{ requestId, report: "finished", by: "ada" }]), {
    code: "approval_refused",
  });
  assert.deepEqual(await pathOf(session), before);
  assert.deepEqual(ran, []);
  await session.close();
});

test("one report is enough where an approval needs two people", async () => {
  const { session, approvals, requestFor } = await pausedTurn(
    [calls("checkout"), say("Paid.")],
    {},
    {
      approvals: { quorum: quorumOf(2) },
    },
  );
  await approvals.resolve(session, [{ requestId: await requestFor("c1"), report: "finished", by: "ada" }]);
  assert.equal(ofType(await pathOf(session), "turn_end").at(-1)?.stopReason, "done");
  await session.close();
});

test("a policy that expires requests is never asked about a handoff, which keeps waiting with no denial logged", async () => {
  const judged: string[] = [];
  const quorum = {
    evaluate(request: { kind: string }) {
      judged.push(request.kind);
      return "expired" as const;
    },
  };
  const { session, approvals, requestFor } = await pausedTurn(
    [calls("checkout", "refund")],
    {},
    {
      approvals: { quorum },
    },
  );
  const handoff = await requestFor("c1");
  await approvals.resolve(session, []);
  assert.deepEqual(judged, ["approval"]);
  assert.equal(await requestFor("c1"), handoff);
  const denied = ofType(await pathOf(session), "approval_resolved").map(({ resolution }) => resolution.requestId);
  assert.equal(denied.length, 1);
  assert.ok(!denied.includes(handoff));
  await session.close();
});

test("the person who asked the agent may finish the handoff, though they may not approve their own request", async () => {
  const { session, approvals, requestFor } = await pausedTurn([calls("checkout", "refund"), say("Paid.")]);
  const [handoff, approval] = [await requestFor("c1"), await requestFor("c2")];
  const requester = { requesterId: "ada" };
  await assert.rejects(approvals.resolve(session, [{ requestId: approval, decision: "allow", by: "ada" }], requester), {
    code: "approver_is_requester",
  });
  await approvals.resolve(session, [{ requestId: handoff, report: "finished", by: "ada" }], requester);
  assert.equal(ofType(await pathOf(session), "tool_result").length, 1);
  await session.close();
});

test("three cancelled handoffs in a row lock nothing", async () => {
  const { session, approvals, requestFor } = await pausedTurn(
    [calls("checkout", "checkout", "checkout"), say("Stopped.")],
    {},
    { approvals: { lockoutOwners: ["ada"] } },
  );
  for (const callId of ["c1", "c2", "c3"]) {
    const requestId = await requestFor(callId);
    const result = await approvals.resolve(session, [{ requestId, report: "cancelled", by: "ada" }]);
    assert.deepEqual(result.locked, []);
  }
  assert.equal(ofType(await pathOf(session), "turn_end").at(-1)?.stopReason, "done");
  await session.close();
});

test("a tool's lock doesn't hold back a handoff that the tool already asked for", async () => {
  const { session, approvals, requestFor } = await pausedTurn(
    [calls("book", "book"), say("Done.")],
    {},
    {
      approvals: { lockoutOwners: ["ada"], maxConsecutiveDenials: 1 },
    },
  );
  await approvals.resolve(session, [
    { requestId: await requestFor("c1"), decision: "allow", by: "ada" },
    { requestId: await requestFor("c2"), decision: "deny", by: "ada" },
  ]);
  const result = await approvals.resolve(session, [
    { requestId: await requestFor("c1"), report: "finished", by: "ada" },
  ]);
  assert.deepEqual(result.locked, []);
  assert.equal(ofType(await pathOf(session), "turn_end").at(-1)?.stopReason, "done");
  await session.close();
});

test("one report never answers another handoff, even one of the same call and site", async () => {
  const { session, approvals, requestFor } = await pausedTurn([calls("checkout", "checkout"), say("Done.")]);
  const [first, second] = [await requestFor("c1"), await requestFor("c2")];
  const both = [first, second].map((requestId) => ({ requestId, report: "finished", by: "ada" }) as const);
  await assert.rejects(approvals.resolve(session, both, { group: "named" }), { code: "approval_reuse_refused" });
  await approvals.resolve(session, both.slice(0, 1), { group: true });
  assert.equal(await requestFor("c2"), second);
  await session.close();
});

test("an allow for the session still covers the same call after the call handed off", async () => {
  const { session, approvals, ran, requestFor } = await pausedTurn([calls("book"), calls("book"), say("Done.")]);
  await approvals.resolve(session, [{ requestId: await requestFor("c1"), decision: "allow", by: "ada" }], {
    sticky: "session",
  });
  assert.deepEqual(ran, ["book"]);
  await approvals.resolve(session, [{ requestId: await requestFor("c1"), report: "finished", by: "ada" }]);
  assert.deepEqual(ran, ["book", "book"], "the second call ran without another question");
  assert.equal(ofType(await pathOf(session), "turn_end").at(-1)?.stopReason, "awaiting_handoff");
  await session.close();
});

test("a handoff from the host's own code call is refused with an error that says so", async () => {
  const session = await open(memoryBackend());
  const { harness } = handoffHarness([]);
  const result = await harness.invokeTool(session, { tool: "checkout", input: {} });
  assert.ok(result.status === "done");
  assert.equal(result.result.isError, true);
  const text = JSON.stringify(result.result.content);
  assert.match(text, /asked a person to take over, but a call from the host's own code can't wait for that/);
  assert.doesNotMatch(text, /waiting for the person/);
  const [entry] = ofType(await pathOf(session), "tool_result");
  assert.equal(entry?.outcome, "applied");
  await session.close();
});

test("a report on a waiting code call is refused with nothing written, and the call doesn't run", async () => {
  const session = await open(memoryBackend());
  const { harness, ran } = handoffHarness([]);
  const asked = await harness.invokeTool(session, { tool: "refund", input: {} });
  assert.ok(asked.status === "awaiting_approval");
  const before = await pathOf(session);
  const requestId = asked.pending.id;
  await assert.rejects(createApprovals(harness).resolve(session, [{ requestId, report: "finished" }]), {
    code: "approval_refused",
  });
  assert.deepEqual(await pathOf(session), before);
  assert.deepEqual(ran, []);
  await session.close();
});

test.each<[string, object, string]>([
  [
    "an allow that also carries a report",
    { decision: "allow", report: "finished", by: "ada" },
    "approver_is_requester",
  ],
  ["an allow with an undefined report", { decision: "allow", report: undefined, by: "ada" }, "approver_is_requester"],
  ["another person's allow with a report", { decision: "allow", report: "finished", by: "bob" }, "approval_refused"],
])("the requester's code call doesn't run on %s, and nothing is written", async (_, given, code) => {
  const session = await open(memoryBackend());
  const { harness, ran } = handoffHarness([]);
  const asked = await harness.invokeTool(session, { tool: "refund", input: {} });
  assert.ok(asked.status === "awaiting_approval");
  const before = await pathOf(session);
  const answer = { requestId: asked.pending.id, ...given } as Resolution;
  await assert.rejects(createApprovals(harness).resolve(session, [answer], { requesterId: "ada" }), { code });
  assert.deepEqual(await pathOf(session), before);
  assert.deepEqual(ran, []);
  await session.close();
});

test("an unfit answer to an approval with a card is refused for the answer, not for the card", async () => {
  const { session, approvals, requestFor } = await pausedTurn([calls("refund")], {
    approvalCard: () => ({ action: "refund", merchantOrTarget: "shop" }),
  });
  const requestId = await requestFor("c1");
  await assert.rejects(approvals.resolve(session, [{ requestId, answer: "yes" }]), {
    code: "approval_refused",
    message: /resolution_mismatch/,
  });
  await session.close();
});

test("a handoff whose resume died with its process waits again, and a new report settles it", async () => {
  const { session, approvals, ran, requestFor } = await pausedTurn([calls("checkout"), say("Paid.")]);
  const requestId = await requestFor("c1");
  const base = { timestamp: "2026-11-22T00:00:00.000Z" };
  // What a process that died right after it wrote the report and began the resume leaves behind.
  await session.append([
    {
      ...base,
      id: "died-1",
      parentId: session.head(),
      origin: "user",
      type: "approval_resolved",
      resolution: { requestId, report: "finished", by: "ada" },
    },
  ]);
  await session.append([
    {
      ...base,
      id: "died-2",
      parentId: "died-1",
      origin: "harness",
      type: "turn_start",
      runId: "r",
      mode: "continue",
      system: "s",
    },
  ]);
  assert.equal(await requestFor("c1"), requestId);
  await approvals.resolve(session, [{ requestId, report: "finished", by: "ada" }]);
  assert.equal(ofType(await pathOf(session), "turn_end").at(-1)?.stopReason, "done");
  assert.deepEqual(ran, ["checkout"]);
  await session.close();
});
