/**
 * `runTurn()`: one SDK run, written into a session's log. The user entries are durable before the run starts, so a turn
 * that dies before its first model call leaves the question in the file. The run's own events then become entries
 * through one observer: a message's blocks and end when its call ends, a tool's result when the call ends, usage, and the
 * turn's end. Every write goes through one queue, so the permission pipeline's entries and the observer's never race for
 * the same parent.
 */
import { addCost, addUsage, type ContentBlock, type Message, type Model, type ModelRef } from "@buildanagent/gateway";
import { FORMAT_VERSION, type Origin, type SessionEntry, type ToolResultEntry } from "@buildanagent/protocol";
import {
  type AgentEvent,
  type ApprovalSigner,
  CAPABILITIES,
  type CallOptions,
  type Context,
  composeInterceptors,
  continueRun,
  DEFAULTS_HASH,
  type GateDecision,
  type Interceptors,
  type Observer,
  type Recheck,
  type Resolution,
  type Run,
  type RunResult,
  run,
  SDK_VERSION,
  type ToolCallEvent,
  type ToolDefinition,
  type ToolResult,
} from "@buildanagent/sdk";
import type { Clock } from "@buildanagent/sdk/testing";
import { refuseEd25519Signer } from "../approval-signer.js";
import {
  type CompletionOutcome,
  type CompletionSettings,
  type CompletionStart,
  completionFailure,
  runCompletionCheck,
  snapshotStart,
} from "../completion/check.js";
import type { ContextFill, TurnContext } from "../context/types.js";
import { HarnessError } from "../errors.js";
import { skillOfRead } from "../extensions/skills.js";
import type { Harness } from "../harness.js";
import { markNeedsPersonsYes } from "../permissions/needs-persons-yes.js";
import {
  keptBackError,
  waitsForAnswers,
  withBeforeExecute,
  withCallsThatRan,
  withOnAnswer,
} from "../permissions/sdk-links.js";
import type { PolicyInput, PolicySession } from "../permissions/types.js";
import type { ToolWrapper } from "../tools/types.js";
import { cardRunOption, currentCardHash } from "./approval-cards.js";
import { refuseReservedApprover } from "./denial-lockout.js";
import { sessionScope } from "./effect-scope.js";
import { guardLostRecheck, isLostRecheck } from "./lost-recheck.js";
import { PAUSES } from "./open-calls.js";
import { hasPersonsYes } from "./persons-yes.js";
import { contextOf } from "./rebuild.js";
import { type EntryNote, policySessionFor, rememberEntry } from "./receipt-memory.js";
import { type ReceiptSaver, receiptSaverFor, savingInputs, type WriteInOneGo } from "./receipt-saving.js";
import type { RecordingOptions } from "./receipt-series.js";
import { recordingReceipts, writeLeftBehind } from "./receipt-writer.js";
import {
  askedCallRuns,
  type CallRuns,
  callsThatRan,
  closeTurn,
  mayHaveWritten,
  outcomeOfRuns,
  type Settling,
  settleCutOffCalls,
  settleFailedRun,
  settleOpenCalls,
  unansweredCalls,
} from "./resume.js";
import type { Session } from "./session.js";
import { findSticky, marksNotRun, stickyDecision } from "./sticky.js";
import type { EntryInput } from "./store.js";
import { ToolStarts } from "./tool-starts.js";
import { usedCallIds } from "./used-call-ids.js";

/** One call to a `client_request` tool, as `TurnOptions.clientTool` receives it. */
export interface ClientToolCall {
  readonly callId: string;
  /** The tool's canonical name. */
  readonly tool: string;
  /** The input after the SDK validated it. */
  readonly input: unknown;
  /** Fires when the run is aborted, so the caller can withdraw the request it sent. */
  readonly signal: AbortSignal;
}

/** Runs a `client_request` tool's call by asking the client that holds the tool, and resolves with its result. */
export type ClientToolRunner = (call: ClientToolCall) => Promise<ToolResult>;

/** The options of one turn. Anything left out takes the harness's setting. */
export interface TurnOptions<H = unknown> {
  readonly input: string | ContentBlock[];
  /** The `origin` of the input blocks: `operator` for text the host wrote, such as a scheduled prompt. Default `user`. */
  readonly inputOrigin?: "user" | "operator";
  readonly budgetUsd?: number;
  readonly signal?: AbortSignal;
  /** This turn's host context. A tool reads it as `ctx.app`; it reaches no schema, event or entry. */
  readonly hostContext?: H;
  readonly system?: string;
  /** The registered tools this turn may use, by name or alias. A name the registry lacks throws. Default every tool. */
  readonly tools?: readonly string[];
  readonly output?: ToolDefinition<unknown, unknown, unknown>;
  /** The model for this turn. A change from the session's last model is recorded as a `loadout` entry. */
  readonly model?: Model;
  readonly maxSteps?: number;
  /** How many times the loop re-issues a call that ended with a retryable error. Default none. */
  readonly turnRetries?: number;
  readonly modelOptions?: CallOptions;
  /** Called with the run as soon as it starts, so a caller can `steer()`, `followUp()` or abort it. */
  readonly onRun?: (run: Run<unknown>) => void;
  /** Called with how full the request view is after each model call's view is built, when the harness has a context policy. */
  readonly onContextFill?: (fill: ContextFill) => void;
  /** Called when the first run has ended because the request was too large and a retry may follow. */
  readonly onOverflowRetry?: () => void;
  /**
   * Checks the turn's completion. Before the model runs, the turn resolves the project's checks in this sandbox and
   * snapshots the workspace and the check config. A turn that ends `done` then runs those checks, diffs the workspace
   * and the config against the start, and writes a `completion_check` entry. The stop reason is unchanged: a failed
   * check, a flag or a check that could not run is recorded, never fatal. The result's `lastEntryId` is that entry.
   */
  readonly completion?: CompletionSettings;
  /** Called with the `completion_check` entry once it is written. */
  readonly onCompletionCheck?: (entry: SessionEntry) => void;
  /** Observers for this turn alone. Unlike `Run.on()`, they also see `run_start`. They run after the harness's own. */
  readonly observers?: readonly Observer[];
  /**
   * Runs the calls of every tool registered with the `client_request` pattern, in place of the tool's own `execute`.
   * The dispatcher sets it to send a `tool/call` request. Left out, the tool's own `execute` runs.
   */
  readonly clientTool?: ClientToolRunner;
  /**
   * The conversation so far. Left out, it is rebuilt from the session's log, so a turn in any process goes on from
   * what the log holds. Pass it only to run on a conversation the log doesn't hold.
   */
  readonly history?: readonly Message[];
  /** The clock of the entries and the run, for a test that needs the same bytes twice. Default the system clock. */
  readonly clock?: Clock;
  /** Makes the ids of the entries and of the run, for a test that needs the same bytes twice. Default `crypto.randomUUID()`. */
  readonly newId?: () => string;
}

/** What a turn returns: the SDK's result, where the turn left the log, and the text of the model's answer. */
export type TurnResult = RunResult<unknown> & {
  /** The session's id. */
  sessionKey: string;
  /** The id of the last entry the turn wrote. */
  lastEntryId: string;
  /**
   * The model's answer as text: the text blocks of the last message the turn added, joined, when that message is the
   * model's, calls no tool and ended without an error or an abort. A text answer cut off at the output limit counts.
   * It is `undefined` when the turn ended on a tool call or its result (a pause, an output tool, `max_steps` or a
   * stop after a tool step included), when the model failed or was aborted before it answered, and when the last
   * message holds no text.
   */
  answer: string | undefined;
};

