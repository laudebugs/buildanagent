/**
 * Decides a call that may repeat an open write. The tool looks the earlier write up when it can; otherwise a person
 * decides, or the call is refused when nobody can be asked. An identical retry that the tool calls safe runs under the
 * earlier call's effect key.
 */
import { fillTemplate, SDK_DEFAULTS } from "./defaults.js";
import type { OpenWrite, OpenWrites } from "./open-writes.js";
import { withOutcome } from "./tools/outcome.js";
import type { ToolContext, ToolDefinition, ToolResult } from "./tools/types.js";
import { type WriteOutcome, writeOutcome } from "./vendor/agent-safety/outcome.js";

type AnyTool = ToolDefinition<unknown, unknown>;

const REPEATS = SDK_DEFAULTS.repeats;

/** What a call that may repeat an open write has to do. `ruleError` is what the tool's own `safeToRepeat` threw. */
export type RepeatDecision = { readonly ruleError?: unknown } & (
  | { readonly kind: "run" }
  /** The call runs under the effect key of `write`, which stays open until the call has ended. */
  | { readonly kind: "same_key"; readonly write: OpenWrite }
  /** The look-up showed that none of the writes is in effect, so the call runs. */
  | { readonly kind: "not_in_effect"; readonly writes: readonly OpenWrite[] }
  /** The look-up found these writes in effect, so the call doesn't run. */
  | { readonly kind: "found"; readonly writes: readonly OpenWrite[] }
  /** A person has to decide about these writes. */
  | { readonly kind: "unresolved"; readonly writes: readonly OpenWrite[] }
  /** The run was aborted during the look-up, so the call doesn't run. */
  | { readonly kind: "aborted" }
);

/** What a look-up needs of the run around it. */
export interface LookUpRun {
  /** The context that the earlier call `callId` had, with a signal of the look-up's own. */
  contextOf(callId: string, signal: AbortSignal): ToolContext;
  /** The run's signal. */
  readonly signal: AbortSignal;
}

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

/** Looks one write up. A look-up that fails, or that outlasts its limit or the run, leaves the write open. */
async function lookUp(tool: AnyTool, write: OpenWrite, { contextOf, signal: runSignal }: LookUpRun): Promise<Finding> {
  const stillOpen: Finding = { kind: "open", write };
  const effect = tool.effect;
  // A signal that has fired already sends no event, so the look-up below would wait for its limit.
  if (effect?.lookUp === undefined || runSignal.aborted) return stillOpen;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), effect.lookUpTimeoutMs ?? REPEATS.lookUpTimeoutMs);
  const signal = AbortSignal.any([runSignal, limit.signal]);
  try {
    const stopped = new Promise<Finding>((resolve) => {
      signal.addEventListener("abort", () => resolve(stillOpen), { once: true });
    });
    const answered = Promise.resolve(effect.lookUp(write.input, contextOf(write.callId, signal)));
    return await Promise.race([answered.then((returned) => findingOf(write, returned)), stopped]);
  } catch {
    return stillOpen;
  } finally {
    clearTimeout(timer);
  }
}

/** Decides a call of `tool` with `input`, and settles in `open` each write that a look-up settled. */
export async function decideRepeat(
  open: OpenWrites,
  { tool, input }: { readonly tool: AnyTool; readonly input: unknown },
  run: LookUpRun,
): Promise<RepeatDecision> {
  const { writes, ...rule } = open.repeatedBy(tool, input);
  if (writes.length === 0) return { kind: "run" };
  const retried = open.sameKeyRetryOf(tool.name, input);
  if (retried !== undefined) return { kind: "same_key", write: retried };

  const findings = await Promise.all(writes.map((write) => lookUp(tool, write, run)));
  if (run.signal.aborted) return { kind: "aborted" };
  const withFinding = (kind: Finding["kind"]) => writes.filter((_, index) => findings[index]?.kind === kind);
  const found = withFinding("in_effect");
  const undone = withFinding("not_in_effect");
  open.settle([...found, ...undone].map(({ callId }) => callId));
  const unresolved = findings.flatMap((finding) => (finding.kind === "open" ? [finding.write] : []));
  open.update(unresolved);

  if (found.length > 0) return { kind: "found", writes: found, ...rule };
  if (unresolved.length > 0) return { kind: "unresolved", writes: unresolved, ...rule };
  return { kind: "not_in_effect", writes: undone, ...rule };
}

/** Why a person is asked about a call that may repeat `writes`, which are open writes of one tool. */
export function repeatReason(writes: readonly OpenWrite[]): string {
  const { unknown, partial, partialWithEffects, several } = REPEATS.reasons;
  const [write] = writes;
  const tool = write?.tool ?? "";
  if (write === undefined || writes.length > 1) return fillTemplate(several, { tool, count: String(writes.length) });
  if (write.outcome === "unknown") return fillTemplate(unknown, { tool });
  if (write.applied === undefined) return fillTemplate(partial, { tool });
  // A request can't be signed with a reason that isn't well formed, and these texts are the tool's.
  return fillTemplate(partialWithEffects, { tool, applied: write.applied.join("; ").toWellFormed() });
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

/** The result of a call that did not run, because the look-up found the earlier write in effect. */
export function foundResult(tool: string): ToolResult {
  const { currentState, next } = REPEATS.found;
  const outcome = writeOutcome({
    kind: "not_applied",
    operation: tool,
    retry: "new_operation_only",
    reason: "FIRST_WRITE_FOUND",
    currentState: fillTemplate(currentState, { tool }),
    next: fillTemplate(next, { tool }),
  });
  return withOutcome(tool, { content: [], outcome });
}

/** What the model reads before the result of a call that ran after a look-up. */
export function notInEffectText(tool: string): string {
  return fillTemplate(REPEATS.notInEffect, { tool });
}
