/**
 * Code-initiated tool calls: a side effect the host's own code chose, run through the same permission pipeline, signed
 * pause and log as a call the model makes, with no model step. The `code_call` entry is written before anything else
 * of the call, and its id is the call id, so the effect key is fixed before the tool can run and a resume finds it.
 * A call starts once its log holds the entry that clears it to run; one that started with no result is never rerun.
 */
import { effectKey, renderOutcome, writeOutcome } from "@buildanagent/agent-safety";
import type { ContentBlock } from "@buildanagent/gateway";
import type { CodeCallEntry, Origin, SessionEntry } from "@buildanagent/protocol";
import {
  type CanonicalApprovalCard,
  canonicalInputHash,
  createPendingRequest,
  type RejectionCause,
  type Resolution,
  type ToolContext,
  type ToolResult,
  verifyResolution,
} from "@buildanagent/sdk";
import type { Clock } from "@buildanagent/sdk/testing";
import { refuseEd25519Signer } from "../approval-signer.js";
import { HarnessError } from "../errors.js";
import type { CodeCall, CodeCallResult, Harness } from "../harness.js";
import { markNeedsPersonsYes } from "../permissions/needs-persons-yes.js";
import type { Decision, PolicyInput } from "../permissions/types.js";
import type { RegisteredTool } from "../tools/types.js";
import { buildCard, currentCardHash } from "./approval-cards.js";
import { type CodeCallRecord, codeCallsOf, type WaitingCodeCall } from "./code-call-log.js";
import { type ToolRun, writeCodeCallResult } from "./code-call-result.js";
import { effectScope, sessionScope } from "./effect-scope.js";
import { type EndSettings, tellAppOfEnd } from "./handoff-ends.js";
import { hasPersonsYes } from "./persons-yes.js";
import { policySessionFor } from "./receipt-memory.js";
import { type ReceiptSaver, receiptSaverFor, savingInputs, type WriteInOneGo } from "./receipt-saving.js";
import { recordingReceipts } from "./receipt-writer.js";
import { interruptedResult, mayHaveWritten } from "./resume.js";
import { type ResolutionRecord, recordSessionStart } from "./runner.js";
import type { Session } from "./session.js";
import { findSticky, stickyDecision } from "./sticky.js";
import type { EntryInput } from "./store.js";
import { ToolStarts } from "./tool-starts.js";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An entry to write, without the fields the writer fills in. */
export type Body = DistributiveOmit<EntryInput, "id" | "parentId" | "timestamp" | "origin">;

/** How a code call, or a sandbox escalation, writes: one entry at a time after the one before, with its ids and clock. */
export interface Io {
  readonly session: Session;
  write(origin: Origin, body: Body, id?: string): Promise<SessionEntry>;
  readonly newId: () => string;
  readonly clock: Clock;
}

/** The settings both a call and its resolution take: where its ids and time come from. */
export interface IoOptions {
  readonly clock?: Clock;
  readonly newId?: () => string;
}

/** What running a code call needs besides the tool: its host context and its signal. */
interface RunOptions<H> extends IoOptions {
  readonly hostContext?: H;
  readonly signal?: AbortSignal;
}

// The SDK's default nesting cap, so a tool that starts an agent from a code call nests as it would in a run.
const MAX_DEPTH = 2;

/** A writer for `session` with the given ids and clock, defaulting to random ids and the system clock. */
export function ioOf(session: Session, options: IoOptions): Io {
  const newId = options.newId ?? (() => globalThis.crypto.randomUUID());
  const clock = options.clock ?? { now: () => new Date().toISOString() };
  return {
    session,
    newId,
    clock,
    async write(origin, body, id = newId()) {
      const entry = { ...body, id, parentId: session.head(), timestamp: clock.now(), origin } as EntryInput;
      const [stored] = await session.append([entry]);
      return stored as SessionEntry;
    },
  };
}

const invalid = (message: string, cause?: unknown) =>
  new HarnessError("invalid_code_call", message, cause === undefined ? {} : { cause });

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// One code call of a session runs at a time in a process: a second one would read the first one's open call as a crash.
// Another process is kept out by the session's lock.
const queues = new WeakMap<Session, Promise<unknown>>();

