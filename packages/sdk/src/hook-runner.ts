/**
 * Runs the interceptors for one run: builds each hook's frozen event, applies the failure policy, checks what the
 * hook returned and emits `hook_error` and `context_transformed`. The loop and the tool pipeline call it at each
 * moment and never look at the hooks themselves.
 *
 * Failure policy (D6): a hook that throws is reported as a `hook_error` event. Under `fail_closed`, the default, a
 * failed gate denies its call, a failed `afterToolCall` withholds the result, and any other failed hook throws a
 * `HookFailure`, which the loop turns into an `error` result. Under `continue` the failed hook is skipped.
 *
 * A gate's `ask` pauses its call (D5): the runner signs a pending request through the one signing path, over the input
 * the call would run with, and hands the request and that input to the pipeline, which reports the pause once every
 * call of the step has been gated. Under `blockingApprovals()` the runner instead emits the request, waits for the
 * handler's answer, checks it against the request, and allows or denies the call. An allowed call then goes through the
 * ask's `recheck` right before it runs. A tool's clarification question or handoff is signed through the same path. A
 * pause that can't be signed never pauses unsigned: the call is blocked instead, whatever `onFailure` says.
 */
import type { AssistantMessage, Message, ModelContext, ModelRef, Usage } from "@buildanagent/gateway";
import { isHashable } from "./app-data.js";
import { type ApprovalCardBuilder, cardFor, needsCardCheck, rebuiltCardRejection } from "./approval-cards.js";
import { recheckOf } from "./compose.js";
import { fillTemplate, SDK_DEFAULTS } from "./defaults.js";
import { isSdkError, messageOf, SdkError } from "./errors.js";
import type { AgentEventBody } from "./events.js";
import { frozenCopy, thawedCopy } from "./freeze.js";
import { type ApprovalAnswer, tellAnswer, tellPersonAsked } from "./gate-links.js";
import {
  checkConfirmDecision,
  checkDecision,
  checkMessages,
  checkModelPatch,
  checkReplacement,
  checkResultPatch,
  checkStopDecision,
  type StopVerdict,
} from "./hook-checks.js";
import type {
  CallOptions,
  ConfirmDecision,
  GateDecision,
  HookEventBase,
  Interceptors,
  ModelCallPatch,
  ModelCallStop,
} from "./hooks.js";
import { hasJsonForm, isSameInput, type OpenWrite } from "./open-writes.js";
import { type ApprovalHandler, blockingHandlerOf, signPause } from "./pauses.js";
import { type ApprovedCall, policyBlock } from "./recheck.js";
import {
  foundResult,
  type GuardedCall,
  type RepeatDecision,
  type RepeatGuard,
  refusedResult,
  stillOpenText,
  withRepeatReason,
} from "./repeat-guard.js";
import type { Clock } from "./testing/determinism.js";
import { preparedSchemaOf } from "./tools/define.js";
import {
  type AnyTool,
  type BeforeRun,
  type GateOutcome,
  isContentList,
  isOptionalPause,
  notRun,
  type PausedGate,
  type PipelineContext,
  type RepeatCheck,
} from "./tools/pipeline.js";
import type { ToolCall, ToolResult } from "./tools/types.js";
import type { CanonicalApprovalCard } from "./vendor/agent-safety/card-hygiene.js";
import { isSafetyError, type SafetyErrorCode } from "./vendor/agent-safety/errors.js";
import type { HandoffDetails } from "./vendor/agent-safety/handoff-details.js";
import type { OutcomeKind } from "./vendor/agent-safety/outcome.js";
import {
  type PendingFields,
  type Recheck,
  type Resolution,
  type SignedPendingRequest,
  verifyResolution,
} from "./vendor/agent-safety/pending.js";
import type { ApprovalSigner } from "./vendor/agent-safety/signer.js";

const APPROVALS = SDK_DEFAULTS.approvals;

/** Thrown inside a run when a hook failed while the run fails closed; the loop ends the run with an `error` result. */
export class HookFailure extends SdkError {
  override readonly name = "HookFailure";
  readonly hook: string;

  constructor(hook: string, cause: unknown) {
    super("hook_failed", `the ${hook} hook failed: ${messageOf(cause)}`, { cause });
    this.hook = hook;
  }
}

/** How a guarded hook call ended: it returned, it failed and the run skips it, or it failed and a result stands in. */
type Guarded<T, R> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "skipped" }
  | { readonly status: "closed"; readonly value: R };

/** The result of a call after `afterToolCall` returned `patch`, checked to still be one the model can read. */
function mergeResult(tool: string, result: ToolResult, patch: Record<string, unknown> | undefined): ToolResult {
  if (patch === undefined) return result;
  const merged = { ...result, ...patch } as ToolResult;
  if (!isContentList(merged.content)) {
    throw new SdkError(
      "invalid_hook_result",
      `afterToolCall for "${tool}" returned content that is not a list of text and image blocks`,
    );
  }
  if (!isOptionalPause(merged.pause)) {
    throw new SdkError("invalid_hook_result", `afterToolCall for "${tool}" returned a pause of an unknown kind`);
  }
  return merged;
}

