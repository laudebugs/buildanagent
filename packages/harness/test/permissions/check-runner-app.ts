// An app whose check never ends: `check-runner.test.ts` starts it with the check's file and how the app is to end. It
// says "ready" once the runner is made, and ends by itself when its standard input closes.
import process from "node:process";
import { createCheckRunner } from "@buildanagent/harness/permissions/node";

const [file, ending] = process.argv.slice(2) as [string, string];
const runner = await createCheckRunner({ file, timeoutMs: 60_000 });
void runner.run({ call: { tool: "loops", input: {} }, evidence: null });
process.stdout.write("ready");
process.stdin.resume();
process.stdin.on("end", () => {
  if (ending === "exit") process.exit(0);
  if (ending === "crash") throw new Error("the app crashed");
});
