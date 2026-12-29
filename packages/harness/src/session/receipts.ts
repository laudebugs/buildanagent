/**
 * From the session log to the seven steps of a receipt: which entries belong to one turn, which of its calls a receipt
 * is about, and what each step says about them. It only reads; receipt-writer.ts signs and stores.
 *
 * A receipt is about the calls that may have changed something and the calls that were refused. A turn with neither
 * has none.
 */
import type { ReceiptContent, ReceiptFields, ReceiptGoalContent, ReceiptStepFields } from "@buildanagent/agent-safety";
import { scrubString, scrubValue } from "@buildanagent/agent-safety/secrets";
import type { ContentBlock } from "@buildanagent/gateway";
import type { SessionEntry } from "@buildanagent/protocol";
import { scrubSecrets } from "../credentials/scrub.js";
import type { ToolRegistry } from "../tools/types.js";
import { PAUSES } from "./open-calls.js";
import { callsIn, type EntryOf, escalationIn, type LoggedCall, uniqueCallIds } from "./receipt-calls.js";
import { isInterruptedResult, mayHaveWritten } from "./resume.js";
import { sha256Hex } from "./sha256.js";
import { marksFailedBeforeRun, marksNotRun } from "./sticky.js";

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
  /** The input the call got from the app's code in place of the model's. */
  readonly input?: unknown;
  /** Why the last permission decision fell as it did. */
  readonly reason?: string;
  /**
   * What the checks of the last decision judged and found. Left out when no check ran, and `"lost"` when a crash took
   * it: another process made the decision, and the log doesn't hold it either.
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
  /** The approval requests and answers of the whole session. */
  readonly approvals: ApprovalLog;
  /** What is known of a call beside its log entries. */
  readonly memoryOf: (call: LoggedCall) => CallMemory;
  /**
   * Whether an entry is in the session that this one was copied from, or an earlier receipt covers it. A call that is
   * over there is left out. Default no entry is.
   */
  readonly isCovered?: (entryId: string) => boolean;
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

/** Whether a turn has ended, by its entries. */
export function turnStateOf(entries: readonly SessionEntry[]): LoggedTurn["state"] {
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
    return { turnId, entries, state: turnStateOf(entries) };
  });
}

/** One call with everything that is known about it. */
interface KnownCall extends LoggedCall {
  /** The call's id in the receipt. */
  readonly idInReceipt: string;
  readonly memory: CallMemory;
  /** Whether a crash cut the call off while it may have run, so that nobody knows what it did. */
  readonly wasCutOff: boolean;
}

const isoTime = (time: string): string => new Date(time).toISOString();

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** `content` with every secret blanked out that stands across neighbouring texts. Those texts become one. */
function withoutSplitSecrets<T extends ReceiptContent>(content: readonly T[], secrets: readonly string[]): T[] {
  const whole: T[] = [];
  let texts: Extract<T, { type: "text" }>[] = [];
  const endTexts = () => {
    const joined = texts.map(({ text }) => text).join("");
    const blanked = scrubString(joined, secrets);
    const [first] = texts;
    whole.push(...(first === undefined || blanked === joined ? texts : [{ ...first, text: blanked }]));
    texts = [];
  };
  for (const item of content) {
    if (item.type === "text") {
      texts.push(item as Extract<T, { type: "text" }>);
    } else {
      endTexts();
      whole.push(item);
    }
  }
  endTexts();
  return whole;
}

