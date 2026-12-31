// What can go wrong with the local model, and how the panel says it (book plan BK25). The worker sorts every error
// WebLLM throws into one of six kinds, and the panel words each kind for the reader. A model that stops mid-loop
// is no error: it writes something that is neither a tool call nor an answer, or runs out of output tokens, and still
// answers, so the run goes on and the panel says afterwards where it stopped.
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
      return `This browser cannot run ${label}: it has no WebGPU, or its GPU lacks what the model needs. The example runs against the scripted model instead.`;
    case "download":
      return failure.progress !== undefined && failure.progress > 0
        ? `The download of ${label} stopped at ${percent(failure.progress)}. The parts already downloaded are kept, so Run downloads only the rest.`
        : `The download of ${label} failed before it started: check the connection, then press Run to try again.`;
    case "storage":
      return `The browser has no room to keep ${label}. Free some space, or allow this site more storage, then press Run to try again.`;
    case "memory":
      return `${label} ran out of memory on this device. Close other tabs or programs, then press Run to try again.`;
    case "integrity":
      return `${label} did not start: a file it downloaded${integrityUrl(failure.detail)} does not match the hash the book pinned for it. The file changed at its source or arrived damaged. Run fails the same way while the browser keeps that copy.`;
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

/**
 * What a run's model calls showed, for the panel's report: how many there were, how many tool calls they made and how
 * many of those the harness refused, whether the last reply was an answer, the last answer and any early stop.
 */
export interface LoopSummary {
  readonly calls: number;
  /** Tool calls the model made, counted one by one: a reply may make several. */
  readonly toolCalls: number;
  /**
   * How many tool calls the harness refused, because their arguments failed the tool's schema or they named no tool it
   * has. It is absent when the harness gives no exact signal for both, or when it found none but some calls' results
   * never reached the model.
   */
  readonly badCalls?: number;
  /** True when the last reply was an answer, not a tool call. `stopped` says whether the loop stopped early. */
  readonly answered: boolean;
  readonly lastAnswer?: string;
  readonly stopped?: string;
}

