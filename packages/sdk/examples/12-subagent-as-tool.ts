// A subagent as a tool on our packages. The SDK has no asTool() helper: a tool's execute() starts a nested run() with
// nestedRunDepth(ctx), and what it returns is all the orchestrator reads of that run. The subagent reads its sources
// in its own context, so its tool calls and the source text never reach the orchestrator. Each run's result.usage
// counts only that run's own model calls, so the code adds the two. The token counts are scripted: they make the total
// 4x the orchestrator's own tokens, and no model measured them. The book's Chapter 8 lists it beside the OpenAI
// Agents SDK's agent.asTool().
import { defineTool, nestedRunDepth, run } from "@buildanagent/sdk";
import { z } from "zod";
import { scripted } from "./lib/check.js";
import { answer, call, checkSubagentRun, text, tokens } from "./lib/subagent-run.js";

const SOURCES: Record<string, string> = {
  "a.md": "Source A: the 2024 survey found that 61% of teams log every tool call.",
  "b.md": "Source B: the 2025 follow-up found that 74% of teams log every tool call.",
};
const SUMMARY = "Tool-call logging rose from 61% of teams in 2024 to 74% in 2025.";

// A read-only lookup in memory; it touches neither the file system nor the network.
const readSource = defineTool({
  name: "read_source",
  description: "Read one research source by name",
  inputSchema: z.object({ name: z.enum(["a.md", "b.md"]) }),
  async execute({ name }) {
    return { content: [{ type: "text", text: SOURCES[name] ?? "" }] };
  },
});

// #region subagent
const research = scripted([
  // The subagent's context grows with each source it reads, and each call pays for all of it again.
  answer(call("r1", "read_source", { name: "a.md" }), 300, 20),
  answer(call("r2", "read_source", { name: "b.md" }), 800, 20),
  answer(text(SUMMARY), 1200, 60),
]);
let subagentTokens = 0;
const researchTool = defineTool({
  name: "research",
  description: "Research a question in the sources and return a one-sentence summary",
  inputSchema: z.object({ input: z.string() }),
  async execute({ input }, ctx) {
    const child = await run({
      model: research.model,
      system: "Read every source you need, then answer in one sentence.",
      tools: [readSource],
      input,
      signal: ctx.signal,
      ...nestedRunDepth(ctx),
    }).result;
    subagentTokens += tokens(child.usage); // book:note own-usage
    if (child.stopReason !== "done") {
      return { content: [{ type: "text", text: `The research run ended ${child.stopReason}.` }], isError: true };
    }
    const last = child.messages.at(-1);
    const summary = last?.role === "assistant" ? last.content.flatMap((b) => (b.type === "text" ? [b.text] : [])) : [];
    return { content: [{ type: "text", text: summary.join("") }] }; // book:note summary
  },
});
// #endregion

// #region orchestrator
const lead = scripted([
  answer(call("o1", "research", { input: "How did tool-call logging change?" }), 300, 40),
  answer(text(`The research found: ${SUMMARY}`), 380, 80),
]);
const result = await run({
  model: lead.model,
  system: "Delegate research to the research tool, then answer the user.",
  tools: [researchTool],
  input: "Has tool-call logging become more common?",
}).result;
// #endregion

// #region usage
const orchestratorTokens = tokens(result.usage); // book:note run-usage
const runTokens = orchestratorTokens + subagentTokens;
console.log(`orchestrator ${orchestratorTokens}, subagent ${subagentTokens}, run ${runTokens} tokens`);
console.log(`with these scripted counts, the run's total is ${runTokens / orchestratorTokens}x the orchestrator's own`);
// #endregion
checkSubagentRun({
  lead,
  research,
  result,
  sources: SOURCES,
  summary: SUMMARY,
  orchestratorTokens,
  subagentTokens,
  runTokens,
});
