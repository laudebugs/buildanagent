// A second process of the file lease store test: it decides one call that a lease with one count a day covers, prints
// the decision, and is killed before the call could run. With "approved", a hook asks first and a person says yes.
import { writeSync } from "node:fs";
import process from "node:process";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { fileLeaseStore } from "@buildanagent/harness/permissions/node";
import { base, input, registryOf } from "./helpers.js";
import { buy, leaseOf, leasing, webAccess } from "./web-helpers.js";

const [dir, mode] = process.argv.slice(2) as [string, "alone" | "approved"];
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
    ...leasing([await leaseOf({ scope: { maxDailyOps: 1 } })], { store: fileLeaseStore({ dir }) }),
  },
  registryOf(),
);
const call = buy();
const first = await pipeline.gate(() => input()).beforeToolCall?.(call as never);
const second = first?.decision === "ask" ? await first.recheck?.({} as never, call.input) : first?.decision;
writeSync(1, JSON.stringify([first?.decision, second]));
process.kill(process.pid, "SIGKILL");
