/**
 * From the session log to the seven steps of a receipt: which entries belong to one turn, which of its calls a receipt
 * is about, and what each step says about them. It only reads. Nothing calls it yet: the harness has no setting for
 * receipts, so it signs and stores none.
 *
 * A receipt is about the calls that may have changed something and the calls that were refused. A turn with neither
 * has none.
 */
import type { ReceiptContent, ReceiptFields, ReceiptStepFields } from "@buildanagent/agent-safety";
import type { ContentBlock } from "@buildanagent/gateway";
import type { SessionEntry } from "@buildanagent/protocol";
import { scrubSecrets, scrubValue, secretForms } from "../credentials/scrub.js";
import type { ToolRegistry } from "../tools/types.js";
import { type CallEvent, callsIn, type EntryOf, type LoggedCall, uniqueCallIds } from "./receipt-calls.js";
import { mayHaveWritten, PAUSES } from "./resume.js";
import { marksNotRun } from "./sticky.js";

type StepOf<S extends ReceiptStepFields["step"]> = Extract<ReceiptStepFields, { step: S }>;
type ItemOf<S extends "policy" | "check" | "approval" | "effect"> = StepOf<S>["calls"][number];
type JudgedCheck = Extract<ItemOf<"check">, { checks: unknown }>["checks"][number];
type PersonsAnswer = NonNullable<Extract<ItemOf<"approval">, { leaseId: string }>["answers"]>[number];

/** What the process that handled a call knows about it and the log doesn't hold. */
export interface CallMemory {
  /** Whether the tool's `execute` was called. The log has only the result's word for it, which a tool can forge. */
  readonly ran: boolean;
  /** The input the tool ran with, when a hook changed the model's. */
  readonly input?: unknown;
  /** Why the last permission decision fell as it did. */
  readonly reason?: string;
  /** What the checks of the last decision judged and found. Left out when no check ran. */
  readonly checked?: { readonly evidence: unknown; readonly checks: readonly JudgedCheck[] };
}

