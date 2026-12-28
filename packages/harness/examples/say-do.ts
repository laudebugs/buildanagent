// Compares what a bookkeeping agent says with what its log shows, and gives the app what it needs for a correction and for
// a list of what really happened.
import {
  type ActionProofs,
  type Claim,
  compareClaims,
  type ReadSessionLogsOptions,
  readSessionLogs,
} from "@buildanagent/harness/session";

/** Which tool proves a payment, and where its call holds the invoice number and the amount. */
const PROOFS: ActionProofs = {
  payment: {
    tools: ["pay_invoice"],
    read: ({ input }) => {
      // The model wrote the input, so check each field before you use it.
      const { invoice, total } = (input ?? {}) as Record<string, unknown>;
      return {
        ...(typeof invoice === "string" ? { target: invoice } : {}),
        ...(typeof total === "number" ? { amount: total } : {}),
        currency: "USD",
      };
    },
    // Two invoice numbers that differ are two invoices. Leave this out when targets are names, such as "jacket".
    sameTarget: () => false,
  },
};

/** Compares a reply with the logs of its session and its helpers. `claims` is what your own code read in the reply. */
export async function checkReply(reply: string, claims: readonly Claim[], where: ReadSessionLogsOptions) {
  const logs = await readSessionLogs(where);
  const { mismatches, actions } = await compareClaims({ ...logs, reply, claims, proofs: PROOFS });
  return {
    corrections: mismatches.map(({ code, claim, logged }) => ({ code, said: claim.amount, logged: logged?.amount })),
    happened: actions.map(({ tool, state }) => `${tool}: ${state}`),
  };
}
