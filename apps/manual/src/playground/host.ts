// The page's side of the playground runner (book plan BK25). runInFrame() frames a fresh, sandboxed copy of the runner
// frame (FRAME_URL), sends it one program to run (a prebuilt bundle or the reader's compiled edit), and collects what
// the frame reports until it finishes, fails or runs out of time. The frame gets `sandbox="allow-scripts"` and never
// `allow-same-origin`, so the code it runs has an opaque origin and cannot reach the book's storage. Messages count
// only when they come from that frame's window.
import { FRAME_URL } from "./paths.js";

/** One check the example made: whether it held, and what it claimed. */
export interface PlaygroundCheck {
  readonly ok: boolean;
  readonly message: string;
}

/** One console line the example wrote. */
export interface PlaygroundLog {
  readonly level: string;
  readonly text: string;
}

/** How a run ended, and what the example reported on the way. */
export interface PlaygroundRun {
  readonly status: "done" | "error" | "timeout";
  readonly checks: readonly PlaygroundCheck[];
  readonly logs: readonly PlaygroundLog[];
  /** Why the run failed, when it did. */
  readonly error?: string;
}

export interface RunOptions {
  /** Where the frame goes; the document's body by default. */
  readonly container?: HTMLElement;
  /** The frame page's URL; the manifest's `frame`. */
  readonly frameUrl?: string;
  /** How long a run may take before the frame is removed, in milliseconds. */
  readonly timeoutMs?: number;
  /** Called with each event as it arrives, for a page that shows a run as it happens. */
  readonly onEvent?: (event: PlaygroundCheck | PlaygroundLog) => void;
}

const DEFAULT_TIMEOUT_MS = 20_000;

/** What a frame runs: a prebuilt bundle the playground manifest lists, or a module compiled from the reader's edit. */
export type PlaygroundProgram = { readonly bundle: string } | { readonly code: string };

/** Runs one program in a fresh sandboxed frame; a string is a prebuilt bundle's URL. */
export function runInFrame(program: string | PlaygroundProgram, options: RunOptions = {}): Promise<PlaygroundRun> {
  const message =
    typeof program === "string"
      ? { type: "run", bundle: program }
      : "bundle" in program
        ? { type: "run", bundle: program.bundle }
        : { type: "run-code", code: program.code };
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.title = "Playground runner";
  frame.hidden = true;
  frame.src = options.frameUrl ?? FRAME_URL;
  const checks: PlaygroundCheck[] = [];
  const logs: PlaygroundLog[] = [];
  let sent = false;
  return new Promise((resolveRun) => {
    const finish = (status: PlaygroundRun["status"], error?: string) => {
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      frame.remove();
      resolveRun(error === undefined ? { status, checks, logs } : { status, checks, logs, error });
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (data?.manualPlayground !== 1) return;
      // The first "ready" starts the run. A later one means the frame's code reloaded the frame, which would run the
      // bundle again and mix two runs' events, so it ends the run instead.
      if (data.type === "ready") {
        if (sent) finish("error", "the frame reloaded during the run");
        else {
          sent = true;
          frame.contentWindow?.postMessage(message, "*");
        }
      } else if (data.type === "check") {
        const check = { ok: data.ok === true, message: String(data.message) };
        checks.push(check);
        options.onEvent?.(check);
      } else if (data.type === "log") {
        const log = { level: String(data.level), text: String(data.text) };
        logs.push(log);
        options.onEvent?.(log);
      } else if (data.type === "done") finish("done");
      else if (data.type === "error") finish("error", String(data.message));
    };
    const timer = setTimeout(
      () => finish("timeout", "the example did not finish in time"),
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    addEventListener("message", onMessage);
    (options.container ?? document.body).append(frame);
  });
}
