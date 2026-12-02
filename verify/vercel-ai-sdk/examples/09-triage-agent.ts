// Capstone: a support-triage agent on ToolLoopAgent, the same agent every reference builds.
// It looks up the customer's order, classifies the ticket with structured output, and asks a
// human before issuing a refund; an explicit stopWhen caps the loop.
// Docs: agents/building-agents.mdx, agents/tool-approvals.mdx, agents/loop-control.mdx,
// ai-sdk-core/generating-structured-data.mdx
import {
  isStepCount,
  type ModelMessage,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  ToolLoopAgent,
  tool,
} from "ai";
import { z } from "zod";
import { check, scripted, systemText, toolNames } from "./lib/check.ts";

const orders: Record<string, { status: string; amount: number }> = { "A-1": { status: "delivered", amount: 40 } };
const refunds: string[] = [];

const lookupOrder = tool({
  description: "Look up an order by id",
  inputSchema: z.object({ orderId: z.string() }),
  execute: async ({ orderId }) => orders[orderId] ?? { status: "unknown", amount: 0 },
});
const issueRefund = tool({
  description: "Refund an order in full",
  inputSchema: z.object({ orderId: z.string(), reason: z.string() }),
  execute: async ({ orderId }) => {
    refunds.push(orderId);
    return { refunded: orderId };
  },
});
const Triage = z.object({
  category: z.enum(["billing", "shipping", "bug", "other"]),
  action: z.enum(["refunded", "escalated", "answered"]),
  summary: z.string(),
});

const { model, requests } = scripted([
  { tools: [{ name: "lookupOrder", input: { orderId: "A-1" } }] }, // book:note script
  { tools: [{ name: "issueRefund", input: { orderId: "A-1", reason: "charged twice" } }] },
  JSON.stringify({ category: "billing", action: "refunded", summary: "Refunded A-1 after a double charge." }),
]);

const agent = new ToolLoopAgent({
  model,
  instructions: "You triage support tickets. Look up the order first. Refund with issueRefund; a person approves it.",
  tools: { lookupOrder, issueRefund },
  toolApproval: { issueRefund: "user-approval" }, // book:note gate
  output: Output.object({ schema: Triage, name: "triage" }), // book:note typed
  stopWhen: isStepCount(8), // book:note cap
});

// A reply cut off before it fits the schema makes generate() throw NoObjectGeneratedError, and a turn that ends on a
// tool call makes reading its output throw NoOutputGeneratedError. Either way the turn gives undefined, so the checks
// below say what failed and the run goes on.
const unfinished = (error: unknown) => {
  if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) return undefined;
  throw error;
};

// Turn 1: the agent looks up the order, then asks to refund it.
const messages: ModelMessage[] = [{ role: "user", content: "I was charged twice for order A-1. Please refund it." }];
const first = await agent.generate({ messages }).catch(unfinished);
check(systemText(requests[0]).startsWith("You triage support tickets."), "instructions are the system message");
check(JSON.stringify(toolNames(requests[0])) === '["issueRefund","lookupOrder"]', "both tools are offered");
const lookup = first?.steps[0].staticToolResults.find((r) => r.toolName === "lookupOrder");
check(lookup?.toolName === "lookupOrder" && lookup.output.status === "delivered", "step 1 looks up the order");
const asks = first?.content.filter((p) => p.type === "tool-approval-request") ?? [];
check(asks.length === 1 && asks[0].toolCall.toolName === "issueRefund", "the refund waits for approval");
check(refunds.length === 0, "no refund before approval"); // book:note side-effect

// A human approves; turn 2 runs the refund and returns the structured triage record.
const ask = asks[0];
check(ask !== undefined, "turn 1 paused at a refund, so turn 2 has an approval to send");
if (first !== undefined && ask !== undefined) {
  messages.push(...first.responseMessages, {
    role: "tool",
    content: [{ type: "tool-approval-response", approvalId: ask.approvalId, approved: true }],
  });
  const record = await agent
    .generate({ messages })
    .then((second) => second.output)
    .catch(unfinished);
  check(JSON.stringify(refunds) === '["A-1"]', "after approval the refund runs exactly once");
  check(record !== undefined, "turn 2 ends in a triage record that fits the schema");
  check(record !== undefined && record.summary.length > 0, "the typed triage record carries a summary");
  check(
    record?.category === "billing" && record.action === "refunded",
    "the agent returns the scripted triage record",
    { script: true },
  );
  check(requests.length === 3, "three model calls: lookup, refund, answer", { script: true }); // book:note count
  check(requests.at(-1)?.responseFormat?.type === "json", "the final call asks for JSON");
  if (record !== undefined) console.log(record.summary);
}
