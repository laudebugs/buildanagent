/** Keeps handoffs out of a session, which can't wait for a person to take over the browser yet. */
import { CAPABILITIES, type ToolResult, type ToolResultEvent, type ToolResultPatch } from "@buildanagent/sdk";

/** The SDK's capabilities that a session has too, for its header and for a server's clients. */
export const SESSION_CAPABILITIES: readonly string[] = CAPABILITIES.filter((name) => name !== "interactive_handoff_v1");

function refusalOf(tool: string): { readonly type: "text"; readonly text: string } {
  const text =
    `Tool "${tool}" asked a person to take over, but a session can't wait for that yet, so nobody was asked. Check ` +
    "what the call already did before you try again.";
  return { type: "text", text };
}

/**
 * `result`, or an error in its place when the tool asked a person to take over, so no session waits on a pause that it
 * can't resume. The error keeps the outcome the tool reported, because the tool already ran.
 */
export function withoutHandoff(tool: string, result: ToolResult<unknown>): ToolResult<unknown> {
  if (result?.pause?.kind !== "handoff") return result;
  return {
    content: [refusalOf(tool)],
    isError: true,
    ...(result.outcome === undefined ? {} : { outcome: result.outcome }),
  };
}

/**
 * An `afterToolCall` hook's `patch`, with a handoff that the hook added turned into an error. The content stays in front
 * of the error: unless the hook replaced it, it starts with the outcome the tool reported.
 */
export function patchWithoutHandoff(
  { tool, result }: ToolResultEvent,
  patch: ToolResultPatch | undefined,
): ToolResultPatch | undefined {
  if (patch?.pause?.kind !== "handoff") return patch;
  const { pause: _refused, ...rest } = patch;
  return { ...rest, content: [...(patch.content ?? result.content), refusalOf(tool)], isError: true };
}
