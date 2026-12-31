/**
 * Resuming a paused context (D5; SDK plan §3.3). `continueRun()` first checks the context's shape and refuses one it
 * can't resume safely, then, inside the run, checks every waiting call's stored request and its resolution before
 * anything runs. The checks fail closed: a request or resolution that doesn't verify never runs its call. The call then
 * asks again with a new request, unless it is a handoff, whose call must never run again.
 */
import type { AssistantMessage, Message } from "@buildanagent/gateway";
import { isHashable } from "./app-data.js";
import { type ApprovalCheck, needsCardCheck, rebuiltCardRejection, rejectionCause } from "./approval-cards.js";
import { SdkError } from "./errors.js";
import type { ResolutionRejectionCause } from "./events.js";
import { type HandoffContext, handoffResult, isOrWasHandoff } from "./handoffs.js";
import { denied, textOf } from "./hook-runner.js";
import { hasJsonForm, type OpenWrite } from "./open-writes.js";
import type { Context, RunError } from "./result.js";
import type { ToolCall, ToolResult } from "./tools/types.js";
import type { CanonicalApprovalCard } from "./vendor/agent-safety/card-hygiene.js";
import { ALLOWED_RETRIES } from "./vendor/agent-safety/outcome.js";
import type { PendingCall, Recheck, Resolution, SignedPendingRequest } from "./vendor/agent-safety/pending.js";

/** A call of the context's last assistant message that has no result, and the stored request it waits on. */
export interface OpenCall {
  readonly call: ToolCall;
  /** The stored request, untrusted until its signature verifies. Only `id` and `callId` are known to be strings. */
  readonly request: SignedPendingRequest;
}

/** What a run that resumes a paused context starts with, checked for shape when `continueRun()` is called. */
export interface ResumeSetup {
  /** The assistant message whose calls wait, absent when none does. */
  readonly message?: AssistantMessage;
  /** The calls that wait, in model order. */
  readonly open: readonly OpenCall[];
  /** Each resolution, by the request id it names. */
  readonly resolutions: ReadonlyMap<string, Resolution>;
  /** The request ids that more than one resolution names. */
  readonly replayed: ReadonlySet<string>;
  /** The request ids that a resolution answers with a person's report, which only a handoff has. */
  readonly reported: ReadonlySet<string>;
  /** The request ids of resolutions that name no request in the context. */
  readonly unmatched: readonly string[];
  /** The input each stored request signs, by request id. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** The card each stored request is bound to, by request id, for the requests that have one. */
  readonly cards: Readonly<Record<string, CanonicalApprovalCard>>;
  /** Asks current policy about each approved call, right before that call runs. */
  readonly recheck?: Recheck;
}

/** What the checks decided for one waiting call. */
export type Verdict =
  /** A verified approval: the call runs with `call.input`, the input its request signs. */
  | {
      readonly kind: "run";
      readonly call: ToolCall;
      readonly request: SignedPendingRequest;
      /** Who allowed the call, or `undefined` when the answer names nobody. */
      readonly by: string | undefined;
      /**
       * Why the card no longer lets the call run, or `undefined` when it does. Ask just before this call runs, because
       * an earlier call can change what the card shows. Left out for a call with no card to check.
       */
      readonly cardCause?: () => Promise<ResolutionRejectionCause | undefined>;
    }
  /** A verified denial, answer or report: the model reads `result`. */
  | { readonly kind: "result"; readonly call: ToolCall; readonly result: ToolResult }
  /** The request verified, and no resolution names it or it is a handoff whose answer doesn't fit: it still waits. */
  | {
      readonly kind: "wait";
      readonly call: ToolCall;
      readonly request: SignedPendingRequest;
      readonly input: unknown;
      readonly card?: CanonicalApprovalCard;
    }
  /** The request or its resolution failed a check, and the request is no handoff: the call asks again. */
  | { readonly kind: "reissue"; readonly call: ToolCall };

