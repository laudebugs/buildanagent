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
import { crashedHandoffEnd, type EndSettings, tellHandoffEnd } from "./handoff-ends.js";
import { latestOpenCalls, type OpenCall, openCallsOf } from "./open-calls.js";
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
  for (const { callId, requests } of latestOpenCalls(path)) {
    const last = requests.at(-1);
    if (last === undefined) continue;
    runs.set(callId, {
      latest: crashed.has(last.request.id) ? undefined : last.outcome,
      appliedEarlier: requests.some(({ outcome }) => outcome === "applied"),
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

/**
 * The calls the path's assistant blocks make that no `tool_result` answers, in the order the model made them. A turn
 * that ended waiting for an approval or an answer leaves its calls open on purpose, so they are left out unless
 * `includePaused` is set.
 */
export function unansweredCalls(path: readonly SessionEntry[], includePaused = false): OpenCall[] {
  // A paused call whose resume started and died counts as a crash: the approved call may have run.
  const crashed = crashedApprovals(path);
  return openCallsOf(path).filter(
    ({ isPaused, requests }) => includePaused || !isPaused || crashed.has(requests.at(-1)?.request.id ?? ""),
  );
}

/** Whether the call's tool ran: a tool runs before it asks a question or hands over to a person. */
const hasAskedItself = ({ requests }: OpenCall): boolean => requests.some(({ request }) => request.kind !== "approval");

/** The unanswered calls whose tools ran, by id. */
export function callsThatRan(path: readonly SessionEntry[]): Set<string> {
  return new Set(latestOpenCalls(path).flatMap((call) => (hasAskedItself(call) ? [call.callId] : [])));
}

/**
 * The calls that a failed run leaves with no `tool_result`, though they never ran. A call whose request waits from an
 * earlier turn is left out, unless a person has answered it. One that the failed run itself asked about doesn't wait,
 * because that run never paused.
 */
function callsNeverRun(path: readonly SessionEntry[]): OpenCall[] {
  const beforeRun = new Set(
    path.slice(
      0,
      Math.max(
        0,
        path.findLastIndex(({ type }) => type === "turn_start"),
      ),
    ),
  );
  const answered = new Set(
    path.flatMap((entry) =>
      entry.type === "approval_resolved" && entry.quorum !== "pending" ? [entry.resolution.requestId] : [],
    ),
  );
  return openCallsOf(path).filter((call) => {
    const asked = call.requests.at(-1);
    const isWaiting = asked !== undefined && beforeRun.has(asked) && !answered.has(asked.request.id);
    return !isWaiting && !hasAskedItself(call);
  });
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

/** What settling a crash needs besides the log. */
export interface Settling<H> {
  readonly harness: Harness<H>;
  readonly write: WriteEntry;
  /**
   * Whether a checkout moved HEAD, so nothing on this path counts as interrupted: a turn with no end gets none, and the
   * app hears of no handoff. One on the branch left behind has ended there, or still waits.
   */
  readonly headMoved: boolean;
  readonly endSettings: EndSettings<H>;
}

/** Settles what a crash left open and returns whether it wrote anything. */
export async function settleOpenCalls<H>(path: readonly SessionEntry[], settling: Settling<H>): Promise<boolean> {
  const { harness, write, headMoved } = settling;
  if (path.length === 0) return false;
  const calls = unansweredCalls(path);
  const dangling = await endDanglingMessages(path, harness, write);
  await writeInterrupted(calls, path, settling);
  const closed = headMoved ? false : await closeTurn(path, write, dangling);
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
  settling: Settling<H>,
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
  await writeInterrupted(cutOff, path, settling);
  return cutOff.length > 0;
}

/**
 * Gives each call the result of one that a crash cut off. The app hears how a handoff among them ended before the call's
 * result is written, so another crash can't lose the report.
 */
async function writeInterrupted<H>(
  calls: readonly OpenCall[],
  path: readonly SessionEntry[],
  { harness, write, headMoved, endSettings }: Settling<H>,
): Promise<void> {
  const asked = askedCallRuns(path);
  for (const call of calls) {
    const runs = asked.get(call.callId);
    const outcome = runs === undefined ? undefined : outcomeOfRuns(runs);
    const interrupted = interruptedResult(harness, call.name);
    const end = headMoved ? undefined : crashedHandoffEnd(path, call);
    const failure = end === undefined ? undefined : await tellHandoffEnd(harness, end, endSettings);
    await write("tool", {
      type: "tool_result",
      callId: call.callId,
      tool: call.name,
      ...interrupted,
      ...(failure === undefined ? {} : { details: { ...(interrupted.details as object | undefined), ...failure } }),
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
