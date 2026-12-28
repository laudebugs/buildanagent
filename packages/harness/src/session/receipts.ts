/**
 * From the session log to the seven steps of a receipt: which entries belong to one turn, which of its calls a receipt
 * is about, and what each step says about them. It only reads; receipt-writer.ts signs and stores.
 *
 * A receipt is about the calls that may have changed something and the calls that were refused. A turn with neither
 * has none.
 */
import type { ReceiptContent, ReceiptFields, ReceiptGoalContent, ReceiptStepFields } from "@buildanagent/agent-safety";
import type { ContentBlock } from "@buildanagent/gateway";
import type { SessionEntry } from "@buildanagent/protocol";
import { scrubSecrets, scrubValue, secretForms } from "../credentials/scrub.js";
import type { ToolRegistry } from "../tools/types.js";
import {
  type CallEvent,
  callsIn,
  type EntryOf,
  escalationIn,
  type LoggedCall,
  uniqueCallIds,
} from "./receipt-calls.js";
import { isInterruptedResult, mayHaveWritten, PAUSES } from "./resume.js";
import { marksNotRun } from "./sticky.js";

type StepOf<S extends ReceiptStepFields["step"]> = Extract<ReceiptStepFields, { step: S }>;
type ItemOf<S extends "policy" | "check" | "approval" | "effect"> = StepOf<S>["calls"][number];
/** One check's entry in a receipt. */
export type JudgedCheck = Extract<ItemOf<"check">, { checks: unknown }>["checks"][number];
type PersonsAnswer = NonNullable<Extract<ItemOf<"approval">, { leaseId: string }>["answers"]>[number];

/** What the process that handled a call knows about it and the log doesn't hold. */
export interface CallMemory {
  /**
   * Whether the tool's `execute` was called, when that is certain. The log has only the result's word for it, which a
   * tool can forge.
   */
  readonly ran?: boolean;
  /** The input the tool ran with, when a hook changed the model's. */
  readonly input?: unknown;
  /** Why the last permission decision fell as it did. */
  readonly reason?: string;
  /**
   * What the checks of the last decision judged and found. Left out when no check ran, and `"lost"` when another
   * process made the decision.
   */
  readonly checked?: CheckedCall | "lost";
}

/** What the checks of a decision were given, and what each found. */
export interface CheckedCall {
  readonly evidence: unknown;
  readonly checks: readonly JudgedCheck[];
}

/** What a receipt needs besides the log. */
export interface ReceiptSource {
  readonly registry: ToolRegistry;
  /** The secrets to blank out. */
  readonly secrets: readonly string[];
  /** What this process remembers of a call. */
  readonly memoryOf: (call: LoggedCall) => CallMemory;
  /**
   * Whether an entry is in the session that this one was copied from, or an earlier receipt covers it. A call that is
   * over there is left out. Default no entry is.
   */
  readonly isRecorded?: (entryId: string) => boolean;
}

/** The part of a receipt that comes from the log. */
export type ReceiptBody = Pick<ReceiptFields, "turnId" | "steps">;

/** One turn in the log: its input, its first run, and every run that went on after a pause or a retry. */
export interface LoggedTurn {
  /** The id of the run that began the turn. */
  readonly turnId: string;
  readonly entries: readonly SessionEntry[];
  /** `waiting`: a person has yet to answer. `open`: its last run has no end, because it still runs or was cut off. */
  readonly state: "ended" | "waiting" | "open";
}

/** The index of the first entry of the turn whose run starts at `start`: its input is written before the run starts. */
function inputStart(path: readonly SessionEntry[], start: number): number {
  let first = start;
  let messageId: string | undefined;
  while (first > 0) {
    const entry = path[first - 1];
    if (entry?.type !== "message_block" || entry.delivery !== "input") break;
    messageId ??= entry.messageId;
    if (entry.messageId !== messageId) break;
    first -= 1;
  }
  return first;
}

