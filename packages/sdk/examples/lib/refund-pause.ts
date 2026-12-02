// What 12-approval-tamper.ts pauses on: a gate that asks before every tool call, and the scripted model's one call, a
// refund for order A-1.
export const gate = { beforeToolCall: () => ({ decision: "ask" as const }) };
export const CALL = {
  content: [{ type: "tool_call" as const, callId: "call-1", name: "issue_refund", input: { orderId: "A-1" } }],
};