/** The text of the turn's last message, when that message is the model's finished answer. */
function answerOf(messages: readonly Message[]): string | undefined {
  const last = messages.at(-1);
  if (last?.role !== "assistant" || (last.stopReason !== "stop" && last.stopReason !== "length")) return undefined;
  if (last.content.some((block) => block.type === "tool_call")) return undefined;
  const texts = last.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
  return texts.length === 0 ? undefined : texts.join("");
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Body = DistributiveOmit<EntryInput, "id" | "parentId" | "timestamp" | "origin">;

/** A write that came after its turn had ended. Its entry would move the head under the next turn. */
class TurnEndedError extends Error {
  constructor() {
    super("the turn has ended, so nothing more of it is logged");
  }
}

/** Writes entries one at a time, each after the one before, so every entry's parent is the entry before it. */
class EntryWriter {
  readonly #session: Session;
  readonly #newId: () => string;
  readonly #now: () => Date;
  readonly #onFailure: () => void;
  #chain: Promise<unknown> = Promise.resolve();
  #failure: unknown;
  #failed = false;
  #isClosed = false;

  constructor(session: Session, newId: () => string, now: () => Date, onFailure: () => void) {
    this.#session = session;
    this.#newId = newId;
    this.#now = now;
    this.#onFailure = onFailure;
  }

  /** The first write that failed, once one has. */
  failure(): { readonly error: unknown } | undefined {
    return this.#failed ? { error: this.#failure } : undefined;
  }

  /**
   * Stops the run and every later write, because of `error`. Only the first failure counts, and a write that came after
   * the turn's end is none.
   */
  fail(error: unknown): void {
    if (this.#failed || error instanceof TurnEndedError) return;
    this.#failed = true;
    this.#failure = error;
    this.#onFailure();
  }

  /** Queues an entry. It rejects once the turn has ended. */
  write(origin: Origin, body: Body): Promise<SessionEntry> {
    if (this.#isClosed) return Promise.reject(new TurnEndedError());
    // Draw the id and the timestamp now, when the write is queued, not when its turn in the chain comes. The recorder's
    // message ids and the SDK's own clock reads use the same generators while earlier appends run, so a slow store
    // would decide which entry got which value. The parent is read in the chain, because it is the head the previous
    // write left. A generator that throws fails the write inside the chain, as a store error does, so the run stops
    // and the error never escapes to the caller who queued the write.
    let drawn: { id: string; timestamp: string } | { error: unknown };
    try {
      drawn = { id: this.#newId(), timestamp: this.#now().toISOString() };
    } catch (error) {
      drawn = { error };
    }
    return this.#enqueue(() => {
      if ("error" in drawn) throw drawn.error;
      return this.#append(origin, body, drawn);
    });
  }

  /**
   * Runs `work` after every write queued so far and before any later one, and gives it a way to write. Unlike with
   * `write()`, an entry that the store refuses stops the run only when `work` doesn't handle the error. It rejects once
   * the turn has ended.
   */
  writeInOneGo: WriteInOneGo = (work) => {
    if (this.#isClosed) return Promise.reject(new TurnEndedError());
    return this.#enqueue(() =>
      // How many entries it takes is known only now, so their ids and times are drawn now too.
      work(async (origin, body) =>
        this.#append(origin, body, { id: this.#newId(), timestamp: this.#now().toISOString() }),
      ),
    );
  };

  async #append(origin: Origin, body: Body, drawn: { id: string; timestamp: string }): Promise<SessionEntry> {
    const entry = { ...body, id: drawn.id, parentId: this.#session.head(), timestamp: drawn.timestamp, origin };
    const [stored] = await this.#session.append([entry as EntryInput]);
    return stored as SessionEntry;
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(() => {
      if (this.#failed) throw this.#failure;
      return work();
    });
    // A log that can't be written can't be trusted to hold the turn, so the run stops.
    this.#chain = next.catch((error) => this.fail(error));
    return next;
  }

  /** Waits for every write queued so far. */
  settled(): Promise<unknown> {
    return this.#chain;
  }

  /**
   * Waits for every write queued so far, and takes no more. A decision that an abort didn't wait for may end only now,
   * and its entry would move the head under the next turn.
   */
  close(): Promise<unknown> {
    this.#isClosed = true;
    return this.#chain;
  }
}

const refKey = (ref: ModelRef): string => `${ref.api}\u0000${ref.provider}\u0000${ref.id}`;

/**
 * What each call's runs did, by call id, kept for the whole turn: the outcome its tool returned, or `unknown` for a
 * write that gave no result, because it threw or its client could not say. The SDK gives each new call an id of its
 * own, so no later call finds an earlier one's entry. The run's events can't tell what a call did: the write cap or a
 * hook may replace the `details` that say a tool threw, a hook that fails has the whole result withheld, and a question
 * to the person takes the place of the result that asked it.
 */
type CallOutcomes = Map<string, CallRuns & { readonly ranInThisTurn?: true }>;

/** Notes what the call's current run did, and keeps whether an earlier run applied. */
function noteRun(outcomes: CallOutcomes, callId: string, latest: CallRuns["latest"]): void {
  const appliedEarlier = outcomes.get(callId)?.appliedEarlier ?? false;
  outcomes.set(callId, { latest, appliedEarlier, ranInThisTurn: true });
}

/** The results `withUnknownOutcome()` marked. A mark outside the object changes nothing the model or a host reads. */
const unknownOutcomes = new WeakSet<ToolResult>();

/**
 * Marks `result` as one that leaves open what the call did, because the client that was sent the call gave an error, an
 * answer that is no tool result, or none. A write's outcome is then `unknown` in the log.
 */
export function withUnknownOutcome(result: ToolResult): ToolResult {
  unknownOutcomes.add(result);
  return result;
}

/**
 * The harness's wrapper, with a `client_request` tool's `execute` sent to `clientTool` first, so a write cap or shadow
 * mode still wraps the call the client runs. A write whose result `withUnknownOutcome()` marked is noted in `outcomes`.
 */
function wrapperOf<H>(
  harness: Harness<H>,
  clientTool: ClientToolRunner | undefined,
  { outcomes, saver, starts }: Pick<TurnPlumbing, "outcomes" | "saver" | "starts">,
): ToolWrapper<H> | undefined {
  const wrap = savingInputs(harness.wrap, saver, starts);
  if (clientTool === undefined) return wrap;
  const inner: ToolWrapper<H> = wrap ?? ((tool) => tool.definition);
  return (tool, hostContext) => {
    if (tool.pattern !== "client_request") return inner(tool, hostContext);
    const definition: ToolDefinition<unknown, unknown, unknown> = {
      ...tool.definition,
      async execute(input, { callId, signal }) {
        const result = await clientTool({ callId, tool: tool.canonicalName, input, signal });
        if (unknownOutcomes.has(result) && mayHaveWritten(tool)) noteRun(outcomes, callId, "unknown");
        return result;
      },
    };
    return inner({ ...tool, definition }, hostContext);
  };
}

/**
 * `wrap` with each tool's `execute` noting in `outcomes` what the call did. A call that runs again after a question of
 * its own notes its latest run only.
 */
function notingOutcomes<H>(wrap: ToolWrapper<H> | undefined, outcomes: CallOutcomes): ToolWrapper<H> {
  return (tool, hostContext) => {
    const definition = wrap === undefined ? tool.definition : wrap(tool, hostContext);
    return {
      ...definition,
      async execute(input, ctx) {
        noteRun(outcomes, ctx.callId, undefined);
        try {
          const result = await definition.execute(input, ctx);
          // The pipeline checks the result's shape only after this, so a malformed one must not throw here.
          const kind = result?.outcome?.kind;
          if (kind !== undefined) noteRun(outcomes, ctx.callId, kind);
          return result;
        } catch (error) {
          if (mayHaveWritten(tool)) noteRun(outcomes, ctx.callId, "unknown");
          throw error;
        }
      },
    };
  };
}

/**
 * `wrap`, but a call that the app's wrapper passed on to its tool after a stop counts as not run, whatever the wrapper
 * then returned. Its run is taken out of `outcomes` again.
 */
function markingKeptBack<H>(
  wrap: ToolWrapper<H>,
  { outcomes, starts }: Pick<TurnPlumbing, "outcomes" | "starts">,
): ToolWrapper<H> {
  return (tool, hostContext) => {
    const definition = wrap(tool, hostContext);
    return {
      ...definition,
      async execute(input, ctx) {
        const earlier = outcomes.get(ctx.callId);
        const running = definition.execute(input, starts.watch(ctx));
        await running.catch(() => undefined);
        if (!starts.wasKeptBack(ctx.callId)) return running;
        if (earlier === undefined) outcomes.delete(ctx.callId);
        else outcomes.set(ctx.callId, earlier);
        throw keptBackError();
      },
    };
  };
}

/** Whether a registered tool is active under `harness.ablation`. */
function isToolEnabled<H>(harness: Harness<H>, canonicalName: string): boolean {
  const ablation = harness.ablation;
  if (ablation === undefined) return true;
  if (!ablation.toolSearch && canonicalName === "tool_search") return false;
  const entry = harness.registry.get(canonicalName);
  if (entry === undefined) return true;
  if ((!ablation.mcp || !ablation.extensions.mcp) && entry.source.startsWith("mcp:")) return false;
  if (!ablation.extensions.inProcess && entry.source === "extension") return false;
  return true;
}

/**
 * The turn's tools: the registry's definitions for this host context, cut to ablation switches and the allowlist. A
 * call that runs notes in `outcomes` what it did.
 */
function toolsOf<H>(
  harness: Harness<H>,
  options: Pick<TurnOptions<H>, "tools" | "hostContext" | "clientTool">,
  plumbing: Pick<TurnPlumbing, "outcomes" | "saver" | "starts">,
): ToolDefinition<unknown, unknown, unknown>[] {
  const noting = notingOutcomes(wrapperOf(harness, options.clientTool, plumbing), plumbing.outcomes);
  const wrap = markingKeptBack(noting, plumbing);
  const all = harness.registry
    .definitions(wrap, options.hostContext as H)
    .filter((definition) => isToolEnabled(harness, definition.name));
  if (options.tools === undefined) return all;
  const allowed = new Set<string>();
  for (const name of options.tools) {
    const tool = harness.registry.get(name);
    if (tool === undefined)
      throw new HarnessError(
        "invalid_turn_options",
        `the tool allowlist names "${name}", which no tool is registered under`,
      );
    allowed.add(tool.canonicalName);
  }
  return all.filter((definition) => allowed.has(definition.name));
}

/**
 * Writes what a new session starts with: its header when the path is empty, and its `env_stamp` when the path has
 * none. It also writes a `receipts_switched` entry when the harness's receipts are on and the path says that they are
 * off, or the reverse. `write` appends one entry after the ones before it.
 */
export async function recordSessionStart<H>(
  harness: Harness<H>,
  write: (origin: "harness", body: Body) => Promise<unknown>,
  model: Model,
  started: readonly SessionEntry[],
): Promise<void> {
  if (started.length === 0) {
    await write("harness", {
      type: "session_header",
      formatVersion: FORMAT_VERSION,
      harnessVersion: harness.harnessVersion,
      sdkVersion: SDK_VERSION,
      defaultsHash: DEFAULTS_HASH,
      capabilities: [...CAPABILITIES],
      ablationHash: harness.ablationHash,
    });
  }
  if (!started.some((entry) => entry.type === "env_stamp")) {
    await write("harness", { type: "env_stamp", ...harness.env, model: model.ref });
  }
  const isOn = harness.receipts !== undefined;
  const wasOn = started.findLast((entry) => entry.type === "receipts_switched")?.on ?? false;
  if (isOn !== wasOn) await write("harness", { type: "receipts_switched", on: isOn });
}

/** Writes what a new session starts with, and a `loadout` when the tools or the model differ from the last one recorded. */
async function recordLoadout<H>(
  harness: Harness<H>,
  writer: EntryWriter,
  model: Model,
  tools: readonly ToolDefinition<unknown, unknown, unknown>[],
  started: readonly SessionEntry[],
): Promise<void> {
  await recordSessionStart(harness, (origin, body) => writer.write(origin, body), model, started);
  const names = tools.map((tool) => tool.name);
  const last = started.findLast((entry) => entry.type === "loadout");
  const same =
    last?.type === "loadout" &&
    last.model !== undefined &&
    refKey(last.model) === refKey(model.ref) &&
    [...last.tools].sort().join() === [...names].sort().join();
  if (!same) await writer.write("harness", { type: "loadout", tools: names, model: model.ref });
  const written = new Set<string>();
  for (const record of harness.extensionRecords ?? []) {
    const key = `${record.name}\0${record.contentHash}`;
    const known =
      written.has(key) ||
      started.some(
        (entry) =>
          entry.type === "extension_loaded" && entry.name === record.name && entry.contentHash === record.contentHash,
      );
    if (known) continue;
    written.add(key);
    await writer.write("harness", { ...record, type: "extension_loaded" });
  }
}

async function writeInput(
  writer: EntryWriter,
  options: { input: string | ContentBlock[]; inputOrigin?: "user" | "operator" },
  newId: () => string,
  notices: readonly string[] = [],
) {
  const blocks: ContentBlock[] =
    typeof options.input === "string" ? [{ type: "text", text: options.input }] : options.input;
  const messageId = newId();
  // A boundary's notice goes first, in the same user message, with the harness as its origin: the gateway's transcript
  // has no system role, so this is how an append-only log tells the model that tools changed (HD3).
  const all = [
    ...notices.map((text) => ({ origin: "harness" as const, block: { type: "text" as const, text } })),
    ...blocks.map((block) => ({ origin: options.inputOrigin ?? "user", block })),
  ];
  for (const [index, { origin, block }] of all.entries()) {
    await writer.write(origin, {
      type: "message_block",
      messageId,
      role: "user",
      index,
      block,
      delivery: "input",
    });
  }
}

/** The turn's input with the boundaries' notices in front, as the log holds it. */
function withNotices(input: string | ContentBlock[], notices: readonly string[]): string | ContentBlock[] {
  if (notices.length === 0) return input;
  const blocks: ContentBlock[] = typeof input === "string" ? [{ type: "text", text: input }] : input;
  return [...notices.map((text): ContentBlock => ({ type: "text", text })), ...blocks];
}

/** Runs every turn boundary in order and gathers their notices, before the turn builds its tools. */
async function crossBoundaries<H>(harness: Harness<H>, signal: AbortSignal): Promise<string[]> {
  const notices: string[] = [];
  for (const boundary of harness.turnBoundaries ?? []) {
    for (const notice of await boundary.beginTurn(signal)) {
      if (typeof notice === "string" && notice !== "") notices.push(notice);
    }
  }
  return notices;
}

type ModelMessage = Extract<AgentEvent, { type: "model_call_end" }>["message"];

/** How the run started, what its calls did, and where its context policy put the full text of a result. */
interface RecorderOptions {
  readonly session: Session;
  readonly mode: "run" | "continue";
  readonly outcomes: CallOutcomes;
  readonly saver: ReceiptSaver | undefined;
  readonly spillOf: TurnContext["spillOf"] | undefined;
}

/** Turns the run's events into entries. It keeps the last model message back until the next event shows it was kept. */
class EventRecorder {
  readonly #writer: EntryWriter;
  readonly #harness: Harness<unknown>;
  readonly #system: string;
  readonly #newId: () => string;
  readonly #tools = new Map<string, string>();
  readonly #inputs = new Map<string, unknown>();
  readonly #outcomes: CallOutcomes;
  #pending: ModelMessage | undefined;
  readonly #session: Session;
  readonly #mode: RecorderOptions["mode"];
  readonly #saver: RecorderOptions["saver"];
  readonly #spillOf: RecorderOptions["spillOf"];
  /** The `seq` of the last event handled. */
  #handledSeq = -1;
  #waiting: { readonly seq: number; readonly resolve: () => void }[] = [];

  constructor(
    writer: EntryWriter,
    harness: Harness<unknown>,
    system: string,
    newId: () => string,
    { session, mode, outcomes, saver, spillOf }: RecorderOptions,
  ) {
    this.#saver = saver;
    this.#session = session;
    this.#spillOf = spillOf;
    this.#outcomes = outcomes;
    this.#mode = mode;
    this.#writer = writer;
    this.#harness = harness;
    this.#system = system;
    this.#newId = newId;
  }

  /** Queues a write and returns at once. A failure is recorded by the writer and rethrown by `runTurn()`. */
  #queue(origin: Origin, body: Body): void {
    this.#writer.write(origin, body).catch(() => undefined);
  }

  /** Queues a write as `#queue()` does, and keeps `note` for the turn's receipt when the harness writes receipts. */
  #queueNoted(origin: Origin, body: Body, note: EntryNote): void {
    const written = this.#writer.write(origin, body);
    const remember = ({ id }: SessionEntry) => {
      if (this.#harness.receipts !== undefined) rememberEntry(this.#session, id, note);
    };
    written.then(remember, () => undefined);
  }

  #usage(message: ModelMessage): void {
    this.#queue("harness", {
      type: "usage",
      source: "model_call",
      usage: message.usage,
      ...(message.lastAttemptUsage === undefined ? {} : { lastAttemptUsage: message.lastAttemptUsage }),
      cost: message.cost,
    });
  }

  /**
   * Queues the held-back message: its blocks, its end and its usage. The gate calls it before it writes, so a call's
   * decision never lands ahead of the message that made the call.
   */
  flush(): void {
    const message = this.#pending;
    if (message === undefined) return;
    this.#pending = undefined;
    let messageId: string;
    try {
      messageId = this.#newId();
    } catch (error) {
      // Without its id the message can't be logged, so its calls must not run. Caught here and not only in `handle()`,
      // because the gate calls this too.
      this.#writer.fail(error);
      return;
    }
    for (const [index, block] of message.content.entries()) {
      this.#queue("model", { type: "message_block", messageId, role: "assistant", index, block });
    }
    this.#queue("model", {
      type: "message_end",
      messageId,
      model: message.model,
      stopReason: message.stopReason,
      ...(message.error === undefined ? {} : { error: message.error }),
    });
    this.#usage(message);
  }

  /** Handles an event without waiting for the store, so the observer is never behind and the SDK never drops it. */
  handle(event: AgentEvent): void {
    try {
      this.#recordAfterPending(event);
    } catch (error) {
      // The log now lacks what the event said, as after a write that failed.
      this.#writer.fail(error);
    } finally {
      this.#handledSeq = event.seq;
      this.#waiting = this.#waiting.filter(({ seq, resolve }) => {
        if (seq > event.seq) return true;
        resolve();
        return false;
      });
    }
  }

  /**
   * Resolves once the recorder has handled the run's event `seq` and every one before it, even when that failed. The run
   * delivers its events later than it sends them, so a caller that needs their entries waits for this first.
   */
  handled(seq: number): Promise<void> {
    if (seq <= this.#handledSeq) return Promise.resolve();
    return new Promise((resolve) => this.#waiting.push({ seq, resolve }));
  }

  /** Records the held-back message, unless this event says that a retry replaced it, and then the event. */
  #recordAfterPending(event: AgentEvent): void {
    if (event.type === "retry" && event.layer === "turn" && this.#pending !== undefined) {
      // The call's message is superseded and not in the transcript, but the provider billed it.
      const superseded = this.#pending;
      this.#pending = undefined;
      this.#usage(superseded);
      return;
    }
    this.flush();
    this.#record(event);
  }

  #record(event: AgentEvent): void {
    switch (event.type) {
      case "run_start":
        this.#queue("harness", {
          type: "turn_start",
          runId: event.runId,
          mode: this.#mode,
          system: this.#system,
        });
        return;
      case "approval_request": {
        // The tool that asks a question ran first, and the question outlasts this process, so its outcome goes with it.
        const outcome = this.#outcomes.get(event.request.callId)?.latest;
        // The answer can come in another process, which then writes the receipt.
        this.#saver?.saveNotes().catch(() => undefined);
        // The request is in the log before any client hears of it: the harness's own observers wait for the writes.
        this.#queue("harness", {
          type: "approval_requested",
          request: event.request,
          input: event.input,
          ...(outcome === undefined ? {} : { outcome }),
          ...(event.card === undefined ? {} : { card: event.card }),
        });
        return;
      }
      case "model_call_end":
        this.#pending = event.message;
        // A call the SDK refuses to start (unknown tool, bad input) gets no tool_call_start, so its name comes from here.
        for (const block of event.message.content) {
          if (block.type === "tool_call") this.#tools.set(block.callId, block.name);
        }
        this.#saver?.noteShown(event.message.content.filter((block) => block.type === "tool_call"));
        return;
      case "tool_call_start":
        this.#tools.set(event.callId, event.tool);
        this.#inputs.set(event.callId, event.input);
        return;
      case "tool_call_end":
        this.#toolResult(event);
        return;
      case "steer_applied":
        for (const [index, block] of event.receipt.message.entries()) {
          this.#queue(event.receipt.inputOrigin, {
            type: "message_block",
            messageId: event.receipt.id,
            role: "user",
            index,
            block,
            delivery: event.receipt.kind,
          });
        }
        return;
      case "run_end":
        // The note marks that this process saw the run end, so its receipt doesn't call an aborted reply lost.
        this.#queueNoted(
          "harness",
          {
            type: "turn_end",
            runId: event.runId,
            stopReason: event.result.stopReason,
            steps: event.result.steps,
            ...(event.result.context.stepOneAtATime === true ? { stepOneAtATime: true } : {}),
          },
          { mustOutlastProcess: event.result.stopReason === "aborted" },
        );
        return;
      default:
    }
  }

  /** What the call did, if anyone can tell. */
  #outcomeOf({ callId, result }: Extract<AgentEvent, { type: "tool_call_end" }>): ToolResultEntry["outcome"] {
    const noted = this.#outcomes.get(callId);
    return outcomeOfRuns({
      latest: result.outcome?.kind ?? noted?.latest,
      appliedEarlier: noted?.appliedEarlier ?? false,
    });
  }

  /** What the log won't say about a call: whether its tool ran since the turn began or went on. */
  #noteOf(callId: string, { details }: { readonly details?: unknown }): EntryNote {
    // Without such details, the log's entries show that the tool ran.
    return { ran: this.#outcomes.get(callId)?.ranInThisTurn === true, mustOutlastProcess: marksNotRun(details) };
  }

  #toolResult(event: Extract<AgentEvent, { type: "tool_call_end" }>): void {
    const tool = this.#tools.get(event.callId) ?? "";
    const registered = this.#harness.registry.get(tool);
    const trust = registered?.outputTrust ?? "untrusted";
    const { result } = event;
    const note = this.#noteOf(event.callId, result);
    const outcome = this.#outcomeOf(event);
    const spill = this.#spillOf?.(event.callId);
    this.#queueNoted(
      "tool",
      {
        type: "tool_result",
        callId: event.callId,
        tool,
        content: [...result.content],
        isError: result.isError === true,
        ...(outcome === undefined ? {} : { outcome }),
        ...(result.details === undefined ? {} : { details: result.details }),
        ...(spill === undefined ? {} : { spill }),
        trust,
      },
      note,
    );
    this.#skillLoaded(tool, event);
  }

  /** A `read` that opened a listed skill's `SKILL.md` and succeeded put the skill's instructions in the context. */
  #skillLoaded(tool: string, event: Extract<AgentEvent, { type: "tool_call_end" }>): void {
    const skills = this.#harness.skills;
    if (skills === undefined || tool !== "read" || event.result.isError === true) return;
    const input = event.input ?? this.#inputs.get(event.callId);
    const skill = skillOfRead(skills, this.#harness.env.cwd, input);
    if (skill !== undefined) this.#queue("harness", { type: "skill_loaded", name: skill.name, path: skill.path });
  }
}

