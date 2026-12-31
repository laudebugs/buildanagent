/**
 * The open writes of a run: the earlier calls that may have taken effect, because their outcome is `unknown` or
 * `partial`. `settled` says when that is already known. A call that throws, or that only says that it failed, counts as
 * `unknown`. The next call of the same tool may repeat one, so the loop asks here before it lets that call run.
 */
import { frozenCopy } from "./freeze.js";
import type { ToolDefinition } from "./tools/types.js";
import { canonicalJson } from "./vendor/agent-safety/hash.js";
import type { WriteOutcome, WriteOutcomeOf } from "./vendor/agent-safety/outcome.js";

type AnyTool = ToolDefinition<unknown, unknown>;
type OpenOutcome = WriteOutcomeOf<"unknown"> | WriteOutcomeOf<"partial">;

/** An earlier call that may have taken effect, in whole or in part. `settled` says when that is already known. */
export interface OpenWrite {
  /** The id of the call. Its effect key is made from this id. */
  readonly callId: string;
  /** The tool's name. */
  readonly tool: string;
  /**
   * The input that the call ran with. Absent when it has no JSON form, such as one that holds a `Date`. The arguments
   * that the model sent are then in the transcript, under `callId`.
   */
  readonly input?: unknown;
  /** `unknown`: nobody knows whether it took effect. `partial`: only a part of it did. */
  readonly outcome: OpenOutcome["kind"];
  /** What the tool says about a retry. `same_key` means that the same input is safe under the same effect key. */
  readonly retry: OpenOutcome["retry"];
  /** The effects that hold, as the tool listed them. */
  readonly applied?: readonly string[];
  /** When the call started, as an ISO 8601 timestamp. */
  readonly at: string;
  /**
   * Set when something has settled this write, and it is kept for the calls that the model planned without knowing.
   * `found`: a look-up found it in effect, but no result has told the model, because the call that asked still waits for
   * a person. The next call that may repeat the write is stopped. `told`: a result has told the model of that.
   * `retried`: a retry under this write's effect key went through, so an identical call gets the same key. A write that
   * is `told` or `retried` leaves the list once every call of the message has its result. Absent for a write that nothing
   * has settled.
   */
  readonly settled?: "found" | "told" | "retried";
}

/** How a tool's `execute` ended. */
export type RunEnd =
  | { readonly kind: "threw" }
  | { readonly kind: "returned"; readonly isError: boolean; readonly outcome?: WriteOutcome };

/** One call that ran. */
export interface WriteRun {
  readonly tool: AnyTool;
  /** The id that the call's effect key is made from: for a retry under an earlier call's key, the earlier call's id. */
  readonly callId: string;
  readonly input: unknown;
  readonly startedAt: string;
  readonly ended: RunEnd;
}

/** The open writes that a new call may repeat. */
export interface PossibleRepeats {
  readonly writes: readonly OpenWrite[];
  /** What the tool's own `safeToRepeat` threw. The writes it failed for are in `writes`. */
  readonly ruleError?: unknown;
}

/** Whether a call of `tool` with an unknown or partial outcome has to be settled before the tool runs again. */
function isProtected({ effect }: AnyTool): boolean {
  return effect !== undefined && effect.businessKey === undefined && effect.safeToRepeat !== true;
}

const hasFailed = (ended: RunEnd): boolean => ended.kind === "threw" || ended.isError;

const isOpen = (outcome: WriteOutcome): outcome is OpenOutcome =>
  outcome.kind === "unknown" || outcome.kind === "partial";

/**
 * What an open write records of how its run ended, or `undefined` when the outcome isn't open. A failure without an
 * outcome is `unknown`, because the request may have gone out before it failed.
 */
function openOutcomeOf(ended: RunEnd): Pick<OpenWrite, "outcome" | "retry" | "applied"> | undefined {
  const outcome = ended.kind === "threw" ? undefined : ended.outcome;
  if (outcome === undefined) return hasFailed(ended) ? { outcome: "unknown", retry: "reconcile_first" } : undefined;
  if (!isOpen(outcome)) return undefined;
  const { kind, retry, applied } = outcome;
  return { outcome: kind, retry, ...(applied.length === 0 ? {} : { applied }) };
}