function invalid(message: string): never {
  throw new SdkError("invalid_run_options", `continueRun() ${message}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFailedTurn(message: Message): boolean {
  return message.role === "assistant" && (message.stopReason === "error" || message.stopReason === "aborted");
}

/**
 * The calls of the last assistant message that no later tool message answers. A message that ended in an error or
 * an abort has none: the gateway's replay pass drops it, and the run asks the model again.
 */
function openCallsOf(messages: readonly Message[]): { message: AssistantMessage; calls: ToolCall[] } | undefined {
  const index = messages.findLastIndex((message) => message.role === "assistant");
  const message = messages[index];
  if (message?.role !== "assistant" || isFailedTurn(message)) return undefined;
  const answered = new Set<string>();
  for (const later of messages.slice(index + 1)) if (later.role === "tool") answered.add(later.callId);
  const calls = message.content.filter(
    (block): block is ToolCall => block.type === "tool_call" && !answered.has(block.callId),
  );
  return { message, calls };
}

/** Checks the context's shape, the minimum `continueRun()` needs to read it. */
function checkContext(context: unknown): asserts context is Context {
  if (!isObject(context)) invalid("needs a context object with system and messages");
  if (typeof context.system !== "string") invalid("needs a context whose system is a string");
  if (!Array.isArray(context.messages) || !context.messages.every((m) => isObject(m) && typeof m.role === "string")) {
    invalid("needs a context whose messages are a list of messages");
  }
  if (context.pending !== undefined && !Array.isArray(context.pending)) invalid("needs pending to be a list");
  if (context.pendingInputs !== undefined && !isObject(context.pendingInputs)) {
    invalid("needs pendingInputs to be an object of inputs by request id");
  }
  if (context.pendingCards !== undefined && !isObject(context.pendingCards)) {
    invalid("needs pendingCards to be an object of cards by request id");
  }
  checkOpenWrites("continueRun()", context.openWrites);
}

/** Checks the open writes that `run()` or `continueRun()` starts with. */
export function checkOpenWrites(
  starter: "run()" | "continueRun()",
  openWrites: unknown,
): asserts openWrites is readonly OpenWrite[] | undefined {
  if (openWrites === undefined || isOpenWriteList(openWrites)) return;
  throw new SdkError("invalid_run_options", `${starter} needs openWrites to be the list that an earlier run saved`);
}

/** Whether `value` has the shape of `Context.openWrites`, in which no two writes share an id. */
function isOpenWriteList(value: unknown): value is readonly OpenWrite[] {
  if (!Array.isArray(value)) return false;
  // A copy, because `every()` skips the holes of a sparse list.
  const writes: unknown[] = [...value];
  return writes.every(isOpenWrite) && new Set(writes.map(({ callId }) => callId)).size === writes.length;
}

const WAYS_OF_BEING_SETTLED: readonly unknown[] = [
  undefined,
  "found",
  "told",
  "retried",
] satisfies OpenWrite["settled"][];

function isOpenWrite(value: unknown): value is OpenWrite {
  if (!isObject(value)) return false;
  const { callId, tool, input, outcome, retry, at, applied = [], settled } = value;
  if (![callId, tool, at].every((field) => typeof field === "string" && field !== "")) return false;
  if (outcome !== "unknown" && outcome !== "partial") return false;
  const allowedRetries: readonly unknown[] = ALLOWED_RETRIES[outcome];
  if (!allowedRetries.includes(retry) || !WAYS_OF_BEING_SETTLED.includes(settled)) return false;
  // A question about the write couldn't be signed otherwise.
  if (input !== undefined && !hasJsonForm(input)) return false;
  return Array.isArray(applied) && [...applied].every((effect) => typeof effect === "string");
}

/** The stored requests by call id, after checking that each one is an object with a string `id` and `callId`. */
function requestsByCall(pending: readonly unknown[]): Map<string, SignedPendingRequest> {
  const byCall = new Map<string, SignedPendingRequest>();
  const ids = new Set<string>();
  for (const request of pending) {
    if (!isObject(request) || typeof request.id !== "string" || typeof request.callId !== "string") {
      invalid("needs each pending request to be an object with a string id and callId");
    }
    if (ids.has(request.id)) invalid(`got two pending requests with the id ${JSON.stringify(request.id)}`);
    if (byCall.has(request.callId)) invalid(`got two pending requests for the call ${JSON.stringify(request.callId)}`);
    ids.add(request.id);
    byCall.set(request.callId, request as unknown as SignedPendingRequest);
  }
  return byCall;
}

/** The resolutions by request id, with the ids more than one of them names and the ids that a report answers. */
function resolutionsOf(resolutions: unknown): {
  byId: Map<string, Resolution>;
  replayed: Set<string>;
  reported: Set<string>;
} {
  if (resolutions !== undefined && !Array.isArray(resolutions)) invalid("needs resolutions to be a list");
  const byId = new Map<string, Resolution>();
  const replayed = new Set<string>();
  const reported = new Set<string>();
  for (const resolution of (resolutions ?? []) as unknown[]) {
    if (!isObject(resolution) || typeof resolution.requestId !== "string") {
      invalid("needs each resolution to be an object with a string requestId");
    }
    if (byId.has(resolution.requestId)) replayed.add(resolution.requestId);
    if ("report" in resolution) reported.add(resolution.requestId);
    byId.set(resolution.requestId, resolution as unknown as Resolution);
  }
  return { byId, replayed, reported };
}

/**
 * Pairs each waiting call with its stored request, and refuses a call with none, two calls with one id, and a
 * request whose call doesn't wait.
 */
function matchOpenCalls(calls: readonly ToolCall[], byCall: ReadonlyMap<string, SignedPendingRequest>): OpenCall[] {
  const open: OpenCall[] = [];
  for (const call of calls) {
    const request = byCall.get(call.callId);
    // The owner's rule (2026-11-19): a waiting call with no record is a lost pause, so it fails loudly here rather
    // than reaching the model as "No result was recorded".
    if (request === undefined) {
      invalid(
        `can't resume the call ${JSON.stringify(call.callId)} to "${call.name}": it has no result and no pending ` +
          "request, so its pause record was lost. Restore the context's pending and pendingInputs, or add a result",
      );
    }
    if (open.some((entry) => entry.call.callId === call.callId)) {
      invalid(`got two waiting calls with the id ${JSON.stringify(call.callId)}`);
    }
    open.push({ call, request });
  }
  for (const [callId, request] of byCall) {
    if (!calls.some((call) => call.callId === callId)) {
      invalid(
        `got the pending request ${JSON.stringify(request.id)}, whose call doesn't wait in this context. ` +
          "Remove the request from pending and its input from pendingInputs, or restore the call without its result",
      );
    }
  }
  return open;
}

