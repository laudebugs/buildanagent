// The T81a classifier: whether one run of a listing finished, under the go/no-go rule the owner confirmed on
// 2026-11-29, and if not, why. A run finishes when the model calls at least one tool, every tool call parses and
// matches its tool's schema, every tool runs, and the model gives a final answer within the example's step cap. The
// example's own checks do not count. Every listing's scripted loop calls a tool, so an answer with no tool call is the
// model guessing what a tool would return, and counts as `no-tool-call` (the owner's ruling, 2026-11-29).
//
// The rule is applied to the measured chain (example-shims/sdk.ts): the example's first loop, its continueRun()
// resumptions and the loops started inside them. A run can fail in several ways at once, so the classifier names
// every mode it sees and reports the first in `FAILURE_ORDER` as the run's outcome: a timeout or a runtime error
// says the loop never ran to its end, and a bad call says more about the model than where the loop stopped.
//
// A call the example's own gate denied is not a failure (the owner's ruling, 2026-11-29): the call did what the
// example's policy said, and the result text says so, so the run is judged on what the model did next. A run that ends
// paused for an approval the example never gives ends without a final answer, and counts as `no-final-answer`.
import type { ExchangeRecord, LoopRecord } from "./protocol.js";

/** Why a run did not finish. */
export type FailureMode =
  | "timeout"
  | "runtime-error"
  | "unparseable-call"
  | "unknown-tool"
  | "schema-mismatch"
  | "tool-error"
  | "step-cap"
  | "no-tool-call"
  | "no-final-answer";

/** Every failure mode, the one reported as a run's outcome first. */
export const FAILURE_ORDER: readonly FailureMode[] = [
  "timeout",
  "runtime-error",
  "unparseable-call",
  "unknown-tool",
  "schema-mismatch",
  "tool-error",
  "step-cap",
  "no-tool-call",
  "no-final-answer",
];

/** What the classifier reads of a run. */
export interface RunObservation {
  readonly timedOut: boolean;
  /** The loops of the measured chain, in the order they started. */
  readonly loops: readonly LoopRecord[];
  readonly exchanges: readonly ExchangeRecord[];
  /** Why the example threw before its measured chain ended, when it did. */
  readonly exampleError?: string;
}

/** A run's outcome: finished, or the failure that decided it, every mode seen, and a line that says why. */
export interface Classification {
  readonly outcome: "finished" | FailureMode;
  readonly modes: readonly FailureMode[];
  readonly detail: string;
}

// The SDK's texts for a call it refused, from DEFAULTS.toolErrors in packages/sdk/src/defaults.ts, and a gate's.
const UNKNOWN_TOOL = /^There is no tool named /;
const INVALID_INPUT = /^The arguments for tool ".*" are invalid:/;
const DENIED = /^Tool call ".*" was (denied|approved, but current policy now denies it)/;

/** The mode a tool result shows, if it shows one. */
function toolMode(result: { readonly isError: boolean; readonly text: string }): FailureMode | undefined {
  if (!result.isError) return undefined;
  if (UNKNOWN_TOOL.test(result.text)) return "unknown-tool";
  if (INVALID_INPUT.test(result.text)) return "schema-mismatch";
  if (DENIED.test(result.text)) return undefined;
  return "tool-error";
}

/** The mode the chain's last top-level loop ended in, if it did not end with a final answer. */
function endMode(last: LoopRecord | undefined): { mode?: FailureMode; why: string } {
  if (last === undefined) return { mode: "runtime-error", why: "the example started no loop" };
  if (last.error !== undefined || last.stopReason === "error") {
    return { mode: "runtime-error", why: last.error ?? "the loop ended with an error" };
  }
  if (last.stopReason === undefined) return { mode: "runtime-error", why: "the loop never ended" };
  if (last.stopReason === "max_steps") return { mode: "step-cap", why: `stopped at the cap of ${last.maxSteps} steps` };
  if (last.stopReason !== "done") return { mode: "no-final-answer", why: `the loop ended ${last.stopReason}` };
  const answered = last.hasOutput === true || (last.finalText ?? "").trim() !== "";
  return answered ? { why: "" } : { mode: "no-final-answer", why: "the loop ended done with no text and no output" };
}

/** Classifies one run. */
export function classifyRun(run: RunObservation): Classification {
  const modes = new Set<FailureMode>();
  const why: string[] = [];
  if (run.timedOut) {
    modes.add("timeout");
    why.push("the run timed out");
  }
  if (run.exampleError !== undefined) {
    modes.add("runtime-error");
    why.push(run.exampleError);
  }
  for (const exchange of run.exchanges) {
    if (exchange.error !== undefined) {
      modes.add("runtime-error");
      why.push(exchange.error);
    }
    if (exchange.parseError !== undefined) {
      modes.add("unparseable-call");
      why.push(exchange.parseError);
    }
  }
  for (const loop of run.loops) {
    for (const result of loop.toolResults ?? []) {
      const mode = toolMode(result);
      if (mode === undefined) continue;
      modes.add(mode);
      why.push(`${result.name}: ${result.text.split("\n")[0]}`);
    }
  }
  // A call that failed to parse was still an attempt to call a tool, so only a run with neither is a guess.
  const neverCalled = run.exchanges.every((exchange) => exchange.toolCalls === 0 && exchange.parseError === undefined);
  if (!run.timedOut && neverCalled) {
    modes.add("no-tool-call");
    why.push("the model never called a tool");
  }
  if (!run.timedOut) {
    const chain = run.loops.filter((loop) => !loop.nested);
    // A loop the example resumed after its step cap still hit the cap, so every top-level loop counts, not only the last.
    for (const loop of chain.slice(0, -1)) {
      if (loop.stopReason !== "max_steps") continue;
      modes.add("step-cap");
      why.push(`stopped at the cap of ${loop.maxSteps} steps`);
    }
    const end = endMode(chain.at(-1));
    if (end.mode !== undefined) {
      modes.add(end.mode);
      why.push(end.why);
    }
  }
  const ordered = FAILURE_ORDER.filter((mode) => modes.has(mode));
  return { outcome: ordered[0] ?? "finished", modes: ordered, detail: [...new Set(why)].join("; ").slice(0, 600) };
}
