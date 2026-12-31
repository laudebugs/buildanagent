// What LangChain sends to Anthropic for a typed result. A plain schema forces a tool call (tool_choice "any"), which
// Anthropic's docs say newer Claude models reject, as other models do with manual extended thinking. providerStrategy()
// sends the schema as Anthropic's own output format and forces nothing. The real ChatAnthropic builds each request, and
// a stand-in for fetch records and answers it, so nothing reaches the network. If a check fails, LangChain changed a
// request: read finding F10 in docs/reference/langchain/fact-check.md again.
// Docs: langchain/structured-output.mdx
import { ChatAnthropic, type ChatAnthropicInput } from "@langchain/anthropic";
import { createAgent, providerStrategy } from "langchain";
import { z } from "zod";
import { check } from "./lib/check.ts";

const Triage = z.object({ category: z.enum(["bug", "billing"]), urgent: z.boolean() }).meta({ title: "Triage" });
const ANSWER = { category: "billing", urgent: true };

/** The fields of a Messages API request that decide how Claude returns the typed result. */
interface AnthropicRequest {
  thinking?: { type: string };
  tools?: { name: string }[];
  tool_choice?: { type: string };
  output_config?: { format?: { type: string; schema: { properties: object } } };
}

/** Runs an agent with a typed result once, and returns the one request that LangChain sent for it. */
async function requestFor(modelFields: ChatAnthropicInput, schema: "plain" | "providerStrategy") {
  const requests: AnthropicRequest[] = [];
  const recordAndAnswer: typeof fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body)) as AnthropicRequest;
    requests.push(request);
    // Answer in the form the request asks for, so that the agent can finish.
    const content = request.output_config?.format
      ? { type: "text", text: JSON.stringify(ANSWER) }
      : { type: "tool_use", id: "toolu_1", name: "Triage", input: ANSWER };
    return Response.json({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: modelFields.model,
      content: [content],
      stop_reason: content.type === "text" ? "end_turn" : "tool_use",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  };
  const model = new ChatAnthropic({
    ...modelFields,
    apiKey: "not-a-real-key",
    maxRetries: 0,
    clientOptions: { fetch: recordAndAnswer },
  });
  const agent =
    schema === "plain"
      ? createAgent({ model, tools: [], responseFormat: Triage })
      : createAgent({ model, tools: [], responseFormat: providerStrategy(Triage) });
  const result = await agent.invoke({ messages: [{ role: "user", content: "I was charged twice!" }] });
  check(
    requests.length === 1 && result.structuredResponse.category === ANSWER.category,
    `${modelFields.model}, ${schema}: one request gives the typed result`,
  );
  return requests[0];
}

const modelsToCheck: ChatAnthropicInput[] = [
  { model: "claude-sonnet-5-6" },
  { model: "claude-sonnet-5-5" },
  { model: "claude-sonnet-4-6", maxTokens: 4096, thinking: { type: "enabled", budget_tokens: 1024 } },
];
for (const modelFields of modelsToCheck) {
  const plain = await requestFor(modelFields, "plain");
  check(plain.thinking?.type === modelFields.thinking?.type, "the request keeps the model's thinking setting");
  check(plain.tool_choice?.type === "any", "a plain schema forces a tool call");
  check(plain.tools?.length === 1 && plain.tools[0].name === "Triage", "the schema is the only tool");
  check(plain.output_config?.format === undefined, "a plain schema sends no output format");

  const native = await requestFor(modelFields, "providerStrategy");
  check(native.tool_choice === undefined && !native.tools?.length, "providerStrategy() sends no tool and forces none");
  const format = native.output_config?.format;
  check(format?.type === "json_schema", "providerStrategy() sends an output format");
  check(Object.keys(format.schema.properties).join() === "category,urgent", "the format holds the schema's fields");
}