/**
 * Checks a context and its resolutions before a run starts, and returns what the run needs to resume its waiting
 * calls, or `undefined` when no call waits. Throws an `SdkError` with code `invalid_run_options` for a context it
 * can't read, for a call of the last assistant message that has no result and no stored request, for a stored
 * request whose call doesn't wait in the context, and for malformed resolutions or `recheck`.
 */
export function resumeSetupOf(context: unknown, resolutions: unknown, recheck: unknown): ResumeSetup | undefined {
  checkContext(context);
  if (recheck !== undefined && typeof recheck !== "function") invalid("needs recheck to be a function");
  const byCall = requestsByCall(context.pending ?? []);
  const { byId, replayed, reported } = resolutionsOf(resolutions);
  const found = openCallsOf(context.messages);
  const open = matchOpenCalls(found?.calls ?? [], byCall);
  const known = new Set(open.map((entry) => entry.request.id));
  const unmatched = [...byId.keys()].filter((id) => !known.has(id));
  if (found === undefined || open.length === 0) {
    // Resolutions that name no request are still reported, and nothing runs for them.
    if (unmatched.length === 0) return undefined;
    return { open: [], resolutions: byId, replayed, reported, unmatched, inputs: {}, cards: {} };
  }
  return {
    message: found.message,
    open,
    resolutions: byId,
    replayed,
    reported,
    unmatched,
    inputs: (context.pendingInputs ?? {}) as Readonly<Record<string, unknown>>,
    // Untrusted, like the requests: a card counts only once its hash matches the one its request signs.
    cards: (context.pendingCards ?? {}) as Readonly<Record<string, CanonicalApprovalCard>>,
    ...(recheck === undefined ? {} : { recheck: recheck as Recheck }),
  };
}

