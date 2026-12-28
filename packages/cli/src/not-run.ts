/**
 * Finds the approved calls that never ran, so that a chat which stops can say that the person's answer was not used.
 */
import type { SessionEntry } from "@buildanagent/protocol";

type ToolResultEntry = Extract<SessionEntry, { type: "tool_result" }>;

/** Whether the SDK gave this result to a call that it stopped before the tool ran. */
function isNotRun({ details }: ToolResultEntry): boolean {
  const { failure } = (details ?? {}) as { failure?: { kind?: unknown } | null };
  return failure?.kind === "not_run";
}

/**
 * The results of the last step's calls that surely never ran, although `hasAnswered` says that the person answered
 * their approval. Such a call has a result, so it doesn't wait and nobody is asked again. A call that asked the person
 * something had run by then, so it is left out even when a later run of it was cancelled.
 */
export function callsNotRun(
  path: readonly SessionEntry[],
  hasAnswered: (requestId: string) => boolean,
): ToolResultEntry[] {
  // A call id may come back in a later step, so only the entries after the last message of the model count.
  const step = path.slice(path.findLastIndex((entry) => entry.type === "message_block" && entry.role === "assistant"));
  const requests = step.flatMap((entry) => (entry.type === "approval_requested" ? [entry.request] : []));
  const answered = new Set(requests.filter(({ id }) => hasAnswered(id)).map(({ callId }) => callId));
  const hadRun = new Set(requests.filter(({ kind }) => kind !== "approval").map(({ callId }) => callId));
  return step.filter(
    (entry): entry is ToolResultEntry =>
      entry.type === "tool_result" && isNotRun(entry) && answered.has(entry.callId) && !hadRun.has(entry.callId),
  );
}