/** What the layers that write inside a run are given: the turn's writer, and a way to wait for the run's entries. */
function attachment(writer: EntryWriter, recorder: EventRecorder) {
  return {
    append: (origin: Origin, body: Body) => writer.write(origin, body),
    settle: async () => {
      recorder.flush();
      await writer.settled();
    },
  };
}

/** The turn's context layers, when the harness has a policy. */
function contextFor<H>(
  harness: Harness<H>,
  session: Session,
  model: Model,
  options: { readonly onContextFill?: (fill: ContextFill) => void; readonly history?: readonly Message[] },
  retry = false,
): TurnContext | undefined {
  return harness.context?.forTurn({
    session,
    model,
    ownHistory: options.history !== undefined,
    ...(retry ? { midTurn: false } : {}),
    ...(options.onContextFill === undefined ? {} : { onFill: options.onContextFill }),
  });
}

/** The pipeline's view of the log in a turn. */
const policySessionOf = <H>(session: Session, harness: Harness<H>, writer: EntryWriter): PolicySession =>
  policySessionFor(session, harness, (entry) => writer.write("harness", entry));

/** `gate` with each call's input saved before it is decided, when the harness's hooks changed it. */
function savingBeforeGate(
  gate: Pick<Interceptors, "beforeToolCall">,
  recorder: EventRecorder,
  saver: ReceiptSaver | undefined,
): Pick<Interceptors, "beforeToolCall"> {
  if (saver === undefined) return gate;
  return {
    async beforeToolCall(event) {
      // The message that made the call comes first in the log.
      recorder.flush();
      await saver.saveInput(event.callId, event.input);
      return (await gate.beforeToolCall?.(event)) ?? { decision: "allow" };
    },
  };
}