/** A resolution of the request's own kind, to check a stored request that no resolution names. */
function probeOf(request: SignedPendingRequest): Resolution {
  if (request.kind === "handoff") return { requestId: request.id, report: "cancelled" };
  return request.kind === "clarification"
    ? { requestId: request.id, answer: "" }
    : { requestId: request.id, decision: "deny" };
}

/** The value stored for one request, or `undefined` when there is none. */
export function storedFor<T>(byId: Readonly<Record<string, T>>, id: string): T | undefined {
  return Object.hasOwn(byId, id) ? byId[id] : undefined;
}

/** Why a resume stops before any call runs: a request can't be shown to be the one that was signed for this caller. */
export interface Refusal {
  readonly refused: RunError;
}

/** The causes that, in a run that has app data, mean a stored request can't be trusted to be asked again. */
const UNTRUSTED_REQUEST: readonly ResolutionRejectionCause[] = ["malformed", "signature_invalid", "error"];

/** The error a refused resume ends with. It names no app data. */
function refusalFor(cause: ResolutionRejectionCause, callId: string, hashable: boolean): Refusal {
  if (cause === "app_mismatch") {
    const [kind, why] = hashable
      ? (["app_mismatch", "is bound to other app data than continueRun() received"] as const)
      : ([
          "app_unhashable",
          "is bound to app data, and the app continueRun() received has no canonical JSON form",
        ] as const);
    return { refused: { kind, message: `the pending request for call ${callId} ${why}` } };
  }
  return unverified(
    `the pending request for call ${callId} failed its check (${cause}) in a run that has app data, so it was not asked again for the caller who resumed`,
  );
}

function unverified(message: string): Refusal {
  return { refused: { kind: "request_unverified", message } };
}

/**
 * Checks each waiting call's stored request and resolution, in model order, and decides what happens to the call.
 * Nothing runs here, and no `recheck` is asked: the run acts on the verdicts afterwards.
 *
 * Every call's binding is checked before any verdict, so a refusal comes before the first call runs. A request bound
 * to other app data, or any request that can't be trusted in a run that has app data, ends the resume with a
 * `Refusal`: asking again would sign a new request for whoever resumed, so the run stops instead. A handoff that
 * changed ends it too, in any run, because asking again could repeat what the person did.
 */
export async function judgeOpenCalls(resume: ResumeSetup, ctx: HandoffContext): Promise<Verdict[] | Refusal> {
  const reject = (requestId: string, callId: string | undefined, cause: ResolutionRejectionCause) =>
    ctx.send({ type: "resolution_rejected", requestId, ...(callId === undefined ? {} : { callId }), cause });
  for (const id of resume.unmatched) reject(id, undefined, "unknown_request");
  const checked = await checkAll(resume, ctx, reject);
  if ("refused" in checked) return checked;
  const verdicts: Verdict[] = [];
  for (const [index, { call, request }] of resume.open.entries()) {
    const cause = resume.replayed.has(request.id) ? "replayed" : checked.causes[index];
    const input = storedFor(resume.inputs, request.id);
    const card = storedFor(resume.cards, request.id);
    const resolution = resume.resolutions.get(request.id);
    const wait: Verdict = { kind: "wait", call, request, input, ...(card === undefined ? {} : { card }) };
    if (cause !== undefined) {
      reject(request.id, call.callId, cause);
      // `checkAll()` ended the resume for a handoff that changed, so only the answer can be wrong here.
      verdicts.push(isOrWasHandoff(request) ? wait : { kind: "reissue", call });
    } else if (resolution === undefined) {
      verdicts.push(wait);
    } else {
      verdicts.push(await verdictOf(call, request, resolution, input, ctx));
    }
  }
  return verdicts;
}

