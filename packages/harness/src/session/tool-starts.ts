/**
 * Which calls have started their tools, in a turn or by the app's own code. The app's `wrap` runs between the harness
 * and the tool and can take a while, so the call can be stopped before `wrap` calls the tool. The tool must not start
 * then, and the call counts as not run. A `wrap` that never called the tool may have done the work itself, so its call
 * never counts as not run.
 */
import type { ToolContext } from "@buildanagent/sdk";

/** How far a call has come on its way to its tool. */
interface StartProgress {
  readonly callId: string;
  /** Aborted once the tool may no longer start: by a stop, or because the log couldn't be written. */
  readonly signal: AbortSignal;
  wrapCalledTool: boolean;
  hasStarted: boolean;
}

const progressOf = ({ callId, signal }: ToolContext<unknown>): StartProgress => ({
  callId,
  signal,
  wrapCalledTool: false,
  hasStarted: false,
});

/** Links a tool's context to its call. `wrap` may give the tool another call id, and a copied context keeps the link. */
const PROGRESS = Symbol("buildanagent.harness.startProgress");

type LinkedContext = ToolContext<unknown> & { readonly [PROGRESS]?: StartProgress };

/** The tool starts of one turn or one code call. */
export class ToolStarts {
  readonly #byCallId = new Map<string, StartProgress>();

  /**
   * Notes that a call is on its way, and returns the context to run it with. Once the context's signal is aborted, the
   * call's tool can't start any more.
   */
  watch(ctx: ToolContext<unknown>): ToolContext<unknown> {
    const progress = progressOf(ctx);
    this.#byCallId.set(ctx.callId, progress);
    const linked: LinkedContext = { ...ctx, [PROGRESS]: progress };
    return linked;
  }

  /** Whether `wrap` called the call's tool, and the abort came before the tool started. It never starts then. */
  wasKeptBack(callId: string): boolean {
    const progress = this.#byCallId.get(callId);
    return progress?.wrapCalledTool === true && !progress.hasStarted && progress.signal.aborted;
  }

  /**
   * Runs `prepare` and then `run`, the tool of the call that `ctx` belongs to, unless that call may no longer start by
   * then. `prepare` gets the harness's own id of the call. A `wrap` may do so several times.
   */
  async start<T>(
    ctx: ToolContext<unknown>,
    prepare: (callId: string, signal: AbortSignal) => Promise<void>,
    run: () => Promise<T>,
  ): Promise<T> {
    // A `wrap` that builds a context of its own, with an id of its own, leaves nothing that names the call.
    const progress = (ctx as LinkedContext)[PROGRESS] ?? this.#byCallId.get(ctx.callId) ?? progressOf(ctx);
    progress.wrapCalledTool = true;
    await prepare(progress.callId, progress.signal);
    progress.signal.throwIfAborted();
    progress.hasStarted = true;
    return run();
  }
}
