/**
 * Why the coding agent refused its input. `invalid_repository`: a repository's owner or name has characters GitHub
 * does not allow, or is empty or too long. `invalid_trigger`: a trigger's request id or delivery id is not one that
 * can name a task, or its issue number is not a whole number above 0. `invalid_task_id`: a string read back as a task
 * id is not one that `taskId()` makes.
 */
export type CodingAgentErrorCode = "invalid_repository" | "invalid_trigger" | "invalid_task_id";

/** The error every `@buildanagent/coding-agent` function throws. Read `code` to tell the causes apart. */
export class CodingAgentError extends Error {
  override readonly name: string = "CodingAgentError";
  readonly code: CodingAgentErrorCode;

  constructor(code: CodingAgentErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    Object.defineProperty(this, CODING_AGENT_ERROR, { value: true });
  }
}

// A symbol marker, as the other packages' error classes use, so a copy of this package from another bundle still
// matches.
const CODING_AGENT_ERROR = Symbol.for("@buildanagent/coding-agent/CodingAgentError");

/** True for a `CodingAgentError`, including one from another copy of the package. */
export function isCodingAgentError(error: unknown): error is CodingAgentError {
  return typeof error === "object" && error !== null && (error as Record<symbol, unknown>)[CODING_AGENT_ERROR] === true;
}
