/**
 * Decides a call that may repeat an open write. The tool looks the earlier write up when it can; otherwise a person
 * decides, or the call is refused when nobody can be asked. An identical retry that the tool calls safe runs under the
 * earlier call's effect key.
 */
import { fillTemplate, SDK_DEFAULTS } from "./defaults.js";
import { messageOf } from "./errors.js";
import type { AgentEventBody, WriteRepeatAction } from "./events.js";
import { frozenCopy, thawedCopy } from "./freeze.js";
import { hasJsonForm, type OpenWrite, OpenWrites, type RunEnd } from "./open-writes.js";
import { withOutcome } from "./tools/outcome.js";
import type { ToolCall, ToolContext, ToolDefinition, ToolResult } from "./tools/types.js";
import { type WriteOutcome, writeOutcome } from "./vendor/agent-safety/outcome.js";
import type { RepeatedCall, SignedPendingRequest } from "./vendor/agent-safety/pending.js";

type AnyTool = ToolDefinition<unknown, unknown>;

const REPEATS = SDK_DEFAULTS.repeats;

/** What a call that may repeat an open write has to do. */
export type RepeatDecision =
  | { readonly kind: "run" }
  /** The call runs under the effect key of `write`, which stays open until the call has ended. */
  | { readonly kind: "same_key"; readonly write: OpenWrite }
  /** No write holds the call any more. `writes` are those it may repeat that a look-up showed not to be in effect. */
  | { readonly kind: "not_in_effect"; readonly writes: readonly OpenWrite[] }
  /** A look-up found at least one of the writes in effect, so the call doesn't run. */
  | ({ readonly kind: "found" } & LookUpResults)
  /** A person has to decide about these writes. */
  | { readonly kind: "unresolved"; readonly writes: readonly OpenWrite[] }
  /** The signal fired during the look-up, so the call doesn't run. */
  | { readonly kind: "aborted" };

/** What the look-ups of several earlier calls showed. */
export interface LookUpResults {
  readonly inEffect: readonly OpenWrite[];
  readonly notInEffect: readonly OpenWrite[];
  readonly unresolved: readonly OpenWrite[];
}

/** What a look-up needs of the run around it. */
export interface LookUpRun {
  /** The context that the earlier call `callId` had, with a signal of the look-up's own. */
  contextOf(callId: string, signal: AbortSignal): ToolContext;
  /** Fires when the call no longer needs an answer. */
  readonly signal: AbortSignal;
  /** Hears that a function of the tool failed, so that the call counts as a possible repeat. */
  onError(hook: "lookUp" | "safeToRepeat", error: unknown): void;
  /** Hears which open writes a look-up has settled. */
  onSettled(writes: readonly OpenWrite[]): void;
}

const idsOf = (writes: readonly OpenWrite[]): string[] => writes.map(({ callId }) => callId);

/** What a look-up showed. `open` holds the write as it is known now. */
type Finding = { readonly kind: "in_effect" | "not_in_effect" } | { readonly kind: "open"; readonly write: OpenWrite };

/** What `lookUp` returned, checked. Throws for a value that is neither an outcome nor `"not_found"`. */
function findingOf(write: OpenWrite, returned: WriteOutcome | "not_found"): Finding {
  if (returned === "not_found") return { kind: "not_in_effect" };
  const outcome = writeOutcome(returned);
  switch (outcome.kind) {
    case "applied":
      return { kind: "in_effect" };
    case "not_applied":
    case "compensated":
      return { kind: "not_in_effect" };
    case "partial": {
      const { retry, applied } = outcome;
      const effects = applied.length === 0 ? {} : { applied };
      return { kind: "open", write: { ...write, outcome: "partial", retry, ...effects } };
    }
    case "unknown":
      return { kind: "open", write };
  }
}

/** An open write, with the input that its call ran with when the run still has it. */
interface KnownWrite {
  readonly write: OpenWrite;
  readonly input: { readonly value: unknown } | undefined;
}

/**
 * Looks one write up. A look-up that fails, or that outlasts its limit or the call, leaves the write open, and so does an
 * input that couldn't be stored: a look-up of anything else could miss the write.
 */
