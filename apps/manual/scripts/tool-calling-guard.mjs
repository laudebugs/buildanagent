// Runs the tool-calling spike's runner, or another script named by `--runner`, under a memory sampler that stops it
// before macOS runs out of memory. On 2026-11-29 a run on a 16 GB M1 Pro restarted the machine, and later runs were
// stopped twice when free memory fell below 25%. The runner's own guard reads memory only before each run, so a sampler
// outside it checks every 5 seconds. The first stop sent SIGTERM, which the runner and its Chrome ignored, so the guard
// sends SIGKILL.
//
// SIGKILL reaches the runner's process group, but Playwright starts Chrome detached, in a group of its own, and a
// killed runner cannot close it. So the guard also kills every process whose command line holds Chrome's
// `--user-data-dir=` flag for the runner's profile. Only Chrome's does, since the guard and the runner name the
// profile, if at all, as `--profile`. The guard stops the run the same way when a memory reading fails, since a guard
// that cannot read memory guards nothing, and when the guard itself is interrupted, since the detached runner would
// otherwise outlive it.
//
// Usage: node apps/manual/scripts/tool-calling-guard.mjs [--min-free-percent 25] [--max-swap-growth-gb 4]
//          [--every 5] [--notes <file>] [--runner <script>] -- <the runner's own options>
// `--runner` resolves against the current directory. Such a runner must take `--profile <dir>` after `--` and start
// Chrome with `--user-data-dir=<dir>`, because the guard finds the Chrome it kills by that flag; the guard refuses a
// `--runner` without a `--profile`. The guard exits 0 when the runner finishes, 2 when the guard stopped it, and 1 when
// the runner failed. macOS only: it reads `memory_pressure -Q` and `sysctl vm.swapusage`. The results file keeps every
// finished run, and the same command resumes from there.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const SPIKE_RUNNER = fileURLToPath(new URL("./tool-calling-spike.mjs", import.meta.url));

/** The runner's default Chrome profile, as tool-calling-spike.mjs sets it. */
const DEFAULT_PROFILE = join(homedir(), "Library", "Caches", "buildanagent-tool-calling", "chrome-profile");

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

/** A positive number from an option's text, or an error that names the option. */
function positive(name, text) {
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} must be a positive number, not "${text}"`);
  return value;
}

/** The guard's options, before `--`, and the runner's, after it, with the guard's checked and defaulted. */
export function guardOptions(argv) {
  const split = argv.indexOf("--");
  const own = split === -1 ? argv : argv.slice(0, split);
  const passed = split === -1 ? [] : argv.slice(split + 1);
  const { values } = parseArgs({
    args: own,
    options: {
      "min-free-percent": { type: "string", default: "25" },
      "max-swap-growth-gb": { type: "string", default: "4" },
      every: { type: "string", default: "5" },
      notes: { type: "string" },
      runner: { type: "string" },
    },
  });
  const named = profileOf(passed);
  const profile = named ?? DEFAULT_PROFILE;
  if (values.runner === "") throw new Error("--runner must name a script");
  if (values.runner !== undefined && named === undefined) {
    throw new Error("--runner needs the runner's Chrome profile as --profile <dir> after --, so the guard can stop it");
  }
  return {
    limits: {
      minFreePercent: positive("min-free-percent", values["min-free-percent"]),
      maxSwapGrowthMb: positive("max-swap-growth-gb", values["max-swap-growth-gb"]) * 1024,
    },
    everyMs: positive("every", values.every) * 1000,
    notes: values.notes,
    // Another script that drives a GPU run by hand, such as a real-model check of a built page, takes the spike's place.
    runner: values.runner === undefined ? SPIKE_RUNNER : resolve(values.runner),
    passed,
    profile,
  };
}

/** The runner's Chrome profile from its options, `--profile <dir>` or `--profile=<dir>`, resolved as it resolves it, or undefined when it names none. */
function profileOf(passed) {
  for (const [index, arg] of passed.entries()) {
    if (arg.startsWith("--profile=")) return resolve(arg.slice("--profile=".length));
    if (arg === "--profile" && passed[index + 1] !== undefined) return resolve(passed[index + 1]);
  }
  return undefined;
}

/**
 * pkill's arguments to kill the Chrome that holds this profile. The `--` ends pkill's options, since the pattern starts
 * with `--` and macOS's pkill would otherwise refuse it as an illegal option.
 */
export const chromeKillArgs = (profile) => ["-9", "-f", "--", chromePattern(profile)];

/** A pkill pattern for Chrome's flag naming exactly this profile, with the path's regex characters escaped. */
export function chromePattern(profile) {
  return `--user-data-dir=${profile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`;
}

const sample = () => ({
  freePercent: freePercentOf(execFileSync("memory_pressure", ["-Q"], { encoding: "utf8" })),
  swapMb: swapUsedMbOf(execFileSync("sysctl", ["vm.swapusage"], { encoding: "utf8" })),
});

function main() {
  if (process.platform !== "darwin") throw new Error("the guard reads macOS's memory tools, so it runs only on macOS");
  const options = guardOptions(process.argv.slice(2));
  const note = (line) => {
    console.error(`guard: ${line}`);
    if (options.notes) appendFileSync(options.notes, `--- ${line}\n`);
  };
  const start = sample();
  note(`started ${new Date().toISOString()}: ${start.freePercent}% free, ${start.swapMb} MB swap`);
  // Detached, so the runner leads its own process group and one signal reaches it and its children.
  const runner = spawn(process.execPath, [options.runner, ...options.passed], { stdio: "inherit", detached: true });
  let stopped = false;
  const stop = (reason) => {
    if (stopped) return;
    stopped = true;
    note(`stopped by the guard at ${new Date().toISOString()}: ${reason}`);
    try {
      process.kill(-runner.pid, "SIGKILL");
    } catch {
      runner.kill("SIGKILL");
    }
    spawnSync("pkill", chromeKillArgs(options.profile));
  };
  const timer = setInterval(() => {
    try {
      const now = sample();
      const reason = stopReason(
        { freePercent: now.freePercent, swapGrowthMb: now.swapMb - start.swapMb },
        options.limits,
      );
      if (reason !== undefined) stop(reason);
    } catch (error) {
      stop(`a memory reading failed, so the guard cannot watch the run: ${error.message}`);
    }
  }, options.everyMs);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(`the guard received ${signal}`));
  runner.on("error", (error) => {
    clearInterval(timer);
    note(`the runner could not start: ${error.message}`);
    process.exit(1);
  });
  runner.on("exit", (code, signal) => {
    clearInterval(timer);
    if (stopped) process.exit(2);
    const how = signal === null ? `with code ${code}` : `on ${signal}`;
    note(`the runner ended ${how} at ${new Date().toISOString()}`);
    process.exit(code === 0 ? 0 : 1);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
