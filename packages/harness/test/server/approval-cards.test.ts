// The card of a request over the protocol: a client that may see the session gets it with the request, so it can show the
// person the details without reading the session's log.
import assert from "node:assert/strict";
import { inProcessTransport } from "@buildanagent/harness/server";
import type { ServerMessage, ServerRequest } from "@buildanagent/protocol";
import { describe, test } from "vitest";
import { memoryBackend } from "../session/memory-backend.js";
import { approvalSetup, callTool, init, reply, requestsOf, settledCount, text, until } from "./server-helpers.js";

type ApprovalRequest = Extract<ServerRequest, { method: "approval/request" }>;

const CARD = { action: "refund", merchantOrTarget: "Example Shop", amount: "49.90", currency: "EUR" };

/** A session of ada's that waits on two refunds, of which only the first has a card, and ada's client. */
async function waiting() {
  const approvalCard = ({ input }: { input: unknown }) => ((input as { id: string }).id === "o1" ? CARD : undefined);
  const steps = [{ content: [callTool("c1", "refund", { id: "o1" }), callTool("c2", "refund", { id: "o2" })] }];
  const setup = approvalSetup([...steps, reply("Done.")], [], {}, memoryBackend(), { approvalCard });
  const connect = (userId: string) => {
    const client = inProcessTransport(setup.dispatcher, { identity: { userId } });
    const seen: ServerMessage[] = [];
    client.onMessage((message) => seen.push(message));
    const asked = () => requestsOf(seen, "approval/request") as ApprovalRequest[];
    return { client, seen, asked };
  };
  const ada = connect("ada");
  await init(ada.client);
  const { session } = await ada.client.request("session/create", { cwd: "/work" });
  await ada.client.request("turn/start", { session, input: text("Refund") });
  await until(() => settledCount(ada.seen) === 1, "the turn");
  return { ada, session, connect };
}

describe("a request's card", () => {
  test("goes out with approval/request, and is left out for a request without one", async () => {
    const { ada, session, connect } = await waiting();
    const cards = ada.asked().map(({ params }) => params.card);
    assert.deepEqual(cards, [CARD, undefined]);
    assert.ok(!("card" in (ada.asked()[1]?.params ?? {})));
    const later = connect("ada");
    await init(later.client);
    await later.client.request("session/open", { session, cwd: "/work" });
    await until(() => later.asked().length === 2, "the questions");
    assert.deepEqual(later.asked()[0]?.params.card, CARD);
  });

  test("is in approval/list by request id, and in initialize beside its request", async () => {
    const { ada, session, connect } = await waiting();
    const listed = await ada.client.request("approval/list", { session });
    const [first] = listed.pending;
    assert.deepEqual(listed.pendingCards, { [first?.id as string]: CARD });
    const { pending } = await init(connect("ada").client);
    assert.deepEqual(
      pending.map((entry) => entry.card),
      [CARD, undefined],
    );
  });

  test("never reaches a connection that may not see the session", async () => {
    const { session, connect } = await waiting();
    const eve = connect("eve");
    await assert.rejects(init(eve.client));
    const stranger = connect("ada");
    await init(stranger.client);
    await assert.rejects(stranger.client.request("approval/list", { session }));
    assert.deepEqual([...eve.asked(), ...stranger.asked()], []);
    assert.ok(!JSON.stringify(eve.seen).includes("Example Shop"));
  });
});
