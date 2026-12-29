/**
 * What really happened, read from session logs: every tool call with its state, whatever the agent says about it. Only
 * a call's logged outcome shows that it was done. A log that can't say what became of a call gives `no_outcome`, and
 * never a guess, because an honest reply must not be called false on a guess.
 */
import type { SessionEntry, ToolResultEntry } from "@buildanagent/protocol";
import { canonicalInputHash } from "@buildanagent/sdk";
import { ESCALATION_TOOL, isEscalationRecord } from "./escalation-log.js";
import { isPurgedContent } from "./purge.js";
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
 * - `failed`: its tool reported `not_applied`.
 * - `undone`: its tool reported `compensated`, or a later call by the app's code undid it (`compensates`).
 * - `unknown`: its tool reported `partial` or `unknown`.
 * - `blocked`: a rule, a check or a hook refused it, so it did not run.
 * - `denied`: a person refused it, or the approval expired, so it did not run.
 * - `waiting`: it waits for a person and has not run.
 * - `not_run`: it was stopped before its tool ran, for example because its input was invalid or in shadow mode.
 * - `no_outcome`: the log can't tell, for example because the tool reports no outcome or the call still runs.
 *
 * A call that was answered on two branches of the log is `done` when either shows that.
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
  /** The ids of the helpers whose log can't be read or shows that its last turn has not ended. They may have done more. */
  readonly unsettledHelpers: readonly string[];
}

type EntryOf<T extends SessionEntry["type"]> = Extract<SessionEntry, { type: T }>;

/** An entry that says something about a call: a decision, a request to a person, its answer, a result or a mark. */
type CallEvent =
  | EntryOf<"permission_decision">
  | EntryOf<"approval_requested">
  | EntryOf<"approval_resolved">
  | EntryOf<"shadow_call">
  | EntryOf<"tool_result">;

interface Call {
  readonly entryId: string;
  readonly callId: string;
  /** The message that made the call. A call by the app's code has its own. */
  readonly messageId: string;
  readonly tool: string;
  readonly input: unknown;
  /** The id of the code call that this one undoes, when it undoes one. */
  readonly compensates?: string;
  /**
   * What the log says about the call on each branch, oldest first. A call has several branches when HEAD was moved back
   * to its question and the question was answered again.
   */
  readonly branches: CallEvent[][];
  /** Whether another call of the same message has its id, so that no entry can be matched to one of them. */
  isAmbiguous: boolean;
  /** Set when a later call undid this one, or may have. */
  undone?: "undone" | "no_outcome";
}