/**
 * `hooks` with the log written first: each answer that `blockingApprovals()` gets is in it before the answer takes
 * effect, and each call, with the input that its tool gets, before the tool runs. A write that fails aborts the run, so
 * the tool then doesn't run.
 */
function loggingFirst(
  hooks: Interceptors,
  { writer, saver }: Pick<TurnPlumbing, "writer" | "saver">,
  recorder: EventRecorder,
): Interceptors {
  const withLoggedAnswers = withOnAnswer(hooks, async (resolution) => {
    refuseReservedApprover(resolution);
    await writer.write("user", { type: "approval_resolved", resolution });
  });
  return withBeforeExecute(withLoggedAnswers, async ({ callId, input, lastSeq, signal }) => {
    // The recorder hears of the call, queues its message, and the store saves it.
    await recorder.handled(lastSeq);
    recorder.flush();
    try {
      await saver?.saveInput(callId, input, signal);
    } catch (error) {
      // An input that can't be saved stops the run as any other failed write does.
      writer.fail(error);
    }
    await writer.settled();
  });
}

/**
 * The interceptors of a turn: the harness's, the pipeline's gate, and a guard that refuses a model change inside a turn.
 * `isResume` says that the run starts with the calls that waited for a person.
 */
function interceptorsOf<H>(
  harness: Harness<H>,
  session: Session,
  { writer, saver }: Pick<TurnPlumbing, "writer" | "saver">,
  recorder: EventRecorder,
  hostContext: H | undefined,
  turnModel: Model,
  turnContext: TurnContext | undefined,
  { isResume = false }: { readonly isResume?: boolean } = {},
): Interceptors {
  // Until a resumed run first calls the model, it asks the gate only about calls that it then asks a person about again.
  let isBeforeFirstModelCall = isResume;
  const policySession = policySessionOf(session, harness, writer);
  const pipelineGate = harness.pipeline?.gate(async (event) => {
    // The model's message and the earlier results are queued first, so the gate's entries follow them in the log.
    recorder.flush();
    await writer.settled();
    const input = {
      session: policySession,
      hostContext,
      entries: await session.path(),
      sessionScope: sessionScope(session, harness),
    };
    return isBeforeFirstModelCall ? markNeedsPersonsYes(event, input) : input;
  });
  const gate =
    pipelineGate === undefined
      ? undefined
      : savingBeforeGate(
          withStickyAllowances(pipelineGate, harness, session, writer, recorder, hostContext),
          recorder,
          saver,
        );
  const appHooks = harness.interceptors ?? {};
  const { recheck } = harness;
  const isWaiting = waitsForAnswers(appHooks);
  const guard = recheck === undefined ? guardLostRecheck(appHooks) : undefined;
  // The context policy runs first, so it reads and indexes the run's own transcript, and the harness's hooks see its view.
  const joined = composeInterceptors(
    turnContext?.interceptors ?? {},
    guard?.appHooks ?? appHooks,
    gate ?? {},
    // On a resume, `recheckThrough()` asks it. It comes last, so it isn't asked about a call that policy denies.
    recheck !== undefined && isWaiting ? { beforeToolCall: () => ({ decision: "allow", recheck }) } : {},
  );
  const turn = { isWaiting, isAskingAgain: () => isBeforeFirstModelCall };
  const composed = guard?.refuseLoss(joined, turn) ?? joined;
  const inner = composed.beforeModelCall;
  const hooks: Interceptors = {
    ...composed,
    async beforeModelCall(event) {
      isBeforeFirstModelCall = false;
      const patch = await inner?.(event);
      if (
        patch !== undefined &&
        "model" in patch &&
        patch.model !== undefined &&
        refKey(patch.model.ref) !== refKey(turnModel.ref)
      ) {
        throw new HarnessError(
          "invalid_turn_options",
          "a hook changed the model inside a turn; set TurnOptions.model for the next turn so it is recorded",
        );
      }
      if (
        patch !== undefined &&
        "activeTools" in patch &&
        patch.activeTools !== undefined &&
        harness.ablation !== undefined
      ) {
        return { ...patch, activeTools: patch.activeTools.filter((name) => isToolEnabled(harness, name)) };
      }
      return patch;
    },
  };
  return loggingFirst(hooks, { writer, saver }, recorder);
}

