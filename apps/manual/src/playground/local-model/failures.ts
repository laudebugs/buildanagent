// What can go wrong with the local model, and how the panel says it (book plan BK25). The worker sorts every error
// WebLLM throws into one of six kinds, and the panel words each kind for the reader. A seventh state is not an error:
// a model that stops in the middle of a loop, by writing something that is neither a tool call nor an answer or by
// running out of output tokens, still answers, so the run goes on and the panel says afterwards where it stopped.
import type { Failure, FailureKind } from "./protocol.js";
import type { BridgeResult, ChatRequest } from "./types.js";

/** The text of any thrown value, with its name when it has one. */
export function describeError(error: unknown): string {
  if (error instanceof Error)
    return error.name && error.name !== "Error" ? `${error.name}: ${error.message}` : error.message;
  if (typeof error === "object" && error !== null && "message" in error) return String(error.message);
  return String(error);
}

const nameOf = (error: unknown): string =>
  typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";

// WebLLM's own error classes for a browser or GPU that cannot run it (web-llm 0.2.89, lib/error.d.ts).
const NO_WEBGPU = new Set(["WebGPUNotAvailableError", "WebGPUNotFoundError", "ShaderF16SupportError"]);
const OUT_OF_MEMORY = /out of memory|\bOOM\b|allocation failed|Array buffer allocation|device (was )?lost/i;
const NETWORK = /failed to fetch|networkerror|network error|load failed|cannot fetch|status:? ?(4|5)\d\d/i;
// Chrome's connection error codes, such as ERR_CONNECTION_RESET, in capitals only. Other ERR_ codes, such as
// ERR_BLOCKED_BY_CSP, are no download failure, and a word like "buffer_err_x" is no match.
const NET_ERROR =
  /\bERR_(CONNECTION_|INTERNET_DISCONNECTED|NETWORK_|TIMED_OUT|NAME_NOT_RESOLVED|EMPTY_RESPONSE|ADDRESS_UNREACHABLE)/;
// WebLLM's IntegrityError, by its class or its message (web-llm 0.2.89, lib/index.js), for a file whose sha384 differs
// from the hash its record pins.
const INTEGRITY = /Integrity verification failed for /;

/**
 * The kind of a failure from the error WebLLM threw. `progress` is how far the download had got, from 0 to 1, which a
 * failed download reports so the panel can say the finished part is kept.
 */
export function classifyFailure(error: unknown, progress?: number): Failure {
  const name = nameOf(error);
  const detail = describeError(error);
  const at = progress === undefined ? {} : { progress };
  let kind: FailureKind = "engine";
  if (NO_WEBGPU.has(name)) kind = "no-webgpu";
  else if (name === "IntegrityError" || INTEGRITY.test(detail)) kind = "integrity";
  else if (name === "DeviceLostError" || OUT_OF_MEMORY.test(detail)) kind = "memory";
  else if (name === "QuotaExceededError" || /quota/i.test(detail)) kind = "storage";
  // The message, not the class, says a download failed: a TypeError is also what a bug in the engine throws.
  else if (name === "NetworkError" || NETWORK.test(detail) || NET_ERROR.test(detail)) kind = "download";
  return { kind, detail, ...at };
}

/**
 * The failure of an engine worker that reported an error event, such as one whose script could not load. Nothing
 * downloaded is lost, so the wording says that the next Run starts the engine again.
 */
export const workerFailure = (message: string): Failure => ({
  kind: "engine",
  detail: `its engine stopped (${message}). Press Run to start it again.`,
});

/** A share from 0 to 1 as a whole percentage, such as "40%". */
const percent = (share: number) => `${Math.round(share * 100)}%`;

/** The file an IntegrityError names, as " (<url>)", or nothing when its text names none. */
function integrityUrl(detail: string): string {
  const url = /Integrity verification failed for (\S+)/.exec(detail)?.[1];
  return url === undefined ? "" : ` (${url})`;
}

/** What the panel says about a failure, in words. */
export function failureMessage(failure: Failure, label: string): string {
  switch (failure.kind) {
    case "no-webgpu":
      return `This browser cannot run ${label}, because it has no WebGPU or its GPU lacks what the model needs. The example runs against the scripted model instead.`;
    case "download":
      return failure.progress !== undefined && failure.progress > 0
        ? `The download of ${label} stopped at ${percent(failure.progress)}. The parts already downloaded are kept, so Run downloads only the rest.`
        : `The download of ${label} failed before it started: check the connection, then press Run to try again.`;
    case "storage":
      return `The browser has no room to keep ${label}. Free some space, or allow this site more storage, then press Run to try again.`;
    case "memory":
      return `${label} ran out of memory on this device. Close other tabs or programs, then press Run to try again.`;
    case "integrity":
      return `${label} stopped before it ran: a file it downloaded${integrityUrl(failure.detail)} differs from the hash the book pinned for it, so the file changed at its source or arrived damaged. Run fails the same way while the browser keeps that copy.`;
    case "engine":
      return `${label} failed: ${failure.detail}`;
  }
}

/**
 * Why a reply ends the loop early, or undefined when it does not: a request that offers tools got output that is
 * neither a tool call nor an answer, or the reply ran out of output tokens.
 */
export function midLoopStop(request: ChatRequest, result: BridgeResult): string | undefined {
  if (result.reply.finishReason === "length") return "the reply reached its output limit before it ended";
  if ((request.tools ?? []).length > 0 && result.diagnostics.parseError !== undefined) {
    return `the reply was neither a tool call nor an answer (${result.diagnostics.parseError})`;
  }
  return undefined;
}

/** What a run's model calls showed, for the panel's report: how many there were, the last answer and any early stop. */
export interface LoopSummary {
  readonly calls: number;
  readonly lastAnswer?: string;
  readonly stopped?: string;
}

/**
 * Watches one run's model calls and says how the loop went. Besides midLoopStop()'s cases, a run whose requests
 * offered tools but whose model never called one stopped too: its answer guesses what a tool would have returned,
 * which is how Qwen3 0.6B failed the tool-calling measurement
 * (docs/research/book/tool-calling-on-small-browser-models.md).
 */
export function loopWatch() {
  let calls = 0;
  let toolCalls = 0;
  let offered = false;
  let lastAnswer: string | undefined;
  let stopped: string | undefined;
  return {
    observe(request: ChatRequest, result: BridgeResult): void {
      calls += 1;
      toolCalls += result.reply.toolCalls.length;
      offered ||= (request.tools ?? []).length > 0;
      if (result.reply.toolCalls.length === 0 && result.reply.content) lastAnswer = result.reply.content;
      stopped ??= midLoopStop(request, result);
    },
    summary(): LoopSummary {
      const guessed =
        offered && toolCalls === 0
          ? "it answered without calling any tool, so its answer guesses what a tool would return"
          : undefined;
      const why = stopped ?? guessed;
      return {
        calls,
        ...(lastAnswer === undefined ? {} : { lastAnswer }),
        ...(why === undefined ? {} : { stopped: why }),
      };
    },
  };
}