/**
 * Whether a run whose own outcome isn't open settles the write that it retried. One that changed nothing doesn't: the
 * earlier try under the same key may still have taken effect.
 */
function isSettledBy(ended: RunEnd): boolean {
  return ended.kind === "returned" && ended.outcome?.kind !== "not_applied";
}

/** Whether an input stays what it is on its way through JSON, so that it can be stored and signed. */
export function hasJsonForm(input: unknown): boolean {
  try {
    canonicalJson(input);
    return true;
  } catch {
    return false;
  }
}

/** Whether two inputs have one canonical JSON form. An input without such a form equals none. */
export function isSameInput(first: unknown, second: unknown): boolean {
  try {
    return canonicalJson(first) === canonicalJson(second);
  } catch {
    return false;
  }
}

/** The open writes of one run, by the id that each one's effect key is made from. */
export class OpenWrites {
  readonly #writes = new Map<string, OpenWrite>();
  /** The inputs of this run's own calls that have no JSON form, by the call's id. */
  readonly #unstoredInputs = new Map<string, unknown>();
  /**
   * The ids of the writes that a person's yes to one call has settled. Until the message ends, each still holds the other
   * calls that may repeat it, because the yes wasn't about them.
   */
  readonly #settledByYes = new Set<string>();

  /** `earlier` holds the open writes that the run starts with. */
  constructor(earlier: readonly OpenWrite[] = []) {
    for (const write of earlier) this.#writes.set(write.callId, write);
  }

  /** Records how a call ended: it leaves an open write, or settles the one that it retried. */
  note({ tool, callId, input, startedAt, ended }: WriteRun): void {
    if (!isProtected(tool)) return;
    const open = openOutcomeOf(ended);
    if (open !== undefined) {
      const { at = startedAt, settled } = this.#writes.get(callId) ?? {};
      const stored = hasJsonForm(input) ? { input: frozenCopy(input) } : {};
      if (!("input" in stored)) this.#unstoredInputs.set(callId, frozenCopy(input));
      const kept = settled === undefined ? {} : { settled };
      this.#writes.set(callId, { callId, tool: tool.name, ...stored, ...open, at, ...kept });
      // The person allowed an earlier try, and nobody knows how this one ended.
      this.#settledByYes.delete(callId);
    } else if (isSettledBy(ended)) {
      this.#mark([callId], "retried");
    }
  }

  /** The input that an earlier call ran with, or `undefined` when an earlier run couldn't store it. */
  inputOf(write: OpenWrite): { readonly value: unknown } | undefined {
    if (write.input !== undefined) return { value: write.input };
    const { callId } = write;
    return this.#unstoredInputs.has(callId) ? { value: this.#unstoredInputs.get(callId) } : undefined;
  }

  /**
   * The writes of `tool` that may hold a call, in the order in which they were made. None for a tool that may repeat its
   * writes.
   */
  ofTool(tool: AnyTool): readonly OpenWrite[] {
    return isProtected(tool) ? this.all().filter((write) => write.tool === tool.name) : [];
  }

  /** The open writes that a call of `tool` with `input` may repeat, in the order in which they were made. */
  repeatedBy(tool: AnyTool, input: unknown): PossibleRepeats {
    const sameTool = this.ofTool(tool);
    const rule = tool.effect?.safeToRepeat;
    if (typeof rule !== "function") return { writes: sameTool };
    let failure: { readonly ruleError: unknown } | undefined;
    const writes = sameTool.filter((write) => {
      const first = this.inputOf(write);
      if (first === undefined) return true;
      try {
        return rule(first.value, frozenCopy(input)) !== true;
      } catch (ruleError) {
        failure = { ruleError };
        return true;
      }
    });
    return { writes, ...failure };
  }