/** Runs `task` after every code call of `session` that this process started before it. */
export function inCodeCallQueue<T>(session: Session, task: () => Promise<T>): Promise<T> {
  const next = (queues.get(session) ?? Promise.resolve()).then(task, task);
  queues.set(
    session,
    next.catch(() => undefined),
  );
  return next;
}

/** The registered tool a code call names, refused when the registry lacks it or only a client can run it. */
function toolFor<H>(harness: Harness<H>, name: string): RegisteredTool {
  const tool = harness.registry.get(name);
  if (tool === undefined) throw invalid(`no tool "${name}" is registered, so the code call can't run`);
  if (tool.pattern === "client_request") {
    throw invalid(`the tool "${tool.canonicalName}" runs on the client, which a code call has no way to reach`);
  }
  return tool;
}

async function hashOf(value: unknown, what: string): Promise<string> {
  try {
    return await canonicalInputHash(value);
  } catch (error) {
    throw invalid(`the code call's ${what} has no canonical JSON form`, error);
  }
}

/**
 * The call's effect key: from the tool's business key when it declares one, and from the scope of `callId` otherwise.
 * A tool the registry no longer has gets the scope's key.
 */
export async function codeCallEffectKey<H>(
  session: Session,
  harness: Harness<H>,
  tool: RegisteredTool | undefined,
  call: { readonly callId: string; readonly input: unknown },
): Promise<string> {
  const businessKey = tool?.definition.effect?.businessKey;
  try {
    return await effectKey(effectScope(session, harness, call.callId), businessKey?.(call.input));
  } catch (error) {
    throw invalid(`the effect key of the call to "${tool?.canonicalName}" could not be made`, error);
  }
}

/** Refuses a harness that can't decide or sign a code call, before anything is written. */
function checkHarness<H>(harness: Harness<H>): void {
  if (harness.pipeline === undefined) {
    throw invalid("the harness has no permission pipeline, so no code call can be decided");
  }
  if (harness.signer === undefined) {
    throw new HarnessError("approval_unavailable", "the harness has no signer, so a code call could not ask anyone");
  }
  refuseEd25519Signer(harness.signer);
}

/**
 * Settles each code call a crash left open: writes the result it lacks. A call that started may have taken effect, so
 * it gets the result an interrupted model call gets. A call that never started never ran, so it gets an error that says
 * so: one that stopped before it could run or ask anyone, and one whose answer was written but which stopped, or was
 * refused, before it started. A call that asked and has no final answer still waits.
 */
async function settleCodeCalls<H>(path: readonly SessionEntry[], harness: Harness<H>, io: Io): Promise<void> {
  for (const { call, result, requested, answered, letRun } of codeCallsOf(path).values()) {
    if (result !== undefined || (requested !== undefined && !answered && !letRun)) continue;
    const body = letRun
      ? { origin: "tool" as const, ...interruptedResult(harness, call.tool) }
      : { origin: "harness" as const, ...notRun(answered ? NOT_RUN_ANSWERED : NOT_RUN_EARLY) };
    const { origin, ...fields } = body;
    await io.write(origin, { type: "tool_result", callId: call.callId, tool: call.tool, ...fields });
  }
}

const NOT_RUN_EARLY = "The code call stopped before it could run or ask anyone, so it never ran.";
const NOT_RUN_ANSWERED = "The code call stopped after its answer was written and before it could run, so it never ran.";

const CARD_FAILED = "The call was denied, because its approval card could not be built. Nobody was asked.";

const notRun = (text: string) => ({
  content: [{ type: "text" as const, text }],
  isError: true,
  trust: "trusted" as const,
});