async function lookUp(tool: AnyTool, { write, input }: KnownWrite, run: LookUpRun): Promise<Finding> {
  const { contextOf, signal: callSignal, onError } = run;
  const stillOpen: Finding = { kind: "open", write };
  const effect = tool.effect;
  // A signal that has fired already sends no event, so the look-up below would wait for its limit.
  if (effect?.lookUp === undefined || input === undefined || callSignal.aborted) return stillOpen;
  const limit = new AbortController();
  const timeoutMs = effect.lookUpTimeoutMs ?? REPEATS.lookUpTimeoutMs;
  const timer = setTimeout(() => limit.abort(), timeoutMs);
  const signal = AbortSignal.any([callSignal, limit.signal]);
  try {
    const stopped = new Promise<Finding>((resolve) => {
      signal.addEventListener("abort", () => resolve(stillOpen), { once: true });
    });
    const answered = Promise.resolve(effect.lookUp(thawedCopy(input.value), contextOf(write.callId, signal)));
    const finding = await Promise.race([answered.then((returned) => findingOf(write, returned)), stopped]);
    if (limit.signal.aborted) onError("lookUp", new Error(`the look-up took longer than ${timeoutMs} ms`));
    return finding;
  } catch (error) {
    onError("lookUp", error);
    return stillOpen;
  } finally {
    clearTimeout(timer);
  }
}

/** The call that `settleOrDecide()` decides. */
export interface DecidedCall {
  readonly tool: AnyTool;
  readonly input: unknown;
  /** The ids of the earlier calls that a person has allowed this call to repeat. */
  readonly allowed: ReadonlySet<string>;
  /**
   * The ids of the earlier calls that a yes to a call of the same message clears from a full list. They no longer count
   * towards the limit, but a call that may repeat one still needs its own yes. None by default.
   */
  readonly cleared?: ReadonlySet<string>;
}

/** What the look-ups of `writes` showed, after settling in `open` those that they settled. */
async function lookUpAll(
  open: OpenWrites,
  tool: AnyTool,
  writes: readonly OpenWrite[],
  run: LookUpRun,
): Promise<LookUpResults | undefined> {
  // All at once, so that many writes hold the call no longer than one.
  const findings = await Promise.all(writes.map((write) => lookUp(tool, { write, input: open.inputOf(write) }, run)));
  if (run.signal.aborted) return undefined;
  const withFinding = (kind: Finding["kind"]) => writes.filter((_, index) => findings[index]?.kind === kind);
  const inEffect = withFinding("in_effect");
  // Another call may have changed or settled a write meanwhile, and knows more. Then only a finding that the write is in
  // effect still counts here, because that stays true.
  const isUnchanged = (write: OpenWrite) => open.current(write) === write;
  const notInEffect = withFinding("not_in_effect").filter(isUnchanged);
  const unresolved = writes.flatMap((write, index) => {
    const finding = findings[index];
    if (finding === undefined || finding.kind === "in_effect") return [];
    if (isUnchanged(write)) return finding.kind === "open" ? [finding.write] : [];
    const now = open.current(write);
    return now !== undefined && now.settled === undefined ? [now] : [];
  });
  const settled = writes.filter((write) => inEffect.includes(write) || notInEffect.includes(write));
  if (settled.length > 0) run.onSettled(settled);
  open.markFound(idsOf(inEffect));
  open.forget(idsOf(notInEffect));
  open.update(unresolved);
  return { inEffect, notInEffect, unresolved };
}

/**
 * Decides a call of `tool` with `input`. First looks up the writes that it may repeat, and settles those in `open`. When
 * the tool has as many open writes as a run keeps, all of them hold the call, whatever the tool's own rule says, until a
 * look-up or a person makes room.
 */
