// Compares what a shopping agent says with what its log shows, and gives the app what it needs for a correction and for
// a list of what really happened.
import {
  type ActionProofs,
  type Claim,
  compareClaims,
  type ReadSessionLogsOptions,
  readSessionLogs,
} from "@buildanagent/harness/session";

/** Which tool proves an order, and where its call holds the item and the price. */
const PROOFS: ActionProofs = {
  order: {
    tools: ["place_order"],
    read: ({ input }) => {
      // The model wrote the input, so check each field before you use it.
      const { item, total } = (input ?? {}) as Record<string, unknown>;
      return {
        ...(typeof item === "string" ? { target: item } : {}),
        ...(typeof total === "number" ? { amount: total } : {}),
        currency: "USD",
      };
    },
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