/** Refuses a compensation that names no code call that ran, or that would share that call's effect key. */
async function checkCompensation<H>(
  session: Session,
  harness: Harness<H>,
  records: ReadonlyMap<string, CodeCallRecord>,
  compensated: string,
  ownKey: string,
): Promise<void> {
  const target = records.get(compensated);
  // A denial is the harness's own result. A result from the tool, a crash's result, or a call let run that has no
  // result yet means the call ran or may have run.
  const ran = target?.result === undefined ? target?.letRun === true : target.result.origin === "tool";
  if (target === undefined || !ran) {
    throw invalid(`a compensation must name a code call that ran, and "${compensated}" names none`);
  }
  const theirs = await codeCallEffectKey(session, harness, harness.registry.get(target.call.tool), target.call);
  if (theirs === ownKey) {
    throw invalid("a compensation needs an effect key of its own, and this one has the key of the call it undoes");
  }
}

/** Writes an error result for a call that does not run, and returns the denial. Only the entry holds `error`'s text. */
async function deny(io: Io, call: CodeCallEntry, reason: string, error?: unknown): Promise<CodeCallResult> {
  const entry = await io.write("harness", {
    type: "tool_result",
    callId: call.callId,
    tool: call.tool,
    ...notRun(reason),
    ...(error === undefined ? {} : { details: { error: describe(error) } }),
  });
  return { status: "denied", callId: call.callId, reason, entryId: entry.id };
}

/**
 * Decides the call with the pipeline, which writes its `permission_decision`, and keeps the policy version it used.
 * `mark` may add to what the pipeline is told about the call.
 */
async function decide<H>(
  harness: Harness<H>,
  session: Session,
  io: Io,
  call: CodeCallEntry,
  hostContext: H | undefined,
  mark = (input: PolicyInput): PolicyInput => input,
): Promise<{ decision: Decision; policyVersion: string | undefined }> {
  let policyVersion: string | undefined;
  const policySession = policySessionFor(session, harness, (entry) => {
    if (entry.type === "permission_decision") policyVersion = entry.policyVersion;
    return io.write("harness", entry);
  });
  // checkHarness() refused a harness without a pipeline before anything was written.
  const pipeline = harness.pipeline as NonNullable<Harness<H>["pipeline"]>;
  const decision = await pipeline.decide(
    { callId: call.callId, tool: call.tool, input: call.input, initiator: "code" },
    mark({
      session: policySession,
      hostContext,
      entries: await session.path(),
      sessionScope: sessionScope(session, harness),
    }),
  );
  return { decision, policyVersion: policyVersion === "" ? undefined : policyVersion };
}

/** What saves what the receipt of a code call needs, for a harness with receipts. */
const saverOf = <H>(
  harness: Harness<H>,
  io: Io,
  signal: AbortSignal | undefined,
  // The code calls of a session run one after another, so nothing else writes in between.
  writeInOneGo: WriteInOneGo = (work) => work((origin, body) => io.write(origin, body)),
): ReceiptSaver | undefined => receiptSaverFor(io.session, harness, signal, writeInOneGo);

/** The saves that a code call makes while the app's `wrap` runs. */
class SavesInWrap {
  readonly #io: Io;
  readonly #failure = new AbortController();
  #last: Promise<unknown> = Promise.resolve();

  constructor(io: Io) {
    this.#io = io;
  }

  /** Aborted by the first save that fails. */
  get failed(): AbortSignal {
    return this.#failure.signal;
  }

  /** Saves after the saves before it, because `wrap` may start its tool twice at once. */
  readonly writeInOneGo: WriteInOneGo = (work) => {
    const saving = this.#last.then(() => work((origin, body) => this.#io.write(origin, body)));
    this.#last = saving.catch((error: unknown) => this.#failure.abort(error));
    return saving;
  };

  /** Resolves once no save is under way. `wrap` can return before that, and nothing else may write until then. */
  async settled(): Promise<void> {
    await this.#last;
  }
}

const NOT_RUN_TEXTS = {
  stopped: "The call was stopped before its tool started, so the tool never ran.",
  input_not_saved: "The input that the app gave the call couldn't be saved, so its tool never ran.",
};

