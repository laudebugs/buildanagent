// toolChoice "required" asks for a tool call, and the SDK checks that the reply contains one. A model that answers in
// text instead makes generateText throw ToolChoiceViolationError, and makes streamText report it as a stream error.
// Docs: ai-sdk-core/tools-and-tool-calling.mdx ("Tool Choice", "Handling Errors")
import { generateText, streamText, ToolChoiceViolationError, tool } from "ai";
import { z } from "zod";
import { check, scripted } from "./lib/check.ts";

const search = tool({ inputSchema: z.object({ q: z.string() }), execute: async ({ q }) => `results for ${q}` });
const ANSWER = "Pi is about 3.14.";

{
  const { model, requests } = scripted([ANSWER]);
  let thrown: unknown;
  try {
    await generateText({ model, tools: { search }, toolChoice: "required", prompt: "What is pi?" });
  } catch (error) {
    thrown = error;
  }
  check(requests[0].toolChoice?.type === "required", "generateText: the request asks for a tool call");
  check(ToolChoiceViolationError.isInstance(thrown), "generateText: a text answer throws ToolChoiceViolationError", {
    script: true,
  });
}

{
  const { model } = scripted([ANSWER]);
  const errors: unknown[] = [];
  const result = streamText({
    model,
    tools: { search },
    toolChoice: "required",
    prompt: "What is pi?",
    onError: ({ error }) => {
      errors.push(error);
    },
  });
  await result.consumeStream();
  check(
    errors.length === 1 && ToolChoiceViolationError.isInstance(errors[0]),
    "streamText: onError receives the same error",
    { script: true },
  );
  check((await result.finishReason) === "error", 'streamText: the finish reason is "error"', { script: true });
}

{
  const { model } = scripted([ANSWER]);
  const result = await generateText({ model, tools: { search }, toolChoice: "auto", prompt: "What is pi?" });
  check(result.text === ANSWER, 'toolChoice "auto": the same answer is accepted', { script: true });
}
