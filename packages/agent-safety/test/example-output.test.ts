// The docs show what three examples return beside their code, so each output is compared with its file in
// examples/output/ (scripts/example-output.ts). The file stays in Node, because it reads those files from disk, which
// the workerd suite can't (workerd-suite.test.ts lists it as Node-only).
import { memoryEffectStore } from "@buildanagent/agent-safety";
import { test } from "vitest";
import { checkExampleOutput } from "../../../scripts/example-output.js";
import { declinedRefund } from "../examples/outcome-tool.js";
import { type RefundApi, RefundDeclined, refundTool, refundTwice } from "../examples/quick-start.js";

/** A payment API that issues refund `re_1`, or declines every refund. */
function payments(declines = false): RefundApi {
  return {
    async refund() {
      if (declines) throw new RefundDeclined("card declined");
      return { id: "re_1" };
    },
  };
}

test("the quick start's two refund texts are the output its page shows", async () => {
  const texts = await refundTwice(payments());
  checkExampleOutput(new URL("../examples/output/quick-start.txt", import.meta.url), texts.join("\n"));
});

test("the quick start's declined refund text is the output its page shows", async () => {
  const scope = { tenant: "ada", session: "chat-1", branch: "main", toolCallId: "call-1" };
  const input = { orderId: "o-42", amountCents: 1250 };
  const rendered = await refundTool(memoryEffectStore(), scope, payments(true), input);
  checkExampleOutput(new URL("../examples/output/quick-start-declined.txt", import.meta.url), rendered.text);
});

test("the declined outcome, with the defaults writeOutcome() filled in, is the output the outcomes page shows", () => {
  checkExampleOutput(
    new URL("../examples/output/outcome-tool.txt", import.meta.url),
    JSON.stringify(declinedRefund(), null, 2),
  );
});
