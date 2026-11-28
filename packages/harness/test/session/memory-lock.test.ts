// memoryLock() runs the lock conformance suite, which skips the lease case because a memory lock never expires, and
// shares the key rule of the stores.
import assert from "node:assert/strict";
import { isHarnessError } from "@buildanagent/harness";
import { memoryLock } from "@buildanagent/harness/session";
import { lockConformanceCases } from "@buildanagent/harness/testing";
import { test } from "vitest";

for (const conformance of lockConformanceCases(() => ({ lock: memoryLock() }))) {
  test(`the memory lock: ${conformance.name}`, async (context) => {
    const outcome = await conformance.run();
    if (outcome !== undefined) context.skip(outcome.skipped);
  });
}

test("a key the stores refuse is refused before anything is held", async () => {
  const lock = memoryLock();
  await assert.rejects(
    () => lock.acquire({ userId: "", sessionId: "s1" }),
    (error) => isHarnessError(error) && error.code === "invalid_session_key",
  );
});

test("each memoryLock() holds its own locks", async () => {
  const key = { userId: "ada", sessionId: "s1" };
  const first = await memoryLock().acquire(key);
  const second = await memoryLock().acquire(key);
  assert.notEqual(first, "would_block");
  assert.notEqual(second, "would_block");
});
