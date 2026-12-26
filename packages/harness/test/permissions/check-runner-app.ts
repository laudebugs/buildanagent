// An app that exits while one of its checks still runs: `check-runner.test.ts` starts it with the check's file.
import process from "node:process";
import { createCheckRunner } from "@buildanagent/harness/permissions/node";

const runner = await createCheckRunner({ file: process.argv[2] as string, timeoutMs: 60_000 });
void runner.run({ call: { tool: "loops", input: {} }, evidence: null });
setTimeout(() => {
  process.stdout.write("exiting");
  process.exit(0);
}, 500);
