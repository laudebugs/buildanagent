/**
 * Which calls of a turn, or of the app's own code, have started their tools. The app's `wrap` runs between the harness and the tool and can take a
 * while, so the call can be stopped before the tool starts. The tool must not start then, and the call counts as not run.
 */

/** How far a call has come on its way to its tool. */
interface StartProgress {
  /** Aborted once the tool may no longer start: by a stop, or because the log couldn't be written. */
  readonly signal: AbortSignal;
  wasTried: boolean;
  hasStarted: boolean;
}

/** The tool starts of one turn or one code call, by call id. */
export class ToolStarts {
  readonly #progress = new Map<string, StartProgress>();

  /** Notes that a call is on its way. Once `signal` is aborted, its tool can't start any more. */
  watch(callId: string, signal: AbortSignal): void {
    this.#progress.set(callId, { signal, wasTried: false, hasStarted: false });
  }

  /** Whether `wrap` asked for the call's tool, and the abort came before the tool started. It never starts then. */
  wasKeptBack(callId: string): boolean {
    const progress = this.#progress.get(callId);
    return progress?.wasTried === true && !progress.hasStarted && progress.signal.aborted;
  }

  /**
   * Runs `prepare` and then `run`, the tool of a watched call, unless the call may no longer start by then. A `wrap` may
   * do so several times.
   */
  async start<T>(callId: string, prepare: (signal: AbortSignal) => Promise<void>, run: () => Promise<T>): Promise<T> {
    const progress = this.#progress.get(callId);
    if (progress === undefined) throw new Error(`the call ${callId} isn't watched`);
    progress.wasTried = true;
    await prepare(progress.signal);
    progress.signal.throwIfAborted();
    progress.hasStarted = true;
    return run();
  }
}
