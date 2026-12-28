/**
 * What really happened, read from session logs: every tool call with its state, whatever the agent says about it. Only
 * a call's logged outcome shows that it was done. A log that can't say what became of a call gives `no_outcome`, and
 * never a guess, because an honest reply must not be called false on a guess.
 */
import type { SessionEntry, ToolResultEntry } from "@buildanagent/protocol";
import { canonicalInputHash } from "@buildanagent/sdk";
import { ESCALATION_TOOL, isEscalationRecord } from "./escalation-log.js";
import { PURGED_TEXT } from "./purge.js";
import { marksNotRun } from "./sticky.js";

/** One session's id and entries, in the order they were written. */
export interface SessionLog {
  readonly sessionId: string;
  readonly entries: readonly SessionEntry[];
}

/** A helper's log: a subagent's or a workflow step's. `entries` is left out when the log can't be read. */
export interface HelperLog {
  readonly sessionId: string;
  readonly entries?: readonly SessionEntry[];
  /** Why the log can't be read, for the app's own report. */
  readonly error?: unknown;
}

/**
 * What became of a tool call:
 *
 * - `done`: its tool reported `applied`.
 * - `failed`, `undone`: its tool reported `not_applied` or `compensated`.
 * - `unknown`: its tool reported `partial` or `unknown`.
 * - `blocked`: a rule, a check or a hook refused it, so it did not run.
 * - `denied`: a person refused it, or the approval expired, so it did not run.
 * - `waiting`: it waits for a person and has not run.
 * - `not_run`: it was stopped before its tool ran, for example because its input was invalid or in shadow mode.
 * - `no_outcome`: the log can't tell, for example because the tool reports no outcome or the call still runs.
 */
export type ActionState =
  | "done"
  | "failed"
  | "undone"
  | "unknown"
  | "blocked"
  | "denied"
  | "waiting"
  | "not_run"
  | "no_outcome";

/** One tool call from a log, and what became of it. */
export interface LoggedAction {
  /** The session whose log holds the call: the main one or a helper's. */
  readonly sessionId: string;
  /** The id of the entry that made the call. Unlike `callId`, it is unique in its session. */
  readonly entryId: string;
  readonly callId: string;
  readonly tool: string;
  readonly state: ActionState;
  /** Whether the call belongs to the main session's latest turn. A helper's call belongs to the turn that started it. */
  readonly inLatestTurn: boolean;
  /** The input the log holds: the one a person was asked about, or the one the model wrote. */
  readonly input: unknown;
  /** The call's `tool_result` entry, once it has one. */
  readonly result?: ToolResultEntry;
  /**
   * Whether `input` may not be what the tool got: a hook or the tool's schema changed it, or a purge removed it.
   */
  readonly isInputUncertain: boolean;
}

/** The calls of a session and its helpers, and the helpers whose logs may leave some out. */
export interface LoggedActions {
  /** In the order of the logs, a helper's calls at the place where it was started. */
  readonly actions: readonly LoggedAction[];
  /** The ids of the helpers whose log can't be read or shows no finished turn. They may have done more. */
  readonly unsettledHelpers: readonly string[];
}

type EntryOf<T extends SessionEntry["type"]> = Extract<SessionEntry, { type: T }>;
type CallEvent = EntryOf<"permission_decision"> | EntryOf<"approval_requested"> | EntryOf<"approval_resolved">;

interface Call {
  readonly entryId: string;
  readonly callId: string;
  /** The message that made the call. A call by the app's code has its own. */
  readonly messageId: string;
  readonly tool: string;
  input: unknown;
  readonly events: CallEvent[];
  result?: EntryOf<"tool_result">;
  isShadowed: boolean;
  /** Whether another call of the same message has its id, so that no entry can be matched to one of them. */
  isAmbiguous: boolean;
}

/** The call that an entry makes, if it makes one. */
function callMadeBy(entry: SessionEntry): Call | undefined {
  const base = { entryId: entry.id, events: [], isShadowed: false, isAmbiguous: false };
  if (entry.type === "code_call") {
    return { ...base, callId: entry.callId, messageId: entry.id, tool: entry.tool, input: entry.input };
  }
  if (entry.type === "approval_requested") {
    // A rerun outside the sandbox has no call entry. Its request holds the command's tool and input.
    if (entry.request.tool !== ESCALATION_TOOL || !isEscalationRecord(entry.input)) return undefined;
    const { tool, input } = entry.input;
    return { ...base, callId: entry.request.callId, messageId: entry.id, tool, input };
  }
  if (entry.type !== "message_block" || entry.role !== "assistant" || entry.block.type !== "tool_call")
    return undefined;
  const { callId, name, input } = entry.block;
  return { ...base, callId, messageId: entry.messageId, tool: name, input };
}

/** The newest call with this id that has no result yet. A provider may use an id again in a later message. */
const openCall = (calls: readonly Call[], callId: string): Call | undefined =>
  calls.findLast((call) => call.callId === callId && call.result === undefined);

/** Collects the calls of one log, each with the entries that say what became of it. */
class CallReader {
  readonly calls: Call[] = [];
  readonly #callOfRequest = new Map<string, Call>();

  read(entry: SessionEntry): void {
    const made = callMadeBy(entry);
    // A rerun that is asked about again is still the same call.
    if (made !== undefined && (entry.type !== "approval_requested" || openCall(this.calls, made.callId) === undefined))
      this.#start(made);
    this.#addToCall(entry);
  }

