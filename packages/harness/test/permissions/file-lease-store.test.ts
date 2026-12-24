// The lease store on disk: the conformance suite, the same folder used by several processes at once, and the folders it
// refuses.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { signLease } from "@buildanagent/agent-safety";
import { createPermissionPipeline, PermissionConfigError } from "@buildanagent/harness/permissions";
import { fileLeaseStore } from "@buildanagent/harness/permissions/node";
import { leaseStoreConformanceCases, runLeaseStoreConformance } from "@buildanagent/harness/testing";
import { testSigner } from "@buildanagent/sdk/testing";
import { afterAll, test } from "vitest";
import { testEnv } from "../sandbox/home.js";
import { base, call, input, registryOf } from "./helpers.js";

const root = mkdtempSync(join(tmpdir(), "harness-leases-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let folders = 0;
const freshDir = () => join(root, `store-${folders++}`);
const DAY = "2026-12-24";
const operation = (name: string, limit: number) => ({ leaseId: "lease-1", day: DAY, limit, call: name });

const factory = () => {
  const dir = freshDir();
  return { store: fileLeaseStore({ dir }), reopen: () => fileLeaseStore({ dir }) };
};

for (const conformance of leaseStoreConformanceCases(factory)) {
  test(`file lease store: ${conformance.name}`, async () => {
    await conformance.run();
  });
}

test("the file lease store skips no conformance case", async () => {
  assert.deepEqual((await runLeaseStoreConformance(factory)).skipped, []);
});

const execFileAsync = promisify(execFile);
const testFile = (name: string) => fileURLToPath(new URL(name, import.meta.url));

/** Reserves operations in a child process, with a cleared environment, and returns what it printed. */
async function reserveInChild(dir: string, limit: number, tries: number, name: string) {
  const { stdout } = await execFileAsync(
    process.execPath,
    [
      "--conditions=source",
      "--import",
      testFile("./source-condition.mjs"),
      "--import",
      "tsx",
      testFile("./lease-reserver.ts"),
      dir,
      "lease-1",
      DAY,
      String(limit),
      String(tries),
      name,
    ],
    { cwd: testFile("../.."), env: testEnv([]) },
  );
  return JSON.parse(stdout) as { reserved: number; revoked: boolean };
}

test("processes that reserve at the same time never pass the limit between them", { timeout: 60_000 }, async () => {
  const dir = freshDir();
  const results = await Promise.all(["a", "b", "c"].map((name) => reserveInChild(dir, 40, 30, name)));
  assert.equal(
    results.reduce((sum, { reserved }) => sum + reserved, 0),
    40,
  );
  assert.equal(await fileLeaseStore({ dir }).reserveOperation(operation("d", 40)), "used_up");
});

test("processes that decide the same calls at the same time count each call once", { timeout: 60_000 }, async () => {
  const dir = freshDir();
  const results = await Promise.all([1, 2, 3].map(() => reserveInChild(dir, 20, 20, "same")));
  assert.deepEqual(
    results.map(({ reserved }) => reserved),
    [20, 20, 20],
  );
  assert.equal(await fileLeaseStore({ dir }).reserveOperation(operation("another", 21)), "reserved", "20 were counted");
  assert.equal(await fileLeaseStore({ dir }).reserveOperation(operation("one more", 21)), "used_up");
  const files = readdirSync(join(dir, readdirSync(dir)[0] as string));
  assert.deepEqual(
    files.filter((name) => name.endsWith(".draft")),
    [],
  );
});

test("a damaged record rejects, so the lease approves nothing", async () => {
  const dir = freshDir();
  await fileLeaseStore({ dir }).reserveOperation(operation("a", 5));
  const [lease] = readdirSync(dir) as [string];
  for (const text of ["", "{}", '{"day":7,"call":"a"}']) {
    writeFileSync(join(dir, lease, "1"), text);
    await assert.rejects(fileLeaseStore({ dir }).reserveOperation(operation("b", 5)), text);
    await assert.rejects(fileLeaseStore({ dir }).hasRoom(operation("b", 5)), text);
  }
});

test("a revocation made here is seen by another process", { timeout: 60_000 }, async () => {
  const dir = freshDir();
  await fileLeaseStore({ dir }).revokeLease("lease-1");
  assert.deepEqual(await reserveInChild(dir, 1, 0, "a"), { reserved: 0, revoked: true });
});

test("a pipeline made after a restart keeps the day's count and the revocation", async () => {
  const dir = freshDir();
  const signer = testSigner();
  const now = () => new Date(`${DAY}T10:00:00.000Z`);
  const scope = {
    tools: ["write"],
    allowedHosts: ["www.zara.com"],
    allowedMethods: "unlimited",
    maxUnitPriceUsd: "unlimited",
    maxDailyOps: 1,
  } as const;
  const lease = (id: string) =>
    signLease({ scope, expiresAt: "2026-12-31T00:00:00.000Z", policyVersion: "p1" }, signer, {
      generateId: () => id,
      now,
    });
  const signed = [await lease("counted"), await lease("revoked")];
  const ruleAfterRestart = async () => {
    const leases = { signed, signer, store: fileLeaseStore({ dir }), clock: now };
    const webAccess = { write: () => ({ urls: ["https://www.zara.com/cart"] }) };
    const pipeline = createPermissionPipeline({ ...base, webAccess, leasesEnabled: true, leases }, registryOf());
    return (await pipeline.decide(call("write"), input())).rule;
  };
  await fileLeaseStore({ dir }).revokeLease("revoked");
  assert.equal(await ruleAfterRestart(), "lease:counted");
  assert.equal(await ruleAfterRestart(), "no_match");
});

test("the folder is private to the user, and an id can't name a place outside it", async () => {
  const dir = freshDir();
  await fileLeaseStore({ dir }).revokeLease("../../escaped");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(existsSync(join(root, "escaped")), false);
  assert.equal(readdirSync(dir).length, 1);
});

test("a folder that others can write to is refused, and a relative path too", async () => {
  const dir = freshDir();
  mkdirSync(dir);
  chmodSync(dir, 0o777);
  const store = fileLeaseStore({ dir });
  await assert.rejects(store.isRevoked("lease-1"), PermissionConfigError);
  await assert.rejects(store.reserveOperation(operation("a", 1)), PermissionConfigError);
  await assert.rejects(store.revokeLease("lease-1"), PermissionConfigError);
  assert.throws(() => fileLeaseStore({ dir: "leases" }), PermissionConfigError);
});

test("a folder that can't be read rejects, and never reads as not revoked", async () => {
  const dir = freshDir();
  // A file where the folder should be gives ENOTDIR, a failure other than a missing file.
  writeFileSync(dir, "");
  await assert.rejects(fileLeaseStore({ dir }).isRevoked("lease-1"));
});
