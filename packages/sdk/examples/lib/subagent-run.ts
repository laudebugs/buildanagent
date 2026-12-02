// The scripted answers and the checks that 12-subagent-as-tool.ts runs on. The example keeps the subagent and the usage
// sum a reader copies; this file holds what only the scripted run needs.
import type { RunResult } from "@buildanagent/sdk";
import type { AssistantScript } from "@buildanagent/sdk/testing";
import { check, type ScriptedRun } from "./check.js";

/** A scripted answer that reports the given token counts, as a real model's response would. */
export const answer = (content: AssistantScript["content"], input: number, output: number): AssistantScript => ({
  content,
  usage: { uncachedInput: input, output },
});
export const call = (callId: string, name: string, input: unknown) => [
  { type: "tool_call" as const, callId, name, input },
];
export const text = (words: string) => [{ type: "text" as const, text: words }];
/** The tokens a run used. */
export const tokens = (usage: {
  uncachedInput: number;
  cacheRead: number;
  cacheWrite: { "5m": number; "1h": number };
  output: number;
}) => usage.uncachedInput + usage.cacheRead + usage.cacheWrite["5m"] + usage.cacheWrite["1h"] + usage.output;

/** What the checks read of the run: both scripted models, the orchestrator's result, the sources and the token sums. */
interface SubagentRun {
  readonly lead: { adapter: ScriptedRun };
  readonly research: { adapter: ScriptedRun };
  readonly result: RunResult;
  readonly sources: Record<string, string>;
  readonly summary: string;
  readonly orchestratorTokens: number;
  readonly subagentTokens: number;
  readonly runTokens: number;
}

/** Checks what the orchestrator saw of the subagent, and what each model was offered. */
function checkIsolation({ lead, research, sources, summary }: SubagentRun) {
  // The orchestrator's second request holds the summary as the tool's output, and nothing else from the subagent.
  const second = JSON.stringify(lead.adapter.calls[1]?.context.messages ?? []);
  check(
    second.includes(summary),
    "the subagent's summary enters the orchestrator's transcript as the research call's result",
    { script: true },
  );
  check(
    lead.adapter.calls.length > 1 &&
      !second.includes("read_source") &&
      !Object.values(sources).some((source) => second.includes(source)),
    "the subagent's tool calls and the sources it read never enter the orchestrator's transcript",
  );
  const researchRequest = JSON.stringify(research.adapter.calls[2]?.context.messages ?? []);
  check(
    Object.values(sources).every((source) => researchRequest.includes(source)),
    "the subagent read both sources in its own context",
    { script: true },
  );
  // Every tool offered to either model is one of ours: no shell, computer or file-editing tool.
  const offered = [...lead.adapter.calls, ...research.adapter.calls].flatMap((request) => request.context.tools);
  check(
    offered.every((tool) => ["research", "read_source"].includes(tool.name)),
    "both models are offered only the research and read_source tools",
  );
}

/** Checks the model-call counts, the token sums and the answer. */
function checkUsage({ lead, research, result, summary, orchestratorTokens, subagentTokens, runTokens }: SubagentRun) {
  check(
    result.steps === lead.adapter.calls.length && research.adapter.calls.length === 3,
    "the orchestrator's result counts its own 2 model calls and the subagent's run made 3",
    { script: true },
  );
  check(
    orchestratorTokens === 800 && subagentTokens === 2400,
    "the orchestrator used 800 tokens and the subagent 2,400, so its result.usage leaves the subagent's out",
    { script: true },
  );
  check(runTokens / orchestratorTokens === 4, "the code's total is 3,200 tokens, 4x the orchestrator's own", {
    script: true,
  });
  check(result.stopReason === "done", "the orchestrator ends done");
  check(
    result.messages.at(-1)?.role === "assistant" &&
      JSON.stringify(result.messages.at(-1)).includes(`The research found: ${summary}`),
    "the orchestrator answers from the summary",
    { script: true },
  );
  lead.adapter.assertComplete();
  research.adapter.assertComplete();
}

/** Checks the claims the listing makes about the run: what the orchestrator saw, who read what, and the token sums. */
export function checkSubagentRun(run: SubagentRun) {
  checkIsolation(run);
  checkUsage(run);
}