/** Why each waiting call's request or resolution failed, or a `Refusal` for the first one that ends the resume. */
async function checkAll(
  resume: ResumeSetup,
  ctx: ApprovalCheck,
  reject: (requestId: string, callId: string | undefined, cause: ResolutionRejectionCause) => void,
): Promise<{ causes: (ResolutionRejectionCause | undefined)[] } | Refusal> {
  const hasApp = ctx.app !== undefined;
  const causes: (ResolutionRejectionCause | undefined)[] = [];
  for (const { call, request } of resume.open) {
    // A call nobody answered yet is checked too, so a stored request that was tampered with never goes on waiting.
    const resolution = resume.resolutions.get(request.id) ?? probeOf(request);
    const signed: PendingCall = { callId: call.callId, tool: call.name, input: storedFor(resume.inputs, request.id) };
    // Two cards are checked: here the stored one, which shows that the record is whole, and right before an approved
    // call runs the one it would have now, which `rebuiltCardRejection()` builds.
    const storedCard = storedFor(resume.cards, request.id);
    const cause = await rejectionCause(request, resolution, signed, storedCard, ctx);
    if (cause === "app_mismatch" || (hasApp && cause !== undefined && UNTRUSTED_REQUEST.includes(cause))) {
      reject(request.id, call.callId, cause);
      return refusalFor(cause, call.callId, !hasApp || isHashable(ctx.app));
    }
    // The answer is checked last, so a `resolution_mismatch` means that the request itself is as it was signed. A
    // report shows that the app knows the request as a handoff, even when the stored one no longer says so.
    const wasHandoff = isOrWasHandoff(request) || resume.reported.has(request.id);
    if (wasHandoff && cause !== undefined && cause !== "resolution_mismatch") {
      reject(request.id, call.callId, cause);
      return unverified(`the handoff request for call ${call.callId} failed its check (${cause}), so nothing ran`);
    }
    causes.push(cause);
  }
  return { causes };
}

/** The verdict for a verified resolution. */
async function verdictOf(
  call: ToolCall,
  request: SignedPendingRequest,
  resolution: Resolution,
  input: unknown,
  ctx: HandoffContext,
): Promise<Verdict> {
  const by = textOf(resolution.by);
  // The verified request's kind decides, never the resolution's fields: a resolution that carries both an `answer`
  // and a `decision` passes the check for either kind, and an approval must never take a host's text as its result.
  if (request.kind === "clarification") {
    const result: ToolResult = {
      content: [{ type: "text", text: (resolution as { answer: string }).answer }],
      details: { requestId: request.id, ...(by === undefined ? {} : { by }) },
    };
    return { kind: "result", call, result };
  }
  if (request.kind === "handoff") {
    const reported = resolution as Extract<Resolution, { report: unknown }>;
    return { kind: "result", call, result: await handoffResult(request, reported, input, ctx) };
  }
  const decision = resolution as Extract<Resolution, { decision: unknown }>;
  if (decision.decision === "deny") {
    return { kind: "result", call, result: denied(call.name, textOf(decision.reason), request, by) };
  }
  // The approved call runs with the input its request signs, never the transcript's arguments.
  const approved = { kind: "run", call: { ...call, input }, request, by } as const;
  if (!needsCardCheck(request, ctx)) return approved;
  const pendingCall: PendingCall = { callId: call.callId, tool: call.name, input };
  const cardCause = async () => (await rebuiltCardRejection(request, resolution, pendingCall, ctx))?.cause;
  return { ...approved, cardCause };
}