export async function settleOrDecide(
  open: OpenWrites,
  { tool, input, allowed, cleared = new Set() }: DecidedCall,
  run: LookUpRun,
): Promise<RepeatDecision> {
  const { writes: matching, ruleError } = open.repeatedBy(tool, input);
  if (ruleError !== undefined) run.onError("safeToRepeat", ruleError);
  // A write that was found since the person's yes stops the call after all, because the person didn't know of that.
  const isAllowed = (write: OpenWrite) => allowed.has(write.callId) && !open.isFound(write);
  const retried = open.sameKeyRetryOf(
    matching.filter((write) => !isAllowed(write)),
    input,
  );
  if (retried !== undefined) return { kind: "same_key", write: retried };

  // A write that a retry has settled holds no call. It only gives its key to an identical one.
  const repeated = matching.filter((write) => !open.isRetried(write));
  // Another call of the message looked these up. The model planned this one without knowing what that showed.
  const foundBefore = repeated.filter((write) => open.isFound(write));
  if (foundBefore.length > 0) {
    run.onSettled(foundBefore);
    open.markTold(idsOf(foundBefore));
    const unresolved = repeated.filter((write) => !open.isFound(write));
    return { kind: "found", inEffect: foundBefore, notInEffect: [], unresolved };
  }

  const givenUp = new Set([...allowed, ...cleared]);
  const wasFull = isFull(open, tool, givenUp);
  const undecided = wasFull ? writesTakingRoom(open, tool, givenUp) : repeated.filter((write) => !isAllowed(write));
  if (undecided.length === 0) return { kind: "run" };
  const results = await lookUpAll(open, tool, undecided, run);
  if (results === undefined) return { kind: "aborted" };
  const ofThisCall = onlyFor(repeated, results);
  if (ofThisCall.inEffect.length > 0) {
    open.markTold(idsOf(ofThisCall.inEffect));
    return { kind: "found", ...ofThisCall };
  }
  const isStillFull = isFull(open, tool, givenUp);
  const { unresolved } = isStillFull ? results : ofThisCall;
  if (unresolved.length === 0) return { kind: "not_in_effect", writes: ofThisCall.notInEffect };
  // A new question shows the allowed writes too, because its yes takes the place of the earlier one.
  return { kind: "unresolved", writes: [...open.ofTool(tool).filter(isAllowed), ...unresolved] };
}

/** The open writes of `tool` that count towards its limit: neither settled nor about to be by a person's yes. */
function writesTakingRoom(open: OpenWrites, tool: AnyTool, givenUp: ReadonlySet<string>): readonly OpenWrite[] {
  return open
    .ofTool(tool)
    .filter((write) => write.settled === undefined && !open.isSettledByYes(write) && !givenUp.has(write.callId));
}

function isFull(open: OpenWrites, tool: AnyTool, givenUp: ReadonlySet<string>): boolean {
  return writesTakingRoom(open, tool, givenUp).length >= REPEATS.maxOpenWrites;
}

/** Whether `request` shows a full list, so that a yes to it also covers other calls of its message. */
export function showsFullList({ repeatOf = [] }: SignedPendingRequest): boolean {
  return repeatOf.length >= REPEATS.maxOpenWrites;
}

/** The part of `results` that is about `writes`. */
function onlyFor(writes: readonly OpenWrite[], results: LookUpResults): LookUpResults {
  const ids = new Set(idsOf(writes));
  const isOfThese = ({ callId }: OpenWrite) => ids.has(callId);
  return {
    inEffect: results.inEffect.filter(isOfThese),
    notInEffect: results.notInEffect.filter(isOfThese),
    unresolved: results.unresolved.filter(isOfThese),
  };
}

/** What a reason says of an earlier write. */
type NamedWrite = Pick<OpenWrite, "tool" | "outcome" | "applied">;

/** Why a person is asked about a call that may repeat `writes`, which are open writes of one tool. */
export function repeatReason(writes: readonly NamedWrite[]): string {
  const { unknown, partial, partialWithEffects, several, full } = REPEATS.reasons;
  const [write] = writes;
  const tool = write?.tool ?? "";
  if (writes.length >= REPEATS.maxOpenWrites) {
    return fillTemplate(full, { tool, count: String(writes.length), limit: String(REPEATS.maxOpenWrites) });
  }
  if (write === undefined || writes.length > 1) return fillTemplate(several, { tool, count: String(writes.length) });
  if (write.outcome === "unknown") return fillTemplate(unknown, { tool });
  if (write.applied === undefined) return fillTemplate(partial, { tool });
  // A request can't be signed with a reason that isn't well formed, and these texts are the tool's.
  return fillTemplate(partialWithEffects, { tool, applied: write.applied.join("; ").toWellFormed() });
}

