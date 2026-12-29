/**
 * Settles what a crash left open, before a turn goes on. A message whose blocks were written without its end is ended
 * as `tool_calls` if it made calls and as `aborted` if not. A tool call whose result never reached the log must not get an ordinary error: for a write, or a tool
 * this harness doesn't know, the call may have taken effect, so its result says the outcome is unknown and tells the
 * model to check before any retry. A read-only call has changed nothing, so it gets an error the model may retry. A
 * turn with no end gets a `turn_end` that says it was aborted. Calls a turn left waiting for an approval or an answer
 * are not a crash: they stay open for the approval that resolves them.
 */
import { renderOutcome, writeOutcome } from "@buildanagent/agent-safety";
import type { SessionEntry, ToolResultEntry } from "@buildanagent/protocol";
import type { Harness } from "../harness.js";
import type { RegisteredTool } from "../tools/types.js";
import { crashedApprovals } from "./rebuild.js";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Body = DistributiveOmit<SessionEntry, "id" | "parentId" | "timestamp" | "origin" | "seq">;

/** Writes one entry with the origin it names, after the entries before it. */
export type WriteEntry = (origin: "harness" | "model" | "tool", body: Body) => Promise<unknown>;

const READ_ONLY_TEXT = "The tool call was interrupted before a result was recorded.";

const WRITE_REASON = "WRITE_INTERRUPTED";

/** The result of a call that may have taken effect: `unknown`, to be checked before any retry. */
function interruptedWrite(tool: string): Pick<ToolResultEntry, "content" | "isError" | "outcome" | "details"> {
  const rendered = renderOutcome(
    writeOutcome({
      kind: "unknown",
      operation: tool,
      retry: "reconcile_first",
      reason: WRITE_REASON,
      currentState: "The call stopped before it recorded a result, so it may have taken effect.",
      next: "Check whether it took effect before you do anything else, and tell the user if you cannot.",
    }),
  );
  return {
    content: [
      { type: "text", text: rendered.text },
      { type: "text", text: JSON.stringify({ outcome: rendered.payload }) },
    ],
    isError: rendered.isError,
    outcome: "unknown",
    details: { outcome: rendered.payload },
  };
}

/**
 * Whether a call that started may have changed something: the tool is a write, or the registry no longer has it, so it
 * may have been one.
 */
export function mayHaveWritten(tool: RegisteredTool | undefined): boolean {
  return tool === undefined || tool.definition.effect?.kind === "write";
}

/**
 * The result of a call whose own result never reached the log. A call to a write, or to a tool the registry no longer
 * has, may have taken effect, so its outcome is `unknown`; a read-only call changed nothing, so it gets a plain error.
 */
export function interruptedResult<H>(
  harness: Harness<H>,
  name: string,
): Pick<ToolResultEntry, "content" | "isError" | "outcome" | "details" | "trust"> {
  const tool = harness.registry.get(name);
  return {
    ...(mayHaveWritten(tool)
      ? interruptedWrite(name)
      : { content: [{ type: "text", text: READ_ONLY_TEXT }], isError: true }),
    trust: tool?.outputTrust ?? "untrusted",
  };
}

/** Whether a result is one that `interruptedResult()` gave, so the log can't say whether its call ran. */
export function isInterruptedResult({ content, details }: Pick<ToolResultEntry, "content" | "details">): boolean {
  const [first] = content;
  if (first?.type === "text" && first.text === READ_ONLY_TEXT) return true;
  const { outcome } = (details ?? {}) as { outcome?: { reason?: unknown } | null };
  return outcome?.reason === WRITE_REASON;
}

type OutcomeKind = NonNullable<ToolResultEntry["outcome"]>;

/** What the runs of one call did. A call runs again when its question can't be checked and a person allows it anew. */
export interface CallRuns {
  /** The outcome of the latest run, or `undefined` when it gave none. */
  readonly latest: OutcomeKind | undefined;
  /** Whether a run before the current turn reported `applied`. */
  readonly appliedEarlier: boolean;
}

/**
 * The outcome of a call for its `tool_result`: that of its latest run. When an earlier run applied, a later one that
 * did nothing or undid its own work, such as a duplicate the shop refused, doesn't show what became of the first, so
 * the outcome is `unknown`.
 */
export function outcomeOfRuns({ latest, appliedEarlier }: CallRuns): OutcomeKind | undefined {
  const saysNotDone = latest === "not_applied" || latest === "compensated";
  return appliedEarlier && saysNotDone ? "unknown" : latest;
}

