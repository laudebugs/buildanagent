/** The call ids a session has used, which its next run must not give to another call. */
import type { SessionEntry } from "@buildanagent/protocol";
import { type Session, storageOf } from "./session.js";

function callIdOf(entry: SessionEntry): string | undefined {
  switch (entry.type) {
    case "message_block":
      return entry.block.type === "tool_call" ? entry.block.callId : undefined;
    case "code_call":
    case "tool_result":
      return entry.callId;
    case "approval_requested":
      return entry.request.callId;
    default:
      return undefined;
  }
}

/**
 * Every call id in the log: on the session's path, which goes back through the files it was branched from, and on the
 * other branches of its file. The run's own transcript can lack some, because a compaction or a shortened history left
 * them out, and an effect key without a business key goes by the id.
 */
export async function usedCallIds(session: Session): Promise<string[]> {
  const entries = [...(await session.path()), ...storageOf(session).entries];
  return [...new Set(entries.flatMap((entry) => callIdOf(entry) ?? []))];
}