// The texts each harness sends back to the model, as a tool result's content on the wire, when it refuses a call: its
// arguments fail the tool's schema, or it names a tool the harness does not have. Each starts with the SDK's own fixed
// text and differs from what a tool's own error turns into, so a match marks a refused call. Read from the pinned
// packages; test/loop-validity.test.ts makes each SDK produce every text and checks them:
// - packages/sdk: DEFAULTS.toolErrors.invalidInput and unknownTool in packages/sdk/src/defaults.ts, after the "Error: "
//   our gateway's openai-chat adapter puts before a failed result (TOOL_ERROR_PREFIX in its request.ts). A tool's own
//   error reads 'Error: Tool "<name>" failed: …' (executionError).
// - verify/vercel-ai-sdk (ai 7.0.179, @ai-sdk/openai 4.0.122): ai's InvalidToolInputError ("Invalid input for
//   tool <name>: …") and NoSuchToolError ("Model tried to call unavailable tool '<name>'. …"), as @ai-sdk/openai
//   encodes an error result: {"error":"<error name>: <message>"}. A tool's own error reads
//   {"error":"Error: <its message>"}.
// - verify/langchain (langchain 1.6.13): ToolNode wraps @langchain/core's ToolInputParsingException, and only that, in
//   a ToolInvocationError: "Error invoking tool '<name>' with kwargs <args> with error: …\n Please fix the error and
//   try again." For an unknown tool it answers "Error: <name> is not a valid tool, try one of [<names>]." A tool's own
//   error reads "Error: <its message>\n Please fix your mistakes.", so its ending sets it apart from both.
// Two harnesses give no exact signal for both refusals, so the panel says nothing of validity for them:
// - verify/openai-agents-sdk (@openai/agents-core 0.22.0): the default errorFunction answers "An error occurred while
//   running the tool." for bad arguments and for a tool's own error alike. A call to an unknown tool sends no result:
//   the run throws ModelBehaviorError ("Tool <name> not found in agent <agent>."), so the run fails instead.
// - verify/google-adk (@google/adk 2.7.0): FunctionTool.runAsync wraps bad arguments and a tool's own error alike as
//   {"error":"Error in tool '<name>': …"}, and only the message after it, a ZodError's or the tool's own, tells them
//   apart. Its unknown-tool text, {"error":"Function <name> is not found in the toolsDict."}, is exact, but counting
//   only those would call a run with bad arguments all valid.
// A match is a refusal by the harness, not by the tool: a tool's own error, as each SDK above wraps it, never matches.
// Only a tool whose successful result happened to begin with one of these texts would be miscounted, which no listing
// does.
const REFUSED_CALLS: Readonly<Record<string, readonly RegExp[]>> = {
  "packages/sdk": [/^Error: The arguments for tool ".*" are invalid:/, /^Error: There is no tool named ".*"\. /],
  "verify/vercel-ai-sdk": [
    /^\{"error":"AI_InvalidToolInputError: Invalid input for tool /,
    /^\{"error":"AI_NoSuchToolError: Model tried to call unavailable tool /,
  ],
  "verify/langchain": [
    /^Error invoking tool '[^']*' with kwargs [\s\S]*\n Please fix the error and try again\.$/,
    /^Error: \S+ is not a valid tool, try one of \[.*\]\.$/,
  ],
};

/** The patterns that mark a refused call in `harness`'s tool results, or undefined when the harness gives none. */
export function refusedCallTexts(harness: string | undefined): readonly RegExp[] | undefined {
  return harness === undefined ? undefined : REFUSED_CALLS[harness];
}

/**
 * The tool results a request adds to its conversation, as [call id, text] pairs: the tool messages after its last
 * assistant message. Every tool message carries the id of the call it answers (the wire requires one, and
 * google-adk-local.ts makes one for ADK's id-less results), so a caller counts each id once.
 */
function newToolResults(request: ChatRequest): [string, string][] {
  const results: [string, string][] = [];
  for (const message of request.messages) {
    if (message.role === "assistant") results.length = 0;
    else if (message.role === "tool") results.push([message.tool_call_id, message.content]);
  }
  return results;
}

/**
 * Watches one run's model calls and says how the loop went. Besides midLoopStop()'s cases, a run whose requests
 * offered tools but whose model never called one stopped too: its answer guesses what a tool would have returned,
 * which is how Qwen3 0.6B failed the tool-calling measurement
 * (docs/research/book/tool-calling-on-small-browser-models.md). `harness` is the listing's harness, such as
 * "packages/sdk", which decides how a refused call reads: each request carries the results of the calls before it.
 */
export function loopWatch(harness?: string) {
  const refusals = refusedCallTexts(harness);
  let calls = 0;
  let toolCalls = 0;
  // The call ids whose results the model saw, and those the harness refused, each counted once however many requests
  // carry it, as every request after it does and as a program that sends the same history twice would.
  const results = new Set<string>();
  const bad = new Set<string>();
  let offered = false;
  let endedOnAnswer = false;
  let lastAnswer: string | undefined;
  let stopped: string | undefined;
  return {
    observe(request: ChatRequest, result: BridgeResult): void {
      calls += 1;
      for (const [id, text] of newToolResults(request)) {
        results.add(id);
        if (refusals?.some((pattern) => pattern.test(text))) bad.add(id);
      }
      toolCalls += result.reply.toolCalls.length;
      offered ||= (request.tools ?? []).length > 0;
      endedOnAnswer = result.reply.toolCalls.length === 0;
      if (endedOnAnswer && result.reply.content) lastAnswer = result.reply.content;
      stopped ??= midLoopStop(request, result);
    },
    summary(): LoopSummary {
      const guessed =
        offered && toolCalls === 0
          ? "it answered without calling any tool, so its answer guesses what a tool would return"
          : undefined;
      const why = stopped ?? guessed;
      // "All valid" needs every call's result seen; a refusal seen is enough to say some were not.
      const judged = refusals !== undefined && toolCalls > 0 && (bad.size > 0 || results.size >= toolCalls);
      return {
        calls,
        toolCalls,
        // The cap holds only against tool messages a program wrote itself, with ids no call of this model made.
        ...(judged ? { badCalls: Math.min(bad.size, toolCalls) } : {}),
        answered: calls > 0 && endedOnAnswer,
        ...(lastAnswer === undefined ? {} : { lastAnswer }),
        ...(why === undefined ? {} : { stopped: why }),
      };
    },
  };
}
