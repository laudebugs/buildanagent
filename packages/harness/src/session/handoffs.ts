/** The rule for a tool that hands the browser to a person. A session can't wait for such a pause yet. */
import type { ToolResult } from "@buildanagent/sdk";

/**
 * `result`, or an error in its place when the tool asked a person to take over, so no session waits on a pause that it
 * can't resume. The error keeps the outcome the tool reported, because the tool already ran.
 */
export function withoutHandoff(tool: string, result: ToolResult<unknown>): ToolResult<unknown> {
  if (result?.pause?.kind !== "handoff") return result;
  const text =
    `Tool "${tool}" asked a person to take over, but a session can't wait for that yet, so nobody was asked. Check ` +
    "what the call already did before you try again.";
  return {
    content: [{ type: "text", text }],
    isError: true,
    ...(result.outcome === undefined ? {} : { outcome: result.outcome }),
  };
}
