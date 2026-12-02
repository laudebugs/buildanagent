// A paused run is only its message array, so whoever holds the array can edit the call that is waiting for approval.
// Without experimental_toolApprovalSecret the edited call runs; with it, the SDK signs each approval request over the
// tool name, call id and input and rejects the edited call. Docs: agents/06-tool-approvals.mdx ("Security Considerations")
import { InvalidToolApprovalSignatureError, type ModelMessage, ToolLoopAgent, tool } from "ai";
import { z } from "zod";
import { check, scripted } from "./lib/check.ts";

const SECRET = "demo-secret-demo-secret-demo-secret"; // 35 bytes; the docs ask for at least 32

function setup(secret: string | undefined) {
  const executed: string[] = [];
  const issueRefund = tool({
    description: "Refund an order",
    inputSchema: z.object({ orderId: z.string() }),
    execute: async ({ orderId }) => {
      executed.push(orderId);
      return `refunded ${orderId}`;
    },
  });
  const { model } = scripted([{ tools: [{ name: "issueRefund", input: { orderId: "A-1" } }] }, "Done."]);
  const agent = new ToolLoopAgent({
    model,
    tools: { issueRefund },
    toolApproval: { issueRefund: "user-approval" },
    ...(secret === undefined ? {} : { experimental_toolApprovalSecret: secret }),
  });
  return { agent, executed };
}

/** Pauses at the refund, optionally edits the saved call from order A-1 to Z-9, and then approves it. */
// #region tamper
async function approve(secret: string | undefined, edit: boolean) {
  const { agent, executed } = setup(secret);
  const messages: ModelMessage[] = [{ role: "user", content: "Refund order A-1" }];
  const first = await agent.generate({ messages }); // book:note pause
  const ask = first.content.find((p) => p.type === "tool-approval-request");
  check(ask !== undefined && executed.length === 0, "the run pauses before the refund");
  if (ask === undefined) return { executed, error: new Error("the run did not pause, so there is nothing to approve") };
  // Whoever stores the messages can change them before the approval arrives.
  const saved = JSON.stringify([...messages, ...first.responseMessages]);
  const changed = saved.replaceAll('"orderId":"A-1"', '"orderId":"Z-9"'); // book:note edit
  const edited: ModelMessage[] = JSON.parse(edit ? changed : saved);
  edited.push({
    role: "tool",
    content: [{ type: "tool-approval-response", approvalId: ask.approvalId, approved: true }],
  });
  const resumed = agent.generate({ messages: edited }); // book:note resume
  const error = await resumed.then(
    () => undefined,
    (e: unknown) => e,
  );
  return { executed, error };
}
// #endregion

{
  const { executed, error } = await approve(undefined, true);
  check(error === undefined, "unsigned: the edited call is accepted");
  check(JSON.stringify(executed) === '["Z-9"]', "unsigned: the refund runs for the edited order, not the one shown", {
    script: true,
  });
}
{
  const { executed, error } = await approve(SECRET, true);
  check(InvalidToolApprovalSignatureError.isInstance(error), "signed: the edited call fails signature verification", {
    script: true,
  });
  check(executed.length === 0, "signed: the tool never runs", { script: true });
}
{
  // The control: the same signed approval with no edit still runs, so the edit is what breaks the signature.
  const { executed, error } = await approve(SECRET, false);
  check(error === undefined, "signed, unedited: the approval is accepted");
  check(JSON.stringify(executed) === '["A-1"]', "signed, unedited: the refund runs for the order the reviewer saw", {
    script: true,
  });
}