/** The gate's own reason, when it gave one, and on a new line why a person is asked about `writes`. */
export function withRepeatReason(gateReason: string | undefined, writes: readonly NamedWrite[]): string {
  return gateReason ? `${gateReason}\n${repeatReason(writes)}` : repeatReason(writes);
}

/**
 * The gate's own reason in what `withRepeatReason()` made of it and `writes`, or `undefined` when it gave none. The
 * effects of a partial write are left open, because a request doesn't keep them.
 */
function withoutRepeatReason(reason: string, writes: readonly Omit<NamedWrite, "applied">[]): string | undefined {
  if (isRepeatReason(reason, writes)) return undefined;
  // From the end, because the gate's own reason comes first, and either part may have several lines.
  for (let at = reason.lastIndexOf("\n"); at > 0; at = reason.lastIndexOf("\n", at - 1)) {
    if (isRepeatReason(reason.slice(at + 1), writes)) return reason.slice(0, at);
  }
  return reason;
}

/** Whether `repeatReason()` may have made `text` of `writes`, whatever effects they had. */
function isRepeatReason(text: string, writes: readonly Omit<NamedWrite, "applied">[]): boolean {
  if (text === repeatReason(writes)) return true;
  const [write] = writes;
  if (write?.outcome !== "partial" || writes.length > 1) return false;
  const [before = "", after = ""] = fillTemplate(REPEATS.reasons.partialWithEffects, { tool: write.tool }).split(
    "{applied}",
  );
  return text.startsWith(before) && text.endsWith(after);
}

/** The result of a call that was refused, because it may repeat a write and nobody can be asked. */
export function refusedResult(tool: string): ToolResult {
  const { currentState, next, avoid } = REPEATS.refused;
  const outcome = writeOutcome({
    kind: "not_applied",
    operation: tool,
    retry: "never",
    reason: "POSSIBLE_REPEAT",
    currentState: fillTemplate(currentState, { tool }),
    next,
    avoid: fillTemplate(avoid, { tool }),
  });
  return withOutcome(tool, { content: [], outcome });
}

/** The result of a call that did not run, because a look-up found an earlier write in effect. It names each write. */
export function foundResult(tool: string, { inEffect, notInEffect, unresolved }: LookUpResults): ToolResult {
  const { currentState, next, avoid, ...texts } = REPEATS.found;
  const naming = (template: string, writes: readonly OpenWrite[]) =>
    writes.length === 0 ? [] : [fillTemplate(template, { calls: idsOf(writes).join(", ") })];
  const learned = [
    fillTemplate(currentState, { tool }),
    ...naming(texts.inEffect, inEffect),
    ...naming(texts.notInEffect, notInEffect),
    ...naming(texts.unresolved, unresolved),
  ];
  const outcome = writeOutcome({
    kind: "not_applied",
    operation: tool,
    retry: "new_operation_only",
    reason: "FIRST_WRITE_FOUND",
    currentState: learned.join(" "),
    next: fillTemplate(next, { tool }),
    avoid: fillTemplate(avoid, { calls: idsOf(inEffect).join(", ") }),
  });
  return withOutcome(tool, { content: [], outcome });
}

/** What the model reads before the result of a call that ran after a look-up. */
export function notInEffectText(tool: string): string {
  return fillTemplate(REPEATS.notInEffect, { tool });
}

/** What the model reads after a person's no to a call that may repeat a write. */
export function stillOpenText(tool: string): string {
  return fillTemplate(REPEATS.stillOpen, { tool });
}

/** A call that is about to run, or that a person is about to be asked about. */
export interface GuardedCall {
  readonly call: ToolCall;
  readonly tool: AnyTool;
  readonly input: unknown;
}

