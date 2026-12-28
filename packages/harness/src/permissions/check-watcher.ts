/**
 * The watcher that `check-runner.ts` starts beside each check. A check in an endless loop can't notice that its app is
 * gone, and Node has no means to end it from inside. This process holds one end of a pipe from the app. The system
 * closes the pipe however the app ends, and the watcher then kills the check and ends.
 *
 * It gets the check's process id and none of its data. When the check ends first, the app kills the watcher.
 */
import process from "node:process";

const checkPid = Number(process.argv[2]);

// Ctrl-C in a terminal reaches this process too, and the app may survive it.
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) process.on(signal, () => {});

// On some systems a pipe whose other end is gone gives an error first. It closes in any case.
process.stdin.on("error", () => {});
process.stdin.on("close", () => {
  try {
    process.kill(checkPid, "SIGKILL");
  } catch {
    // The check has ended already.
  }
  process.exit();
});
process.stdin.resume();