  /**
   * The one of `writes` whose key a call with `input` may retry under. Every write with that same input must allow it,
   * because the call may repeat any of them, and a key protects only its own write. One that such a retry has settled
   * allows it whatever its tool said before.
   */
  sameKeyRetryOf(writes: readonly OpenWrite[], input: unknown): OpenWrite | undefined {
    const identical = writes.filter((write) => isSameInput(write.input, input));
    const allAllowIt = identical.every(
      (write) => this.isRetried(write) || (write.retry === "same_key" && !this.isFound(write)),
    );
    return allAllowIt ? identical[0] : undefined;
  }

  /** The list's own entry for `write`, which is another object once a call has changed it. */
  current({ callId }: OpenWrite): OpenWrite | undefined {
    return this.#writes.get(callId);
  }

  /** Replaces open writes with what a look-up learned of them. One that has left the list stays away. */
  update(writes: readonly OpenWrite[]): void {
    for (const write of writes) if (this.#writes.has(write.callId)) this.#writes.set(write.callId, write);
  }

  /** Forgets the open writes of these calls, because a person or a look-up has settled them. */
  forget(callIds: readonly string[]): void {
    for (const callId of callIds) {
      this.#writes.delete(callId);
      this.#settledByYes.delete(callId);
    }
  }

  /** Settles the writes that a person allowed a call to repeat, but none that was found since: they didn't know of it. */
  settleAllowed(callIds: Iterable<string>): void {
    for (const callId of callIds) {
      const write = this.#writes.get(callId);
      if (write !== undefined && write.settled === undefined) this.#settledByYes.add(callId);
    }
  }

  /** Whether a person's yes to one call has settled the write, so that it holds only the message's other calls. */
  isSettledByYes({ callId }: OpenWrite): boolean {
    return this.#settledByYes.has(callId);
  }

  /**
   * Marks writes that a look-up found in effect. Each stays open until the model has read of it, so that a call that
   * repeats it is stopped.
   */
  markFound(callIds: readonly string[]): void {
    this.#mark(callIds, "found");
  }

  /** Marks found writes that the result of a stopped call names. */
  markTold(callIds: readonly string[]): void {
    this.#mark(callIds, "told");
  }

  /** Marks how writes were settled. The first way stays, except that a found write can become `told`. */
  #mark(callIds: readonly string[], settled: NonNullable<OpenWrite["settled"]>): void {
    for (const callId of callIds) {
      const write = this.#writes.get(callId);
      if (write === undefined) continue;
      const isNews = write.settled === undefined || (write.settled === "found" && settled === "told");
      if (!isNews) continue;
      this.#writes.set(callId, { ...write, settled });
      this.#settledByYes.delete(callId);
    }
  }

  // The list is asked, not `write`, which may have been read from it before the write was settled.
  #settledOf({ callId }: OpenWrite): OpenWrite["settled"] {
    return this.#writes.get(callId)?.settled;
  }

  /** Whether a look-up has found the write in effect. */
  isFound(write: OpenWrite): boolean {
    const settled = this.#settledOf(write);
    return settled === "found" || settled === "told";
  }

  /** Whether a retry under the write's own effect key has settled it. */
  isRetried(write: OpenWrite): boolean {
    return this.#settledOf(write) === "retried";
  }

  /**
   * Forgets the settled writes that the model has read of, and those that a yes has settled, once every call that it
   * planned without knowing has its result. A found write that no result named stays, because nothing would stop a call that repeats it.
   */
  forgetSettled(): void {
    const isDone = (write: OpenWrite) =>
      write.settled === "told" || write.settled === "retried" || this.isSettledByYes(write);
    this.forget(
      this.all()
        .filter(isDone)
        .map(({ callId }) => callId),
    );
  }

  /** Every write that may hold a call, in the order in which they were made. */
  all(): readonly OpenWrite[] {
    return [...this.#writes.values()];
  }

  /** Every write of `all()` that no person's yes has settled. */
  list(): readonly OpenWrite[] {
    return this.all().filter((write) => !this.isSettledByYes(write));
  }
}