/** What a guard needs of the run around it. */
export interface RepeatGuardSetup {
  /** The open writes that the run starts with. */
  readonly earlier: readonly OpenWrite[];
  /** The current time, as an ISO 8601 timestamp. */
  now(): string;
  send(body: AgentEventBody): void;
  /** The arguments that the model sent for a call, or `undefined` when the transcript doesn't hold the call. */
  argumentsOf(callId: string): unknown;
  /** The context that `call` gives its tool, with the effect key of the call `keyCallId`. */
  contextOf(call: ToolCall, keyCallId: string, signal: AbortSignal): ToolContext;
}

function runEndOf(result: ToolResult | undefined): RunEnd {
  if (result === undefined) return { kind: "threw" };
  const { isError = false, outcome } = result;
  // An outcome built by hand may lack what `writeOutcome()` fills in.
  return { kind: "returned", isError, ...(outcome === undefined ? {} : { outcome: writeOutcome(outcome) }) };
}

/** Holds the open writes of one run, decides the calls that may repeat one, and tells the app what it did. */
export class RepeatGuard {
  readonly #setup: RepeatGuardSetup;
  readonly #open: OpenWrites;
  readonly #ranAfterLookUp = new WeakSet<ToolCall>();
  /** The requests of this message that a person has allowed, by the id of the call each one asks about. */
  readonly #allowedBy = new Map<string, SignedPendingRequest>();

  constructor(setup: RepeatGuardSetup) {
    this.#setup = setup;
    this.#open = new OpenWrites(setup.earlier);
  }

  /** Whether any write may hold a call. */
  holdsAny(): boolean {
    return this.#open.all().length > 0;
  }

