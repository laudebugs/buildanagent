// Human-in-the-loop: a tool that needs approval pauses the run; the state is serialised,
// restored, approved or rejected, and the run resumes. A local MCP tool pauses the same way, but a saved approval
// doesn't count for its call.
// Docs: guides/human-in-the-loop.mdx, examples/docs/human-in-the-loop/index.ts. The MCP rule is on no docs page: it is
// in the comments on `mcpConfig.toolNeedsApproval` (agents-core dist/agent.d.ts) and `RunState.fromString`.
import { Agent, type MCPServer, RunState, tool } from "@openai/agents";
import { assistantMessage, functionCall, ScriptedModel } from "@openai/agents/testing";
import { z } from "zod";
import { check, onBadReply, runner } from "./lib/check.ts";

function setup() {
  const executed: string[] = [];
  // #region needs-approval
  const refund = tool({
    name: "issue_refund",
    description: "Refund an order",
    parameters: z.object({ orderId: z.string() }),
    needsApproval: async () => true, // book:note rule
    execute: async ({ orderId }) => {
      executed.push(orderId);
      return `refunded ${orderId}`;
    },
  });
  // #endregion
  // #region scripted-model
  const model = new ScriptedModel([
    [functionCall("issue_refund", { orderId: "A-1" }, { callId: "call_refund" })], // book:note first-turn
    [assistantMessage("Done.")], // book:note second-turn
  ]);
  // #endregion
  const agent = new Agent({ name: "Refunds", model, tools: [refund] });
  return { agent, model, executed };
}

// a) Approve.
{
  const { agent, model, executed } = setup();
  // #region approve-resume
  const first = await runner.run(agent, "Refund order A-1").catch(onBadReply); // book:note pause
  const pending = first?.interruptions[0]; // undefined unless the model asked for the refund
  check(first?.interruptions.length === 1 && pending?.name === "issue_refund", "the run pauses with one interruption");
  check(executed.length === 0, "the tool does not execute before approval");
  let answer: unknown; // the resumed run's final output; it stays undefined when there is nothing to resume
  if (first !== undefined && pending !== undefined) {
    const saved = JSON.stringify(first.state); // book:note save
    const state = await RunState.fromString(agent, saved);
    state.approve(pending); // book:note resume
    answer = (await runner.run(agent, state).catch(onBadReply))?.finalOutput;
  }
  // #endregion
  check(JSON.stringify(executed) === JSON.stringify(["A-1"]), "after approve() and resume, the tool executes once");
  check(typeof answer === "string" && answer.length > 0, "the resumed run finishes");
  check(answer === "Done.", "the resumed run's final output is the script's exact text", { script: true });
  model.assertComplete();
}
// b) Reject.
{
  const { agent, executed } = setup();
  const first = await runner.run(agent, "Refund order A-1").catch(onBadReply);
  const pending = first?.interruptions[0];
  let answer: unknown;
  if (first !== undefined && pending !== undefined) {
    const state = await RunState.fromString(agent, JSON.stringify(first.state));
    state.reject(pending);
    answer = (await runner.run(agent, state).catch(onBadReply))?.finalOutput;
  }
  check(pending !== undefined && executed.length === 0, "the run pauses, and after reject() the tool never executes");
  check(typeof answer === "string" && answer.length > 0, "the model receives the rejection and still finishes");
  check(answer === "Done.", "the rejected run's final output is the script's exact text", { script: true });
}

/** An agent whose refund tool sits on a local MCP server, here a plain object, and whose MCP calls all need approval. */
function setupMcp() {
  const executed: unknown[] = [];
  const server: MCPServer = {
    name: "billing",
    cacheToolsList: false,
    connect: async () => {},
    close: async () => {},
    invalidateToolsCache: async () => {},
    listTools: async () => [
      {
        name: "issue_refund",
        description: "Refund an order",
        inputSchema: {
          type: "object",
          properties: { orderId: { type: "string" } },
          required: ["orderId"],
          additionalProperties: false,
        },
      },
    ],
    callTool: async (_toolName, args) => {
      executed.push(args?.orderId);
      return [{ type: "text", text: `refunded ${args?.orderId}` }];
    },
  };
  const model = new ScriptedModel([
    [functionCall("issue_refund", { orderId: "A-1" }, { callId: "call_refund" })],
    [assistantMessage("Done.")],
  ]);
  const agent = new Agent({ name: "Refunds", model, mcpServers: [server], mcpConfig: { toolNeedsApproval: true } });
  return { agent, executed };
}

// c) MCP: an approval given before saving is lost, and one given after restoring counts.
{
  const { agent, executed } = setupMcp();
  const first = await runner.run(agent, "Refund order A-1").catch(onBadReply);
  const pending = first?.interruptions[0];
  check(pending !== undefined, "a local MCP call pauses under mcpConfig.toolNeedsApproval");

  let savedAgain: string | undefined; // the state at the second pause; it stays undefined when the run doesn't pause again
  if (first !== undefined && pending !== undefined) {
    first.state.approve(pending);
    const approvedBeforeSaving = await RunState.fromString(agent, JSON.stringify(first.state));
    const resumed = await runner.run(agent, approvedBeforeSaving).catch(onBadReply);
    if (resumed?.interruptions.length === 1) savedAgain = JSON.stringify(resumed.state);
  }
  check(
    savedAgain !== undefined && executed.length === 0,
    "an approval saved with the run doesn't count: the run pauses again and the MCP tool never ran",
  );

  let finished = false;
  if (savedAgain !== undefined) {
    const restored = await RunState.fromString(agent, savedAgain);
    for (const call of restored.getInterruptions()) restored.approve(call);
    finished = (await runner.run(agent, restored).catch(onBadReply))?.interruptions.length === 0;
  }
  check(JSON.stringify(executed) === JSON.stringify(["A-1"]), "approved after restoring, the MCP tool executes once");
  check(finished, "the resumed run finishes");
}
// d) MCP: a rejection given before saving survives.
{
  const { agent, executed } = setupMcp();
  const first = await runner.run(agent, "Refund order A-1").catch(onBadReply);
  const pending = first?.interruptions[0];
  check(pending !== undefined, "the MCP call pauses again in a new run");

  let finished = false;
  if (first !== undefined && pending !== undefined) {
    first.state.reject(pending);
    const rejectedBeforeSaving = await RunState.fromString(agent, JSON.stringify(first.state));
    finished = (await runner.run(agent, rejectedBeforeSaving).catch(onBadReply))?.interruptions.length === 0;
  }
  check(finished && executed.length === 0, "a saved rejection counts: the run finishes and the MCP tool never ran");
}