/** The call that an entry makes, if it makes one. */
function callMadeBy(entry: SessionEntry): Call | undefined {
  const base = { entryId: entry.id, branches: [], isAmbiguous: false };
  if (entry.type === "code_call") {
    const { callId, tool, input, compensates } = entry;
    return { ...base, callId, messageId: entry.id, tool, input, ...(compensates === undefined ? {} : { compensates }) };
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

/** Collects the calls of one log, each with the entries that say what became of it, branch by branch. */
class CallReader {
  readonly calls: Call[] = [];
  readonly #entries = new Map<string, SessionEntry>();
  readonly #latestById = new Map<string, Call>();
  readonly #callOfRequest = new Map<string, Call>();
  /** The call that an entry makes or says something about. */
  readonly #callOfEntry = new Map<string, Call>();

  read(entry: SessionEntry): void {
    this.#entries.set(entry.id, entry);
    const made = callMadeBy(entry);
    // Only a rerun's request makes a call, and a rerun that is asked about again is still the same call.
    const isRepeatedRequest =
      entry.type === "approval_requested" && this.#openCall(entry, entry.request.callId) !== undefined;
    if (made !== undefined && !isRepeatedRequest) this.#start(made);
    this.#addToCall(entry);
  }

  #start(made: Call): void {
    const latest = this.#latestById.get(made.callId);
    if (latest?.messageId === made.messageId) {
      latest.isAmbiguous = true;
      made.isAmbiguous = true;
    }
    this.#latestById.set(made.callId, made);
    this.#callOfEntry.set(made.entryId, made);
    this.calls.push(made);
  }

  /**
   * The call with this id that `entry` can be about: the nearest one above it on its branch with no result there yet. A
   * log that an earlier version wrote can hold an id again in a later message.
   */
  #openCall(entry: SessionEntry, callId: string): Call | undefined {
    if (!this.#latestById.has(callId)) return undefined;
    let results = 0;
    for (const above of this.#above(entry)) {
      const call = this.#callOfEntry.get(above.id);
      if (call?.callId !== callId) continue;
      if (above.type === "tool_result") results += 1;
      else if (above.id === call.entryId) {
        if (results === 0) return call;
        results -= 1;
      }
    }
    return undefined;
  }

  /** The entries above one on its branch, the nearest first. */
  *#above({ parentId }: SessionEntry): Generator<SessionEntry> {
    let above = parentId === null ? undefined : this.#entries.get(parentId);
    // A parent is always read before its child, so this walk ends.
    while (above !== undefined) {
      yield above;
      above = above.parentId === null ? undefined : this.#entries.get(above.parentId);
    }
  }

  #addToCall(entry: SessionEntry): void {
    switch (entry.type) {
      case "permission_decision":
      case "shadow_call":
      case "tool_result":
        this.#addEvent(this.#openCall(entry, entry.callId), entry);
        return;
      case "approval_requested": {
        const call = this.#callOfEntry.get(entry.id) ?? this.#openCall(entry, entry.request.callId);
        if (call !== undefined) this.#callOfRequest.set(entry.request.id, call);
        this.#addEvent(call, entry);
        return;
      }
      case "approval_resolved":
        // An answer that a quorum still waits on decides nothing yet.
        if (entry.quorum === undefined) this.#addEvent(this.#callOfRequest.get(entry.resolution.requestId), entry);
        return;
      default:
    }
  }

  /** Adds the event to the branch it goes on with, or starts a branch that shares the events above it. */
  #addEvent(call: Call | undefined, event: SessionEntry & CallEvent): void {
    if (call === undefined) return;
    const eventAbove = this.#eventAbove(call, event);
    this.#callOfEntry.set(event.id, call);
    const continued = call.branches.find((branch) => branch.at(-1) === eventAbove);
    if (continued !== undefined) {
      continued.push(event);
      return;
    }
    // A branch that starts at the call itself shares no event with another one.
    const forked = eventAbove === undefined ? [] : (call.branches.find((branch) => branch.includes(eventAbove)) ?? []);
    const shared = eventAbove === undefined ? [] : forked.slice(0, forked.indexOf(eventAbove) + 1);
    call.branches.push([...shared, event]);
  }

  /** What the log says about the call right before `event`, on the same branch. */
  #eventAbove(call: Call, event: SessionEntry): CallEvent | undefined {
    const events = new Map(call.branches.flat().map((earlier) => [earlier.id, earlier]));
    for (const { id } of this.#above(event)) {
      const above = events.get(id);
      if (above !== undefined) return above;
      if (id === call.entryId) return undefined;
    }
    return undefined;
  }
}

const STATE_OF_OUTCOME = {
  applied: "done",
  not_applied: "failed",
  compensated: "undone",
  partial: "unknown",
  unknown: "unknown",
} as const satisfies Record<NonNullable<ToolResultEntry["outcome"]>, ActionState>;

const resultOf = (events: readonly CallEvent[]): EntryOf<"tool_result"> | undefined =>
  events.find((event) => event.type === "tool_result");

/**
 * The state that the details of an error result show, for a call that nothing in the log let run. A tool can write
 * details of its own, so after an allow they show nothing.
 */
function stateFromDetails(result: ToolResultEntry, wasAsked: boolean): ActionState {
  if (!result.isError || !marksNotRun(result.details)) return "no_outcome";
  const { decision, hook } = result.details as { decision?: unknown; hook?: unknown };
  if (decision === "deny" || hook !== undefined) return "blocked";
  // A tool that ran and asked a question which couldn't be signed leaves an `ask` too, but no logged one.
  if (decision === "ask" && !wasAsked) return "no_outcome";
  return "not_run";
}

/**
 * The state of a call with no reported outcome. It says the call did not run (`not_run`, `blocked`, `denied` or
 * `waiting`) only when the log shows that, and `no_outcome` otherwise.
 */
function stateWithoutOutcome(events: readonly CallEvent[]): ActionState {
  if (events.some((event) => event.type === "shadow_call")) return "not_run";
  // A question or a handoff comes from a tool that runs, so what follows it can't show that nothing was done.
  if (events.some((event) => event.type === "approval_requested" && event.request.kind !== "approval"))
    return "no_outcome";
  const result = resultOf(events);
  const last = events.findLast((event) => event.type !== "tool_result");
  if (last?.type === "permission_decision" && last.decision === "deny") return "blocked";
  if (last?.type === "approval_resolved" && "decision" in last.resolution && last.resolution.decision === "deny")
    return "denied";
  if (last?.type === "approval_requested" && result === undefined) return "waiting";
  const wasAsked =
    last?.type === "approval_requested" || (last?.type === "permission_decision" && last.decision === "ask");
  if (result === undefined || (last !== undefined && !wasAsked)) return "no_outcome";
  return stateFromDetails(result, wasAsked);
}

