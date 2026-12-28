// The receipt of one turn: a person asked for a coat and approved its price, and the agent bought it. No check ran, so
// the evidence and check steps say "none".
import type { ReceiptStepFields } from "@buildanagent/agent-safety";

// #region steps
const callId = "call-1";
const at = "2026-12-27T10:00:00.000Z";
const none = { callId, status: "none" } as const;

/** What one turn did, from the person's request to the agent's reply. */
export const purchaseSteps: ReceiptStepFields[] = [
  { step: "goal", messages: [[{ type: "text", text: "Buy the blue coat" }]] },
  { step: "policy", calls: [{ callId, tool: "buy", input: { sku: "coat", usd: 95 }, decision: "ask" }] },
  { step: "evidence", calls: [none] },
  { step: "check", calls: [none] },
  { step: "approval", calls: [{ callId, answers: [{ kind: "approval", decision: "allow", by: "ada", at }] }] },
  { step: "effect", calls: [{ callId, outcome: "applied", result: [{ type: "text", text: "Order 4417" }], at }] },
  { step: "reply", text: "I bought the blue coat for $95." },
];
// #endregion
