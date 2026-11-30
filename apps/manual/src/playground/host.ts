// The page's side of the playground runner (book plan BK25). runInFrame() frames a fresh, sandboxed copy of the runner
// frame (FRAME_URL), sends it one program to run (a prebuilt bundle or the reader's compiled edit), and collects what
// the frame reports until it finishes, fails or runs out of time. The frame gets `sandbox="allow-scripts"` and never
// `allow-same-origin`, so the code it runs has an opaque origin and cannot reach the book's storage. Messages count
// only when they come from that frame's window.
//
// A run may also name a local model (`options.model`). The frame's stand-in for the example's model then asks the page
// for each model call by postMessage, and the page answers from the model: the frame itself can reach no network. The
// page accepts a model request only from the run's own frame, only in the protocol's shape (local-model/protocol.ts),
// at most MAX_PENDING at a time and only until the run ends, and it aborts whatever is still waiting when it ends.
import { describeError, loopWatch } from "./local-model/failures.js";
import { MAX_PENDING, modelRequestOf } from "./local-model/protocol.js";
import type { BridgeResult, ChatRequest } from "./local-model/types.js";
import { FRAME_URL } from "./paths.js";

/** One check the example made: whether it held, and what it claimed. */
export interface PlaygroundCheck {
  readonly ok: boolean;
  readonly message: string;
  /** True when a run against a local model skipped the check, because it holds only on the scripted model. */
  readonly skipped?: true;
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
  /** What the local model did, when the run used one. */
  readonly model?: ModelReport;
}

/** A local model the run sends its model calls to. */
export interface RunModel {
  /** WebLLM's id for the model, which the frame's stand-in reports as the model's id. */
  readonly id: string;
  /** The model's name for the reader, such as "Qwen3 1.7B". */
  readonly label: string;
  complete(request: ChatRequest, signal: AbortSignal): Promise<BridgeResult>;
}

/** What the local model did in one run. */
export interface ModelReport {
  readonly label: string;
  /** How many model calls the model answered. */
  readonly calls: number;
  /** How many tool calls its replies made, counted one by one. */
  readonly toolCalls: number;
  /**
   * How many tool calls the harness refused, for bad arguments or a tool it does not have. It is absent when the
   * harness gives no exact signal for both, or when some call's result never reached the model and none was refused,
   * so the page then says nothing of whether the calls were valid.
   */
  readonly badCalls?: number;
  /** True when the model's last reply was an answer, not a tool call; `stopped` says whether the loop stopped early. */
  readonly answered: boolean;
  /** The text of the last answer that was not a tool call, when there was one. */
  readonly lastAnswer?: string;
  /** Why the loop stopped early, when a reply was neither a tool call nor an answer or ran out of tokens. */
  readonly stopped?: string;
  /** Why a model call failed, when one did. */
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
  /** The local model to answer the example's model calls; without one, the example runs its scripted model. */
  readonly model?: RunModel;
  /** The listing's harness, such as "packages/sdk", which decides how a tool call the harness refused reads. */
  readonly harness?: string;
}

const DEFAULT_TIMEOUT_MS = 20_000;

/** What a frame runs: a prebuilt bundle the playground manifest lists, or a module compiled from the reader's edit. */
export type PlaygroundProgram = { readonly bundle: string } | { readonly code: string };

/** Runs one program in a fresh sandboxed frame; a string is a prebuilt bundle's URL. */
export function runInFrame(program: string | PlaygroundProgram, options: RunOptions = {}): Promise<PlaygroundRun> {
  const base =
    typeof program === "string"
      ? { type: "run", bundle: program }
      : "bundle" in program
        ? { type: "run", bundle: program.bundle }
        : { type: "run-code", code: program.code };
  const model = options.model;
  const message = model === undefined ? base : { ...base, model: { id: model.id } };
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.title = "Playground runner";
  frame.hidden = true;
  frame.src = options.frameUrl ?? FRAME_URL;
  const checks: PlaygroundCheck[] = [];
  const logs: PlaygroundLog[] = [];
  let sent = false;
  let ended = false;
  const pending = new Map<number, AbortController>();
  const watch = loopWatch(options.harness);
  let modelError: string | undefined;
  return new Promise((resolveRun) => {
    const finish = (status: PlaygroundRun["status"], error?: string) => {
      ended = true;
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      for (const controller of pending.values()) controller.abort();
      pending.clear();
      frame.remove();
      const run = error === undefined ? { status, checks, logs } : { status, checks, logs, error };
      const report = {
        label: model?.label ?? "",
        ...watch.summary(),
        ...(modelError === undefined ? {} : { error: modelError }),
      };
      resolveRun(model === undefined ? run : { ...run, model: report });
    };
    const answer = (data: Record<string, unknown>) => frame.contentWindow?.postMessage(data, "*");
    const onModelRequest = async (data: Record<string, unknown>) => {
      const request = modelRequestOf(data);
      if (request === undefined) {
        if (typeof data.id === "number")
          answer({ type: "model-error", id: data.id, message: "the request is malformed" });
        return;
      }
      if (model === undefined || pending.has(request.id) || pending.size >= MAX_PENDING) {
        answer({ type: "model-error", id: request.id, message: "the page refused the model request" });
        return;
      }
      const controller = new AbortController();
      pending.set(request.id, controller);
      try {
        const result = await model.complete(request.request, controller.signal);
        if (ended || controller.signal.aborted) return;
        watch.observe(request.request, result);
        answer({ type: "model-reply", id: request.id, result });
      } catch (error) {
        if (ended || controller.signal.aborted) return;
        modelError ??= describeError(error);
        answer({ type: "model-error", id: request.id, message: describeError(error) });
      } finally {
        pending.delete(request.id);
      }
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
      } else if (data.type === "model-request") {
        void onModelRequest(data);
      } else if (data.type === "model-abort") {
        if (typeof data.id === "number") pending.get(data.id)?.abort();
      } else if (data.type === "check") {
        const check: PlaygroundCheck =
          data.skipped === true
            ? { ok: true, message: String(data.message), skipped: true }
            : { ok: data.ok === true, message: String(data.message) };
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