  /**
   * The open writes as the context of a result keeps them. A write that a yes to another call has settled is among them
   * only while one of `waiting` may repeat it, so that the run that goes on still asks about that call.
   */
  listFor(waiting: readonly Pick<GuardedCall, "tool" | "input">[]): readonly OpenWrite[] {
    const holding = new Set(waiting.flatMap(({ tool, input }) => idsOf(this.#open.repeatedBy(tool, input).writes)));
    return this.#open.all().filter((write) => !this.#open.isSettledByYes(write) || holding.has(write.callId));
  }

  /** Decides a call by the open writes there are now. `signal` ends the look-ups. */
  async decide({ call, tool, input }: GuardedCall, signal: AbortSignal): Promise<RepeatDecision> {
    const { send, contextOf } = this.#setup;
    const decision = await settleOrDecide(
      this.#open,
      { tool, input, allowed: this.#idsAllowedFor(call), cleared: this.#idsCleared() },
      {
        signal,
        contextOf: (callId, lookUpSignal) => contextOf(call, callId, lookUpSignal),
        onError: (hook, error) => send({ type: "hook_error", hook, error: messageOf(error) }),
        onSettled: (writes) => this.report(call, writes, "looked_up"),
      },
    );
    if (decision.kind === "not_in_effect" && decision.writes.length > 0) this.#ranAfterLookUp.add(call);
    return decision;
  }

  /** The fields of `writes` that an approval request shows and signs. */
  repeatOf(writes: readonly OpenWrite[]): readonly RepeatedCall[] {
    return writes.map(({ callId, tool, input = this.#argumentsOf(callId), outcome, at }) => {
      return { callId, tool, input, outcome, at };
    });
  }

  /** What the model sent for an earlier call, or `null` when the transcript no longer holds it. */
  #argumentsOf(callId: string): unknown {
    const sent = this.#setup.argumentsOf(callId);
    return hasJsonForm(sent) ? sent : null;
  }

  /** The ids of the earlier calls that a person has allowed `call` to repeat. */
  #idsAllowedFor({ callId }: ToolCall): ReadonlySet<string> {
    return new Set(this.#allowedBy.get(callId)?.repeatOf?.map((write) => write.callId));
  }

  /** The ids of the earlier calls in every full list that a person has cleared for this message. */
  #idsCleared(): ReadonlySet<string> {
    const cleared = [...this.#allowedBy.values()].filter(showsFullList).flatMap(({ repeatOf = [] }) => repeatOf);
    return new Set(cleared.map(({ callId }) => callId));
  }

  /**
   * Whether, as far as `request` shows, only the limit holds its call: the gate gave no reason and no policy version, and
   * the call may repeat none of the open writes. A yes to another call of its message then covers it. The request doesn't
   * show that a gate asked without either, so the gate has to be asked again.
   */
  isHeldByLimitAlone({ tool, input }: GuardedCall, request: SignedPendingRequest): boolean {
    const hasGateTerms = request.policyVersion !== undefined || this.gateReasonOf(request) !== undefined;
    if (!showsFullList(request) || hasGateTerms) return false;
    return this.#open.repeatedBy(tool, input).writes.length === 0;
  }

  /**
   * Notes that every call of a message has its result. Forgets each yes, because one covers only the message that it was
   * given for, and the settled writes, except those that were found and that no result has named.
   */
  endMessage(): void {
    this.#open.forgetSettled();
    this.#allowedBy.clear();
  }

  /** Tells the app what became of a call that may repeat `writes`. */
  report(call: ToolCall, writes: readonly OpenWrite[], action: WriteRepeatAction): void {
    this.#send(call, idsOf(writes), action);
  }

  #send(call: ToolCall, firstCallIds: readonly string[], action: WriteRepeatAction): void {
    this.#setup.send({ type: "write_repeat", callId: call.callId, tool: call.name, firstCallIds, action });
  }

  /**
   * Notes a person's yes to `request`. It lets that one call repeat the writes that the request showed, and settles them
   * once the call starts. When the request showed a full list, the other calls of the message may run beside it.
   */
  allowed(request: SignedPendingRequest): void {
    this.#allowedBy.set(request.callId, request);
  }

  /** Forgets a yes that the run has refused after all. */
  refusedYes({ callId }: SignedPendingRequest): void {
    this.#allowedBy.delete(callId);
  }

  /** The reason that the gate gave in `request`, without what it says of the writes it shows. */
  gateReasonOf({ reason, repeatOf: repeated }: SignedPendingRequest): string | undefined {
    return reason === undefined || repeated === undefined ? reason : withoutRepeatReason(reason, repeated);
  }

  /**
   * Notes that `call` starts, with the effect key of the call `keyCallId`, which settles the writes that a person allowed
   * it to repeat. Those still hold the message's other calls. Returns the function to tell how it ended: with its result, or with `undefined` when it threw. The input
   * is copied now, because the tool may change it.
   */
  started({ call, tool, input }: GuardedCall, keyCallId: string): (result: ToolResult | undefined) => void {
    if (keyCallId !== call.callId) this.#send(call, [keyCallId], "first_key");
    this.#open.settleAllowed(this.#idsAllowedFor(call));
    if (tool.effect === undefined) return () => {};
    const run = { tool, callId: keyCallId, input: frozenCopy(input), startedAt: this.#setup.now() };
    return (result) => this.#open.note({ ...run, ended: runEndOf(result) });
  }

  /**
   * `result` with the news of the tool's writes that a look-up found in effect and that no result has named yet. The
   * agent is told with the next result of the tool, whether that call ran or not. Marks them as told, so the result
   * must reach the transcript.
   */
  withFoundNews({ name: tool }: ToolCall, result: ToolResult): ToolResult {
    const untold = this.#open.list().filter((write) => write.tool === tool && write.settled === "found");
    if (untold.length === 0) return result;
    this.#open.markTold(idsOf(untold));
    const text = fillTemplate(REPEATS.alsoFound, { tool, calls: idsOf(untold).join(", ") });
    return { ...result, content: [{ type: "text", text }, ...result.content] };
  }

  /** `result` with the news that a look-up let `call` run, if one did. */
  withLookUpNews(call: ToolCall, result: ToolResult): ToolResult {
    if (!this.#ranAfterLookUp.has(call)) return result;
    return { ...result, content: [{ type: "text", text: notInEffectText(call.name) }, ...result.content] };
  }
}
