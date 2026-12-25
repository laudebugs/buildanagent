/** The key a lease counts a call under, so deciding one call twice counts once and two calls never share a count. */
import type { SessionEntry } from "@buildanagent/protocol";
import { canonicalInputHash } from "@buildanagent/sdk";
import type { PolicyContext, ToolCall } from "./types.js";

/**
 * The id of the log entry that made the call. A provider may give two calls one id, so the call's id is not enough. It
 * is `undefined` when no entry made the call, and when one message holds the id twice, because nothing then says which
 * of the two is being decided.
 */
function entryOf(callId: string, entries: readonly SessionEntry[]): string | undefined {
  const made = entries.filter(
    (entry) =>
      (entry.type === "message_block" && entry.block.type === "tool_call" && entry.block.callId === callId) ||
      (entry.type === "code_call" && entry.callId === callId),
  );
  // A sandbox escalation has no entry but the request that asked for it.
  const last =
    made.at(-1) ?? entries.findLast((entry) => entry.type === "approval_requested" && entry.request.callId === callId);
  if (last?.type !== "message_block") return last?.id;
  const twins = made.filter((entry) => entry.type === "message_block" && entry.messageId === last.messageId);
  return twins.length === 1 ? last.id : undefined;
}

/**
 * A key that is the same each time one call is decided. It covers the session, its branch, the entry that made the
 * call, the tool and the input, so a fork, a re-run or a changed input gets a key of its own. A call that can't be told
 * apart from others gets a new key each time, which can count it twice and never leaves a call uncounted.
 */
export async function callKeyOf(call: ToolCall, ctx: PolicyContext): Promise<string> {
  const entry = entryOf(call.callId, ctx.entries);
  if (ctx.sessionScope === undefined || entry === undefined) return globalThis.crypto.randomUUID();
  const { tenant, userId, sessionId, branch } = ctx.sessionScope;
  return canonicalInputHash([tenant, userId, sessionId, branch, entry, call.callId, call.tool, call.input]);
}
