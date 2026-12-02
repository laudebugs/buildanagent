// Human-in-the-loop: a tool that needs approval pauses the run; the state is serialised,
// restored, approved or rejected, and the run resumes.
// Docs: guides/human-in-the-loop.mdx, examples/docs/human-in-the-loop/index.ts
import { Agent, RunState, tool } from "@openai/agents";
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
