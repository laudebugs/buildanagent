// The lease store on disk: the conformance suite, the same folder used by several processes at once, and the folders it
// refuses.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { signLease } from "@buildanagent/agent-safety";
import { createPermissionPipeline, PermissionConfigError } from "@buildanagent/harness/permissions";
import { fileLeaseStore } from "@buildanagent/harness/permissions/node";
import { leaseStoreConformanceCases } from "@buildanagent/harness/testing";
import { testSigner } from "@buildanagent/sdk/testing";
import { afterAll, test } from "vitest";
import { testEnv } from "../sandbox/home.js";
import { base, call, input, registryOf } from "./helpers.js";
import { ASKED, buy, leaseOf, leasing, outcome } from "./web-helpers.js";

const root = mkdtempSync(join(tmpdir(), "harness-leases-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let folders = 0;
const freshDir = () => join(root, `store-${folders++}`);
const DAY = "2026-12-24";
const END = "2026-12-31T00:00:00.000Z";
const operation = (name: string, limit: number) => ({
  leaseId: "lease-1",
  expiresAt: END,
  day: DAY,
  limit,
  callKey: name,
  decisionId: `decision-${name}`,
});
/** The folder that holds the counts of `lease-1`. */
const logOf = (dir: string) => join(dir, "lease-1", String(Date.parse(END)));

const factory = () => {
  const dir = freshDir();
  return { store: fileLeaseStore({ dir }), reopen: () => fileLeaseStore({ dir }) };
};

for (const conformance of leaseStoreConformanceCases(factory)) {
  test(`file lease store: ${conformance.name}`, async () => {
    assert.equal(await conformance.run(), undefined, "a case that skips proves nothing about this store");
  });
}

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

/** Decides one covered call in a child process that is killed before the call could run, and returns the decisions. */
async function decideInKilledChild(dir: string, mode: string): Promise<unknown> {
  const flags = ["--conditions=source", "--import", testFile("./source-condition.mjs"), "--import", "tsx"];
  const child = execFileAsync(process.execPath, [...flags, testFile("./lease-decider.ts"), dir, mode], {
    cwd: testFile("../.."),
    env: testEnv([]),
  });
  const killed = await child.catch((error: { signal: string; stdout: string }) => error);
  assert.ok("signal" in killed && killed.signal === "SIGKILL", "the process died before the call");
  return JSON.parse(killed.stdout);
}

test("a process that dies between a decision and its call leaves a count only when no person decided", {
  timeout: 60_000,
}, async () => {
  const approved = freshDir();
  assert.deepEqual(await decideInKilledChild(approved, "approved"), ["ask", "allow"]);
  assert.equal((await reserveInChild(approved, 1, 3, "later")).reserved, 1, "the day's one count is free");
  const asked = freshDir();
  assert.deepEqual(await decideInKilledChild(asked, "asked"), ["ask", "allow"]);
  assert.equal((await reserveInChild(asked, 1, 3, "later")).reserved, 1, "the count was given back before the answer");
  const diesAsking = freshDir();
  assert.deepEqual(await decideInKilledChild(diesAsking, "dies asking"), ["ask"]);
  assert.equal((await reserveInChild(diesAsking, 1, 3, "later")).reserved, 0, "a count that isn't given back stays");
  const alone = freshDir();
  assert.deepEqual(await decideInKilledChild(alone, "alone"), ["allow", "allow"]);
  assert.equal((await reserveInChild(alone, 1, 3, "later")).reserved, 0, "the count stays, so the limit is kept");
});

test("processes that decide approved calls never let another process pass the limit", { timeout: 60_000 }, async () => {
  const dir = freshDir();
  const [first, second] = await Promise.all([
    ...["a", "b"].map((name) => reserveInChild(dir, 1, 20, name)),
    ...[1, 2].map(() => decideInKilledChild(dir, "approved")),
  ]);
  const granted = [first, second].map((result) => (result as { reserved: number }).reserved);
  assert.equal(
    granted.reduce((sum, reserved) => sum + reserved, 0),
    1,
  );
});

test("processes that count a call and give it back never let the limit pass, or keep it", {
  timeout: 60_000,
}, async () => {
  const dir = freshDir();
  const [first, second] = await Promise.all([
    ...["a", "b"].map((name) => reserveInChild(dir, 1, 20, name)),
    ...[1, 2].map(() => decideInKilledChild(dir, "asked")),
  ]);
  const during = [first, second].reduce<number>((sum, result) => sum + (result as { reserved: number }).reserved, 0);
  const later = (await reserveInChild(dir, 1, 3, "later")).reserved;
  assert.equal(during + later, 1);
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
  const files = readdirSync(logOf(dir));
  assert.deepEqual(
    files.filter((name) => name.endsWith(".draft")),
    [],
  );
});

test("a damaged record rejects, so the lease approves nothing", async () => {
  const dir = freshDir();
  await fileLeaseStore({ dir }).reserveOperation(operation("a", 5));
  for (const text of ["", "{}", '{"kind":"hold","day":7,"callKey":"a","decisionId":"b"}']) {
    writeFileSync(join(logOf(dir), "1"), text);
    await assert.rejects(fileLeaseStore({ dir }).reserveOperation(operation("b", 5)), text);
    await assert.rejects(fileLeaseStore({ dir }).hasRoom(operation("b", 5)), text);
  }
});

test("the app hears of a folder that can't be used and of a damaged record", async () => {
  const shared = freshDir();
  mkdirSync(shared);
  chmodSync(shared, 0o777);
  const damaged = freshDir();
  await fileLeaseStore({ dir: damaged }).reserveOperation(operation("a", 5));
  writeFileSync(join(logOf(damaged), "1"), "{}");
  const signed = [await leaseOf({ scope: { maxDailyOps: 5 } })];
  for (const [dir, message] of [
    [shared, /writable by others/],
    [damaged, /is damaged/],
  ] as const) {
    const reports: unknown[] = [];
    const config = leasing(signed, { store: fileLeaseStore({ dir }), onError: (error) => void reports.push(error) });
    assert.equal(await outcome(config, buy()), ASKED);
    assert.equal(reports.length, 1);
    assert.match(String(reports[0]), message);
  }
});

test("an expired lease's files are deleted, and the revocation, a live lease and files of others stay", async () => {
  const dir = freshDir();
  const store = fileLeaseStore({ dir });
  await store.reserveOperation(operation("a", 5));
  await store.reserveOperation(operation("b", 5));
  await store.undoReservation(operation("b", 5));
  const live = { ...operation("a", 5), expiresAt: "2027-12-31T00:00:00.000Z" };
  await store.reserveOperation(live);
  await store.revokeLease("lease-1");
  // What a crash between writing a draft and linking it leaves behind.
  writeFileSync(join(logOf(dir), "4.01234567-89ab-cdef-0123-456789abcdef.draft"), "{");
  for (const name of ["notes.txt", "7", "8.draft"]) writeFileSync(join(logOf(dir), name), "mine");
  mkdirSync(join(logOf(dir), "9"));
  mkdirSync(join(dir, "lease-1", "other"));
  await store.deleteExpired(new Date(Date.parse(END) - 1));
  assert.equal(readdirSync(logOf(dir)).length, 8, "nothing is deleted before the end");
  await store.deleteExpired(new Date(END));
  assert.deepEqual(readdirSync(logOf(dir)).sort(), ["7", "8.draft", "9", "notes.txt"]);
  const end = String(Date.parse(END));
  const kept = [end, `${end}.ended`, String(Date.parse(live.expiresAt)), "other", "revoked"];
  assert.deepEqual(readdirSync(join(dir, "lease-1")).sort(), kept.sort());
  assert.equal(await fileLeaseStore({ dir }).isRevoked("lease-1"), true);
});

test("an expired lease's empty folder goes too, and deleting again or from an empty store is fine", async () => {
  const dir = freshDir();
  const store = fileLeaseStore({ dir });
  await store.deleteExpired(new Date(END));
  await store.reserveOperation(operation("a", 5));
  await Promise.all([store.deleteExpired(new Date(END)), fileLeaseStore({ dir }).deleteExpired(new Date(END))]);
  await store.deleteExpired(new Date(END));
  assert.equal(await store.reserveOperation(operation("b", 5)), "used_up");
  assert.deepEqual(readdirSync(join(dir, "lease-1")), [`${Date.parse(END)}.ended`]);
});

test("a numbered folder that the store didn't make stays, and gets no mark", async () => {
  const dir = freshDir();
  const store = fileLeaseStore({ dir });
  await store.revokeLease("lease-1");
  mkdirSync(join(dir, "lease-1", "1"));
  mkdirSync(join(dir, "photos", "2"), { recursive: true });
  mkdirSync(join(dir, "photos", "3"));
  writeFileSync(join(dir, "photos", "3", "1"), "mine");
  await store.deleteExpired(new Date(END));
  assert.deepEqual(readdirSync(join(dir, "lease-1")).sort(), ["1", "revoked"]);
  assert.deepEqual(readdirSync(join(dir, "photos")).sort(), ["2", "3"]);
  assert.deepEqual(readdirSync(join(dir, "photos", "3")), ["1"]);
});

test("a deletion that a crash cut short is finished later, and the lease has no room in the meantime", async () => {
  const dir = freshDir();
  await fileLeaseStore({ dir }).reserveOperation(operation("a", 5));
  writeFileSync(`${logOf(dir)}.ended`, "");
  assert.equal(await fileLeaseStore({ dir }).hasRoom(operation("b", 5)), false);
  await fileLeaseStore({ dir }).deleteExpired(new Date(END));
  assert.equal(existsSync(logOf(dir)), false);
});

test("a log that can't be deleted rejects, and the others are deleted", async () => {
  const dir = freshDir();
  const store = fileLeaseStore({ dir });
  await store.reserveOperation(operation("a", 5));
  await store.reserveOperation({ ...operation("a", 5), leaseId: "lease-2" });
  chmodSync(join(dir, "lease-1"), 0o500);
  try {
    await assert.rejects(store.deleteExpired(new Date(END)));
  } finally {
    chmodSync(join(dir, "lease-1"), 0o700);
  }
  assert.equal(existsSync(logOf(dir)), true);
  assert.equal(existsSync(join(dir, "lease-2", String(Date.parse(END)))), false);
});

test("many calls of one store at once keep to the limit, and an end that isn't a time rejects", {
  timeout: 30_000,
}, async () => {
  const store = fileLeaseStore({ dir: freshDir() });
  // Started a few at a time, so some calls read the log while others lengthen it.
  const calls: Promise<string>[] = [];
  for (let index = 0; index < 20; index += 1) {
    calls.push(store.reserveOperation(operation(`${index}`, 6)));
    if (index % 3 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal((await Promise.all(calls)).filter((answer) => answer === "reserved").length, 6);
  await assert.rejects(store.reserveOperation({ ...operation("a", 5), expiresAt: "soon" }), PermissionConfigError);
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

test("a folder that another user owns is refused, whatever its mode", { skip: statSync(root).uid === 0 }, async () => {
  const dir = freshDir();
  mkdirSync(dir, { mode: 0o755 });
  const store = fileLeaseStore({ dir });
  assert.equal(await store.isRevoked("lease-1"), false);
  const { geteuid } = process;
  // Only root can give a folder to someone else, so the test changes who is asking.
  process.geteuid = () => statSync(dir).uid + 1;
  try {
    await assert.rejects(store.isRevoked("lease-1"), PermissionConfigError);
    await assert.rejects(store.reserveOperation(operation("a", 1)), PermissionConfigError);
  } finally {
    if (geteuid !== undefined) process.geteuid = geteuid;
  }
});

test("a folder that root owns is accepted, unless others can write to it", async () => {
  // Every POSIX system has both: `/` is root's alone to write, and everyone may write to `/tmp`.
  assert.deepEqual([statSync("/").uid, statSync("/tmp").uid], [0, 0]);
  assert.equal(await fileLeaseStore({ dir: "/" }).isRevoked("lease-1"), false);
  await assert.rejects(fileLeaseStore({ dir: "/tmp" }).isRevoked("lease-1"), PermissionConfigError);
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