function stateOf(entries: readonly SessionEntry[]): LoggedTurn["state"] {
  const last = entries.findLast((entry) => entry.type === "turn_start" || entry.type === "turn_end");
  if (last?.type !== "turn_end") return "open";
  return PAUSES.has(last.stopReason) ? "waiting" : "ended";
}

/** The turns on `path`, oldest first. Results that a later turn wrote for a crashed one belong to the crashed one. */
export function turnsOf(path: readonly SessionEntry[]): LoggedTurn[] {
  const starts = path.flatMap((entry, index) =>
    entry.type === "turn_start" && entry.mode === "run" ? [{ turnId: entry.runId, from: inputStart(path, index) }] : [],
  );
  return starts.map(({ turnId, from }, index) => {
    const entries = path.slice(from, starts[index + 1]?.from);
    return { turnId, entries, state: stateOf(entries) };
  });
}

/** One call with everything that is known about it. */
interface KnownCall extends LoggedCall {
  /** The call's id in the receipt. */
  readonly receiptId: string;
  readonly memory: CallMemory;
  /** Whether a crash cut the call off while it may have run, so that nobody knows what it did. */
  readonly wasCutOff: boolean;
}

const isoTime = (time: string): string => new Date(time).toISOString();

async function sha256Of(base64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The texts and pictures of `blocks`. A picture is named by its hash, and one with broken data by a sentence. */
async function contentOf(blocks: readonly ContentBlock[]): Promise<ReceiptContent[]> {
  const content: ReceiptContent[] = [];
  for (const block of blocks) {
    if (block.type === "text") content.push({ type: "text", text: block.text });
    if (block.type !== "image") continue;
    const { mediaType } = block;
    try {
      content.push({ type: "image", mediaType, sha256: await sha256Of(block.data) });
    } catch {
      content.push({ type: "text", text: `A picture of type ${mediaType} was here, and its data could not be read.` });
    }
  }
  return content;
}

const decisionsOf = (call: LoggedCall) => call.events.filter((event) => event.type === "permission_decision");

/** The person's last answer to whether the call may run. An answer that a quorum still waits on decides nothing. */
function lastApproval(call: LoggedCall): "allow" | "deny" | undefined {
  for (const event of call.events.toReversed()) {
    if (event.type !== "approval_resolved" || event.quorum !== undefined) continue;
    if ("decision" in event.resolution) return event.resolution.decision;
  }
  return undefined;
}

/** Whether a result says that a gate or a missing approval stopped its call. */
function resultSaysRefused({ details, origin }: EntryOf<"tool_result">): boolean {
  if (typeof details !== "object" || details === null) return false;
  const { decision, hook } = details as { decision?: unknown; hook?: unknown };
  // The harness's own result for a code call has details only when the call's approval card could not be built.
  return decision === "deny" || decision === "ask" || hook === "beforeToolCall" || origin === "harness";
}

/**
 * Whether a rule or a person let the call run. A result can then not say otherwise: its `details` come from the tool,
 * and one that claims it was stopped could hide what it did.
 */
const wasLetRun = (call: LoggedCall): boolean =>
  decisionsOf(call).at(-1)?.decision === "allow" || lastApproval(call) === "allow";

/** Whether a rule, a hook or a person refused the call. */
function wasRefused(call: KnownCall): boolean {
  if (decisionsOf(call).at(-1)?.decision === "deny" || lastApproval(call) === "deny") return true;
  if (call.result === undefined || call.memory.ran === true) return false;
  return !wasLetRun(call) && resultSaysRefused(call.result);
}

/** The last request that the tool itself made: it asks a question or hands over only while it runs. */
const requestByTool = (call: LoggedCall): EntryOf<"approval_requested"> | undefined =>
  call.events.findLast(
    (event): event is EntryOf<"approval_requested"> =>
      event.type === "approval_requested" && event.request.kind !== "approval",
  );

/** Whether the call's tool ran, or may have before a crash. */
function hasRun(call: KnownCall): boolean {
  if (call.shadowed) return false;
  if (call.started !== undefined) return call.started;
  // A tool that asked ran, even when its call was refused later.
  if (call.wasCutOff || requestByTool(call) !== undefined || call.result?.outcome !== undefined) return true;
  if (call.memory.ran !== undefined) return call.memory.ran;
  if (call.result === undefined || call.result.origin !== "tool" || wasRefused(call)) return false;
  return wasLetRun(call) || !marksNotRun(call.result.details);
}

function belongsInReceipt(call: KnownCall, registry: ToolRegistry): boolean {
  if (wasRefused(call)) return true;
  return hasRun(call) && (call.result?.outcome !== undefined || mayHaveWritten(registry.get(call.tool)));
}

/** The input the call ran with: what this process saw, what a person was shown, or what the model wrote. */
function inputOf(call: KnownCall): unknown {
  const shown = call.events.findLast((event) => event.type === "approval_requested");
  // `null`, because a receipt holds JSON, and JSON has no `undefined`.
  return call.memory.input ?? shown?.input ?? call.input ?? null;
}

function policyItem(call: KnownCall, registry: ToolRegistry): ItemOf<"policy"> {
  const named = {
    callId: call.receiptId,
    tool: registry.get(call.tool)?.canonicalName ?? call.tool,
    input: inputOf(call),
  };
  const last = decisionsOf(call).at(-1);
  if (last === undefined) return { ...named, status: "none" };
  const { decision, rule, by, policyVersion } = last;
  const { reason } = call.memory;
  return {
    ...named,
    decision,
    ...(rule === undefined ? {} : { rule }),
    ...(by === undefined ? {} : { by }),
    // The log writes an empty version when the policy has none.
    ...(policyVersion === "" ? {} : { policyVersion }),
    ...(reason === undefined ? {} : { reason }),
  };
}

function evidenceItem({ receiptId: callId, memory: { checked } }: KnownCall): StepOf<"evidence">["calls"][number] {
  if (checked === "lost") return { callId, status: "lost" };
  return checked === undefined ? { callId, status: "none" } : { callId, evidence: checked.evidence };
}

function checkItem({ receiptId: callId, memory: { checked } }: KnownCall): ItemOf<"check"> {
  if (checked === "lost") return { callId, status: "lost" };
  return checked === undefined ? { callId, status: "none" } : { callId, checks: checked.checks };
}

/** The approval requests and answers of the whole session: an answer from an earlier turn can cover a call. */
interface ApprovalLog {
  readonly requests: ReadonlyMap<string, EntryOf<"approval_requested">>;
  readonly answers: ReadonlyMap<string, EntryOf<"approval_resolved">>;
}

function approvalLogOf(path: readonly SessionEntry[]): ApprovalLog {
  return {
    requests: new Map(
      path.flatMap((entry) => (entry.type === "approval_requested" ? [[entry.request.id, entry]] : [])),
    ),
    answers: new Map(path.flatMap((entry) => (entry.type === "approval_resolved" ? [[entry.id, entry]] : []))),
  };
}

const prefixOf = ({ allowance }: EntryOf<"approval_resolved">) =>
  allowance?.commandPrefix === undefined ? {} : { commandPrefix: allowance.commandPrefix };

function answerOf(entry: EntryOf<"approval_resolved">, log: ApprovalLog): PersonsAnswer {
  const { resolution, sticky } = entry;
  const asked = log.requests.get(resolution.requestId);
  const common = { at: isoTime(entry.timestamp), ...(resolution.by === undefined ? {} : { by: resolution.by }) };
  if ("answer" in resolution) {
    const question = asked?.request.question;
    return {
      ...common,
      kind: "clarification",
      ...(question === undefined ? {} : { question }),
      answer: resolution.answer,
    };
  }
  if ("report" in resolution) {
    const handoff = asked?.request.handoff;
    if (handoff === undefined) throw new TypeError(`the request ${resolution.requestId} holds no handoff`);
    return { ...common, kind: "handoff", handoff, report: resolution.report };
  }
  const { decision, reason } = resolution;
  const approval = {
    ...common,
    kind: "approval" as const,
    ...(reason === undefined ? {} : { reason }),
    ...(asked?.card === undefined ? {} : { card: asked.card }),
  };
  if (decision === "deny" || sticky === undefined) return { ...approval, decision };
  return { ...approval, decision, heldFor: sticky, ...prefixOf(entry) };
}

/** The earlier answer that a decision `sticky:<entry id>` names, or `undefined` when the log no longer holds it. */
function earlierAnswer(decision: EntryOf<"permission_decision">, log: ApprovalLog): PersonsAnswer | undefined {
  const entry = log.answers.get(decision.rule?.slice("sticky:".length) ?? "");
  if (entry?.sticky === undefined) return undefined;
  const { requestId, by } = entry.resolution;
  const card = log.requests.get(requestId)?.card;
  return {
    kind: "earlier_approval",
    heldFor: entry.sticky,
    ...prefixOf(entry),
    ...(card === undefined ? {} : { card }),
    ...(by === undefined ? {} : { by }),
    at: isoTime(entry.timestamp),
  };
}

/** The events from the last time a person was asked whether the call may run. Whatever allowed it before is void. */
function eventsSinceAsked(call: LoggedCall): readonly CallEvent[] {
  const asked = call.events.findLastIndex(
    (event) => event.type === "approval_requested" && event.request.kind === "approval",
  );
  return call.events.slice(asked + 1);
}

function approvalItem(call: KnownCall, log: ApprovalLog): ItemOf<"approval"> {
  const callId = call.receiptId;
  const inForce = eventsSinceAsked(call);
  const allowedBy = (by: string) =>
    inForce.find((event) => event.type === "permission_decision" && event.decision === "allow" && event.by === by) as
      | EntryOf<"permission_decision">
      | undefined;
  const covering = allowedBy("sticky");
  const answers: PersonsAnswer[] = [];
  for (const event of call.events) {
    if (event.type === "approval_resolved") answers.push(answerOf(event, log));
    if (event !== covering) continue;
    const earlier = earlierAnswer(covering, log);
    if (earlier === undefined) return { callId, status: "lost" };
    answers.push(earlier);
  }
  const leaseId = allowedBy("lease")?.rule?.slice("lease:".length);
  if (leaseId !== undefined) return { callId, leaseId, ...(answers.length === 0 ? {} : { answers }) };
  return answers.length === 0 ? { callId, status: "none" } : { callId, answers };
}

/** The effect of a call that ran and has no result: what it had done when it asked, or `unknown` after a crash. */
function unfinishedEffect(call: KnownCall): ItemOf<"effect"> {
  const asked = requestByTool(call);
  const outcome = asked === undefined ? "unknown" : asked.outcome;
  return {
    callId: call.receiptId,
    ...(outcome === undefined ? { status: "not_reported" as const } : { outcome }),
    at: isoTime((asked ?? call.events.at(-1))?.timestamp ?? call.madeAt),
  };
}

async function effectItem(call: KnownCall): Promise<ItemOf<"effect">> {
  const { receiptId: callId, result } = call;
  if (!hasRun(call)) return { callId, status: "none" };
  if (result === undefined) return unfinishedEffect(call);
  const { outcome, isError, content, timestamp } = result;
  return {
    callId,
    ...(outcome === undefined ? { status: "not_reported" as const } : { outcome }),
    ...(isError ? { isError } : {}),
    result: await contentOf(content),
    at: isoTime(timestamp),
  };
}

/** The five middle steps, or `undefined` when no call belongs in a receipt. */
async function middleSteps(
  calls: readonly KnownCall[],
  { registry, isRecorded = () => false }: ReceiptSource,
  log: ApprovalLog,
): Promise<ReceiptStepFields[] | undefined> {
  const recorded = calls.filter((call) => belongsInReceipt(call, registry) && !isRecordedElsewhere(call, isRecorded));
  if (recorded.length === 0) return undefined;
  return [
    { step: "policy", calls: recorded.map((call) => policyItem(call, registry)) },
    { step: "evidence", calls: recorded.map(evidenceItem) },
    { step: "check", calls: recorded.map(checkItem) },
    { step: "approval", calls: recorded.map((call) => approvalItem(call, log)) },
    { step: "effect", calls: await Promise.all(recorded.map(effectItem)) },
  ];
}

/**
 * Whether a call is over in the entries that `isRecorded` names. A call that was cut off there may only have been
 * settled later: that result says nothing new.
 */
function isRecordedElsewhere(call: LoggedCall, isRecorded: (entryId: string) => boolean): boolean {
  if (call.result !== undefined && isRecorded(call.result.id)) return true;
  if (!isRecorded(call.entryId) || call.events.some(({ id }) => !isRecorded(id))) return false;
  return call.result === undefined || isInterruptedResult(call.result);
}

/** Blanks out what this process remembers. The names of its own fields and the checks' verdicts stay as they are. */
function scrubbedMemory({ ran, input, reason, checked }: CallMemory, patterns: readonly string[]): CallMemory {
  const scrub = <T>(value: T): T => scrubValue(value, patterns) as T;
  const scrubCheck = (check: JudgedCheck): JudgedCheck =>
    "verdict" in check && check.span !== undefined
      ? { ...check, reason: scrub(check.reason), span: scrub(check.span) }
      : { ...check, reason: scrub(check.reason) };
  return {
    ...(ran === undefined ? {} : { ran }),
    ...(input === undefined ? {} : { input: scrub(input) }),
    ...(reason === undefined ? {} : { reason: scrub(reason) }),
    ...(checked === undefined
      ? {}
      : {
          checked:
            checked === "lost"
              ? checked
              : { evidence: scrub(checked.evidence), checks: checked.checks.map(scrubCheck) },
        }),
  };
}

/** Whether a call without a result may have run. A call that asked a person, and got no answer, waits. */
const mayHaveRun = (call: LoggedCall): boolean =>
  call.result === undefined && !call.shadowed && (call.events.length === 0 || wasLetRun(call));

/** Each call with its id in the receipt and what this process remembers of it, blanked out like the log's entries. */
function knownCalls(
  calls: readonly LoggedCall[],
  { memoryOf, secrets }: ReceiptSource,
  isCutOff: boolean,
): KnownCall[] {
  // Every call of the turn is counted, so an id doesn't depend on which calls the receipt is about.
  const ids = uniqueCallIds(calls.map(({ callId }) => callId));
  const patterns = secretForms(secrets);
  return calls.map((call, index) => ({
    ...call,
    receiptId: ids[index] as string,
    memory: scrubbedMemory(memoryOf(call), patterns),
    wasCutOff: isCutOff && mayHaveRun(call),
  }));
}

/** The messages that asked for something: the first one, and those sent while the turn ran. */
async function goalStep(entries: readonly SessionEntry[]): Promise<StepOf<"goal">> {
  const messages = new Map<string, ReceiptGoalContent[]>();
  for (const entry of entries) {
    // A message can also hold the harness's notices, which asked for nothing.
    if (entry.type !== "message_block" || entry.role !== "user" || entry.origin === "harness") continue;
    const content = await contentOf([entry.block]);
    const marked = entry.origin === "user" ? content : content.map((item) => ({ ...item, writtenBy: "app" as const }));
    messages.set(entry.messageId, [...(messages.get(entry.messageId) ?? []), ...marked]);
  }
  const filled = [...messages.values()].filter((content) => content.length > 0);
  return filled.length === 0 ? { step: "goal", status: "none" } : { step: "goal", messages: filled };
}

/** The model's finished answer, which is its last message, unless that one calls a tool or was cut off. */
function replyStep(entries: readonly SessionEntry[], wasCutOff: boolean): StepOf<"reply"> {
  const noReply = { step: "reply", status: wasCutOff ? "lost" : "none" } as const;
  const last = entries.findLast((entry) => entry.type === "message_end" || entry.type === "tool_result");
  if (last?.type !== "message_end" || (last.stopReason !== "stop" && last.stopReason !== "length")) return noReply;
  const blocks = entries.flatMap((entry) =>
    entry.type === "message_block" && entry.messageId === last.messageId ? [entry.block] : [],
  );
  const texts = blocks.flatMap((block) => (block.type === "text" ? [block.text] : []));
  const isAnswer = texts.length > 0 && blocks.every((block) => block.type !== "tool_call");
  return isAnswer ? { step: "reply", text: texts.join("") } : noReply;
}

/**
 * The receipt of a turn, without the fields that only its series knows. `path` is the whole log, because an answer from
 * an earlier turn may cover a call. Returns `undefined` for a turn that changed nothing and had nothing refused.
 * `wasCutOff` says that the program died during the turn, so a missing reply is lost.
 */
export async function turnReceipt(
  path: readonly SessionEntry[],
  turn: LoggedTurn,
  source: ReceiptSource,
  wasCutOff = false,
): Promise<ReceiptBody | undefined> {
  // Blanked out before the ids are made unique, because two ids may differ only in the secret they hold.
  const entries = turn.entries.map((entry) => scrubSecrets(entry, source.secrets));
  const calls = knownCalls(await callsIn(entries, "model"), source, turn.state === "open");
  const middle = await middleSteps(calls, source, scrubbedApprovals(path, source.secrets));
  if (middle === undefined) return undefined;
  return { turnId: turn.turnId, steps: [await goalStep(entries), ...middle, replyStep(entries, wasCutOff)] };
}

/**
 * The receipt of one call that no turn made, which has neither goal nor reply: a call by the app's own code, or a rerun
 * outside the sandbox. Returns `undefined` for one that changed nothing and wasn't refused, or that still waits.
 */
async function asideReceipt(
  path: readonly SessionEntry[],
  call: LoggedCall | undefined,
  source: ReceiptSource,
): Promise<ReceiptBody | undefined> {
  if (call === undefined) return undefined;
  const middle = await middleSteps(knownCalls([call], source, true), source, scrubbedApprovals(path, source.secrets));
  if (middle === undefined) return undefined;
  const steps: ReceiptStepFields[] = [{ step: "goal", status: "none" }, ...middle, { step: "reply", status: "none" }];
  return { turnId: call.callId, steps };
}

/** The receipt of one call that the app's own code made. */
export async function codeCallReceipt(
  path: readonly SessionEntry[],
  callId: string,
  source: ReceiptSource,
): Promise<ReceiptBody | undefined> {
  const from = path.findIndex((entry) => entry.type === "code_call" && entry.callId === callId);
  if (from < 0) return undefined;
  const entries = path.slice(from).map((entry) => scrubSecrets(entry, source.secrets));
  return asideReceipt(path, (await callsIn(entries, "code"))[0], source);
}

/** The receipt of a command that a person was asked to run again outside the sandbox. */
export async function escalationReceipt(
  path: readonly SessionEntry[],
  id: string,
  source: ReceiptSource,
): Promise<ReceiptBody | undefined> {
  return asideReceipt(
    path,
    escalationIn(
      path.map((entry) => scrubSecrets(entry, source.secrets)),
      id,
    ),
    source,
  );
}

function scrubbedApprovals(path: readonly SessionEntry[], secrets: readonly string[]): ApprovalLog {
  const approvals = path.filter((entry) => entry.type === "approval_requested" || entry.type === "approval_resolved");
  return approvalLogOf(approvals.map((entry) => scrubSecrets(entry, secrets)));
}
