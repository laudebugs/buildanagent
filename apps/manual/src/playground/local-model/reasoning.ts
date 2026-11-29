// Qwen3 writes its reasoning between `<think>` and `</think>` before the answer, and with thinking off it still opens
// with an empty pair. The bridges split that block off, so a tool call or an answer is parsed from the rest and the
// reasoning reaches the gateway as `reasoning_content`, which its OpenAI-compatible adapter reads as a reasoning block.

/** The output split into the reasoning a `<think>` block holds and the text after it, both trimmed. */
export interface SplitOutput {
  readonly reasoning: string;
  readonly text: string;
}

const THINK = /^\s*<think>([\s\S]*?)(?:<\/think>|$)/;

/**
 * Splits a leading `<think>` block off `output`. An unclosed block, from an answer cut off at the output limit, is all
 * reasoning and leaves no text.
 */
export function splitReasoning(output: string): SplitOutput {
  const match = THINK.exec(output);
  if (match === null) return { reasoning: "", text: output.trim() };
  return { reasoning: (match[1] ?? "").trim(), text: output.slice(match[0].length).trim() };
}