/**
 * What the runs of each call that asked the person a question did, by call id, for the calls with no result yet. A call
 * whose person let it run again before a crash has no latest outcome, because that run may have done something else.
 */
export function askedCallRuns(path: readonly SessionEntry[]): Map<string, CallRuns> {
  const crashed = crashedApprovals(path);
  const runs = new Map<string, CallRuns>();
  for (const entry of path) {
    if (entry.type === "tool_result") runs.delete(entry.callId);
    if (entry.type !== "approval_requested") continue;
    const { request, outcome } = entry;
    runs.set(request.callId, {
      latest: crashed.has(request.id) ? undefined : outcome,
      appliedEarlier: outcome === "applied" || runs.get(request.callId)?.appliedEarlier === true,
    });
  }
  return runs;
}

/** Ends each assistant message that has blocks and no end, so its calls are part of the context. */
async function endDanglingMessages<H>(
  path: readonly SessionEntry[],
  harness: Harness<H>,
  write: WriteEntry,
): Promise<number> {
  const ended = new Set(path.flatMap((entry) => (entry.type === "message_end" ? [entry.messageId] : [])));
  const dangling = new Map<string, boolean>();
  for (const entry of path) {
    if (entry.type === "message_block" && entry.role === "assistant" && !ended.has(entry.messageId)) {
      dangling.set(entry.messageId, entry.block.type === "tool_call" || dangling.get(entry.messageId) === true);
    }
  }
  const model = path.findLast((entry) => entry.type === "loadout" && entry.model !== undefined);
  const ref = model?.type === "loadout" && model.model !== undefined ? model.model : harness.model.ref;
  for (const [messageId, hasCalls] of dangling) {
    // The gateway drops an aborted message with the results that answer its calls, so a message that made calls ends as
    // `tool_calls`, and the model reads the unknown outcome of each call.
    await write("model", {
      type: "message_end",
      messageId,
      model: ref,
      stopReason: hasCalls ? "tool_calls" : "aborted",
    });
  }
  return dangling.size;
}

/** The stop reasons of a run that waits for a person. */
export const PAUSES: ReadonlySet<string> = new Set([
  "awaiting_approval",
  "awaiting_handoff",
  "clarification_requested",
]);

/**
 * The calls the path's assistant blocks make that no `tool_result` answers, in the order the model made them. A turn
 * that ended waiting for an approval or an answer leaves its calls open on purpose, so they are left out unless
 * `includePaused` is set.
 */
export function unansweredCalls(
  path: readonly SessionEntry[],
  includePaused = false,
): { callId: string; name: string }[] {
  // A paused call whose resume started and died counts as a crash: the approved call may have run.
  const crashed = crashedApprovals(path);
  const requestOf = new Map(
    path.flatMap((entry) =>
      entry.type === "approval_requested" ? [[entry.request.callId, entry.request.id] as const] : [],
    ),
  );
  let calls: { callId: string; name: string; turn: number }[] = [];
  const paused = new Set<number>();
  let turn = -1;
  for (const entry of path) {
    if (entry.type === "turn_start") turn += 1;
    else if (entry.type === "turn_end" && PAUSES.has(entry.stopReason)) paused.add(turn);
    else if (entry.type === "message_block" && entry.role === "assistant" && entry.block.type === "tool_call") {
      calls.push({ callId: entry.block.callId, name: entry.block.name, turn });
    } else if (entry.type === "tool_result") {
      // A result answers the calls before it. A later step's call can have the same id.
      calls = calls.filter(({ callId }) => callId !== entry.callId);
    }
  }
  return calls.filter(
    (call) => includePaused || !paused.has(call.turn) || crashed.has(requestOf.get(call.callId) ?? ""),
  );
}

/** The unanswered calls whose tools ran, by id: a tool runs before it asks a question or hands over to a person. */
export function callsThatRan(path: readonly SessionEntry[]): Set<string> {
  const ran = new Set<string>();
  for (const entry of path) {
    if (entry.type === "tool_result") ran.delete(entry.callId);
    if (entry.type === "approval_requested" && entry.request.kind !== "approval") ran.add(entry.request.callId);
  }
  return ran;
}

/**
 * The calls that a failed run leaves with no `tool_result`, though they never ran. A call whose request waits from an
 * earlier turn is left out, unless a person has answered it. One that the failed run itself asked about doesn't wait,
 * because that run never paused.
 */
