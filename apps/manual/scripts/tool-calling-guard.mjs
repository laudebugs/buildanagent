// Runs the tool-calling spike's runner under a memory sampler that stops it before macOS runs out of memory. On
// 2026-11-29 a run on a 16 GB M1 Pro restarted the machine, and later runs were stopped twice when free memory fell
// below 25%; the runner's own guard reads memory only before each run, so a sampler outside it checks every 5 seconds.
// The first stop sent SIGTERM, which the runner and its Chrome ignored, so the sampler sends SIGKILL to the runner's
// whole process group. The results file keeps every finished run, and the same command resumes from there.
//
// Usage: node apps/manual/scripts/tool-calling-guard.mjs [--min-free-percent 25] [--max-swap-growth-gb 4]
//          [--every 5] [--notes <file>] -- <the runner's own options>
// It exits 0 when the runner finishes, 2 when the sampler stopped it, and the runner's code otherwise. macOS only:
// it reads `memory_pressure -Q` and `sysctl vm.swapusage`.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const RUNNER = fileURLToPath(new URL("./tool-calling-spike.mjs", import.meta.url));

/** The free-memory percentage in `memory_pressure -Q`'s output. */
export function freePercentOf(output) {
  const match = /free percentage:\s*(\d+)%/.exec(output);
  if (match === null) throw new Error(`no free percentage in memory_pressure's output: ${output.trim()}`);
  return Number(match[1]);
}

/** The swap in use, in MB, in `sysctl vm.swapusage`'s output. */
export function swapUsedMbOf(output) {
  const match = /used = ([\d.]+)M/.exec(output);
  if (match === null) throw new Error(`no swap in use in sysctl's output: ${output.trim()}`);
  return Number(match[1]);
}

/** Why the run must stop now, or undefined while memory holds. */
export function stopReason({ freePercent, swapGrowthMb }, { minFreePercent, maxSwapGrowthMb }) {
  if (freePercent < minFreePercent) return `free memory fell to ${freePercent}%, under ${minFreePercent}%`;
  if (swapGrowthMb > maxSwapGrowthMb) {
    return `swap grew by ${Math.round(swapGrowthMb)} MB, over ${maxSwapGrowthMb} MB`;
  }
  return undefined;
}

const sample = () => ({
  freePercent: freePercentOf(execFileSync("memory_pressure", ["-Q"], { encoding: "utf8" })),
  swapMb: swapUsedMbOf(execFileSync("sysctl", ["vm.swapusage"], { encoding: "utf8" })),
});

function main() {
  if (process.platform !== "darwin") throw new Error("the guard reads macOS's memory tools, so it runs only on macOS");
  const split = process.argv.indexOf("--");
  const own = split === -1 ? process.argv.slice(2) : process.argv.slice(2, split);
  const passed = split === -1 ? [] : process.argv.slice(split + 1);
  const { values } = parseArgs({
    args: own,
    options: {
      "min-free-percent": { type: "string", default: "25" },
      "max-swap-growth-gb": { type: "string", default: "4" },
      every: { type: "string", default: "5" },
      notes: { type: "string" },
    },
  });
  const limits = {
    minFreePercent: Number(values["min-free-percent"]),
    maxSwapGrowthMb: Number(values["max-swap-growth-gb"]) * 1024,
  };
  const note = (line) => {
    console.error(`guard: ${line}`);
    if (values.notes) appendFileSync(values.notes, `--- ${line}\n`);
  };
  const start = sample();
  note(`started ${new Date().toISOString()}: ${start.freePercent}% free, ${start.swapMb} MB swap`);
  // Detached, so the runner leads its own process group and one signal reaches its Chrome too.
  const runner = spawn(process.execPath, [RUNNER, ...passed], { stdio: "inherit", detached: true });
  let stopped = false;
  const timer = setInterval(() => {
    const now = sample();
    const reason = stopReason({ freePercent: now.freePercent, swapGrowthMb: now.swapMb - start.swapMb }, limits);
    if (reason === undefined || stopped) return;
    stopped = true;
    note(`stopped by the guard at ${new Date().toISOString()}: ${reason}`);
    try {
      process.kill(-runner.pid, "SIGKILL");
    } catch {
      runner.kill("SIGKILL");
    }
  }, Number(values.every) * 1000);
  runner.on("exit", (code) => {
    clearInterval(timer);
    process.exit(stopped ? 2 : (code ?? 1));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