type Ask = Extract<GateDecision, { decision: "ask" }>;
type Confirm = NonNullable<Extract<GateDecision, { decision: "allow" }>["confirm"]>;

/**
 * The pipeline's gate with the sticky allowances applied: a call the pipeline would ask about, and that a person's
 * earlier sticky `allow` covers, runs. The pipeline may ask at once, or right before the call, when it decides a call
 * that a lease covered again. A deny stays a deny, and the pipeline's own entry for the ask stays in the log beside the
 * entry that records the allowance. With approval cards, the call's card is built once more right before the call runs,
 * and a card that has changed asks a person after all.
 */
function withStickyAllowances<H>(
  gate: NonNullable<ReturnType<NonNullable<Harness<H>["pipeline"]>["gate"]>>,
  harness: Harness<H>,
  session: Session,
  writer: EntryWriter,
  recorder: EventRecorder,
  hostContext: H | undefined,
): Pick<Interceptors, "beforeToolCall"> {
  const toolOf = (event: ToolCallEvent) => harness.registry.get(event.tool)?.canonicalName ?? event.tool;
  const cardHashOf = (event: ToolCallEvent) =>
    currentCardHash(harness, { tool: toolOf(event), input: event.input, hostContext });
  /** Records the allowance that covers a call and gives the hash of the card it covers. Without one, `undefined`. */
  const recordSticky = async (
    event: ToolCallEvent,
    policyVersion: string | undefined,
  ): Promise<{ readonly cardHash: string | undefined } | undefined> => {
    recorder.flush();
    await writer.settled();
    const { callId, input } = event;
    let coveredHash: string | undefined;
    const covered = await findSticky(
      await session.path(),
      {
        tool: event.tool,
        input,
        policyVersion,
        cardHash: async () => {
          coveredHash = await cardHashOf(event);
          return coveredHash;
        },
      },
      harness.registry,
    );
    if (covered === undefined) return undefined;
    await writer.write("harness", await stickyDecision({ callId, tool: toolOf(event), input }, covered, policyVersion));
    return { cardHash: coveredHash };
  };
  /** The pipeline's `confirm`, whose ask gives way to a sticky allowance. */
  const confirmUnlessSticky =
    (event: ToolCallEvent, confirm: Confirm): Confirm =>
    async () => {
      const stop = await confirm();
      if (stop?.decision !== "ask") return stop;
      // The call is about to run, so the card that the allowance is matched with here is the current one.
      return (await recordSticky(event, stop.policyVersion)) === undefined ? stop : undefined;
    };
  /** The answer to a call the pipeline asks about at once: its own ask, or an allow when an allowance covers it. */
  const answerAsk = async (event: ToolCallEvent, decision: Ask): Promise<GateDecision> => {
    const { reason, policyVersion, recheck } = decision;
    const covered = await recordSticky(event, policyVersion);
    if (covered === undefined) return decision;
    const allow = { decision: "allow", reason: "a sticky allowance a person gave earlier covers this call" } as const;
    const again = recheck === undefined ? {} : { recheck };
    if (harness.approvalCard === undefined) return { ...allow, ...again };
    const ask = {
      decision: "ask" as const,
      ...(reason === undefined ? {} : { reason }),
      ...(policyVersion === undefined ? {} : { policyVersion }),
    };
    return {
      ...allow,
      ...again,
      // An earlier call of the step may have changed the card since.
      async confirm() {
        try {
          return (await cardHashOf(event)) === covered.cardHash ? undefined : ask;
        } catch {
          return ask; // Asking builds the card again, and denies a call whose card can't be built.
        }
      },
    };
  };
  return {
    async beforeToolCall(event) {
      // The pipeline's gate always has a `beforeToolCall`; a gate without one has nothing to ask.
      const decision = (await gate.beforeToolCall?.(event)) ?? { decision: "allow" as const };
      if (decision.decision === "ask") return answerAsk(event, decision);
      if (decision.decision === "deny" || decision.confirm === undefined) return decision;
      return { ...decision, confirm: confirmUnlessSticky(event, decision.confirm) };
    },
  };
}