function callsNeverRun(path: readonly SessionEntry[]): { callId: string; name: string }[] {
  const failedRun = path.findLastIndex((entry) => entry.type === "turn_start");
  const answered = new Set(
    path.flatMap((entry) =>
      entry.type === "approval_resolved" && entry.quorum !== "pending" ? [entry.resolution.requestId] : [],
    ),
  );
  const waiting = new Map<string, boolean>();
  for (const [index, entry] of path.entries()) {
    if (entry.type !== "approval_requested") continue;
    waiting.set(entry.request.callId, index < failedRun && !answered.has(entry.request.id));
  }
  const ran = callsThatRan(path);
  return unansweredCalls(path, true).filter(({ callId }) => !ran.has(callId) && waiting.get(callId) !== true);
}

/**
 * Settles a run that failed before it started some of its calls. Each call that never ran gets a result that says so,
 * so that the next turn doesn't take it for one that a crash may have cut off. The turn gets its end, so that a question
 * it was to ask again keeps waiting. `ranInRun` tells whether the failed run started a call.
 */
export async function settleFailedRun(
  path: readonly SessionEntry[],
  write: WriteEntry,
  ranInRun: (callId: string) => boolean,
): Promise<void> {
  for (const { callId, name } of callsNeverRun(path)) {
    if (ranInRun(callId)) continue;
    await write("harness", {
      type: "tool_result",
      callId,
      tool: name,
      content: [{ type: "text", text: "The call did not run." }],
      isError: true,
      outcome: "not_applied",
      trust: "trusted",
    });
  }
  await closeTurn(path, write, 0);
}

/**
 * Settles what a crash left open and returns whether it wrote anything. `closeTurns` is false when HEAD was moved by
 * a checkout, because a turn that has no end on the branch left behind was not interrupted.
 */
export async function settleOpenCalls<H>(
  path: readonly SessionEntry[],
  harness: Harness<H>,
  write: WriteEntry,
  closeTurns: boolean,
): Promise<boolean> {
  if (path.length === 0) return false;
  const calls = unansweredCalls(path);
  const dangling = await endDanglingMessages(path, harness, write);
  await writeInterrupted(calls, path, harness, write);
  const closed = closeTurns ? await closeTurn(path, write, dangling) : false;
  return dangling > 0 || calls.length > 0 || closed;
}

/**
 * Settles the calls of the last message that a crash cut off beside one that still waits, such as a call that a person
 * had allowed, and returns whether there were any. They may have run, so they aren't run again. `waiting` holds the ids
 * of the waiting requests.
 */
export async function settleCutOffCalls<H>(
  path: readonly SessionEntry[],
  waiting: ReadonlySet<string>,
  harness: Harness<H>,
  write: WriteEntry,
): Promise<boolean> {
  const last = path.findLast((entry) => entry.type === "message_block" && entry.role === "assistant");
  if (last?.type !== "message_block") return false;
  const waitingCalls = new Set(
    path.flatMap((entry) =>
      entry.type === "approval_requested" && waiting.has(entry.request.id) ? [entry.request.callId] : [],
    ),
  );
  // A call of an earlier message may still wait, when a turn with a history of its own came after it.
  const sinceLastMessage = path.slice(
    path.findIndex((entry) => entry.type === "message_block" && entry.messageId === last.messageId),
  );
  const cutOff = unansweredCalls(sinceLastMessage, true).filter(({ callId }) => !waitingCalls.has(callId));
  await writeInterrupted(cutOff, path, harness, write);
  return cutOff.length > 0;
}

/** Gives each call the result of one that a crash cut off. */
async function writeInterrupted<H>(
  calls: readonly { readonly callId: string; readonly name: string }[],
  path: readonly SessionEntry[],
  harness: Harness<H>,
  write: WriteEntry,
): Promise<void> {
  const asked = askedCallRuns(path);
  for (const call of calls) {
    const runs = asked.get(call.callId);
    const outcome = runs === undefined ? undefined : outcomeOfRuns(runs);
    await write("tool", {
      type: "tool_result",
      callId: call.callId,
      tool: call.name,
      ...interruptedResult(harness, call.name),
      ...(outcome === undefined ? {} : { outcome }),
    } as Body);
  }
}

/** Gives the last turn an end as an aborted one, unless it has one, and returns whether it wrote that. */
export async function closeTurn(path: readonly SessionEntry[], write: WriteEntry, justEnded: number): Promise<boolean> {
  const start = path.findLast((entry) => entry.type === "turn_start");
  if (start?.type !== "turn_start") return false;
  const after = path.slice(path.indexOf(start));
  if (after.some((entry) => entry.type === "turn_end")) return false;
  await write("harness", {
    type: "turn_end",
    runId: start.runId,
    stopReason: "aborted",
    steps: after.filter((entry) => entry.type === "message_end").length + justEnded,
  });
  return true;
}