/**
 * Whether a person reported a handoff as finished and the app did not find that nothing was done. The person may have
 * done the action, and the outcome that the tool reported before says nothing about that.
 */
function mayPersonHaveDoneIt(events: readonly CallEvent[]): boolean {
  const last = events.findLast((event) => event.type === "approval_resolved");
  if (last?.type !== "approval_resolved" || !("report" in last.resolution)) return false;
  const details = resultOf(events)?.details as { check?: unknown } | null | undefined;
  return last.resolution.report === "finished" && details?.check !== "not_done";
}

function stateOnBranch(events: readonly CallEvent[]): ActionState {
  const last = events.at(-1);
  // A tool that asks a question reports its outcome so far with it, which counts while nobody has answered.
  const soFar = last?.type === "approval_requested" ? last.outcome : undefined;
  const result = resultOf(events);
  const outcome = result === undefined ? soFar : result.outcome;
  if (outcome === undefined) return stateWithoutOutcome(events);
  if (outcome !== "applied" && mayPersonHaveDoneIt(events)) return "no_outcome";
  return STATE_OF_OUTCOME[outcome];
}

/** What happened on one branch counts whatever another one shows, in this order. Otherwise the last branch counts. */
const COUNTS_ON_ANY_BRANCH: readonly ActionState[] = ["done", "no_outcome", "unknown"];

/** The branch that says what became of the call, and the state it gives. */
function settledBranch(call: Call): { readonly events: readonly CallEvent[]; readonly state: ActionState } {
  const branches = call.branches.map((events) => ({ events, state: stateOnBranch(events) }));
  for (const state of COUNTS_ON_ANY_BRANCH) {
    const found = branches.findLast((branch) => branch.state === state);
    if (found !== undefined) return found;
  }
  return branches.at(-1) ?? { events: [], state: "no_outcome" };
}

const NOT_DONE: readonly ActionState[] = ["failed", "undone", "blocked", "denied", "waiting", "not_run"];

/** Marks the calls that a later call by the app's code undid, or may have undone. */
function markUndone(calls: readonly Call[]): void {
  const callById = new Map(calls.map((call) => [call.callId, call]));
  // The latest goes first, because an undoing call that was itself undone leaves its target as it was.
  for (const call of calls.toReversed()) {
    if (call.compensates === undefined) continue;
    const state = stateOf(call, settledBranch(call).state);
    if (NOT_DONE.includes(state)) continue;
    const target = callById.get(call.compensates);
    if (target !== undefined) target.undone = state === "done" ? "undone" : "no_outcome";
  }
}

function stateOf(call: Call, state: ActionState): ActionState {
  if (call.isAmbiguous) return "no_outcome";
  return call.undone === undefined || NOT_DONE.includes(state) ? state : call.undone;
}

/** The input a person was asked about, or the call's own. A rerun's request signs a record around the input instead. */
function inputOf(call: Call, events: readonly CallEvent[]): unknown {
  const asked = events.findLast((event) => event.type === "approval_requested");
  return asked?.type === "approval_requested" && asked.request.tool !== ESCALATION_TOOL ? asked.input : call.input;
}

/** Whether the tool may have got another input than the logged one. The last decision holds the hash of what it saw. */
async function isInputUncertain(input: unknown, events: readonly CallEvent[]): Promise<boolean> {
  const result = resultOf(events);
  if (result !== undefined && isPurgedContent(result.content)) return true;
  const decided = events.findLast((event) => event.type === "permission_decision");
  if (decided?.type !== "permission_decision") return false;
  const hash = await canonicalInputHash(input).catch(() => undefined);
  return hash !== decided.inputHash;
}

async function actionOf(call: Call, where: Pick<LoggedAction, "sessionId" | "inLatestTurn">): Promise<LoggedAction> {
  const { events, state } = settledBranch(call);
  const { entryId, callId, tool } = call;
  const input = inputOf(call, events);
  const result = resultOf(events);
  return {
    ...where,
    entryId,
    callId,
    tool,
    state: stateOf(call, state),
    input,
    ...(result === undefined ? {} : { result }),
    isInputUncertain: await isInputUncertain(input, events),
  };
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
    markUndone(reader.calls);
    const callByEntryId = new Map(reader.calls.map((call) => [call.entryId, call]));
    // The resumes of a turn have the mode `continue` and belong to it.
    const latestTurnStart = entries.findLastIndex((entry) => entry.type === "turn_start" && entry.mode === "run");
    for (const [index, entry] of entries.entries()) {
      const inLatestTurn = startedInLatestTurn ?? index >= latestTurnStart;
      const call = callByEntryId.get(entry.id);
      if (call !== undefined) actions.push(await actionOf(call, { sessionId, inLatestTurn }));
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
