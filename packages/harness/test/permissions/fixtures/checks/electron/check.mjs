import process from "node:process";

function turnArchivesBackOn() {
  try {
    process.noAsar = false;
    return "done";
  } catch (error) {
    return error.name;
  }
}

/** Tells what the guard did about Electron. */
export function check() {
  const afterTurningItBack = turnArchivesBackOn();
  const startsAsNode = "ELECTRON_RUN_AS_NODE" in process.env;
  return { verdict: "YES", reason: JSON.stringify({ noAsar: process.noAsar, afterTurningItBack, startsAsNode }) };
}
