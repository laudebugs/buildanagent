// Tests for the memory guard's readings, its stop rule and its options. No process is spawned and no memory is read.
import assert from "node:assert/strict";
import test from "node:test";
import { freePercentOf, guardOptions, stopReason, swapUsedMbOf } from "./tool-calling-guard.mjs";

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

test("guardOptions refuses a limit or interval that is not a positive number", () => {
  assert.throws(() => guardOptions(["--min-free-percent", "lots"]), /--min-free-percent must be a positive number/);
  assert.throws(() => guardOptions(["--max-swap-growth-gb", "0"]), /--max-swap-growth-gb must be a positive number/);
  assert.throws(() => guardOptions(["--every=-1"]), /--every must be a positive number/);
});