/** What a receipt needs besides the log. */
export interface ReceiptSource {
  readonly registry: ToolRegistry;
  /** The secrets to blank out. */
  readonly secrets: readonly string[];
  /**
   * What this process remembers of a call, by the id of the entry that made it. Without a memory, as after a crash, the
   * receipt says that the evidence and the checks are lost.
   */
  readonly memoryOf: (entryId: string) => CallMemory | undefined;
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
  readonly memory: CallMemory | undefined;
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
const wasLetRun = (call: KnownCall): boolean =>
  decisionsOf(call).at(-1)?.decision === "allow" || lastApproval(call) === "allow";

/** Whether a rule, a hook or a person refused the call. */
function wasRefused(call: KnownCall): boolean {
  if (decisionsOf(call).at(-1)?.decision === "deny" || lastApproval(call) === "deny") return true;
  if (call.result === undefined || call.memory?.ran === true) return false;
  return !wasLetRun(call) && resultSaysRefused(call.result);
}

/** Whether the call's tool ran, or may have before a crash. */
function hasRun(call: KnownCall): boolean {
  if (call.shadowed) return false;
  // A tool asks a question or hands over only while it runs, so such a call ran even when it was refused later.
  const askedWhileRunning = call.events.some(
    (event) => event.type === "approval_requested" && event.request.kind !== "approval",
  );
  if (askedWhileRunning || call.result?.outcome !== undefined) return true;
  if (call.memory !== undefined) return call.memory.ran;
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
  return call.memory?.input ?? shown?.input ?? call.input ?? null;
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
  const reason = call.memory?.reason;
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

function evidenceItem({ receiptId: callId, memory }: KnownCall): StepOf<"evidence">["calls"][number] {
  if (memory === undefined) return { callId, status: "lost" };
  return memory.checked === undefined ? { callId, status: "none" } : { callId, evidence: memory.checked.evidence };
}

function checkItem({ receiptId: callId, memory }: KnownCall): ItemOf<"check"> {
  if (memory === undefined) return { callId, status: "lost" };
  return memory.checked === undefined ? { callId, status: "none" } : { callId, checks: memory.checked.checks };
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

async function effectItem(call: KnownCall): Promise<ItemOf<"effect">> {
  const { receiptId: callId, result } = call;
  if (result === undefined || !hasRun(call)) return { callId, status: "none" };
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
  registry: ToolRegistry,
  log: ApprovalLog,
): Promise<ReceiptStepFields[] | undefined> {
  const recorded = calls.filter((call) => belongsInReceipt(call, registry));
  if (recorded.length === 0) return undefined;
  return [
    { step: "policy", calls: recorded.map((call) => policyItem(call, registry)) },
    { step: "evidence", calls: recorded.map(evidenceItem) },
    { step: "check", calls: recorded.map(checkItem) },
    { step: "approval", calls: recorded.map((call) => approvalItem(call, log)) },
    { step: "effect", calls: await Promise.all(recorded.map(effectItem)) },
  ];
}

/** Each call with its id in the receipt and what this process remembers of it, blanked out like the log's entries. */
function knownCalls(calls: readonly LoggedCall[], { memoryOf, secrets }: ReceiptSource): KnownCall[] {
  // Every call of the turn is counted, so an id doesn't depend on which calls the receipt is about.
  const ids = uniqueCallIds(calls.map(({ callId }) => callId));
  const patterns = secretForms(secrets);
  return calls.map((call, index) => ({
    ...call,
    receiptId: ids[index] as string,
    memory: scrubValue(memoryOf(call.entryId), patterns) as CallMemory | undefined,
  }));
}

/** The messages a person sent in the turn, the first one and those sent while it ran. */
async function goalStep(entries: readonly SessionEntry[]): Promise<StepOf<"goal">> {
  const messages = new Map<string, ContentBlock[]>();
  for (const entry of entries) {
    // A message can also hold the harness's notices, or text that the app wrote. No person said either.
    if (entry.type !== "message_block" || entry.role !== "user" || entry.origin !== "user") continue;
    messages.set(entry.messageId, [...(messages.get(entry.messageId) ?? []), entry.block]);
  }
  const contents = await Promise.all([...messages.values()].map(contentOf));
  const filled = contents.filter((content) => content.length > 0);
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
 * The receipt of a turn that has ended, without the fields that only its series knows. `path` is the whole log, because
 * an answer from an earlier turn may cover a call. Returns `undefined` for a turn that changed nothing and had nothing
 * refused, and for one that still waits or runs. `wasCutOff` says that the program died during the turn, so a missing
 * reply is lost.
 */
export async function turnReceipt(
  path: readonly SessionEntry[],
  turn: LoggedTurn,
  source: ReceiptSource,
  wasCutOff = false,
): Promise<ReceiptBody | undefined> {
  if (turn.state !== "ended") return undefined;
  // Blanked out before the ids are made unique, because two ids may differ only in the secret they hold.
  const entries = turn.entries.map((entry) => scrubSecrets(entry, source.secrets));
  const calls = knownCalls(await callsIn(entries, "model"), source);
  const middle = await middleSteps(calls, source.registry, scrubbedApprovals(path, source.secrets));
  if (middle === undefined) return undefined;
  return { turnId: turn.turnId, steps: [await goalStep(entries), ...middle, replyStep(entries, wasCutOff)] };
}

/**
 * The receipt of one call that the app's own code made, which has neither goal nor reply. Returns `undefined` for a
 * call that has no result yet, and for one that changed nothing and wasn't refused.
 */
export async function codeCallReceipt(
  path: readonly SessionEntry[],
  callId: string,
  source: ReceiptSource,
): Promise<ReceiptBody | undefined> {
  const from = path.findIndex((entry) => entry.type === "code_call" && entry.callId === callId);
  if (from < 0) return undefined;
  const entries = path.slice(from).map((entry) => scrubSecrets(entry, source.secrets));
  const call = (await callsIn(entries, "code"))[0];
  if (call?.result === undefined) return undefined;
  const middle = await middleSteps(
    knownCalls([call], source),
    source.registry,
    scrubbedApprovals(path, source.secrets),
  );
  if (middle === undefined) return undefined;
  return { turnId: callId, steps: [{ step: "goal", status: "none" }, ...middle, { step: "reply", status: "none" }] };
}

function scrubbedApprovals(path: readonly SessionEntry[], secrets: readonly string[]): ApprovalLog {
  const approvals = path.filter((entry) => entry.type === "approval_requested" || entry.type === "approval_resolved");
  return approvalLogOf(approvals.map((entry) => scrubSecrets(entry, secrets)));
}
