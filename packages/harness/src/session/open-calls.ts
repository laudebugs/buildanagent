/**
 * The calls of a log that have no result yet, each with the requests that were made for it. A log that an earlier
 * version wrote can hold a call id again in a later message, so an entry belongs to the latest call before it that has
 * its id. Whoever asks what was requested for a call reads it here, so that a request never counts for another call
 * with the same id.
 */
import type { SessionEntry } from "@buildanagent/protocol";

type Requested = Extract<SessionEntry, { type: "approval_requested" }>;

/** A call that the model made and that has no result yet. */
export interface OpenCall {
  readonly callId: string;
  readonly name: string;
  readonly messageId: string;
  /** Whether the turn that made the call ended to wait for a person. */
  readonly isPaused: boolean;
  /** What a person was asked about this call, oldest first. */
  readonly requests: readonly Requested[];
}

/** The stop reasons of a run that waits for a person. */
export const PAUSES: ReadonlySet<string> = new Set([
  "awaiting_approval",
  "awaiting_handoff",
  "clarification_requested",
]);

interface Draft extends OpenCall {
  readonly turn: number;
  isPaused: boolean;
  readonly requests: Requested[];
}

function callsIn({ role, messageId, block }: Extract<SessionEntry, { type: "message_block" }>) {
  if (role !== "assistant" || block.type !== "tool_call") return [];
  return [{ callId: block.callId, name: block.name, messageId }];
}

/** The calls on `path` with no result, in the order the model made them. */
export function openCallsOf(path: readonly SessionEntry[]): OpenCall[] {
  let open: Draft[] = [];
  let turn = 0;
  for (const entry of path) {
    switch (entry.type) {
      case "turn_start":
        turn += 1;
        break;
      case "turn_end":
        if (!PAUSES.has(entry.stopReason)) break;
        for (const call of open) if (call.turn === turn) call.isPaused = true;
        break;
      case "message_block":
        open.push(...callsIn(entry).map((call) => ({ ...call, turn, isPaused: false, requests: [] })));
        break;
      case "approval_requested":
        open.findLast(({ callId }) => callId === entry.request.callId)?.requests.push(entry);
        break;
      case "tool_result":
        open = open.filter(({ callId }) => callId !== entry.callId);
        break;
      default:
    }
  }
  return open;
}

/** The latest call with each id, which is the only one that anything written from now on can be about. */
export function latestOpenCalls(path: readonly SessionEntry[]): OpenCall[] {
  return [...new Map(openCallsOf(path).map((call) => [call.callId, call])).values()];
}
