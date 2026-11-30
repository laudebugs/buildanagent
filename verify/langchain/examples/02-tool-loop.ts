// A tool built with tool() and a Zod schema gets parsed arguments; its result returns to the model
// as a ToolMessage, and the loop continues until the model answers without tool calls.
// Docs: langchain/tools.mdx, langchain/agents.mdx
import { AIMessage } from "@langchain/core/messages";
import { createAgent, fakeModel, tool } from "langchain";
import { z } from "zod";
import { check, kind, text } from "./lib/check.ts";

const calls: Array<{ city: string; unit: string }> = [];
const weather = tool(
  async (input) => {
    calls.push(input);
    return `${input.city}: 21${input.unit}`;
  },
  {
    name: "get_weather",
    description: "Get the weather for a city",
    schema: z.object({ city: z.string(), unit: z.enum(["C", "F"]).default("C") }),
  },
);
const model = fakeModel()
  .respondWithTools([{ name: "get_weather", args: { city: "Lisbon" }, id: "call_1" }])
  .respond(new AIMessage("It is 21C in Lisbon."));
const result = await createAgent({ model, tools: [weather] }).invoke({
  messages: [{ role: "user", content: "Weather in Lisbon?" }],
});

const sent = result.messages.flatMap((m) => (AIMessage.isInstance(m) ? (m.tool_calls ?? []) : []));
check(
  calls.length > 0 &&
    calls.every(
      (c, i) => JSON.stringify(c) === JSON.stringify({ city: sent[i]?.args.city, unit: sent[i]?.args.unit ?? "C" }),
    ),
  "the tool gets the input the model sent, with unit C when it sent none",
);
const script = [{ city: "Lisbon", unit: "C" }];
check(JSON.stringify(calls) === JSON.stringify(script), "the tool gets the script's Lisbon and C", { script: true });
const kinds = result.messages.map(kind);
check(
  kinds[0] === "human" && kinds.includes("tool") && kinds.at(-1) === "ai",
  "the loop runs a tool call, a tool result and ends on the model's answer",
);
check(JSON.stringify(kinds) === '["human","ai","tool","ai"]', "human, tool call, tool result, answer", {
  script: true,
});
const toolMsg = model.calls[1]?.messages.find((m) => kind(m) === "tool");
check(
  toolMsg !== undefined && calls.length > 0 && text(toolMsg) === `${calls[0].city}: 21${calls[0].unit}`,
  "the tool result reaches the next model call",
);
check(toolMsg && text(toolMsg) === "Lisbon: 21C", "the tool result is the script's Lisbon: 21C", { script: true });
check(text(result.messages.at(-1)).length > 0, "the loop ends on the model's answer");
check(text(result.messages.at(-1)) === "It is 21C in Lisbon.", "the final answer is the script's exact text", {
  script: true,
});