/** What a run gives its hook runner. */
export interface HookRunnerSetup {
  readonly interceptors: Interceptors;
  readonly runId: string;
  readonly signal: AbortSignal;
  readonly clock: Clock;
  /** The index of the model call in progress. */
  stepIndex(): number;
  send(body: AgentEventBody): void;
  /** Signs the pending request a gate's `ask` writes. */
  readonly signer: ApprovalSigner;
  /** The run's app data, which each pending request binds with a MAC; `undefined` without app data. */
  readonly app?: unknown;
  /** Builds the card each approval request is bound to; without it, requests have none. */
  readonly approvalCard?: ApprovalCardBuilder | undefined;
  /** Makes each pending request's id. */
  readonly nextId: () => string;
  /** Holds the calls that may repeat a write, or `undefined` when something else does. */
  readonly repeats?: RepeatGuard | undefined;
  /** Whether the app says that a person can be asked. */
  readonly interactive: boolean;
}

/** The guard's decision about a call, in which a call that must not run has its result. */
type RepeatVerdict =
  | { readonly kind: "blocked"; readonly blocked: ToolResult }
  | Exclude<RepeatDecision, { readonly kind: "found" | "aborted" }>;

/** What a call's gate said that a later question about the call keeps. */
type GateTerms = Partial<Pick<AskDecision, "recheck" | "policyVersion" | "reason">>;

/** Whether a person can be asked about a call that is about to run, and what the gate said about the call. */
interface RepeatAsking {
  readonly canAsk: boolean;
  /** Defaults to what the gate said in this run. */
  readonly terms?: GateTerms | undefined;
  /** Fires when the call can no longer run, which ends a look-up and a question that waits for its answer. */
  readonly signal: AbortSignal;
}

/** How the gate decides a call. */
interface GateOptions {
  /** `false` when a person is asked in any case, and the run ends to wait. */
  readonly block: boolean;
  /**
   * The request of a call that a yes to another call covers. The call goes on waiting on it when it would run with another
   * input. Because that yes shows that somebody answers for the app, a person can also be asked again.
   */
  readonly coveredRequest?: PausedGate;
}

/** How a person is asked about a call. */
interface PauseOptions {
  /** Whether the handler of `blockingApprovals()` answers inside the run. */
  readonly block: boolean;
  /** The open writes that the call may repeat. The request shows and signs them. */
  readonly writes?: readonly OpenWrite[];
  /** Ends the wait for the handler's answer. The run's own signal by default. */
  readonly signal?: AbortSignal;
}

type AllowDecision = Extract<GateDecision, { decision: "allow" }>;
/** The decision of a gate that asks for a person. */
type AskDecision = Extract<GateDecision, { decision: "ask" }>;

/** A call whose signed request waits for the handler of `blockingApprovals()`. */
interface WaitingCall extends PausedGate {
  /** The ask's own `recheck`, for after the answer. */
  readonly recheck: Recheck | undefined;
  /** Whether the call would run with the input the gate saw. */
  readonly unchanged: boolean;
}

function blocked(text: string, details: Record<string, unknown>): ToolResult {
  return { content: [{ type: "text", text }], isError: true, details };
}

/**
 * A resolution's optional `reason` or `by`, kept only when it is a string. A resolution comes unchecked from the
 * host's store or handler, so any other value is dropped rather than shown to the model as `null` or `[object Object]`.
 */
