// Tests for the memory guard's readings, its stop rule and its options. No process is spawned and no memory is read.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  chromeKillArgs,
  chromePattern,
  freePercentOf,
  guardOptions,
  stopReason,
  swapUsedMbOf,
} from "./tool-calling-guard.mjs";

test("freePercentOf reads memory_pressure's free percentage", () => {
  const output = "The system has 17179869184 (1048576 pages).\nSystem-wide memory free percentage: 79%\n";
  assert.equal(freePercentOf(output), 79);
  assert.throws(() => freePercentOf("nothing here"), /no free percentage/);
});

test("swapUsedMbOf reads sysctl's swap in use", () => {
  assert.equal(swapUsedMbOf("vm.swapusage: total = 3072.00M  used = 2033.31M  free = 1038.69M  (encrypted)"), 2033.31);
  assert.throws(() => swapUsedMbOf("vm.swapusage:"), /no swap in use/);
});

test("the default limits stop under 25% free or past 4 GB of swap growth, and not at either bound", () => {
  const { limits } = guardOptions([]);
  assert.equal(stopReason({ freePercent: 25, swapGrowthMb: 4096 }, limits), undefined);
  assert.match(stopReason({ freePercent: 24, swapGrowthMb: 0 }, limits), /free memory fell to 24%/);
  assert.match(stopReason({ freePercent: 60, swapGrowthMb: 4097 }, limits), /swap grew by 4097 MB/);
});

test("guardOptions splits at --, passes the runner's options on and finds its Chrome profile", () => {
  const options = guardOptions(["--every", "2", "--", "--models", "qwen3.5-2b", "--profile", "/tmp/p"]);
  assert.equal(options.everyMs, 2000);
  assert.deepEqual(options.passed, ["--models", "qwen3.5-2b", "--profile", "/tmp/p"]);
  assert.equal(options.profile, "/tmp/p");
  assert.match(guardOptions(["--"]).profile, /buildanagent-tool-calling\/chrome-profile$/);
});

test("guardOptions runs the spike's runner unless --runner names another script", () => {
  assert.match(guardOptions(["--"]).runner, /scripts\/tool-calling-spike\.mjs$/);
  assert.equal(guardOptions(["--runner", "/tmp/run.mjs", "--", "--profile", "/tmp/p"]).runner, "/tmp/run.mjs");
  assert.equal(
    guardOptions(["--runner", "rel/run.mjs", "--", "--profile", "/tmp/p"]).runner,
    `${process.cwd()}/rel/run.mjs`,
  );
});

test("guardOptions refuses a --runner with no script, or without the --profile its Chrome is stopped by", () => {
  assert.throws(() => guardOptions(["--runner"]), /argument missing/);
  assert.throws(() => guardOptions(["--runner=", "--", "--profile", "/tmp/p"]), /--runner must name a script/);
  assert.throws(() => guardOptions(["--runner", "/tmp/run.mjs", "--"]), /--runner needs the runner's Chrome profile/);
  const spikeProfile = guardOptions(["--"]).profile;
  assert.equal(guardOptions(["--runner", "/tmp/run.mjs", "--", "--profile", spikeProfile]).profile, spikeProfile);
});

test("guardOptions refuses a limit or interval that is not a positive number", () => {
  assert.throws(() => guardOptions(["--min-free-percent", "lots"]), /--min-free-percent must be a positive number/);
  assert.throws(() => guardOptions(["--max-swap-growth-gb", "0"]), /--max-swap-growth-gb must be a positive number/);
  assert.throws(() => guardOptions(["--every=-1"]), /--every must be a positive number/);
});

test("guardOptions reads --profile=<dir> too, and resolves a relative profile", () => {
  assert.equal(guardOptions(["--", "--profile=/tmp/p"]).profile, "/tmp/p");
  assert.equal(guardOptions(["--", "--profile", "rel/p"]).profile, `${process.cwd()}/rel/p`);
});

test("chromePattern matches Chrome's flag for exactly that profile, and not the guard's own options", () => {
  const pattern = new RegExp(chromePattern("/tmp/a.b/chrome-profile"));
  assert.match("Chrome --user-data-dir=/tmp/a.b/chrome-profile --no-first-run", pattern);
  assert.match("Chrome --user-data-dir=/tmp/a.b/chrome-profile", pattern);
  assert.doesNotMatch("Chrome --user-data-dir=/tmp/a.b/chrome-profile-2", pattern);
  assert.doesNotMatch("Chrome --user-data-dir=/tmp/aXb/chrome-profile", pattern);
  assert.doesNotMatch("node tool-calling-guard.mjs -- --profile /tmp/a.b/chrome-profile", pattern);
});

test("chromeKillArgs ends pkill's options before the pattern, which pkill then accepts", () => {
  const args = chromeKillArgs("/nonexistent/buildanagent-guard-test/chrome-profile");
  assert.deepEqual(args.slice(0, 3), ["-9", "-f", "--"]);
  // Signal 0 only tests the match, and no process holds this profile, so pkill reports no match (1), not misuse (2).
  const probe = ["-0", ...args.slice(1)];
  assert.equal(spawnSync("pkill", probe).status, 1);
});
