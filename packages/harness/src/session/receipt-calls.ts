/**
 * What the log says about each tool call of a turn, gathered for its receipt: the call, every permission decision, what
 * people were asked and answered, and the result. A provider may repeat a call id or send none, so an entry is matched
 * to a call the way the SDK pairs them: it belongs to the newest message that made a call with its id.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import { canonicalInputHash } from "@buildanagent/sdk";
import { ESCALATION_TOOL, escalationsOf } from "./escalation-log.js";

export type EntryOf<T extends SessionEntry["type"]> = Extract<SessionEntry, { type: T }>;

/** One entry that says who let a call run or was asked about it. */
export type CallEvent = EntryOf<"permission_decision"> | EntryOf<"approval_requested"> | EntryOf<"approval_resolved">;

/** One tool call and the entries that belong to it, in the log's order. */
export interface LoggedCall {
  /** The id of the entry that made the call, which is unique in the log, unlike `callId`. */
  readonly entryId: string;
  /** The id the provider gave, which may be blank or another call's too. */
  readonly callId: string;
  readonly tool: string;
  readonly input: unknown;
  /** When the call was made, as the log has it. */
  readonly madeAt: string;
  readonly events: readonly CallEvent[];
  readonly result?: EntryOf<"tool_result">;
  /** True when shadow mode recorded the call in place of running it. */
  readonly shadowed: boolean;
  /** For a rerun outside the sandbox, whether it started. Its result doesn't always say. */
  readonly started?: boolean;
}

interface Draft extends LoggedCall {
  /** The message that made the call. A code call has its own. */
  readonly messageId: string;
  readonly events: CallEvent[];
  result?: EntryOf<"tool_result">;
  shadowed: boolean;
}

function madeCall(entry: SessionEntry): Draft | undefined {
  const base = { entryId: entry.id, madeAt: entry.timestamp, events: [], shadowed: false };
  if (entry.type === "code_call") {
    return { ...base, callId: entry.callId, tool: entry.tool, input: entry.input, messageId: entry.id };
  }
  if (entry.type !== "message_block" || entry.role !== "assistant" || entry.block.type !== "tool_call")
    return undefined;
  const { callId, name, input } = entry.block;
  return { ...base, callId, tool: name, input, messageId: entry.messageId };
}

/** The unanswered calls with this id in the newest message that has one, in the order the model made them. */
function openCalls(calls: readonly Draft[], callId: string): Draft[] {
  const open = calls.filter((call) => call.callId === callId && call.result === undefined);
  const newest = open.at(-1)?.messageId;
  return open.filter((call) => call.messageId === newest);
}

const isDecided = (call: Draft): boolean => call.events.some((event) => event.type === "permission_decision");

function isWaiting(call: Draft): boolean {
  const last = call.events.at(-1);
  return last?.type === "approval_requested";
}

/** The call a decision or a request is about. When calls of one message share an id, the hash of the input decides. */
async function callForInput(calls: readonly Draft[], callId: string, inputHash: string): Promise<Draft | undefined> {
  const open = openCalls(calls, callId);
  if (open.length < 2) return open[0];
  const hashes = await Promise.all(open.map((call) => canonicalInputHash(call.input).catch(() => undefined)));
  const sameInput = open.filter((_, index) => hashes[index] === inputHash);
  // A hook may have changed the input, so that no hash fits. The gate decides a message's calls in their order.
  const candidates = sameInput.length === 0 ? open : sameInput;
  return candidates.find((call) => !isDecided(call)) ?? candidates[0];
}

/** Adds one entry to the call it belongs to. `asked` maps a request's id to its call, which is all an answer names. */
async function addEntry(calls: Draft[], asked: Map<string, Draft>, entry: SessionEntry): Promise<void> {
  switch (entry.type) {
    case "permission_decision": {
      const call = await callForInput(calls, entry.callId, entry.inputHash);
      call?.events.push(entry);
      return;
    }
    case "approval_requested": {
      const call = await callForInput(calls, entry.request.callId, entry.request.inputHash);
      if (call === undefined) return;
      call.events.push(entry);
      asked.set(entry.request.id, call);
      return;
    }
    case "approval_resolved":
      asked.get(entry.resolution.requestId)?.events.push(entry);
      return;
    case "shadow_call": {
      const call = await callForInput(calls, entry.callId, entry.inputHash);
      if (call !== undefined) call.shadowed = true;
      return;
    }
    case "tool_result": {
      const open = openCalls(calls, entry.callId);
      const call = open.find((candidate) => !isWaiting(candidate)) ?? open[0];
      if (call !== undefined) call.result = entry;
      return;
    }
    default:
  }
}

/**
 * The calls that `entries` hold, in the order they were made. `kind` chooses the model's calls or those of the host's
 * own code, which can stand between the entries of a turn.
 */
export async function callsIn(entries: readonly SessionEntry[], kind: "model" | "code"): Promise<LoggedCall[]> {
  const calls: Draft[] = [];
  const asked = new Map<string, Draft>();
  for (const entry of entries) {
    const made = madeCall(entry);
    if (made !== undefined) calls.push(made);
    else await addEntry(calls, asked, entry);
  }
  const codeCalls = new Set(entries.flatMap((entry) => (entry.type === "code_call" ? [entry.id] : [])));
  return calls.filter((call) => codeCalls.has(call.entryId) === (kind === "code"));
}

/** A rerun outside the sandbox as a call, from its own entries. `undefined` when `entries` hold none with this id. */
export function escalationIn(entries: readonly SessionEntry[], id: string): LoggedCall | undefined {
  const record = escalationsOf(entries).get(id);
  const asked = entries.find((entry) => entry.type === "approval_requested" && entry.request.callId === id);
  if (record === undefined || asked === undefined) return undefined;
  const requests = new Set<string>();
  const events: CallEvent[] = [];
  for (const entry of entries) {
    if (entry.type === "approval_requested" && entry.request.callId === id) {
      requests.add(entry.request.id);
      events.push(entry);
    } else if (entry.type === "approval_resolved" && requests.has(entry.resolution.requestId)) events.push(entry);
    else if (entry.type === "permission_decision" && entry.callId === id) events.push(entry);
  }
  return {
    entryId: asked.id,
    callId: id,
    tool: ESCALATION_TOOL,
    input: record.requested.input,
    madeAt: asked.timestamp,
    events,
    ...(record.result === undefined ? {} : { result: record.result }),
    shadowed: false,
    started: record.started,
  };
}

const NAME_FOR_BLANK_ID = "call";

/**
 * Ids that are unique, in the order of `ids`. The first call with an id keeps it. A repeat gets a number, such as
 * `call_0#2`, and a blank id becomes `call`; neither takes an id that another call has. Broken characters are replaced
 * first, as signing does, because that can make two ids the same.
 */
export function uniqueCallIds(ids: readonly string[]): string[] {
  const repaired = ids.map((id) => id.toWellFormed());
  const taken = new Set(repaired);
  const given = new Set<string>();
  return repaired.map((id) => {
    const isBlank = id.trim() === "";
    if (!isBlank && !given.has(id)) {
      given.add(id);
      return id;
    }
    const base = isBlank ? NAME_FOR_BLANK_ID : id;
    let unique = isBlank ? base : `${base}#2`;
    for (let count = 2; taken.has(unique); count += 1) unique = `${base}#${count}`;
    taken.add(unique);
    return unique;
  });
}