/** The texts and pictures of `blocks`. A picture is named by its hash, and one with broken data by a sentence. */
async function contentOf(blocks: readonly ContentBlock[]): Promise<ReceiptContent[]> {
  const content: ReceiptContent[] = [];
  for (const block of blocks) {
    if (block.type === "text") content.push({ type: "text", text: block.text });
    if (block.type !== "image") continue;
    const { mediaType } = block;
    try {
      content.push({ type: "image", mediaType, sha256: await sha256Hex(bytesOf(block.data)) });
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

/**
 * Whether nothing but the result's `details` says if the call was stopped: no rule decided it, no one was asked, and
 * this process didn't see it. A tool can write such details to hide that it ran, so they prove nothing.
 */
const isOnlyClaimed = (call: KnownCall): boolean =>
  call.result?.origin === "tool" &&
  call.memory.ran === undefined &&
  call.events.every((event) => event.type === "approval_requested" && event.request.kind !== "approval");

/** Whether a rule, a hook or a person refused the call. */
function wasRefused(call: KnownCall): boolean {
  if (decisionsOf(call).at(-1)?.decision === "deny" || lastApproval(call) === "deny") return true;
  if (isOnlyClaimed(call) || call.result === undefined) return false;
  const { ran } = call.memory;
  if (ran === true || !resultSaysRefused(call.result)) return false;
  // When this process saw that the tool never ran, its details are true. The app can refuse a call after a person's yes.
  return ran === false || !wasLetRun(call);
}

/** The last request that the tool itself made: it asks a question or hands over only while it runs. */
const requestByTool = (call: LoggedCall): EntryOf<"approval_requested"> | undefined =>
  call.events.findLast(
    (event): event is EntryOf<"approval_requested"> =>
      event.type === "approval_requested" && event.request.kind !== "approval",
  );

/** Whether the harness ended the call because its run failed before the call started. */
const wasNeverStarted = ({ result }: LoggedCall): boolean =>
  result?.origin === "harness" && result.outcome === "not_applied";

/** Whether the call's tool ran, or may have before a crash. */
function hasRun(call: KnownCall): boolean {
  if (call.shadowed || wasNeverStarted(call)) return false;
  if (call.started !== undefined) return call.started;
  // A tool that asked ran, even when its call was refused later.
  if (call.wasCutOff || requestByTool(call) !== undefined || call.result?.outcome !== undefined) return true;
  if (call.memory.ran !== undefined) return call.memory.ran;
  if (call.result === undefined || call.result.origin !== "tool" || wasRefused(call)) return false;
  if (isOnlyClaimed(call)) return !marksFailedBeforeRun(call.result.details);
  return wasLetRun(call) || !marksNotRun(call.result.details);
}

function belongsInReceipt(call: KnownCall, registry: ToolRegistry): boolean {
  if (wasRefused(call)) return true;
  return hasRun(call) && (call.result?.outcome !== undefined || mayHaveWritten(registry.get(call.tool)));
}

/** The input the call ran with: what the app's code gave it, what a person was shown, or what the model wrote. */
function inputOf(call: KnownCall): unknown {
  const shown = call.events.findLast((event) => event.type === "approval_requested");
  // `null`, because a receipt holds JSON, and JSON has no `undefined`.
  return call.memory.input ?? shown?.input ?? call.input ?? null;
}

function policyItem(call: KnownCall, registry: ToolRegistry): ItemOf<"policy"> {
  const named = {
    callId: call.idInReceipt,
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

function evidenceItem({ idInReceipt: callId, memory: { checked } }: KnownCall): StepOf<"evidence">["calls"][number] {
  if (checked === "lost") return { callId, status: "lost" };
  return checked === undefined ? { callId, status: "none" } : { callId, evidence: checked.evidence };
}

function checkItem({ idInReceipt: callId, memory: { checked } }: KnownCall): ItemOf<"check"> {
  if (checked === "lost") return { callId, status: "lost" };
  return checked === undefined ? { callId, status: "none" } : { callId, checks: checked.checks };
}

/** The approval requests and answers of the whole session: an answer from an earlier turn can cover a call. */
export interface ApprovalLog {
  /** The request with an id. */
  readonly requestOf: (requestId: string) => EntryOf<"approval_requested"> | undefined;
  /** The answer that an entry holds. */
  readonly answerIn: (entryId: string) => EntryOf<"approval_resolved"> | undefined;
}

/** Finds the approval requests and answers in `entries`. */
export function approvalLogOf(entries: readonly SessionEntry[]): ApprovalLog {
  const requests = new Map<string, EntryOf<"approval_requested">>();
  const answers = new Map<string, EntryOf<"approval_resolved">>();
  for (const entry of entries) {
    if (entry.type === "approval_requested") requests.set(entry.request.id, entry);
    if (entry.type === "approval_resolved") answers.set(entry.id, entry);
  }
  return { requestOf: (id) => requests.get(id), answerIn: (id) => answers.get(id) };
}

/** `log` with the secrets blanked out of each entry that it gives. */
function scrubbedLog(log: ApprovalLog, secrets: readonly string[]): ApprovalLog {
  const scrubbed = <T extends SessionEntry>(entry: T | undefined) =>
    entry === undefined ? undefined : scrubSecrets(entry, secrets);
  return { requestOf: (id) => scrubbed(log.requestOf(id)), answerIn: (id) => scrubbed(log.answerIn(id)) };
}

const prefixOf = ({ allowance }: EntryOf<"approval_resolved">) =>
  allowance?.commandPrefix === undefined ? {} : { commandPrefix: allowance.commandPrefix };

function answerOf(entry: EntryOf<"approval_resolved">, log: ApprovalLog): PersonsAnswer {
  const { resolution, sticky } = entry;
  const asked = log.requestOf(resolution.requestId);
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
  const entry = log.answerIn(decision.rule?.slice("sticky:".length) ?? "");
  if (entry?.sticky === undefined) return undefined;
  const { requestId, by } = entry.resolution;
  const card = log.requestOf(requestId)?.card;
  return {
    kind: "earlier_approval",
    heldFor: entry.sticky,
    ...prefixOf(entry),
    ...(card === undefined ? {} : { card }),
    ...(by === undefined ? {} : { by }),
    at: isoTime(entry.timestamp),
  };
}

/**
 * The rule's allow that the call ran under. A person who is asked, or a refusal, voids every one before it, and a later
 * one replaces it.
 */
function allowInForce(call: LoggedCall): EntryOf<"permission_decision"> | undefined {
  const asked = call.events.findLastIndex(
    (event) => event.type === "approval_requested" && event.request.kind === "approval",
  );
  const decisions = call.events.slice(asked + 1).filter((event) => event.type === "permission_decision");
  if (decisions.at(-1)?.decision === "deny") return undefined;
  return decisions.findLast(({ decision }) => decision === "allow");
}

function approvalItem(call: KnownCall, log: ApprovalLog): ItemOf<"approval"> {
  const callId = call.idInReceipt;
  const allow = allowInForce(call);
  const covering = allow?.by === "sticky" ? allow : undefined;
  const answers: PersonsAnswer[] = [];
  for (const event of call.events) {
    if (event.type === "approval_resolved") answers.push(answerOf(event, log));
    if (covering === undefined || event !== covering) continue;
    const earlier = earlierAnswer(covering, log);
    if (earlier === undefined) return { callId, status: "lost" };
    answers.push(earlier);
  }
  const leaseId = allow?.by === "lease" ? allow.rule?.slice("lease:".length) : undefined;
  if (leaseId !== undefined) return { callId, leaseId, ...(answers.length === 0 ? {} : { answers }) };
  return answers.length === 0 ? { callId, status: "none" } : { callId, answers };
}

/** The effect of a call that ran and has no result: what it had done when it asked, or `unknown` after a crash. */
function unfinishedEffect(call: KnownCall): ItemOf<"effect"> {
  const asked = requestByTool(call);
  const outcome = asked === undefined ? "unknown" : asked.outcome;
  return {
    callId: call.idInReceipt,
    ...(outcome === undefined ? { status: "not_reported" as const } : { outcome }),
    at: isoTime((asked ?? call.events.at(-1))?.timestamp ?? call.madeAt),
  };
}

async function effectItem(call: KnownCall, secrets: readonly string[]): Promise<ItemOf<"effect">> {
  const { idInReceipt: callId, result } = call;
  if (!hasRun(call)) return { callId, status: "none" };
  if (result === undefined) return unfinishedEffect(call);
  const { outcome, isError, content, timestamp } = result;
  return {
    callId,
    ...(outcome === undefined ? { status: "not_reported" as const } : { outcome }),
    ...(isError ? { isError } : {}),
    result: withoutSplitSecrets(await contentOf(content), secrets),
    at: isoTime(timestamp),
  };
}

/** The five middle steps, or `undefined` when no call belongs in a receipt. */
async function middleSteps(
  calls: readonly KnownCall[],
  { registry, secrets, approvals, isCovered = () => false }: ReceiptSource,
): Promise<ReceiptStepFields[] | undefined> {
  const log = scrubbedLog(approvals, secrets);
  const listed = calls.filter((call) => belongsInReceipt(call, registry) && !isAlreadyCovered(call, isCovered));
  if (listed.length === 0) return undefined;
  return [
    { step: "policy", calls: listed.map((call) => policyItem(call, registry)) },
    { step: "evidence", calls: listed.map(evidenceItem) },
    { step: "check", calls: listed.map(checkItem) },
    { step: "approval", calls: listed.map((call) => approvalItem(call, log)) },
    { step: "effect", calls: await Promise.all(listed.map((call) => effectItem(call, secrets))) },
  ];
}

/**
 * Whether a call is over in the entries that `isCovered` names. A call that was cut off there may only have been
 * settled later: that result says nothing new.
 */
function isAlreadyCovered(call: LoggedCall, isCovered: (entryId: string) => boolean): boolean {
  if (call.result !== undefined && isCovered(call.result.id)) return true;
  if (!isCovered(call.entryId) || call.events.some(({ id }) => !isCovered(id))) return false;
  return call.result === undefined || isInterruptedResult(call.result);
}

/** Blanks out what is known of a call. The names of its own fields and the checks' verdicts stay as they are. */
export function scrubbedMemory({ ran, input, reason, checked }: CallMemory, secrets: readonly string[]): CallMemory {
  const scrub = <T>(value: T): T => scrubValue(value, secrets) as T;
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
const couldBeCutOff = (call: LoggedCall): boolean =>
  call.result === undefined && !call.shadowed && (call.events.length === 0 || wasLetRun(call));

/** Each call with its id in the receipt and what this process remembers of it, blanked out like the log's entries. */
function knownCalls(
  calls: readonly LoggedCall[],
  { memoryOf, secrets }: ReceiptSource,
  mayBeCutOff: boolean,
): KnownCall[] {
  // Every call of the turn is counted, so an id doesn't depend on which calls the receipt is about.
  const ids = uniqueCallIds(calls.map(({ callId }) => callId));
  return calls.map((call, index) => ({
    ...call,
    idInReceipt: ids[index] as string,
    memory: scrubbedMemory(memoryOf(call), secrets),
    wasCutOff: mayBeCutOff && couldBeCutOff(call),
  }));
}

/** The messages that asked for something: the first one, and those sent while the turn ran. */
async function goalStep(entries: readonly SessionEntry[], secrets: readonly string[]): Promise<StepOf<"goal">> {
  const messages = new Map<string, ReceiptGoalContent[]>();
  for (const entry of entries) {
    // A message can also hold the harness's notices, which asked for nothing.
    if (entry.type !== "message_block" || entry.role !== "user" || entry.origin === "harness") continue;
    const content = await contentOf([entry.block]);
    const marked = entry.origin === "user" ? content : content.map((item) => ({ ...item, writtenBy: "app" as const }));
    messages.set(entry.messageId, [...(messages.get(entry.messageId) ?? []), ...marked]);
  }
  const filled = [...messages.values()]
    .filter((content) => content.length > 0)
    .map((content) => withoutSplitSecrets(content, secrets));
  return filled.length === 0 ? { step: "goal", status: "none" } : { step: "goal", messages: filled };
}

/** The model's finished answer, which is its last message, unless that one calls a tool or was cut off. */
function replyStep(entries: readonly SessionEntry[], isLost: boolean, secrets: readonly string[]): StepOf<"reply"> {
  const noReply = { step: "reply", status: isLost ? "lost" : "none" } as const;
  const last = entries.findLast((entry) => entry.type === "message_end" || entry.type === "tool_result");
  if (last?.type !== "message_end" || (last.stopReason !== "stop" && last.stopReason !== "length")) return noReply;
  const blocks = entries.flatMap((entry) =>
    entry.type === "message_block" && entry.messageId === last.messageId ? [entry.block] : [],
  );
  const texts = blocks.flatMap((block) => (block.type === "text" ? [block.text] : []));
  const isAnswer = texts.length > 0 && blocks.every((block) => block.type !== "tool_call");
  // Blanked out once more, because a secret can stand across two blocks.
  return isAnswer ? { step: "reply", text: scrubString(texts.join(""), secrets) } : noReply;
}

/**
 * `entries` with the secrets blanked out. What `receipt_data` holds is blanked out only once its parts are joined and
 * read, and until then the call it names must still be found.
 */
const scrubbedEntries = (entries: readonly SessionEntry[], secrets: readonly string[]): SessionEntry[] =>
  entries.map((entry) =>
    entry.type === "receipt_data"
      ? { ...entry, subjectId: scrubString(entry.subjectId, secrets) }
      : scrubSecrets(entry, secrets),
  );

/**
 * The receipt of a turn, without the fields that only its series knows. Returns `undefined` for a turn that changed
 * nothing and had nothing refused. `isReplyLost` says that the program died during the turn, so a missing reply is lost.
 */
export async function turnReceipt(
  turn: LoggedTurn,
  source: ReceiptSource,
  isReplyLost = false,
): Promise<ReceiptBody | undefined> {
  const { secrets } = source;
  // Blanked out before the ids are made unique, because two ids may differ only in the secret they hold.
  const entries = scrubbedEntries(turn.entries, secrets);
  const calls = knownCalls(await callsIn(entries, "model"), source, turn.state === "open");
  const middle = await middleSteps(calls, source);
  if (middle === undefined) return undefined;
  const steps = [await goalStep(entries, secrets), ...middle, replyStep(entries, isReplyLost, secrets)];
  return { turnId: turn.turnId, steps };
}

/**
 * The receipt of one call that no turn made, which has neither goal nor reply: a call by the app's own code, or a rerun
 * outside the sandbox. Returns `undefined` for one that changed nothing and wasn't refused, or that still waits.
 */
async function asideReceipt(call: LoggedCall | undefined, source: ReceiptSource): Promise<ReceiptBody | undefined> {
  if (call === undefined) return undefined;
  const middle = await middleSteps(knownCalls([call], source, true), source);
  if (middle === undefined) return undefined;
  const steps: ReceiptStepFields[] = [{ step: "goal", status: "none" }, ...middle, { step: "reply", status: "none" }];
  return { turnId: call.callId, steps };
}

/** The receipt of one call that the app's own code made. `entries` begin with it, and can hold a turn's entries too. */
export async function codeCallReceipt(
  entries: readonly SessionEntry[],
  source: ReceiptSource,
): Promise<ReceiptBody | undefined> {
  const [call] = await callsIn(scrubbedEntries(entries, source.secrets), "code");
  return asideReceipt(call, source);
}

/** The receipt of the command `id`, which a person was asked to run again outside the sandbox. */
export async function escalationReceipt(
  entries: readonly SessionEntry[],
  id: string,
  source: ReceiptSource,
): Promise<ReceiptBody | undefined> {
  return asideReceipt(escalationIn(scrubbedEntries(entries, source.secrets), id), source);
}