/** Writes the error result of a call whose tool never started. The harness writes it, so the call reads as not run. */
async function endNotRun(io: Io, call: CodeCallEntry, reason: keyof typeof NOT_RUN_TEXTS): Promise<CodeCallResult> {
  const { callId, tool } = call;
  const entry = await io.write("harness", { type: "tool_result", callId, tool, ...notRun(NOT_RUN_TEXTS[reason]) });
  return { status: "not_run", callId, reason, entryId: entry.id };
}

/** Whether `content` is a list of text and image blocks, the only content a tool result may hold. */
export const isContentList = (content: unknown): content is ToolResult["content"] =>
  Array.isArray(content) &&
  content.every(
    (block: Partial<ContentBlock> | null) =>
      (block?.type === "text" && typeof block.text === "string") ||
      (block?.type === "image" && typeof block.mediaType === "string" && typeof block.data === "string"),
  );

/** A result with its write outcome's sentence in front of its content, as the model would read it. */
function withOutcome(result: ToolResult<unknown>): ToolResult<unknown> {
  if (!isContentList(result?.content)) throw new TypeError("the tool returned content that is not text and images");
  if (result.outcome === undefined) return result;
  const rendered = renderOutcome(result.outcome);
  return {
    ...result,
    content: [
      { type: "text", text: rendered.text },
      { type: "text", text: JSON.stringify({ outcome: rendered.payload }) },
      ...result.content,
    ],
    isError: result.isError === true || rendered.isError,
  };
}

/** The result of a tool that threw or returned something unusable: a write's outcome is unknown, since it may have run. */
function thrownResult(tool: RegisteredTool, error: unknown): ToolResult<unknown> {
  const text = tool.definition.redactErrors === true ? "The tool failed." : `The tool failed: ${describe(error)}`;
  if (!mayHaveWritten(tool)) return { content: [{ type: "text", text }], isError: true };
  const rendered = renderOutcome(
    writeOutcome({
      kind: "unknown",
      operation: tool.canonicalName,
      retry: "reconcile_first",
      reason: "WRITE_FAILED",
      currentState: "The tool failed before it returned, so the write may have taken effect.",
      next: "Check whether it took effect before you do anything else.",
    }),
  );
  return {
    content: [
      { type: "text", text: rendered.text },
      { type: "text", text: JSON.stringify({ outcome: rendered.payload }) },
      { type: "text", text },
    ],
    isError: true,
    details: { outcome: rendered.payload },
  };
}

/**
 * `result`, or an error in its place when the tool asked a person to take over, because a code call has no turn that
 * could wait for the person. The error keeps the outcome that the tool reported, because the tool already ran. The app
 * hears that nobody was asked.
 */
async function refuseHandoffAndTellApp<H>(
  harness: Harness<H>,
  { handoffId, callId, tool }: { readonly callId: string; readonly tool: string; handoffId(): string },
  result: ToolResult<unknown>,
  settings: EndSettings<H>,
): Promise<ToolResult<unknown>> {
  if (result?.pause?.kind !== "handoff") return result;
  const end = { handoffId: handoffId(), callId, tool, handoff: result.pause.handoff, ending: "not_asked" } as const;
  const failure = await tellAppOfEnd(harness, end, settings);
  const text =
    `Tool "${tool}" asked a person to take over, but a call from the host's own code can't wait for that, so nobody ` +
    "was asked. Check what the call already did before you try again.";
  return {
    content: [{ type: "text", text }],
    isError: true,
    ...(result.outcome === undefined ? {} : { outcome: result.outcome }),
    ...(failure === undefined ? {} : { details: failure }),
  };
}

/**
 * Runs the tool through the harness's wrapper with the host context, and writes its result. The harness's interceptors
 * and observers belong to a turn's model step, so they don't run here; the pipeline already decided the call. After a
 * stop, or a changed input that can't be saved, the tool doesn't start any more.
 */
