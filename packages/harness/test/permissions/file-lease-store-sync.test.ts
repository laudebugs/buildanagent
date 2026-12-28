// What the lease store on disk asks the disk to keep: a new folder is lost in a power cut unless its parent is synced.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileLeaseStore } from "@buildanagent/harness/permissions/node";
import { afterAll, test, vi } from "vitest";

const synced = vi.hoisted((): string[] => []);
vi.mock("node:fs/promises", async (load) => {
  const real = await load<typeof import("node:fs/promises")>();
  const open: typeof real.open = async (path, ...rest) => {
    const handle = await real.open(path, ...rest);
    const sync = handle.sync.bind(handle);
    handle.sync = async () => {
      synced.push(String(path));
      await sync();
    };
    return handle;
  };
  return { ...real, open };
});

const root = realpathSync(mkdtempSync(join(tmpdir(), "harness-lease-sync-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the first revocation syncs the parent of every folder it made", {
  skip: process.platform === "win32",
}, async () => {
  const dir = join(root, "a", "b");
  const store = fileLeaseStore({ dir });
  await store.revokeLease("lease-1");
  for (const folder of [root, join(root, "a"), dir, join(dir, "lease-1")]) {
    assert.ok(synced.includes(folder), `${folder} was not synced: ${synced.join(" ")}`);
  }
  synced.length = 0;
  await store.revokeLease("lease-1");
  assert.ok(!synced.includes(root), "nothing was made, so no parent needs it");
});

test("the first count syncs the parent of every folder it made", { skip: process.platform === "win32" }, async () => {
  const dir = join(root, "counts");
  const expiresAt = "2026-12-31T00:00:00.000Z";
  const operation = { leaseId: "lease-1", expiresAt, day: "2026-12-24", limit: 1, callKey: "a", decisionId: "first" };
  synced.length = 0;
  await fileLeaseStore({ dir }).reserveOperation(operation);
  for (const folder of [root, dir, join(dir, "lease-1")]) assert.ok(synced.includes(folder), folder);
});