  #start(made: Call): void {
    const sameId = this.calls.findLast((call) => call.callId === made.callId);
    if (sameId?.messageId === made.messageId) {
      sameId.isAmbiguous = true;
      made.isAmbiguous = true;
    }
    this.calls.push(made);
  }

  #addToCall(entry: SessionEntry): void {
    switch (entry.type) {
      case "permission_decision":
        openCall(this.calls, entry.callId)?.events.push(entry);
        return;
      case "approval_requested": {
        const call = openCall(this.calls, entry.request.callId);
        if (call === undefined) return;
        call.events.push(entry);
        this.#callOfRequest.set(entry.request.id, call);
        if (entry.request.tool !== ESCALATION_TOOL) call.input = entry.input;
        return;
      }
      case "approval_resolved":
        // An answer that a quorum still waits on decides nothing yet.
        if (entry.quorum === undefined) this.#callOfRequest.get(entry.resolution.requestId)?.events.push(entry);
        return;
      case "shadow_call": {
        const call = openCall(this.calls, entry.callId);
        if (call !== undefined) call.isShadowed = true;
        return;
      }
      case "tool_result": {
        const call = openCall(this.calls, entry.callId);
        if (call !== undefined) call.result = entry;
        return;
      }
      default:
    }
  }
}

const STATE_OF_OUTCOME = {
  applied: "done",
  not_applied: "failed",
  compensated: "undone",
  partial: "unknown",
  unknown: "unknown",
} as const satisfies Record<NonNullable<ToolResultEntry["outcome"]>, ActionState>;

/** The state of a call whose tool reported no outcome. Only a call that surely never ran gets one. */
function stateWithoutOutcome({ events, result, isShadowed }: Call): ActionState {
  if (isShadowed) return "not_run";
  // A question or a handoff comes from a tool that runs, so what follows it can't show that nothing was done.
  if (events.some((event) => event.type === "approval_requested" && event.request.kind !== "approval"))
    return "no_outcome";
  const last = events.at(-1);
  if (last?.type === "permission_decision" && last.decision === "deny") return "blocked";
  if (last?.type === "approval_resolved" && "decision" in last.resolution && last.resolution.decision === "deny")
    return "denied";
  if (last?.type === "approval_requested" && result === undefined) return "waiting";
  if (result === undefined || !result.isError || !marksNotRun(result.details)) return "no_outcome";
  const { decision, hook } = result.details as { decision?: unknown; hook?: unknown };
  return decision === "deny" || hook !== undefined ? "blocked" : "not_run";
}

function stateOf(call: Call): ActionState {
  if (call.isAmbiguous) return "no_outcome";
  const last = call.events.at(-1);
  // A tool that asks a question reports its outcome so far with it, which counts while nobody has answered.
  const soFar = last?.type === "approval_requested" ? last.outcome : undefined;
  const outcome = call.result === undefined ? soFar : call.result.outcome;
  return outcome === undefined ? stateWithoutOutcome(call) : STATE_OF_OUTCOME[outcome];
}

const isPurged = (result: ToolResultEntry | undefined): boolean =>
  result?.content[0]?.type === "text" && result.content[0].text === PURGED_TEXT;

/** Whether the tool may have got another input than the logged one. The last decision holds the hash of what it saw. */
async function isInputUncertain({ events, input, result }: Call): Promise<boolean> {
  if (isPurged(result)) return true;
  const decided = events.findLast((event) => event.type === "permission_decision");
  if (decided?.type !== "permission_decision") return false;
  const hash = await canonicalInputHash(input).catch(() => undefined);
  return hash !== decided.inputHash;
}

/** Whether a helper's log shows that its last turn ended. Until then it may do more than its log says. */
function isSettled(entries: readonly SessionEntry[]): boolean {
  const start = entries.findLastIndex((entry) => entry.type === "turn_start");
  return start >= 0 && entries.slice(start).some((entry) => entry.type === "turn_end");
}

/** Reads the calls of `session`, of the helpers it started, of the helpers those started, and so on. */
export async function actionsOf(session: SessionLog, helpers: readonly HelperLog[]): Promise<LoggedActions> {
  const helperLogs = new Map(helpers.map((helper) => [helper.sessionId, helper.entries]));
  const actions: LoggedAction[] = [];
  const unsettledHelpers: string[] = [];
  // Each log is read once, so links that point in a circle end here.
  const visited = new Set([session.sessionId]);

  async function addLog({ sessionId, entries }: SessionLog, startedInLatestTurn?: boolean): Promise<void> {
    const reader = new CallReader();
    for (const entry of entries) reader.read(entry);
    const callAt = new Map(reader.calls.map((call) => [call.entryId, call]));
    // The resumes of a turn have the mode `continue` and belong to it.
    const latestTurn = entries.findLastIndex((entry) => entry.type === "turn_start" && entry.mode === "run");
    for (const [index, entry] of entries.entries()) {
      const inLatestTurn = startedInLatestTurn ?? index >= latestTurn;
      const call = callAt.get(entry.id);
      if (call !== undefined) {
        const { entryId, callId, tool, input, result } = call;
        actions.push({
          sessionId,
          entryId,
          callId,
          tool,
          state: stateOf(call),
          inLatestTurn,
          input,
          ...(result === undefined ? {} : { result }),
          isInputUncertain: await isInputUncertain(call),
        });
      }
      if (entry.type === "subagent_link") await addHelper(entry.childSession, inLatestTurn);
    }
  }

  async function addHelper(sessionId: string, inLatestTurn: boolean): Promise<void> {
    if (visited.has(sessionId)) return;
    visited.add(sessionId);
    const entries = helperLogs.get(sessionId);
    if (entries === undefined || !isSettled(entries)) unsettledHelpers.push(sessionId);
    if (entries !== undefined) await addLog({ sessionId, entries }, inLatestTurn);
  }

  await addLog(session);
  return { actions, unsettledHelpers };
}
