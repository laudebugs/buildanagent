// The main process of the Electron app that `check-runner.electron.ts` starts. `CHECK_TASK` holds what to run, as JSON:
// `{ options, input }`, for `createCheckRunner()` and `run()`. The app says on standard output how each step went, one
// JSON value on a line.
import { subscribe } from "node:diagnostics_channel";
import { writeFileSync, writeSync } from "node:fs";
import process from "node:process";
import { createCheckRunner } from "@buildanagent/harness/permissions/node";
import { app } from "electron";

const say = (message) => writeSync(1, `${JSON.stringify(message)}\n`);

// Every process that the app starts, by any way of `node:child_process`.
let startedProcesses = 0;
subscribe("child_process", () => {
  startedProcesses += 1;
});

async function runTask({ options, input }) {
  let runner;
  try {
    runner = await createCheckRunner(options);
  } catch (error) {
    say({ refusal: { code: error.code, message: error.message }, startedProcesses });
    return;
  }
  const running = runner.run(input);
  say({ isRunning: true });
  const result = await running;
  say({ result, startedProcesses });
}

async function main() {
  await app.whenReady();
  if (process.env.CHECK_TASK === undefined) {
    // The test started the app's program as Node, and it opened the app instead.
    writeFileSync("second-copy.txt", "");
  } else {
    await runTask(JSON.parse(process.env.CHECK_TASK));
  }
  app.exit(0);
}

// Not awaited, because Electron is ready only once this module has loaded.
main().catch((error) => {
  console.error(error);
  app.exit(1);
});
