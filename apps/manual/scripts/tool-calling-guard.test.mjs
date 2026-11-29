// Tests for the memory guard's readings and its stop rule. No process is spawned and no memory is read.
import assert from "node:assert/strict";
import test from "node:test";
import { freePercentOf, stopReason, swapUsedMbOf } from "./tool-calling-guard.mjs";

const LIMITS = { minFreePercent: 25, maxSwapGrowthMb: 4096 };

test("freePercentOf reads memory_pressure's free percentage", () => {
  const output = "The system has 17179869184 (1048576 pages).\nSystem-wide memory free percentage: 79%\n";
  assert.equal(freePercentOf(output), 79);
  assert.throws(() => freePercentOf("nothing here"), /no free percentage/);
});

test("swapUsedMbOf reads sysctl's swap in use", () => {
  assert.equal(swapUsedMbOf("vm.swapusage: total = 3072.00M  used = 2033.31M  free = 1038.69M  (encrypted)"), 2033.31);
  assert.throws(() => swapUsedMbOf("vm.swapusage:"), /no swap in use/);
});

test("stopReason stops under 25% free or past 4 GB of swap growth, and not at either bound", () => {
  assert.equal(stopReason({ freePercent: 25, swapGrowthMb: 4096 }, LIMITS), undefined);
  assert.match(stopReason({ freePercent: 24, swapGrowthMb: 0 }, LIMITS), /free memory fell to 24%/);
  assert.match(stopReason({ freePercent: 60, swapGrowthMb: 4097 }, LIMITS), /swap grew by 4097 MB/);
});