export function textOf(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * The error result of a call a person denied, with their reason when they gave one. When the call may repeat a write,
 * the result says that the no leaves that write open.
 */
export function denied(
  tool: string,
  reason: string | undefined,
  { id: requestId, repeatOf }: SignedPendingRequest,
  by: string | undefined,
): ToolResult {
  const denial =
    reason === undefined || reason === ""
      ? fillTemplate(APPROVALS.deniedByApprover, { tool })
      : fillTemplate(APPROVALS.denied, { tool, reason });
  const text = repeatOf === undefined ? denial : `${denial} ${stillOpenText(tool)}`;
  return blocked(text, { decision: "deny", requestId, ...(by === undefined ? {} : { by }) });
}

/** The error result of a call that a person approved and that current policy then refused. */
export function deniedByPolicy(tool: string, reason: string, requestId: string): ToolResult {
  return blocked(fillTemplate(APPROVALS.policyDenied, { tool, reason }), { decision: "deny", requestId, policy: true });
}

/** The error result of a call whose gate, or whose gate's `confirm`, threw. */
function gateFailed(tool: string, error: unknown): { readonly blocked: ToolResult } {
  const text = fillTemplate(APPROVALS.gateFailed, { tool });
  return { blocked: blocked(text, { hook: "beforeToolCall", error: messageOf(error) }) };
}

/** The pipeline hooks that the interceptors fill, left out when no interceptor needs them. */
export type PipelineHooks = Pick<PipelineContext, "gate" | "after" | "checkRepeat">;

/** The error result of a call that a gate, or a gate's `confirm`, denied. */
function refusedByGate(tool: string, reason: string): { readonly blocked: ToolResult } {
  return { blocked: blocked(fillTemplate(APPROVALS.denied, { tool, reason }), { decision: "deny" }) };
}

/** The terms of a gate's decision. An allow has no reason and no policy version of its own. */
function termsOf(decision: AllowDecision | AskDecision): GateTerms {
  const recheck = recheckOf(decision);
  const { reason, policyVersion } = decision.decision === "ask" ? decision : {};
  return {
    ...(recheck === undefined ? {} : { recheck }),
    ...(reason === undefined ? {} : { reason }),
    ...(policyVersion === undefined ? {} : { policyVersion }),
  };
}

/** The question about a call that may repeat `writes`. The gate's own reason comes first. */
function repeatAsk(terms: GateTerms, writes: readonly OpenWrite[]): AskDecision {
  return { ...terms, decision: "ask", reason: withRepeatReason(terms.reason, writes) };
}

/** The input that a call would run with, or `undefined` when the gate's `replacement` doesn't pass the tool's schema. */
async function acceptedInput(
  tool: AnyTool,
  replacement: unknown,
  seen: unknown,
): Promise<{ readonly value: unknown } | undefined> {
  if (replacement === undefined) return { value: seen };
  const checked = await preparedSchemaOf(tool).validate(thawedCopy(replacement));
  return checked.ok ? { value: checked.value } : undefined;
}

function gateOutcome(tool: string, decision: Exclude<GateDecision, AskDecision>): GateOutcome | undefined {
  if (decision.decision === "allow")
    return decision.input === undefined ? undefined : { input: thawedCopy(decision.input) };
  return refusedByGate(tool, decision.reason);
}

const SAFETY_CODES: readonly string[] = [
  "invalid_outcome",
  "invalid_input",
  "invalid_key_ring",
  "invalid_pending",
  "invalid_card",
  "unsafe_card_text",
  "unsafe_card_padding",
  "card_source_mismatch",
] satisfies readonly SafetyErrorCode[];

/**
 * Why a card could not be built or a pause could not be signed, as reports may show it: one of the safety package's
 * error codes, or the fixed word `other`. A custom signer's own text is never passed on, because nothing stops it from
 * quoting key material, and that holds for a `code` too: any object can carry the safety error's marker, so only a
 * known code is trusted.
 */
function reportedCause(error: unknown, other: "signer_failed" | "card_failed"): string {
  return isSafetyError(error) && SAFETY_CODES.includes(error.code) ? error.code : other;
}

/** What `unlessAborted()` resolves to when the signal fires first. */
export const ABORTED = Symbol("aborted");

/** Resolves to `ABORTED` once `signal` fires, or to what `promise` resolves to if that comes first. */
export async function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | typeof ABORTED> {
  let stop: (() => void) | undefined;
  const aborted = new Promise<typeof ABORTED>((resolve) => {
    stop = () => resolve(ABORTED);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    if (stop !== undefined) signal.removeEventListener("abort", stop);
  }
}

/** An answer with only the fields that an answer has, whatever else the handler's object holds. */
const answerFor = (
  { id: requestId }: SignedPendingRequest,
  decision: ApprovalAnswer["decision"],
  reason: string | undefined,
  by: string | undefined,
): ApprovalAnswer => ({
  requestId,
  decision,
  ...(reason === undefined ? {} : { reason }),
  ...(by === undefined ? {} : { by }),
});

/** Runs one run's interceptors. */
export class HookRunner {
  readonly #setup: HookRunnerSetup;
  readonly #hooks: Interceptors;
  readonly #continues: boolean;
  readonly #requestIds = new Set<string>();
  readonly #handoffIds = new Map<ToolCall, string>();
  readonly #blocking: ApprovalHandler | undefined;
  /** What the gate said about each call that it let through or asked about. */
  readonly #terms = new WeakMap<ToolCall, GateTerms>();

  constructor(setup: HookRunnerSetup) {
    this.#setup = setup;
    this.#hooks = setup.interceptors;
    this.#continues = (setup.interceptors.onFailure ?? SDK_DEFAULTS.run.onFailure) === "continue";
    this.#blocking = blockingHandlerOf(setup.interceptors);
  }

  /**
   * Marks request ids that already wait in the context a `continueRun()` started from, so a request this run signs
   * never takes one of them.
   */
  reserveRequestIds(ids: Iterable<string>): void {
    for (const id of ids) this.#requestIds.add(id);
  }

  /**
   * The id of the handoff that `call` returns, made when it is first asked for. The tool can read it before a request
   * exists, so no other request of the run may take it.
   */
  handoffId(call: ToolCall): string {
    const known = this.#handoffIds.get(call);
    if (known !== undefined) return known;
    const id = this.#requestId();
    this.#requestIds.add(id);
    this.#handoffIds.set(call, id);
    return id;
  }

  /**
   * The id under which the app hears of a handoff that nobody is asked about. The app must hear of it in any case, so a
   * random id stands in when the app's `idGenerator` throws. The tool then has no id either.
   */
  unaskedHandoffId(call: ToolCall): string {
    try {
      return this.handoffId(call);
    } catch {
      return globalThis.crypto.randomUUID();
    }
  }

  /**
   * The gate `continueRun()` puts in front of a call whose stored request failed its check: the run's own gate is
   * asked as for a new call, but the call never runs. A deny still blocks it and an `ask` pauses it as usual, and an
   * `allow`, or no gate at all, pauses it too, with a new request over the input the gate allowed.
   */
  reissueGate(): NonNullable<PipelineContext["gate"]> {
    return async (e) => {
      // A call asked again never blocks on a handler: its new request is returned with the context.
      const outcome = await this.#gate(e, { block: false });
      if (outcome !== undefined && ("blocked" in outcome || "paused" in outcome)) return outcome;
      const input = outcome !== undefined && "input" in outcome ? outcome.input : e.input;
      return this.#sign(
        e.tool.name,
        { kind: "approval", callId: e.call.callId, tool: e.tool.name, input, reason: APPROVALS.reissuedReason },
        input,
      );
    };
  }

  /**
   * The gate `continueRun()` puts in front of a call that a yes to another call covers. The run's own gate decides as for
   * a new call, because no person has seen this one. An input other than the one that `requestOf` holds for the call
   * leaves the call waiting on that same request.
   */
  coveredGate(requestOf: (call: ToolCall) => PausedGate): NonNullable<PipelineContext["gate"]> {
    return (e) => this.#gate(e, { block: true, coveredRequest: requestOf(e.call) });
  }

  /**
   * Signs the clarification request of a call whose tool asked the user `question`, over the input the tool ran
   * with. A question that can't be signed blocks the call, as an approval does.
   */
  clarify(call: ToolCall, input: unknown, question: string): Promise<GateOutcome> {
    return this.#sign(
      call.name,
      { kind: "clarification", callId: call.callId, tool: call.name, input, question },
      input,
    );
  }

  /**
   * Signs the handoff request of a call whose tool asked a person to take over, over the input the tool ran with. A
   * handoff that can't be signed, such as one for an `http` site, gives the call an error result instead. `outcome` is
   * the kind of outcome that the tool reported, if any.
   */
  handOff(
    call: ToolCall,
    input: unknown,
    handoff: HandoffDetails,
    outcome: OutcomeKind | undefined,
  ): Promise<GateOutcome> {
    const fields = { kind: "handoff", callId: call.callId, tool: call.name, input, handoff } as const;
    const signed = outcome === undefined ? fields : { ...fields, outcome };
    return this.#sign(call.name, signed, input, () => this.handoffId(call));
  }

  /** The gate, the after-hook and the check for repeated writes, for the tool pipeline. */
  pipelineHooks(): PipelineHooks {
    const { repeats } = this.#setup;
    return {
      ...(this.#hooks.beforeToolCall === undefined && repeats === undefined ? {} : { gate: (e) => this.#gate(e) }),
      ...(this.#hooks.afterToolCall === undefined && repeats === undefined ? {} : { after: (e) => this.#afterTool(e) }),
      ...(repeats === undefined
        ? {}
        : { checkRepeat: (e, signal) => this.checkRepeat(e, { canAsk: this.#canAsk(), signal }) }),
    };
  }

  /** The messages `transformContext` chose for this call, or undefined to send the transcript as it is. */
  async transformContext(input: {
    system: string;
    messages: readonly Message[];
    model: ModelRef;
    lastUsage: Usage | undefined;
  }): Promise<Message[] | undefined> {
    const hook = this.#hooks.transformContext;
    if (hook === undefined) return undefined;
    const { lastUsage, ...rest } = input;
    const event = this.#event({ ...rest, ...(lastUsage === undefined ? {} : { lastUsage }) });
    const guarded = await this.#guard("transformContext", () => hook(event));
    if (guarded.status !== "ok") return undefined;
    const messages = checkMessages("transformContext", guarded.value);
    this.#setup.send({ type: "context_transformed", before: input.messages.length, after: messages.length });
    return messages;
  }

  /** What `beforeModelCall` changed, if anything. */
  async beforeModelCall(input: {
    context: ModelContext;
    options: CallOptions;
  }): Promise<ModelCallPatch | ModelCallStop | undefined> {
    const hook = this.#hooks.beforeModelCall;
    if (hook === undefined) return undefined;
    const event = this.#event(input);
    const guarded = await this.#guard("beforeModelCall", () => hook(event));
    return guarded.status === "ok" ? checkModelPatch(guarded.value) : undefined;
  }

  /** The response the run goes on with: `afterModelCall`'s replacement, or `message` itself. */
  async afterModelCall(message: AssistantMessage): Promise<AssistantMessage> {
    const hook = this.#hooks.afterModelCall;
    if (hook === undefined) return message;
    const event = this.#event({ message });
    const guarded = await this.#guard("afterModelCall", () => hook(event));
    return (guarded.status === "ok" ? checkReplacement(guarded.value) : undefined) ?? message;
  }

  /** What `shouldStop` decided. */
  async shouldStop(input: { messages: readonly Message[]; lastMessage: AssistantMessage }): Promise<StopVerdict> {
    const hook = this.#hooks.shouldStop;
    if (hook === undefined) return { kind: "none" };
    const event = this.#event(input);
    const guarded = await this.#guard("shouldStop", () => hook(event));
    return guarded.status === "ok" ? checkStopDecision(guarded.value) : { kind: "none" };
  }

  /**
   * Asks the gate about a call, and then holds it when it may repeat a write. A deny of the gate stands before anything
   * is looked up.
   */
  async #gate(input: GuardedCall, options: GateOptions = { block: true }): Promise<GateOutcome | undefined> {
    const { call, tool } = input;
    const { block, coveredRequest } = options;
    const decision = await this.#askGate(input);
    if (decision !== undefined && "blocked" in decision) return decision;
    // For `checkRepeat()`, which may ask a person right before the call runs.
    if (decision !== undefined && decision.decision !== "deny") this.#terms.set(call, termsOf(decision));
    const held = await this.#holdRepeat(input, decision, options);
    if (held !== undefined) return held;
    if (coveredRequest !== undefined && (await this.#hasOtherInput(input, decision, coveredRequest)))
      return coveredRequest;
    if (decision === undefined) return undefined;
    if (decision.decision === "ask") return this.#pause(call, tool, input.input, decision, { block });
    // A gate that doesn't block is asked about a call that a person is asked about again, even when it allows the call.
    if (!block) await tellPersonAsked([decision]);
    const outcome = gateOutcome(tool.name, decision);
    if (decision.decision !== "allow" || decision.confirm === undefined) return outcome;
    const { confirm } = decision;
    return { ...outcome, beforeRun: () => this.#confirm(confirm, { call, tool, seen: input.input, allow: decision }) };
  }

  /** Whether a covered call that may run would run with another input than the one that its request signs. */
  async #hasOtherInput(
    { tool, input: seen }: GuardedCall,
    decision: GateDecision | undefined,
    coveredRequest: PausedGate,
  ): Promise<boolean> {
    if (decision !== undefined && decision.decision !== "allow") return false;
    const input = await acceptedInput(tool, decision?.input, seen);
    // The gate's replacement doesn't fit the tool, which is reported where the call takes it.
    if (input === undefined || isSameInput(input.value, coveredRequest.input)) return false;
    if (decision !== undefined) await tellPersonAsked([decision]);
    return true;
  }

  /** What the gate decides about a call: `undefined` without a gate, or when one that failed is skipped. */
  async #askGate({
    call,
    tool,
    input,
  }: GuardedCall): Promise<GateDecision | { readonly blocked: ToolResult } | undefined> {
    const hook = this.#hooks.beforeToolCall;
    if (hook === undefined) return undefined;
    const event = this.#event({ callId: call.callId, tool: tool.name, input }, call.callId);
    const failed = (error: unknown) => gateFailed(tool.name, error);
    const guarded = await this.#guard("beforeToolCall", () => hook(event), failed);
    if (guarded.status === "skipped") return undefined;
    if (guarded.status === "closed") return guarded.value;
    return checkDecision(guarded.value);
  }

  /**
   * Holds a call that may repeat an open write, once the gate has decided: `undefined` when it may go on as the gate
   * said. When the gate asks about the call too, one question covers both.
   *
   * It sees the writes that are open before any call of the step runs. `checkRepeat()` sees those that a call of the same
   * step leaves, and is the only check of a call that a person approved before the run went on.
   */
  async #holdRepeat(
    guardedCall: GuardedCall,
    decision: GateDecision | undefined,
    { block, coveredRequest }: GateOptions,
  ): Promise<GateOutcome | undefined> {
    const { repeats } = this.#setup;
    if (repeats === undefined || decision?.decision === "deny") return undefined;
    const { call, tool, input: seen } = guardedCall;
    if (!repeats.holdsAny()) return undefined;
    const input = await acceptedInput(tool, decision?.input, seen);
    // The gate's replacement doesn't fit the tool, which is reported where the call takes it.
    if (input === undefined) return undefined;
    const verdict = await this.#judgeRepeat(repeats, { call, tool, input: input.value }, this.#setup.signal);
    if (verdict.kind === "blocked") return verdict;
    if (verdict.kind !== "unresolved") return undefined;
    const { writes } = verdict;
    // Somebody has just answered for the app about a covered call's message, so a person can be asked again.
    const canAsk = decision?.decision === "ask" || !block || coveredRequest !== undefined || this.#canAsk();
    if (!canAsk || !this.#canShow(input.value)) return this.#refuseRepeat(repeats, call, writes);
    if (decision?.decision === "allow") await tellPersonAsked([decision]);
    const { input: replacement } = decision ?? {};
    const ask = {
      ...repeatAsk(this.#terms.get(call) ?? {}, writes),
      ...(replacement === undefined ? {} : { input: replacement }),
    };
    return this.#pause(call, tool, seen, ask, { block, writes });
  }

  /**
   * Looks once more, right before a call runs, for writes that it may repeat, because an earlier call may have ended
   * meanwhile. Returns when no such write is left, or when the call is stopped.
   */
  async checkRepeat(guardedCall: GuardedCall, asking: RepeatAsking): Promise<RepeatCheck> {
    const { call } = guardedCall;
    const { repeats } = this.#setup;
    let beforeRun: BeforeRun | undefined;
    while (repeats?.holdsAny()) {
      const verdict = await this.#judgeRepeat(repeats, guardedCall, asking.signal);
      if (verdict.kind === "blocked") return { stopped: verdict };
      if (verdict.kind === "same_key") return { keyCallId: verdict.write.callId, beforeRun };
      if (verdict.kind === "run") break;
      // The look-up took a while, so another call may have left an open write meanwhile.
      if (verdict.kind === "not_in_effect") continue;
      const outcome = await this.#askOrRefuse(repeats, guardedCall, verdict.writes, asking);
      if ("blocked" in outcome || "paused" in outcome) return { stopped: outcome };
      // The person took a while to answer, so look again.
      beforeRun = outcome.beforeRun;
    }
    return { keyCallId: call.callId, beforeRun };
  }

  /** Asks about a call that is about to run, on the terms of its gate, or refuses it when nobody can be asked. */
  async #askOrRefuse(
    repeats: RepeatGuard,
    { call, tool, input }: GuardedCall,
    writes: readonly OpenWrite[],
    { canAsk, terms = this.#terms.get(call) ?? {}, signal }: RepeatAsking,
  ): Promise<GateOutcome> {
    if (!canAsk || !this.#canShow(input)) return this.#refuseRepeat(repeats, call, writes);
    return (await this.#pause(call, tool, input, repeatAsk(terms, writes), { block: true, writes, signal })) ?? {};
  }

  /** The guard's decision about a call, with the result of a call that it stops. */
  async #judgeRepeat(repeats: RepeatGuard, guardedCall: GuardedCall, signal: AbortSignal): Promise<RepeatVerdict> {
    const { call, tool } = guardedCall;
    const decision = await repeats.decide(guardedCall, signal);
    if (decision.kind === "found") return { kind: "blocked", blocked: foundResult(tool.name, decision) };
    if (decision.kind === "aborted") return { kind: "blocked", blocked: this.#cancelled(call, tool) };
    return decision;
  }

  /** The result of a call whose signal fired before it ran: with the run's own, or because another call failed the step. */
  #cancelled(call: ToolCall, tool: AnyTool): ToolResult {
    return notRun(call, tool, this.#setup.signal.aborted ? "run_aborted" : "sibling_failed");
  }

  /** The result of a call whose signal fired while a person was asked about it. */
  #unanswered(call: ToolCall, tool: AnyTool, requestId: string): ToolResult {
    if (!this.#setup.signal.aborted) return this.#cancelled(call, tool);
    const text = fillTemplate(APPROVALS.abortedWhileWaiting, { tool: tool.name });
    return blocked(text, { decision: "ask", requestId });
  }

  /** Whether a person can be asked about a call that the app's own rules don't ask about. */
  #canAsk(): boolean {
    return this.#setup.interactive || this.#blocking !== undefined;
  }

  /** Whether a request can sign the input of a call that may repeat a write. The app hears of one that it can't. */
  #canShow(input: unknown): boolean {
    if (hasJsonForm(input)) return true;
    this.#reportUnsigned("approval", "invalid_input");
    return false;
  }

  #refuseRepeat(repeats: RepeatGuard, call: ToolCall, writes: readonly OpenWrite[]): { readonly blocked: ToolResult } {
    repeats.report(call, writes, "refused");
    return { blocked: refusedResult(call.name) };
  }

  /**
   * Asks an allow's `confirm` whether the call may still run, right before it does. An ask pauses the call over the input
   * it was about to run with: the allow's own, or `seen`, the input the gate saw, when the gate replaced none. A deny
   * blocks it as a gate's does. A `confirm` that throws denies the call even under `onFailure: "continue"`, because the
   * allow it belongs to rests on it.
   */
  async #confirm(
    confirm: () => unknown,
    { call, tool, seen, allow }: { call: ToolCall; tool: AnyTool; seen: unknown; allow: AllowDecision },
  ): ReturnType<BeforeRun> {
    let stop: ConfirmDecision | undefined;
    try {
      stop = checkConfirmDecision(await confirm());
    } catch (error) {
      if (isSdkError(error) && error.code === "invalid_hook_result") throw error;
      this.#setup.send({ type: "hook_error", hook: "beforeToolCall", error: messageOf(error) });
      return gateFailed(tool.name, error);
    }
    if (stop === undefined) return undefined;
    if (stop.decision === "deny") return refusedByGate(tool.name, stop.reason);
    const recheck = stop.recheck ?? allow.recheck;
    const decision = {
      ...stop,
      ...(allow.input === undefined ? {} : { input: allow.input }),
      ...(recheck === undefined ? {} : { recheck }),
    };
    const outcome = await this.#pause(call, tool, seen, decision, { block: true });
    if (outcome === undefined || "blocked" in outcome || "paused" in outcome) return outcome;
    // The handler of `blockingApprovals()` allowed the call, and things may have changed while it decided.
    return outcome.beforeRun?.();
  }

  /**
   * Signs the pending request for a call a gate asked about and returns it with the input it signs. That input is the
   * one the call would run with: the checked input the gate saw, or the `ask`'s own replacement, which must pass the
   * tool's schema like an `allow`'s. If signing fails, the call is blocked: a pause that no signature covers is never
   * written. Under `blockingApprovals()`, the request is emitted and answered here instead.
   */
  async #pause(
    call: ToolCall,
    tool: AnyTool,
    seen: unknown,
    decision: AskDecision,
    { block, writes = [], signal = this.#setup.signal }: PauseOptions,
  ): Promise<GateOutcome | undefined> {
    const { reason, policyVersion } = decision;
    const input = thawedCopy(decision.input === undefined ? seen : await this.#replacement(tool, decision.input));
    const repeatOf = writes.length === 0 ? undefined : this.#setup.repeats?.repeatOf(writes);
    const fields: PendingFields = {
      kind: "approval",
      callId: call.callId,
      tool: tool.name,
      input,
      ...(policyVersion === undefined ? {} : { policyVersion }),
      // Display text only, so a blank reason is left out rather than failing the signature.
      ...(reason === undefined || reason === "" ? {} : { reason }),
      ...(repeatOf === undefined ? {} : { repeatOf }),
    };
    const outcome = await this.#sign(tool.name, fields, input);
    if (writes.length > 0) this.#setup.repeats?.report(call, writes, "paused" in outcome ? "asked" : "refused");
    if (!block || this.#blocking === undefined || !("paused" in outcome)) return outcome;
    const waiting = { ...outcome, recheck: decision.recheck, unchanged: decision.input === undefined };
    return this.#waitFor(this.#blocking, call, tool, waiting, signal);
  }

  /**
   * Signs one pending request through the one signing path, or blocks the call when it can't be signed. For a
   * handoff, `reservedId` returns the id that its tool may have read.
   */
  async #sign(tool: string, fields: PendingFields, input: unknown, reservedId?: () => string): Promise<GateOutcome> {
    const { signer, clock } = this.#setup;
    let request: SignedPendingRequest;
    const { app } = this.#setup;
    // An app with no canonical JSON form can't be bound. The error is not passed on, because it can quote the app.
    if (app !== undefined && !isHashable(app)) return this.#unsigned(fields, "app_unhashable");
    let card: CanonicalApprovalCard | undefined;
    try {
      card = await this.#cardOf(fields);
    } catch (error) {
      return this.#cardFailed(tool, error);
    }
    const bound = { ...fields, ...(app === undefined ? {} : { app }), ...(card === undefined ? {} : { card }) };
    try {
      request = await signPause(bound, signer, {
        generateId: reservedId ?? (() => this.#requestId()),
        now: () => new Date(clock.now()),
      });
    } catch (error) {
      return this.#unsigned(fields, reportedCause(error, "signer_failed"));
    }
    // A resolution names its request by id, so two pending requests of one run must never share one.
    if (reservedId === undefined && this.#requestIds.has(request.id))
      return this.#unsigned(fields, "duplicate_request_id");
    this.#requestIds.add(request.id);
    return { paused: request, input, ...(card === undefined ? {} : { card }) };
  }

  /** The card of an approval request, or `undefined` for a question or a handoff, and for a call or a run without cards. */
  async #cardOf({ kind, callId, tool, input }: PendingFields): Promise<CanonicalApprovalCard | undefined> {
    const { approvalCard, app } = this.#setup;
    if (approvalCard === undefined || kind !== "approval") return undefined;
    return cardFor(approvalCard, { callId, tool, input, app });
  }

  /**
   * The blocking form of a pause: emit the signed request, wait for the handler, and check its answer against the
   * request before the call may run. Every failure denies the call; nothing here lets it run unanswered.
   */
  async #waitFor(
    handler: ApprovalHandler,
    call: ToolCall,
    definition: AnyTool,
    { paused: request, input, card, recheck, unchanged }: WaitingCall,
    signal: AbortSignal,
  ): Promise<GateOutcome | undefined> {
    const { signer } = this.#setup;
    const tool = definition.name;
    const shown = { input, ...(card === undefined ? {} : { card }) };
    this.#setup.send({ type: "approval_request", request, ...shown });
    const refuseWith = (text: string, error: string): { readonly blocked: ToolResult } => {
      this.#setup.send({ type: "hook_error", hook: "blockingApprovals", error });
      return { blocked: blocked(text, { decision: "ask", requestId: request.id }) };
    };
    const refuse = (why: string, error: string) => refuseWith(fillTemplate(APPROVALS.refused, { tool, why }), error);
    let answer: unknown;
    try {
      answer = await unlessAborted(Promise.resolve(handler(request, Object.freeze({ ...shown, signal }))), signal);
    } catch (error) {
      return refuse(APPROVALS.handlerFailed, messageOf(error));
    }
    if (answer === ABORTED) return { blocked: this.#unanswered(call, definition, request.id) };
    const pendingCall = { callId: call.callId, tool, input };
    let check: Awaited<ReturnType<typeof verifyResolution>>;
    try {
      const { app } = this.#setup;
      check = await verifyResolution(request, answer as Resolution, {
        signer,
        call: pendingCall,
        ...(app === undefined ? {} : { app }),
        ...(card === undefined ? {} : { card }),
      });
    } catch {
      // A custom signer whose verify() throws fails the check; its message may hold anything, so it isn't passed on.
      return refuse(APPROVALS.unverified, "the approval was refused (error)");
    }
    if (!check.ok) return refuse(APPROVALS.unverified, `the approval was refused (${check.cause})`);
    // The check refused every resolution of an approval that isn't a decision.
    const resolution = check.resolution as ApprovalAnswer;
    const by = textOf(resolution.by);
    const reason = textOf(resolution.reason);
    try {
      await tellAnswer(this.#hooks, answerFor(request, resolution.decision, reason, by));
    } catch (error) {
      return refuse(APPROVALS.handlerFailed, messageOf(error));
    }
    // An unchanged input is the checked one the gate saw, which the pipeline runs as it is. A replacement is passed on,
    // as `#replacement()` checked it, because the person approved that value.
    if (resolution.decision === "allow") {
      this.#setup.repeats?.allowed(request);
      const allowed = unchanged ? {} : { input, isValidated: true };
      const mustCheckCard = needsCardCheck(request, this.#setup);
      if (recheck === undefined && !mustCheckCard) return allowed;
      // Every call of the step is answered before any runs, so policy and the card are checked when this call's turn comes.
      const approved = { call: { ...call, input }, request, by };
      const beforeRun = async () => {
        const refused = recheck === undefined ? undefined : await this.recheck(recheck, approved, definition);
        if (refused !== undefined) return refused;
        if (!mustCheckCard) return undefined;
        const rejection = await rebuiltCardRejection(request, resolution, pendingCall, this.#setup);
        if (rejection === undefined) return undefined;
        this.#setup.repeats?.refusedYes(request);
        const error = `the approval was refused (${rejection.cause})`;
        return rejection.cardChanged
          ? refuseWith(fillTemplate(APPROVALS.cardChanged, { tool }), error)
          : refuse(APPROVALS.unverified, error);
      };
      return { ...allowed, beforeRun };
    }
    return { blocked: denied(tool, reason, request, by) };
  }

  /**
   * Asks `recheck` about a call that a person allowed, and returns the result of a call it blocks. An abort ends the
   * wait for it, so that one that never answers can't hold the run. A joined gate's wrong return shape is a programmer
   * error here as anywhere.
   */
  async recheck(
    recheck: Recheck,
    approved: ApprovedCall,
    tool: AnyTool,
  ): Promise<{ readonly blocked: ToolResult } | undefined> {
    const { signal } = this.#setup;
    const { call, request } = approved;
    const onError = (error: unknown) => {
      if (isSdkError(error) && error.code === "invalid_hook_result") throw error;
      // After an abort the run may have ended, and nobody waits for this answer.
      if (!signal.aborted) this.#setup.send({ type: "hook_error", hook: "recheck", error: messageOf(error) });
    };
    const reason = await unlessAborted(policyBlock(recheck, approved, onError), signal);
    if (reason === undefined) return undefined;
    if (reason === ABORTED) return { blocked: notRun(call, tool, "run_aborted") };
    return { blocked: deniedByPolicy(call.name, reason, request.id) };
  }

  /**
   * The next request id from the run's `idGenerator`. A generator that repeats an id, such as one that always returns
   * a session id, was enough for a run id alone, so a repeat of the run id or of an earlier request's id falls back to
   * a random UUID instead of blocking the call.
   */
  #requestId(): string {
    const id = this.#setup.nextId();
    return id === this.#setup.runId || this.#requestIds.has(id) ? globalThis.crypto.randomUUID() : id;
  }

  /**
   * An `ask`'s replacement input, checked against the tool's schema, because a call must never run with input its own
   * tool would reject.
   */
  async #replacement(tool: AnyTool, input: unknown): Promise<unknown> {
    const checked = await preparedSchemaOf(tool).validate(input);
    if (checked.ok) return checked.value;
    const issues = checked.issues.map((issue) => `${issue.path} ${issue.message}`.trim()).join("; ");
    throw new SdkError(
      "invalid_hook_result",
      `beforeToolCall asked about tool "${tool.name}" with an input its schema rejects: ${issues}`,
    );
  }

  /**
   * Denies a call whose card could not be built, without asking anyone. The function's own error goes to observers
   * only: it is the caller's text, and the model must not read it.
   */
  #cardFailed(tool: string, error: unknown): GateOutcome {
    this.#setup.send({ type: "hook_error", hook: "approvalCard", error: messageOf(error) });
    const text = fillTemplate(APPROVALS.cardFailed, { tool });
    return { blocked: blocked(text, { decision: "deny", error: reportedCause(error, "card_failed") }) };
  }

  /** Blocks a call whose pause could not be signed, and reports why without the signer's own message. */
  #unsigned({ kind, tool }: PendingFields, cause: string): GateOutcome {
    const texts = {
      approval: APPROVALS.unsigned,
      clarification: APPROVALS.unsignedQuestion,
      handoff: SDK_DEFAULTS.handoffs.unsigned,
    };
    this.#reportUnsigned(kind, cause);
    return { blocked: blocked(fillTemplate(texts[kind], { tool }), { decision: "ask", error: cause }) };
  }

  #reportUnsigned(kind: PendingFields["kind"], cause: string): void {
    this.#setup.send({
      type: "hook_error",
      hook: "signer",
      error: `the ${kind === "handoff" ? "handoff" : "approval"} request could not be signed (${cause})`,
    });
  }

  async #afterTool(input: { call: ToolCall; tool: AnyTool; input: unknown; result: ToolResult }): Promise<ToolResult> {
    const hook = this.#hooks.afterToolCall;
    const { call, tool } = input;
    const result = this.#setup.repeats?.withLookUpNews(call, input.result) ?? input.result;
    if (hook === undefined) return result;
    const event = this.#event({ callId: call.callId, tool: tool.name, input: input.input, result }, call.callId);
    // The tool already ran, so the stand-in says so and keeps the write outcome: a model told only "withheld" would
    // retry a write that was applied. A handoff still reaches the person, who sees only its signed details.
    const withheld = (error: unknown): ToolResult => ({
      ...blocked(fillTemplate(APPROVALS.resultWithheld, { tool: tool.name }), {
        hook: "afterToolCall",
        error: messageOf(error),
      }),
      ...(result.outcome === undefined ? {} : { outcome: result.outcome }),
      ...(result.pause?.kind === "handoff" ? { pause: result.pause } : {}),
    });
    const guarded = await this.#guard("afterToolCall", () => hook(event), withheld);
    if (guarded.status === "skipped") return result;
    return guarded.status === "closed"
      ? guarded.value
      : mergeResult(tool.name, result, checkResultPatch(guarded.value));
  }

  #event<P extends object>(payload: P, callId?: string): Readonly<HookEventBase & P> {
    const { runId, signal, clock } = this.#setup;
    return Object.freeze({
      runId,
      stepIndex: this.#setup.stepIndex(),
      ...(callId === undefined ? {} : { callId }),
      signal,
      timestamp: clock.now(),
      ...frozenCopy(payload),
    }) as Readonly<HookEventBase & P>;
  }

  /** Calls a hook under the failure policy. Without `closed`, a failure under `fail_closed` throws a `HookFailure`. */
  async #guard<T, R = never>(
    hook: string,
    call: () => T | Promise<T>,
    closed?: (error: unknown) => R,
  ): Promise<Guarded<Awaited<T>, R>> {
    try {
      return { status: "ok", value: await call() };
    } catch (error) {
      // A wrong return shape is a programmer error whatever the policy, even when a joined hook found it inside
      // `composeInterceptors()`: skipping or closing on it would let a typo in a gate pass silently.
      if (isSdkError(error) && error.code === "invalid_hook_result") throw error;
      this.#setup.send({ type: "hook_error", hook, error: messageOf(error) });
      if (this.#continues) return { status: "skipped" };
      if (closed === undefined) throw new HookFailure(hook, error);
      return { status: "closed", value: closed(error) };
    }
  }
}
