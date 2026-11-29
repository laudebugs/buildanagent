// What the T81a spike's harness page and the example stand-ins share. Each example bundle is imported once per run
// with `?run=<id>` on its URL, so every run evaluates a fresh copy of the example, and the stand-ins find their run by
// that id in `globalThis.__toolSpike`. A copy whose run has ended, such as one still running after a timeout, finds a
// closed run and stops at its next model call or loop.

/** What a loop the example started was given. */
export interface LoopStart {
  readonly kind: "run" | "continue";
  /** The step cap the loop runs under: the example's `maxSteps`, or the SDK's default. */
  readonly maxSteps: number;
  /** The tools the model is offered, the output tool included. */
  readonly tools: readonly string[];
}

/** One tool result the loop sent back to the model. */
export interface ToolOutcome {
  readonly name: string;
  readonly isError: boolean;
  /** The start of the result's text, enough to tell a schema failure from an unknown tool or a denial. */
  readonly text: string;
}

/** How a loop ended. */
export interface LoopEnd {
  readonly stopReason?: string;
  readonly steps?: number;
  /** The text of the run's last assistant message. */
  readonly finalText?: string;
  /** Whether a `done` run carries an output tool's checked answer. */
  readonly hasOutput?: boolean;
  readonly toolResults: readonly ToolOutcome[];
  /** Why the loop threw instead of returning a result, when it did. */
  readonly error?: string;
}

/** A loop as the run record keeps it. */
export interface LoopRecord extends LoopStart, Partial<LoopEnd> {
  /** Whether it started while another loop of the measured chain was running, as a subagent's loop does. */
  readonly nested: boolean;
  readonly ms?: number;
}

/** One model request of the run, as the fetch shim answered it. */
export interface ExchangeRecord {
  readonly ms: number;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly toolCalls: number;
  readonly finishReason?: string;
  readonly parseError?: string;
  /** The engine's error, when the request failed. */
  readonly error?: string;
  /** The start of the model's raw output. */
  readonly raw?: string;
}

/** The run as the stand-ins see it. */
export interface SpikeRunHandle {
  /** The model id a stand-in model reports when the example names none. */
  readonly modelId: string;
  /** The local model's fetch, which the gateway's OpenAI-compatible adapter sends through. */
  readonly transport: (request: Request) => Promise<Response>;
  /** Fires when the run times out, so the measured loop stops. */
  readonly signal: AbortSignal;
  check(ok: boolean, message: string): void;
  /** Admits a loop and returns its index, or returns undefined when the measured chain has ended. */
  startLoop(start: LoopStart): number | undefined;
  endLoop(index: number, end: LoopEnd): void;
}

declare global {
  // The harness page defines it before it imports an example bundle.
  var __toolSpike: { readonly runs: Map<string, SpikeRunHandle> } | undefined;
}

/** The error a stand-in throws when the example starts a loop after the measured chain ended. */
export const SPIKE_STOP = "tool-calling spike: the measured loop has ended";
