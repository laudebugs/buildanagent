/**
 * The approval card of a call that waits for a person: the app's `approvalCard` function names the fields, and the
 * harness checks them and builds the card. A turn hands this builder to the SDK, which signs the card and compares it
 * again before an approved call runs. A code call has no SDK run, so it does both itself.
 */
import { buildCanonicalApprovalCard } from "@buildanagent/agent-safety";
import type { ApprovalCardBuilder, CanonicalApprovalCard } from "@buildanagent/sdk";
import type { ApprovalCardFunction, Harness } from "../harness.js";

/**
 * The card `cardFields` gives for one call, or `undefined` when it gives none. `call.tool` is the canonical name. The function gets a copy of the input, so it can't change what runs. */
export async function buildCard<H>(
  cardFields: ApprovalCardFunction<H>,
  call: { readonly tool: string; readonly input: unknown; readonly hostContext: H | undefined },
): Promise<CanonicalApprovalCard | undefined> {
  const fields = await cardFields({
    tool: call.tool,
    input: structuredClone(call.input),
    hostContext: call.hostContext,
  });
  return fields === undefined ? undefined : buildCanonicalApprovalCard(fields);
}

/** The SDK option that gives a turn's requests their cards, or nothing for a harness without an `approvalCard`. */
export function cardRunOption<H>({ approvalCard }: Harness<H>): { approvalCard?: ApprovalCardBuilder } {
  if (approvalCard === undefined) return {};
  return {
    // The model calls a tool by its canonical name, the only one it is told. A turn passes its host context to the SDK as
    // `app`, so `app` here is that value.
    approvalCard: ({ tool, input, app }) => buildCard(approvalCard, { tool, input, hostContext: app as H | undefined }),
  };
}
