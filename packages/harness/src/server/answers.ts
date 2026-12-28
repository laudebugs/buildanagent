/**
 * Reads a client's answers to the server's requests. An answer is checked before it reaches the approvals or a tool
 * call, because it comes from outside the process: an approval answer must name the request it was asked about, and
 * any other request it names must get the same answer, and a tool result must have the shape the SDK takes.
 */
import type { Resolution, SignedPendingRequest, ToolResult } from "@buildanagent/sdk";
import { isContentList } from "../session/code-call.js";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const optionalText = (value: unknown): boolean => value === undefined || typeof value === "string";

/**
 * The fields of a report. Any other, such as a reason, makes the answer malformed, as the signed request's check does.
 */
const REPORT_KEYS: readonly string[] = ["requestId", "report", "by"];

const isReport = (given: Record<string, unknown>): given is { report: "finished" | "cancelled" } =>
  (given.report === "finished" || given.report === "cancelled") &&
  Object.keys(given).every((key) => REPORT_KEYS.includes(key));

/** One resolution of an answer about a request of `kind`, or `undefined` when it is malformed. */
function resolutionFrom(given: unknown, kind: SignedPendingRequest["kind"]): Resolution | undefined {
  if (!isObject(given) || typeof given.requestId !== "string" || !optionalText(given.by)) return undefined;
  const { requestId } = given;
  const by = given.by === undefined ? {} : { by: given.by as string };
  if (kind === "clarification") {
    return typeof given.answer === "string" && given.decision === undefined && given.report === undefined
      ? { requestId, answer: given.answer, ...by }
      : undefined;
  }
  if (kind === "handoff") return isReport(given) ? { requestId, report: given.report, ...by } : undefined;
  if (given.decision !== "allow" && given.decision !== "deny") return undefined;
  if (given.answer !== undefined || given.report !== undefined || !optionalText(given.reason)) return undefined;
  return {
    requestId,
    decision: given.decision,
    ...(given.reason === undefined ? {} : { reason: given.reason as string }),
    ...by,
  };
}

/** Whether every resolution gives one answer, so that only the requests they name differ. */
function isOneAnswer(resolutions: readonly Resolution[]): boolean {
  const answers = resolutions.map((resolution) => {
    const { decision, reason, by } = resolution as Partial<Record<"decision" | "reason" | "by", string>>;
    return JSON.stringify([decision, reason, by]);
  });
  return new Set(answers).size === 1;
}

/**
 * The resolutions an answer to `approval/request`, `clarification/request` or `handoff/request` gives, or `undefined`
 * when the answer is malformed or leaves out `request`. An approval takes `allow` or `deny` with an optional `reason`,
 * and may name more requests that get the same answer; a clarification takes one `answer`, and a handoff one `report`.
 * Each may carry `by`. Whether the other requests may share the answer is for the caller to check.
 */
export function resolutionsOf(result: unknown, request: SignedPendingRequest): Resolution[] | undefined {
  if (!isObject(result) || !Array.isArray(result.resolutions) || result.resolutions.length === 0) return undefined;
  const resolutions: Resolution[] = [];
  for (const given of result.resolutions as unknown[]) {
    const resolution = resolutionFrom(given, request.kind);
    if (resolution === undefined) return undefined;
    resolutions.push(resolution);
  }
  const ids = new Set(resolutions.map((resolution) => resolution.requestId));
  if (!ids.has(request.id) || ids.size !== resolutions.length) return undefined;
  if (resolutions.length > 1 && (request.kind !== "approval" || !isOneAnswer(resolutions))) return undefined;
  return resolutions;
}

/** An error result the model reads, for a tool call the client could not run. */
export function toolError(text: string): ToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

/**
 * The tool result a client's answer to `tool/call` gives, or an error result when the answer is not one. Only the
 * content and `isError` count: the protocol gives a client no field to report a write outcome in.
 */
export function toolResultOf(result: unknown, tool: string): ToolResult {
  if (!isObject(result) || !isContentList(result.content) || typeof result.isError !== "boolean") {
    return toolError(`the client's answer to the call to ${tool} is not a tool result`);
  }
  return { content: result.content, isError: result.isError };
}
