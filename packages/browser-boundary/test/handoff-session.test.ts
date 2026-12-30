// A whole harness session over the fake shell: the agent meets a login wall and hands the page over, the program
// restarts, and the person's answer resumes the turn. The broker supplies both functions that the harness calls.
import assert from "node:assert/strict";
import {
  type BrowserBroker,
  createBrowserBroker,
  isBrowserBoundaryError,
  type WaitingHandoff,
} from "@buildanagent/browser-boundary";
import { type FakePage, type FakeShell, fakeShell } from "@buildanagent/browser-boundary/testing";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { createHarness } from "@buildanagent/harness/server";
import {
  createApprovals,
  memoryIndex,
  memoryLock,
  memoryStore,
  openSession,
  runTurn,
  type Session,
} from "@buildanagent/harness/session";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { defineTool, hmacSigner } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";

const SHOP = "https://shop.example";
const LOGIN: FakePage = { url: `${SHOP}/login`, obstacles: [{ kind: "login" }] };
const ORDERS: FakePage = {
  url: `${SHOP}/orders`,
  cookies: { sid: "s3cr3t" },
  nodes: [{ role: "heading", name: "Your orders" }],
};
const KEY = { userId: "ada", sessionId: "s1" };
const SIGNING_KEYS = { keys: { k1: Uint8Array.from({ length: 32 }, (_, index) => index + 1) }, current: "k1" };

type Steps = ConstructorParameters<typeof ScriptedModel>[0];
const calls = (name: string, callId: string) => ({
  content: [{ type: "tool_call" as const, callId, name, input: {} }],
});
const say = (text: string) => ({ usage: {}, content: [{ type: "text" as const, text }] });

/** What outlives the program: the session's log, the window, and what the app kept about its sign-ins. */
function outliving() {
  return {
    backend: { store: memoryStore(), index: memoryIndex(), lock: memoryLock() },
    shell: fakeShell({ pages: [LOGIN, ORDERS] }),
    hadLoginCookies: new Map<string, boolean>(),
  };
}

/** The program as an app would write it: a broker, one tool that hands over, and one that reads the page. */
function startProgram(steps: Steps, shell: FakeShell, hadLoginCookies: Map<string, boolean>) {
  const broker = createBrowserBroker({
    shell,
    sites: { public: [], auth: ["shop.example"] },
    secrets: () => [],
    loginCookies: { "shop.example": "sid" },
  });
  const signIn = defineTool({
    name: "sign_in",
    description: "Hands the sign-in to the person.",
    inputSchema: { type: "object", properties: {} },
    effect: { kind: "write" },
    async execute(_input, ctx) {
      const handoffId = ctx.handoffId();
      const { details, hadLoginCookie } = await broker.handOver({ partition: "auth", handoffId });
      if (hadLoginCookie !== undefined) hadLoginCookies.set(handoffId, hadLoginCookie);
      return { content: [], pause: { kind: "handoff", handoff: details } };
    },
  });
  const readPage = defineTool({
    name: "read_page",
    description: "Reads the page.",
    inputSchema: { type: "object", properties: {} },
    async execute() {
      const { nodes } = await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" });
      return { content: [{ type: "text", text: nodes.map(({ name }) => name).join() }] };
    },
  });
  const registry = createToolRegistry();
  for (const definition of [signIn, readPage]) {
    registry.register({ name: definition.name, source: "builtin", definition: definition as never });
  }
  const allow = [{ tool: "sign_in" }, { tool: "read_page" }];
  const pipeline = createPermissionPipeline(
    { mode: "default", interactive: true, policyVersion: "p1", allow },
    registry,
  );
  const model = createModel({ adapter: new ScriptedModel(steps), id: "scripted-model", retries: 0 }) as Model;
  const { checkHandoff, onHandoffEnd } = broker;
  const harness = createHarness({
    registry,
    model,
    pipeline,
    system: "s",
    signer: hmacSigner(SIGNING_KEYS),
    checkHandoff,
    onHandoffEnd,
  });
  return { broker, harness };
}

/** What each tool call of the session gave the model, as one text. */
const toolResults = async (session: Session) =>
  (await session.path()).filter(({ type }) => type === "tool_result").map((entry) => JSON.stringify(entry));

async function isLocked(broker: BrowserBroker): Promise<boolean> {
  const reason: unknown = await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" }).then(
    () => undefined,
    (error: unknown) => error,
  );
  return isBrowserBoundaryError(reason) && reason.code === "profile_handed_over";
}

/** Runs a turn until the agent has handed the login wall over, and then ends the program. */
async function stopAtLoginWall({ backend, shell, hadLoginCookies }: ReturnType<typeof outliving>) {
  const { broker, harness } = startProgram([calls("sign_in", "c1")], shell, hadLoginCookies);
  await broker.navigate({ partition: "auth", url: LOGIN.url });
  const session = await openSession({ ...backend, key: KEY });
  await runTurn(session, harness, { input: "Show my orders." });
  assert.equal(await isLocked(broker), true);
  broker.close();
  await session.close();
}

/** Starts the program again, and locks the profiles for the handoffs that the session's log says still wait. */
async function restart({ backend, shell, hadLoginCookies }: ReturnType<typeof outliving>, steps: Steps) {
  const { broker, harness } = startProgram(steps, shell, hadLoginCookies);
  const session = await openSession({ ...backend, key: KEY });
  const approvals = createApprovals(harness);
  const [waits] = await approvals.pending(session);
  assert.ok(waits?.request.handoff, "a handoff waits");
  const { handoff: details, id: handoffId } = waits.request;
  const hadLoginCookie = hadLoginCookies.get(handoffId);
  const waiting: WaitingHandoff = { handoffId, details, ...(hadLoginCookie === undefined ? {} : { hadLoginCookie }) };
  await broker.restoreHandoffs([waiting]);
  assert.equal(await isLocked(broker), true);
  const report = (answer: "finished" | "cancelled") =>
    approvals.resolve(session, [{ requestId: handoffId, report: answer, by: "ada" }]);
  return { broker, session, report };
}

describe("a session that restarts during a handoff", () => {
  test("goes on once the person has signed in", async () => {
    const kept = outliving();
    await stopAtLoginWall(kept);
    const { broker, session, report } = await restart(kept, [calls("read_page", "c2"), say("Here they are.")]);
    await kept.shell.navigate({ partition: "auth", url: ORDERS.url });
    await report("finished");
    const [signIn, page] = await toolResults(session);
    assert.match(signIn ?? "", /"check":"confirmed"/);
    assert.match(page ?? "", /Your orders/);
    assert.deepEqual(kept.shell.shownHandoffs, []);
    assert.equal(await isLocked(broker), false);
    await session.close();
  });

  test("tells the agent that the person isn't signed in, and it can hand over again", async () => {
    const kept = outliving();
    await stopAtLoginWall(kept);
    const { broker, session, report } = await restart(kept, [calls("sign_in", "c2")]);
    await report("finished");
    assert.match((await toolResults(session))[0] ?? "", /"check":"not_done"/);
    assert.equal(await isLocked(broker), true);
    await session.close();
  });

  test("keeps the agent from the page after a cancel", async () => {
    const kept = outliving();
    await stopAtLoginWall(kept);
    const { session, report } = await restart(kept, [calls("read_page", "c2"), say("You stopped.")]);
    await report("cancelled");
    const [signIn, page] = await toolResults(session);
    assert.match(signIn ?? "", /"report":"cancelled"/);
    assert.match(page ?? "", /stopped before they were done/);
    await session.close();
  });
});
