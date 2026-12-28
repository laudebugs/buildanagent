// A second process of the file lease store test: it decides one call that a lease with one count a day covers, prints
// the decision, and is killed before the call could run. With "approved", a hook asks first and a person says yes. With
// "asked", another gate asks a person after the lease covered the call. With "dies asking", the process is killed right
// before the lease would get its count back.
import { writeSync } from "node:fs";
import process from "node:process";
import { createPermissionPipeline, type LeaseStore } from "@buildanagent/harness/permissions";
import { fileLeaseStore } from "@buildanagent/harness/permissions/node";
import { composeInterceptors } from "@buildanagent/sdk";
import { base, input, registryOf } from "./helpers.js";
import { buy, leaseOf, leasing, webAccess } from "./web-helpers.js";

const [dir, mode] = process.argv.slice(2) as [string, "alone" | "approved" | "asked" | "dies asking"];
const files = fileLeaseStore({ dir });
const store: LeaseStore = {
  reserveOperation: (operation) => files.reserveOperation(operation),
  hasRoom: (operation) => files.hasRoom(operation),
  isRevoked: (leaseId) => files.isRevoked(leaseId),
  revokeLease: (leaseId) => files.revokeLease(leaseId),
  deleteExpired: (now) => files.deleteExpired(now),
  async undoReservation(operation) {
    if (mode === "dies asking") printAndDie(["ask"]);
    await files.undoReservation(operation);
  },
};
function printAndDie(decisions: unknown[]): void {
  writeSync(1, JSON.stringify(decisions));
  process.kill(process.pid, "SIGKILL");
}
let asksNext = mode === "approved";
const pipeline = createPermissionPipeline(
  {
    ...base,
    webAccess,
    hooks: [
      async () => {
        if (!asksNext) return undefined;
        asksNext = false;
        return { decision: "ask", reason: "Is this right?" };
      },
    ],
    ...leasing([await leaseOf({ scope: { maxDailyOps: 1 } })], { store }),
  },
  registryOf(),
);
const call = buy();
const asks = mode === "asked" || mode === "dies asking" ? { beforeToolCall: () => ({ decision: "ask" as const }) } : {};
const first = await composeInterceptors(
  pipeline.gate(() => input()),
  asks,
).beforeToolCall?.(call as never);
// The request as a run hands it to a `recheck`, with the answer that a person gave.
const answered = { [Symbol.for("buildanagent.recheck.answeredBy")]: { by: "ada" } } as never;
const second = first?.decision === "ask" ? await first.recheck?.(answered, call.input) : first?.decision;
printAndDie([first?.decision, second]);
