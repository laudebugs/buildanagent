// Step 3 of the tool-call bridge: build a JSON schema with one branch per tool and one for the final answer, and pass
// it to the engine's JSON mode so the model can only write a reply of one of those shapes.
import type { ChatEngine, ChatReply, Message, Tool } from "./shared.js";

// #region schema
/** The schema of a reply: a call of one known tool with its arguments, or a final answer. */
export function envelopeSchema(tools: readonly Tool[]) {
  const calls = tools.map((tool) => ({
    type: "object",
    properties: {
      type: { type: "string", enum: ["tool_call"] },
      name: { type: "string", enum: [tool.function.name] },
      arguments: tool.function.parameters,
    },
    required: ["type", "name", "arguments"],
    additionalProperties: false,
  }));
  const answer = {
    type: "object",
    properties: { type: { type: "string", enum: ["answer"] }, text: { type: "string" } },
    required: ["type", "text"],
    additionalProperties: false,
  };
  return { anyOf: [...calls, answer] };
}

/** Asks the engine for one reply, held to the schema by its JSON mode. */
export function askWithSchema(
  engine: ChatEngine,
  messages: readonly Message[],
  tools: readonly Tool[],
): Promise<ChatReply> {
  return engine.chat.completions.create({
    messages,
    response_format: { type: "json_object", schema: JSON.stringify(envelopeSchema(tools)) },
  });
}
// #endregion