async function runTool<H>(
  harness: Harness<H>,
  io: Io,
  tool: RegisteredTool,
  call: CodeCallEntry,
  options: RunOptions<H> & { readonly effectKey: string },
): Promise<CodeCallResult> {
  if (options.signal?.aborted) return endNotRun(io, call, "stopped");
  const saves = new SavesInWrap(io);
  const signal = options.signal === undefined ? saves.failed : AbortSignal.any([options.signal, saves.failed]);
  let handoffId: string | undefined;
  const ctx: ToolContext<unknown> = {
    runId: call.callId,
    callId: call.callId,
    signal,
    depth: 0,
    maxDepth: MAX_DEPTH,
    clock: io.clock,
    app: options.hostContext,
    handoffId: () => {
      handoffId ??= io.newId();
      return handoffId;
    },
    update: () => undefined,
  };
  const saver = saverOf(harness, io, signal, saves.writeInOneGo);
  saver?.noteShown([call]);
  const starts = new ToolStarts();
  const wrap = savingInputs(harness.wrap, saver, starts);
  let ran: ToolRun;
  // A wrapper that throws is recorded like a tool that throws, so the allowed call still gets a result.
  try {
    const definition = wrap === undefined ? tool.definition : wrap(tool, options.hostContext as H);
    const returned = await definition.execute(call.input, starts.watch(ctx));
    const handedOverCall = { callId: call.callId, tool: tool.canonicalName, handoffId: ctx.handoffId };
    const endSettings = { hostContext: options.hostContext, signal: ctx.signal };
    const result = withOutcome(await refuseHandoffAndTellApp(harness, handedOverCall, returned, endSettings));
    ran = { result, outcome: result.outcome?.kind };
  } catch (error) {
    ran = { result: thrownResult(tool, error), outcome: mayHaveWritten(tool) ? "unknown" : undefined };
  }
  await saves.settled();
  if (starts.wasKeptBack(call.callId)) {
    return endNotRun(io, call, saves.failed.aborted ? "input_not_saved" : "stopped");
  }
  const writer = {
    session: io.session,
    now: io.clock.now,
    signal: ctx.signal,
    write: (body: Body) => io.write("tool", body),
  };
  const entry = await writeCodeCallResult(harness, writer, tool, call, ran);
  return { status: "done", callId: call.callId, result: ran.result, entryId: entry.id, effectKey: options.effectKey };
}

/** The card of a code call as it stands now, or `undefined` when the harness builds none for it. */
async function cardOf<H>(
  { approvalCard }: Harness<H>,
  { tool, input }: CodeCallEntry,
  hostContext: H | undefined,
): Promise<CanonicalApprovalCard | undefined> {
  return approvalCard === undefined ? undefined : buildCard(approvalCard, { tool, input, hostContext });
}

/**
 * Signs the request for a call the pipeline asks about, and writes it before anyone can hear of it. A call whose card
 * can't be built is denied instead.
 */
async function ask<H>(
  harness: Harness<H>,
  io: Io,
  call: CodeCallEntry,
  decision: {
    readonly reason: string;
    readonly policyVersion: string | undefined;
    readonly hostContext: H | undefined;
    readonly effectKey: string;
    readonly signal: AbortSignal | undefined;
  },
): Promise<CodeCallResult> {
  const { reason, policyVersion, hostContext } = decision;
  let card: CanonicalApprovalCard | undefined;
  try {
    card = await cardOf(harness, call, hostContext);
  } catch (error) {
    return deny(io, call, CARD_FAILED, error);
  }
  const bound = card === undefined ? {} : { card };
  const pending = await createPendingRequest(
    {
      kind: "approval",
      callId: call.callId,
      tool: call.tool,
      input: call.input,
      ...(policyVersion === undefined ? {} : { policyVersion }),
      ...(reason === "" ? {} : { reason }),
      ...(hostContext === undefined ? {} : { app: hostContext }),
      ...bound,
    },
    // checkHarness() refused a harness without a signer before anything was written.
    harness.signer as NonNullable<Harness<H>["signer"]>,
    { generateId: io.newId, now: () => new Date(io.clock.now()) },
  );
  // The answer can come in another process, which then writes the receipt.
  await saverOf(harness, io, decision.signal)?.saveNotes();
  await io.write("harness", { type: "approval_requested", request: pending, input: call.input, ...bound });
  return { status: "awaiting_approval", callId: call.callId, pending, effectKey: decision.effectKey };
}