/**
 * The harness's own observers, each held back on an approval request until the entries written so far are durable. An
 * observer that hears of a request can therefore always find its `approval_requested` entry in the log.
 */
function afterWrites(observers: readonly Observer[] | undefined, writer: EntryWriter): Observer[] {
  return (observers ?? []).map(
    (observer): Observer =>
      async (event) => {
        // Only a request needs its entry first, and `settled()` never rejects: a failed write is the writer's to report.
        if (event.type === "approval_request") await writer.settled();
        await observer(event);
      },
  );
}

/** The run options a turn sets only when it has a value, so a missing one leaves the SDK's default. */
type RunSettings<H> = Pick<
  TurnOptions<H>,
  | "clock"
  | "newId"
  | "hostContext"
  | "output"
  | "maxSteps"
  | "turnRetries"
  | "modelOptions"
  | "budgetUsd"
  | "onContextFill"
>;

/**
 * The run options that a turn, a resume and an overflow retry all pass. It reads the log for the call ids that the
 * session has used.
 */
async function sharedRunOptions<H>(
  session: Session,
  harness: Harness<H>,
  options: RunSettings<H>,
  history: readonly Message[] = [],
) {
  return {
    usedCallIds: await usedCallIds(session),
    ...(history.length === 0 ? {} : { history }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
    ...(options.newId === undefined ? {} : { idGenerator: options.newId }),
    ...(options.hostContext === undefined ? {} : { app: options.hostContext }),
    ...(options.output === undefined ? {} : { output: options.output }),
    ...(options.maxSteps === undefined ? {} : { maxSteps: options.maxSteps }),
    ...(options.turnRetries === undefined ? {} : { turnRetries: options.turnRetries }),
    ...(options.modelOptions === undefined ? {} : { modelOptions: options.modelOptions }),
    ...(options.budgetUsd === undefined ? {} : { budgetUsd: options.budgetUsd }),
    ...(harness.signer === undefined ? {} : { signer: harness.signer }),
    ...cardRunOption(harness),
    ...(harness.checkHandoff === undefined ? {} : { checkHandoff: harness.checkHandoff }),
    ...(harness.onHandoffEnd === undefined ? {} : { onHandoffEnd: harness.onHandoffEnd }),
  };
}

/** Waits for the run and for every queued write, and returns the result with where the log ends. */
async function settleTurn(
  handle: Run<unknown>,
  { writer, saver, outcomes }: Pick<TurnPlumbing, "writer" | "saver" | "outcomes">,
  session: Session,
): Promise<TurnResult> {
  let result: RunResult<unknown> | undefined;
  let runError: unknown;
  const settleLostRecheck = async () => {
    await writer.settled();
    const ranInRun = (callId: string) => outcomes.get(callId)?.ranInThisTurn === true;
    await settleFailedRun(await session.path(), (origin, body) => writer.write(origin, body as Body), ranInRun);
  };
  try {
    result = (await handle.result) as RunResult<unknown>;
  } catch (error) {
    runError = error;
    // A write that fails is the writer's failure, which is thrown below.
    if (isLostRecheck(error)) await settleLostRecheck().catch(() => undefined);
  }
  // A call can be decided after another one of its message has asked.
  if (result !== undefined && PAUSES.has(result.stopReason)) await saver?.saveNotes().catch(() => undefined);
  await writer.close();
  // A store failure is the cause of an aborted run, so it comes before the run's own error.
  const failed = writer.failure();
  if (failed !== undefined) throw failed.error;
  if (result === undefined) throw runError;
  return {
    ...result,
    sessionKey: session.key.sessionId,
    lastEntryId: session.head() as string,
    answer: answerOf(result.messages),
  };
}

/** What every turn and every resume needs. */
interface TurnPlumbing {
  /** A writer whose failure aborts the run. */
  readonly writer: EntryWriter;
  readonly signal: AbortSignal;
  readonly newId: () => string;
  /** What the run's calls did. */
  readonly outcomes: CallOutcomes;
  /** Which of the run's calls have started their tools. */
  readonly starts: ToolStarts;
  /** Saves what a receipt needs. `undefined` for a harness without receipts. */
  readonly saver: ReceiptSaver | undefined;
}

function turnPlumbing<H>(
  session: Session,
  harness: Pick<Harness<H>, "receipts">,
  options: { signal?: AbortSignal; clock?: Clock; newId?: () => string },
): TurnPlumbing {
  const stop = new AbortController();
  const signal = options.signal === undefined ? stop.signal : AbortSignal.any([options.signal, stop.signal]);
  const newId = options.newId ?? (() => globalThis.crypto.randomUUID());
  const writer = new EntryWriter(
    session,
    newId,
    options.clock === undefined ? () => new Date() : () => new Date((options.clock as Clock).now()),
    () => stop.abort(),
  );
  const saver = receiptSaverFor(session, harness, signal, writer.writeInOneGo);
  return { signal, newId, writer, outcomes: new Map(), starts: new ToolStarts(), saver };
}

/**
 * Runs one turn on a session and writes it to the log. The session must be open with a lock. The first turn of a new
 * session writes its header and `env_stamp`; a turn whose model or tools differ from the last recorded ones writes a
 * `loadout` first; the input blocks follow, and the run's events after them. The returned result is the SDK's, with the
 * session id and the id of the last entry the turn wrote. When the harness has a context policy and the run ends because
 * the provider said the request was too large, the policy compacts once and the turn goes on from the rebuilt context;
 * a second overflow ends the turn with that error.
 */
export async function runTurn<H = unknown>(
  session: Session,
  harness: Harness<H>,
  options: TurnOptions<H>,
): Promise<TurnResult> {
  refuseEd25519Signer(harness.signer);
  return recordedTurn(session, harness, options, () => runTurnWithCompletion(session, harness, options));
}

/** Runs a turn, or resumes one, and writes the missing receipts after it. The result then ends at the last of them. */
async function recordedTurn<H>(
  session: Session,
  harness: Harness<H>,
  options: RecordingOptions,
  turn: () => Promise<TurnResult>,
): Promise<TurnResult> {
  const result = await recordingReceipts(session, harness, options, turn);
  return harness.receipts === undefined ? result : { ...result, lastEntryId: session.head() as string };
}

/** Runs one turn with its overflow retry and its completion check. */
async function runTurnWithCompletion<H>(
  session: Session,
  harness: Harness<H>,
  options: TurnOptions<H>,
): Promise<TurnResult> {
  const settings = harness.ablation?.completionCheck === false ? undefined : options.completion;
  // The start state is taken before the turn writes anything, and with the turn's own signal, so an abort stops it.
  // It is taken for every turn, because whether the turn ends `done` is known only after the model has run.
  const start =
    settings === undefined ? undefined : await snapshotStart(settings, options.signal ?? new AbortController().signal);
  const result = await retryAfterOverflow(session, harness, options, await runTurnOnce(session, harness, options));
  if (settings === undefined || result.stopReason !== "done") return result;
  return recordCompletion(session, harness, settings, start, options, result);
}

/** Tells the app of an entry that the log lacks. An error of the app's own is ignored, because the turn is over. */
function reportLogError<H>(
  { onLogError }: Harness<H>,
  ...failure: Parameters<NonNullable<Harness<H>["onLogError"]>>
): void {
  try {
    const returned: unknown = onLogError?.(...failure);
    Promise.resolve(returned).catch(() => undefined);
  } catch {
    // The app's own report failed, and the turn must not.
  }
}

/**
 * Runs the completion check after a `done` turn and writes its entry. The result's stop reason is left as it is, and a
 * check that throws (a sandbox error, a disposed sandbox) is recorded as a failed entry instead of losing the result.
 */
async function recordCompletion<H>(
  session: Session,
  harness: Harness<H>,
  settings: CompletionSettings,
  start: CompletionStart | undefined,
  options: TurnOptions<H>,
  result: TurnResult,
): Promise<TurnResult> {
  const signal = options.signal ?? new AbortController().signal;
  let outcome: CompletionOutcome;
  try {
    outcome = await runCompletionCheck(settings, start, signal);
  } catch (error) {
    outcome = { checks: [], passed: false, flagged: [...(start?.failures ?? []), completionFailure(error)] };
  }
  const { writer } = turnPlumbing(session, harness, options);
  let entry: SessionEntry;
  try {
    entry = await writer.write("harness", { type: "completion_check", ...outcome });
  } catch (error) {
    // A failed append (a lost lock, a store conflict) must not turn a `done` turn into a rejection: the turn's own
    // entries are written, and the result stands without the check's entry.
    reportLogError(harness, error, { sessionId: session.key.sessionId, entry: "completion_check" });
    return result;
  }
  options.onCompletionCheck?.(entry);
  return { ...result, lastEntryId: entry.id };
}

/**
 * Settles what a crash left open and returns the session's path after it, so the log reads as a whole and the context
 * has no call without a result.
 */
async function settleAndReadPath<H>(session: Session, settling: Settling<H>): Promise<SessionEntry[]> {
  const path = await session.path();
  return (await settleOpenCalls(path, settling)) ? session.path() : path;
}

/** What it takes to settle a crash before a turn of `session` goes on. */
function settlingOf<H>(
  session: Session,
  harness: Harness<H>,
  { hostContext }: Pick<TurnOptions<H>, "hostContext">,
  { writer, signal }: Pick<ReturnType<typeof turnPlumbing>, "writer" | "signal">,
): Settling<H> {
  return {
    harness,
    write: (origin, body) => writer.write(origin, body as Body),
    headMoved: session.headMoved(),
    endSettings: { hostContext, signal },
  };
}

async function runTurnOnce<H = unknown>(
  session: Session,
  harness: Harness<H>,
  options: TurnOptions<H>,
): Promise<TurnResult> {
  const model = options.model ?? harness.model;
  const system = options.system ?? harness.system;
  const plumbing = turnPlumbing(session, harness, options);
  const { signal, newId, writer, outcomes, saver } = plumbing;
  // Tools change only here, between turns: a boundary registers what arrived since the last turn before the tools
  // are built, so nothing it does lands inside the run.
  const notices = await crossBoundaries(harness, signal);
  const tools = toolsOf(harness, options, plumbing);
  const settling = settlingOf(session, harness, options, plumbing);
  let path = await settleAndReadPath(session, settling);
  await recordLoadout(harness, writer, model, tools, path);
  const turnContext = contextFor(harness, session, model, options);
  const waiting = options.history === undefined ? unansweredCalls(path, true) : [];
  if (waiting.length > 0) {
    throw new HarnessError(
      "invalid_turn_options",
      `the session waits on tool calls with no result (${waiting.map((call) => call.callId).join(", ")}); resolve them before another turn, or pass history`,
    );
  }
  // The turn moves on from everything before it, so what a crash or an unanswered question left gets its receipt now.
  await writer.settled();
  await writeLeftBehind(session, harness, options);
  if (harness.receipts !== undefined) path = await session.path();
  // Between turns, before the input is written, the summary layer may replace an outgrown span with a summary. It
  // runs only once no call waits for a result, so a paused turn's own message is never in the span.
  if (
    options.history === undefined &&
    (await turnContext?.compact({ path, signal, append: (origin, body) => writer.write(origin, body) }))
  ) {
    path = await session.path();
  }
  const history = options.history ?? contextOf(path).messages;
  await writeInput(writer, options, newId, notices);
  // A notice counts as told only once it is in the log; a turn that failed before here tells it again next time.
  await writer.settled();
  if (writer.failure() === undefined) for (const boundary of harness.turnBoundaries ?? []) boundary.commitNotices?.();
  const input = withNotices(options.input, notices);
  const recorder = new EventRecorder(writer, harness as Harness<unknown>, system, newId, {
    session,
    mode: "run",
    outcomes,
    saver,
    spillOf: turnContext?.spillOf,
  });
  turnContext?.attach(attachment(writer, recorder));
  const observer: Observer = (event) => recorder.handle(event);
  const handle = run({
    model,
    system,
    input,
    tools,
    signal,
    interceptors: interceptorsOf(harness, session, plumbing, recorder, options.hostContext, model, turnContext),
    observers: [
      observer,
      ...afterWrites(harness.observers, writer),
      ...afterWrites(harness.ablation?.telemetry === false ? undefined : options.observers, writer),
    ],
    ...(await sharedRunOptions(session, harness, options, history)),
  });
  options.onRun?.(handle);
  return settleTurn(handle, plumbing, session);
}

/**
 * Re-runs from an entry: HEAD moves to `entryId` with a `checkout` entry, and a new turn follows it as a new branch of
 * the same log. The entries of the branch it left stay as they were. The entry must not leave a tool call without its
 * result, because that call never ran on the new branch.
 */
export async function rerunFrom<H = unknown>(
  session: Session,
  harness: Harness<H>,
  entryId: string,
  options: TurnOptions<H>,
): Promise<TurnResult> {
  const waiting = unansweredCalls(await session.path(entryId), true).map((call) => call.callId);
  if (waiting.length > 0) {
    throw new HarnessError(
      "invalid_turn_options",
      `entry ${entryId} follows tool calls with no result (${waiting.join(", ")}), so a re-run from it would send calls that never ran`,
    );
  }
  await session.checkout(entryId);
  return runTurn(session, harness, options);
}

/** One `approval_resolved` entry as written: the answer, and what it covers beyond its own call. */
export interface ResolutionRecord {
  readonly resolution: Resolution;
  readonly sticky?: "run" | "session";
  readonly allowance?: NonNullable<Extract<SessionEntry, { type: "approval_resolved" }>["allowance"]>;
  readonly groupId?: string;
  readonly quorum?: "pending";
}

/** What resuming a paused turn takes: the answers, and the same per-turn settings a turn has. */
export interface ResumeOptions<H = unknown> extends RunSettings<H> {
  /** The answers the SDK checks and applies: one per request whose answer is settled. */
  readonly resolutions: readonly Resolution[];
  /**
   * The `approval_resolved` entries to write before the run, with what each covers. Left out, each resolution is
   * written as it is. A request a quorum still waits on has a record here and no resolution.
   */
  readonly records?: readonly ResolutionRecord[];
  /**
   * The caller's app data. A request bound to app data when it paused runs only when the resume passes the same value,
   * so this is the caller's identity. The tools are the paused turn's, from the log. The model is the harness's, or
   * `model`, and one that differs from the paused turn's is recorded as a `loadout`. Pass the turn's `maxSteps`,
   * `output`, `turnRetries` and `modelOptions` again, because the log does not hold them.
   */
  readonly hostContext?: H;
  /** The model the resumed turn runs on, in place of the harness's. */
  readonly model?: Model;
  /** Aborts the resumed turn. */
  readonly signal?: AbortSignal;
  /** Called with the resumed run as soon as it starts, so a caller can `steer()`, `followUp()` or abort it. */
  readonly onRun?: (run: Run<unknown>) => void;
  /** Observers for this resume alone, as `TurnOptions.observers`. */
  readonly observers?: readonly Observer[];
  /** Runs the calls of `client_request` tools, as `TurnOptions.clientTool`. */
  readonly clientTool?: ClientToolRunner;
}

/**
 * The resume's policy check: the pipeline decides the call again, so a deny written after the pause wins. Unless it
 * denies the call, the app's own `recheck` is asked too.
 */
function recheckThrough<H>(
  session: Session,
  harness: Harness<H>,
  writer: EntryWriter,
  recorder: EventRecorder,
  hostContext: H | undefined,
): Recheck {
  return async (pending, input) => {
    // The earlier results and decisions are queued first, so the pipeline reads a log that holds them.
    recorder.flush();
    await writer.settled();
    const entries = await session.path();
    const policy: PolicyInput = {
      session: policySessionOf(session, harness, writer),
      hostContext,
      entries,
      sessionScope: sessionScope(session, harness),
    };
    const decision = await harness.pipeline?.decide(
      // A copy, so that a hook of the pipeline can't change what the app's `recheck` sees.
      { callId: pending.callId, tool: pending.tool, input: structuredClone(input), initiator: "model" },
      hasPersonsYes(entries, pending.id) ? markNeedsPersonsYes(pending, policy) : policy,
    );
    // The call was approved, so a question the pipeline would ask again doesn't stop it; a deny does.
    if (decision?.decision === "deny") return { deny: decision.reason };
    return harness.recheck === undefined ? "allow" : harness.recheck(pending, input);
  };
}

/**
 * Resumes a paused turn from the log alone. The context, with its waiting requests, is rebuilt before anything is
 * written; each resolution is then written as an `approval_resolved` entry, and `continueRun()` verifies the requests
 * against the harness's signer. Each approved call goes through the permission pipeline again first, and a deny now
 * turns the approval into a denial.
 */
export async function resumeTurn<H = unknown>(
  session: Session,
  harness: Harness<H>,
  options: ResumeOptions<H>,
): Promise<TurnResult> {
  if (harness.signer === undefined) {
    throw new HarnessError("approval_unavailable", "the harness has no signer, so no approval can be checked");
  }
  refuseEd25519Signer(harness.signer);
  const { signer } = harness;
  return recordedTurn(session, harness, options, () => resumeSignedTurn(session, { ...harness, signer }, options));
}

/** What a resume continues from: the log and its context. Throws for an answer to a request that doesn't wait. */
async function pausedTurnOf<H>(
  session: Session,
  settling: Settling<H>,
  resolutions: readonly Resolution[],
): Promise<{ readonly path: readonly SessionEntry[]; readonly context: Context }> {
  const path = await session.path();
  const context = contextOf(path);
  const waiting = new Set((context.pending ?? []).map((request) => request.id));
  const answered = new Set<string>();
  for (const resolution of resolutions) {
    if (answered.has(resolution.requestId)) {
      throw new HarnessError("approval_not_pending", `request ${resolution.requestId} is answered twice in one resume`);
    }
    answered.add(resolution.requestId);
    if (!waiting.has(resolution.requestId)) {
      throw new HarnessError("approval_not_pending", `no request ${resolution.requestId} is waiting in this session`);
    }
  }
  // The run refuses a call that has no result and that no request waits for.
  const isSettled = await settleCutOffCalls(path, waiting, settling);
  // The answers are logged before the resumed turn starts. Without this end, an answer that a crash left there would read
  // as one that the crashed turn got and acted on.
  const isClosed = !session.headMoved() && (await closeTurn(path, settling.write, 0));
  if (!isSettled && !isClosed) return { path, context };
  const settled = await session.path();
  return { path: settled, context: contextOf(settled) };
}

/** Resumes a turn on a harness that can check its approvals. */
async function resumeSignedTurn<H>(
  session: Session,
  harness: Harness<H> & { readonly signer: ApprovalSigner },
  options: ResumeOptions<H>,
): Promise<TurnResult> {
  const plumbing = turnPlumbing(session, harness, options);
  const { signal, newId, writer, outcomes, saver } = plumbing;
  const settling = settlingOf(session, harness, options, plumbing);
  const { path, context } = await pausedTurnOf(session, settling, options.resolutions);
  // The paused turn's tools: the latest `loadout` names them, and one the registry has lost stops the resume.
  const names = path.findLast((entry) => entry.type === "loadout");
  const toolOptions = {
    ...(names?.type === "loadout" ? { tools: names.tools } : {}),
    ...(options.hostContext === undefined ? {} : { hostContext: options.hostContext }),
    ...(options.clientTool === undefined ? {} : { clientTool: options.clientTool }),
  };
  const tools = toolsOf(harness, toolOptions, plumbing);
  for (const [callId, runs] of askedCallRuns(path)) outcomes.set(callId, runs);
  await saver?.noteShownIn(path);
  const records = options.records ?? options.resolutions.map((resolution) => ({ resolution }));
  for (const record of records) await writer.write("user", { type: "approval_resolved", ...record });
  const model = options.model ?? harness.model;
  await recordLoadout(harness, writer, model, tools, path);
  const turnContext = contextFor(harness, session, model, options);
  const recorder = new EventRecorder(writer, harness as Harness<unknown>, context.system, newId, {
    session,
    mode: "continue",
    outcomes,
    saver,
    spillOf: turnContext?.spillOf,
  });
  turnContext?.attach(attachment(writer, recorder));
  const interceptors = interceptorsOf(harness, session, plumbing, recorder, options.hostContext, model, turnContext, {
    isResume: true,
  });
  const handle = continueRun(context, {
    model,
    tools,
    resolutions: [...options.resolutions],
    recheck: recheckThrough(session, harness, writer, recorder, options.hostContext),
    signer: harness.signer,
    signal,
    interceptors: withCallsThatRan(interceptors, callsThatRan(path)),
    observers: [
      (event: AgentEvent) => recorder.handle(event),
      ...afterWrites(harness.observers, writer),
      ...afterWrites(harness.ablation?.telemetry === false ? undefined : options.observers, writer),
    ],
    ...(await sharedRunOptions(session, harness, options)),
  });
  options.onRun?.(handle);
  return settleTurn(handle, plumbing, session);
}

/**
 * Layer 5: after a run that ended because the request was too large, asks the context policy to compact once and
 * goes on from the rebuilt context with `continueRun()`, which asks the model again because the gateway leaves the
 * failed response out of the request. Only one retry is made, so a second overflow is the turn's result.
 */
async function retryAfterOverflow<H>(
  session: Session,
  harness: Harness<H>,
  options: TurnOptions<H>,
  first: TurnResult,
): Promise<TurnResult> {
  if (
    harness.ablation?.context.overflow_retry === false ||
    first.stopReason !== "error" ||
    first.error.kind !== "overflow" ||
    options.history !== undefined
  ) {
    return first;
  }
  const model = options.model ?? harness.model;
  const turnContext = contextFor(harness, session, model, options, true);
  if (turnContext === undefined) return first;
  // The retry has what the first attempt left of `maxSteps`; with none left there is nothing to retry into.
  const stepsLeft = options.maxSteps === undefined ? undefined : options.maxSteps - first.steps;
  if (stepsLeft !== undefined && stepsLeft < 1) return first;
  const plumbing = turnPlumbing(session, harness, options);
  const { signal, newId, writer, outcomes, saver } = plumbing;
  // The first run has ended: a steer sent now waits for the retry's run.
  options.onOverflowRetry?.();
  let compacted: boolean;
  try {
    compacted = await turnContext.onOverflow({
      path: await session.path(),
      signal,
      append: (origin, body) => writer.write(origin, body),
    });
  } catch (error) {
    // An abort during the summary call ends the turn as aborted, not as the overflow it was trying to cure.
    if (signal.aborted) return { ...withoutError(first), stopReason: "aborted", lastEntryId: session.head() as string };
    throw error;
  }
  await writer.settled();
  // A summary call that was made and rejected wrote its usage entry, so the log ends later than the first result says.
  if (!compacted) return { ...first, lastEntryId: session.head() as string };
  const context = contextOf(await session.path());
  const recorder = new EventRecorder(writer, harness as Harness<unknown>, context.system, newId, {
    session,
    mode: "continue",
    outcomes,
    saver,
    spillOf: turnContext.spillOf,
  });
  turnContext.attach(attachment(writer, recorder));
  const retryOptions = stepsLeft === undefined ? options : { ...options, maxSteps: stepsLeft };
  const handle = continueRun(context, {
    model,
    tools: toolsOf(harness, options, plumbing),
    resolutions: [],
    signal,
    interceptors: interceptorsOf(harness, session, plumbing, recorder, options.hostContext, model, turnContext),
    observers: [
      (event: AgentEvent) => recorder.handle(event),
      ...afterWrites(harness.observers, writer),
      ...afterWrites(harness.ablation?.telemetry === false ? undefined : options.observers, writer),
    ],
    ...(await sharedRunOptions(session, harness, retryOptions)),
  });
  options.onRun?.(handle);
  const retried = await settleTurn(handle, plumbing, session);
  // The turn's result counts both attempts: what the first one spent and the steps it took.
  return {
    ...retried,
    steps: first.steps + retried.steps,
    usage: addUsage(first.usage, retried.usage),
    cost: addCost(first.cost, retried.cost),
  };
}

/** A result without its `error`, for a turn that was cut short before the error mattered. */
function withoutError(result: TurnResult): TurnResult {
  const { error: _error, ...rest } = result as TurnResult & { error?: unknown };
  return rest as TurnResult;
}
