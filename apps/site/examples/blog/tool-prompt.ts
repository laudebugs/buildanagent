// Step 1 of the tool-call bridge: write the tools into the system prompt. The prompt opens with instructions to reply
// with exactly one JSON object, then lists each tool with its description and the schema of its parameters.
import type { Tool } from "./shared.js";

const PROTOCOL = `You can call tools. Reply with exactly one JSON object and nothing else.
To call a tool: {"type": "tool_call", "name": "<tool name>", "arguments": {<arguments that match the tool's parameters>}}
To give your final answer to the user: {"type": "answer", "text": "<your answer>"}
Use a tool whenever the request needs information or an action that a tool provides, and never guess what a tool would
return. Call one tool at a time. The result of a call comes back in <tool_response> tags. Answer once you have what
you need.`;

// #region prompt
/** The system prompt: the protocol, then every tool with the schema of its parameters. */
export function systemPrompt(tools: readonly Tool[]): string {
  const listed = tools.map(
    (tool) =>
      `- ${tool.function.name}: ${tool.function.description}\n` +
      `  parameters: ${JSON.stringify(tool.function.parameters)}`,
  );
  return [PROTOCOL, `Tools:\n${listed.join("\n")}`].join("\n\n");
}
// #endregion
