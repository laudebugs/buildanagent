// The second process of the handoff test: it finds the handoff in the log, reports it finished, and prints how the turn
// ended and what the model read. Its arguments are the folder that holds the session, and the user's and session's ids.
import { join } from "node:path";
import { createApprovals, openSession } from "@buildanagent/harness/session";
import { fileIndex, fileLock, jsonlStore } from "@buildanagent/harness/session/jsonl";
import { handoffHarness } from "./handoff-fixture.js";

const [dir, userId, sessionId] = process.argv.slice(2) as [string, string, string];
const session = await openSession({
  store: jsonlStore({ dir: join(dir, "sessions") }),
  index: fileIndex({ dir: join(dir, "pointers") }),
  lock: fileLock({ dir: join(dir, "locks") }),
  key: { userId, sessionId },
});
const { harness, adapter, ran } = handoffHarness([{ usage: {}, content: [{ type: "text", text: "Paid." }] }], {
  checkHandoff: async () => "confirmed",
});
const approvals = createApprovals(harness);
const waiting = (await approvals.pending(session)).map(({ request }) => request);
const result = await approvals.resolve(
  session,
  waiting.map(({ id }) => ({ requestId: id, report: "finished", by: "ada" })),
);
await session.close();
const read = JSON.stringify(adapter.calls[0]?.context.messages.at(-1));
console.log(
  JSON.stringify({
    waiting: waiting.map(({ handoff }) => handoff),
    stopReason: "stopReason" in result && result.stopReason,
    ran,
    read,
  }),
);
