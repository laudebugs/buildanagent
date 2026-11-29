// The spike's stand-in for `@buildanagent/sdk`, as the examples and their helpers import it. Everything passes through
// except run() and continueRun(), which report each loop to the run: what it was given, how it ended and the tool
// results it sent back. They also pass the run's abort signal, so a timeout stops the measured loop.
//
// The measured chain is the first loop the example starts, together with the continueRun() calls that resume it from
// an approval pause, and every loop started while one of those runs, such as a subagent's. Once it has ended, the run
// admits no new loop, and run() throws instead, which ends the example: its later loops replay other parts of the
// scripted exchange, such as a one-step cap that only a script can meet.
import * as sdk from "@buildanagent/sdk";
import { SDK_DEFAULTS } from "../../../../../packages/sdk/src/defaults.js";
import { type LoopEnd, SPIKE_STOP, type ToolOutcome } from "../protocol.js";
import { spikeRun } from "./spike-run.js";

export * from "@buildanagent/sdk";

type Message = sdk.RunResult["messages"][number];

interface LoopOptions {
  readonly maxSteps?: number;
  readonly tools?: readonly { readonly name: string }[];
  readonly output?: { readonly name: string };
  readonly signal?: AbortSignal;
}

const TEXT_KEPT = 160;

const textOfBlocks = (blocks: readonly { type: string; text?: string }[]) =>
  blocks.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : [])).join("");

// The tool each call id names, across the run's loops: a resumed loop's results answer calls an earlier loop made.
// The bundle is evaluated afresh for every run, so the map holds one run's calls.
const names = new Map<string, string>();

/** Each tool result in `messages`, named by the call it answers. */
function toolOutcomes(messages: readonly Message[]): ToolOutcome[] {
  const outcomes: ToolOutcome[] = [];
  for (const message of messages) {
    if (message.role === "assistant") {
      for (const block of message.content) if (block.type === "tool_call") names.set(block.callId, block.name);
    } else if (message.role === "tool") {
      outcomes.push({
        name: names.get(message.callId) ?? "",
        isError: message.isError,
        text: textOfBlocks(message.content).slice(0, TEXT_KEPT),
      });
    }
  }
  return outcomes;
}

/** How a result ended, in the record's terms. */
function endOf(result: sdk.RunResult): LoopEnd {
  const last = result.messages.findLast((message) => message.role === "assistant");
  return {
    stopReason: result.stopReason,
    steps: result.steps,
    finalText: last?.role === "assistant" ? textOfBlocks(last.content).slice(0, TEXT_KEPT) : "",
    hasOutput: result.stopReason === "done" && result.output !== undefined,
    toolResults: toolOutcomes(result.messages),
    ...(result.stopReason === "error" ? { error: result.error.message } : {}),
  };
}

const describe = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));

/** Starts a loop through `start` under the run's watch, or throws when the run admits no more loops. */
function watched<R extends sdk.Run<unknown>>(
  kind: "run" | "continue",
  options: LoopOptions,
  start: (o: never) => R,
): R {
  const run = spikeRun();
  const tools = [...(options.tools ?? []).map((tool) => tool.name), ...(options.output ? [options.output.name] : [])];
  const index = run.startLoop({ kind, maxSteps: options.maxSteps ?? SDK_DEFAULTS.run.maxSteps, tools });
  if (index === undefined) throw new Error(SPIKE_STOP);
  const signal = options.signal === undefined ? run.signal : AbortSignal.any([options.signal, run.signal]);
  let handle: R;
  try {
    handle = start({ ...options, signal } as never);
  } catch (error) {
    run.endLoop(index, { toolResults: [], error: describe(error) });
    throw error;
  }
  handle.result.then(
    (result) => run.endLoop(index, endOf(result as sdk.RunResult)),
    (error: unknown) => run.endLoop(index, { toolResults: [], error: describe(error) }),
  );
  return handle;
}

export const run: typeof sdk.run = (options) => watched("run", options, (o) => sdk.run(o));

export const continueRun: typeof sdk.continueRun = (context, options) =>
  watched("continue", options, (o) => sdk.continueRun(context, o));