/** Checks everything a code call needs before its first entry, and returns its tool, input hash and effect key. */
async function prepare<H>(harness: Harness<H>, session: Session, call: CodeCall<H>, callId: string) {
  checkHarness(harness);
  const tool = toolFor(harness, call.tool);
  const inputHash = await hashOf(call.input, "input");
  if (call.hostContext !== undefined) await hashOf(call.hostContext, "host context");
  const key = await codeCallEffectKey(session, harness, tool, { callId, input: call.input });
  return { tool, inputHash, key };
}

/** `Harness.invokeTool()`: see its documentation. */
export async function invokeCodeCall<H>(
  harness: Harness<H>,
  session: Session,
  call: CodeCall<H>,
): Promise<CodeCallResult> {
  // Checked before the queue too, so an aborted call never waits behind another.
  call.signal?.throwIfAborted();
  return inCodeCallQueue(session, () =>
    recordingReceipts(session, harness, call, () => invokeQueued(harness, session, call)),
  );
}

async function invokeQueued<H>(harness: Harness<H>, session: Session, call: CodeCall<H>): Promise<CodeCallResult> {
  const io = ioOf(session, call);
  const callId = io.newId();
  const { tool, inputHash, key } = await prepare(harness, session, call, callId);
  const path = await session.path();
  if (call.compensates !== undefined) {
    await checkCompensation(session, harness, codeCallsOf(path), call.compensates, key);
  }
  call.signal?.throwIfAborted();
  await recordSessionStart(harness, (origin, body) => io.write(origin, body), harness.model, path);
  await settleCodeCalls(await session.path(), harness, io);
  const entry: CodeCallEntry = {
    type: "code_call",
    callId,
    tool: tool.canonicalName,
    input: call.input,
    inputHash,
    ...(call.compensates === undefined ? {} : { compensates: call.compensates }),
  };
  await io.write("harness", entry, callId);
  const { decision, policyVersion } = await decide(harness, session, io, entry, call.hostContext);
  if (decision.decision === "deny") return deny(io, entry, decision.reason);
  const run = { ...call, effectKey: key };
  if (decision.decision === "allow") return runTool(harness, io, tool, entry, run);
  const covered = await findSticky(
    await session.path(),
    {
      tool: entry.tool,
      input: entry.input,
      policyVersion,
      cardHash: () => currentCardHash(harness, { tool: entry.tool, input: entry.input, hostContext: call.hostContext }),
    },
    harness.registry,
  );
  if (covered === undefined) {
    return ask(harness, io, entry, {
      reason: decision.reason,
      policyVersion,
      hostContext: call.hostContext,
      effectKey: key,
      signal: call.signal,
    });
  }
  await io.write("harness", await stickyDecision(entry, covered, policyVersion));
  return runTool(harness, io, tool, entry, run);
}

/**
 * Checks a resolution against the waiting call's signed request before anything is written: the signature under a key
 * the signer holds, the host context the request binds, the call and tool, and the input, which must hash to the signed
 * hash in the `code_call` entry, in the `approval_requested` entry and in the request alike. The card the entry holds
 * must be the signed one too. Throws `approval_refused` with the cause, which names no key, signature or input.
 */
export async function checkCodeCallRequest<H>(
  harness: Harness<H>,
  waiting: WaitingCodeCall,
  resolution: Resolution,
  hostContext: H | undefined,
): Promise<void> {
  const { call, input, card } = waiting;
  const cause = (await rejectionOf(harness, waiting, resolution, hostContext, card)) ?? (await inputCause(call, input));
  if (cause !== undefined) throw refused(call, cause);
}

/**
 * Builds an approved code call's card again and checks the approval against it, so a call that has changed since the
 * person saw it does not run. `resolution` is the answer the quorum settled on; any but an allow runs nothing, so it
 * needs no check. Throws `approval_refused` with the cause `card_mismatch`.
 */
export async function checkCurrentCard<H>(
  harness: Harness<H>,
  waiting: WaitingCodeCall,
  resolution: Resolution | undefined,
  hostContext: H | undefined,
): Promise<void> {
  if (resolution === undefined || !("decision" in resolution) || resolution.decision !== "allow") return;
  let current: CanonicalApprovalCard | undefined;
  try {
    current = await cardOf(harness, waiting.call, hostContext);
  } catch (error) {
    throw refused(waiting.call, "card_mismatch", error);
  }
  const cause = await rejectionOf(harness, waiting, resolution, hostContext, current);
  if (cause !== undefined) throw refused(waiting.call, cause);
}

const refused = (call: CodeCallEntry, why: string, cause?: unknown) =>
  new HarnessError(
    "approval_refused",
    `the request for code call ${call.callId} failed its check (${why}), so nothing ran and nothing was written`,
    cause === undefined ? {} : { cause },
  );

/** Why `verifyResolution()` refuses the answer to a waiting code call when it is shown `card`, or `undefined`. */
async function rejectionOf<H>(
  harness: Harness<H>,
  { call, request }: WaitingCodeCall,
  resolution: Resolution,
  hostContext: H | undefined,
  card: CanonicalApprovalCard | undefined,
): Promise<RejectionCause | undefined> {
  const check = await verifyResolution(request, resolution, {
    signer: harness.signer as NonNullable<Harness<H>["signer"]>,
    call: { callId: call.callId, tool: call.tool, input: call.input },
    ...(hostContext === undefined ? {} : { app: hostContext }),
    ...(card === undefined ? {} : { card }),
  });
  return check.ok ? undefined : check.cause;
}

/** `input_changed` unless the recorded input and the input shown to the approver both hash to the recorded hash. */
async function inputCause(call: CodeCallEntry, shown: unknown): Promise<"input_changed" | undefined> {
  const hash = async (value: unknown) => canonicalInputHash(value).catch(() => undefined);
  const [recorded, asked] = await Promise.all([hash(call.input), hash(shown)]);
  return recorded === call.inputHash && asked === call.inputHash ? undefined : "input_changed";
}

/** What the resolution of a code call is given: the answer the quorum settled on, if any, and the entries to write. */
export interface SettledCodeCall {
  readonly forRun: Resolution | undefined;
  readonly records: readonly ResolutionRecord[];
  readonly effectKey: string;
}

/**
 * Applies a code call's settled resolution: it writes the answers, then leaves the call waiting when the quorum still
 * waits, denies it for a person's or the policy's refusal, and otherwise decides it again with the pipeline, so a deny
 * written since the pause wins, and runs the tool itself, with no model step.
 */
export async function finishCodeCall<H>(
  harness: Harness<H>,
  session: Session,
  waiting: WaitingCodeCall,
  settled: SettledCodeCall,
  options: RunOptions<H>,
): Promise<CodeCallResult> {
  options.signal?.throwIfAborted();
  const io = ioOf(session, options);
  for (const record of settled.records) await io.write("user", { type: "approval_resolved", ...record });
  const { call } = waiting;
  const { forRun, effectKey: key } = settled;
  if (forRun === undefined) {
    return { status: "awaiting_approval", callId: call.callId, pending: waiting.request, effectKey: key };
  }
  if (!("decision" in forRun) || forRun.decision !== "allow") {
    return deny(io, call, ("reason" in forRun ? forRun.reason : undefined) ?? "A person denied the call.");
  }
  const tool = harness.registry.get(call.tool);
  if (tool?.canonicalName !== call.tool || tool.pattern !== "in_process") {
    return deny(io, call, `The tool "${call.tool}" is no longer registered for code calls, so the call did not run.`);
  }
  const isByPerson = hasPersonsYes(await session.path(), waiting.request.id);
  const markApproved = (input: PolicyInput) => (isByPerson ? markNeedsPersonsYes(call, input) : input);
  const { decision } = await decide(harness, session, io, call, options.hostContext, markApproved);
  // The call was approved, so a question the pipeline would ask again doesn't stop it; a deny does.
  if (decision.decision === "deny") return deny(io, call, decision.reason);
  return runTool(harness, io, tool, call, { ...options, effectKey: key });
}
