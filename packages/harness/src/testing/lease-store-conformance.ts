/**
 * The lease store conformance suite: what every `LeaseStore` must do so that a lease never approves more calls than its
 * daily limit and a revoked lease approves none. The cases import no test runner and no Node module, so any runner can
 * call them, in workerd too.
 */
import type { LeaseStore } from "../permissions/types.js";
import { type CaseReport, type RunnableCase, runCases } from "./run-cases.js";

/** What a factory returns: an empty store, and optionally a second client of the same data. */
export interface LeaseStoreUnderTest {
  readonly store: LeaseStore;
  /**
   * Opens the same data again, as another process or a restart would. Without it, the cases that need a second client
   * are skipped.
   */
  readonly reopen?: () => LeaseStore | Promise<LeaseStore>;
}

/** Makes a fresh, empty store for each case. */
export type LeaseStoreFactory = () => LeaseStoreUnderTest | Promise<LeaseStoreUnderTest>;

/** One lease store case. */
export type LeaseStoreCase = RunnableCase;

/** What `runLeaseStoreConformance()` reports. */
export type LeaseStoreConformanceReport = CaseReport;

type Outcome = { readonly skipped: string } | undefined;

const LEASE = "lease-1";
const DAY = "2026-12-24";
const NEXT_DAY = "2026-12-25";
const NO_REOPEN = { skipped: "the factory gives no reopen()" };

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`LeaseStore conformance: ${message}`);
}

/** Reserves `times` operations at once, spread over `stores`, and returns how many were granted. */
async function reserveTogether(stores: readonly LeaseStore[], times: number, limit: number): Promise<number> {
  const calls = Array.from({ length: times }, (_, index) =>
    (stores[index % stores.length] as LeaseStore).reserveOperation(LEASE, DAY, limit),
  );
  return (await Promise.all(calls)).filter((answer) => answer === "reserved").length;
}

async function stopsAtLimit({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  const answers: string[] = [];
  for (let call = 0; call < 4; call += 1) answers.push(await store.reserveOperation(LEASE, DAY, 2));
  check(answers.join() === "reserved,reserved,used_up,used_up", `a limit of 2 gave ${answers.join()}`);
  return undefined;
}

async function countsApart({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  await store.reserveOperation(LEASE, DAY, 1);
  check((await store.reserveOperation(LEASE, NEXT_DAY, 1)) === "reserved", "a new day did not start a new count");
  check((await store.reserveOperation("lease-2", DAY, 1)) === "reserved", "two leases shared one count");
  // A store that folds letter case, or joins the id and the day, would mix these up with the ones above.
  check((await store.reserveOperation("Lease-1", DAY, 1)) === "reserved", "ids that differ in case shared one count");
  return undefined;
}

async function atomicInOneClient({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  const granted = await reserveTogether([store], 12, 5);
  check(granted === 5, `12 calls at once under a limit of 5 were granted ${granted}`);
  return undefined;
}

async function atomicAcrossClients({ store, reopen }: LeaseStoreUnderTest): Promise<Outcome> {
  if (reopen === undefined) return NO_REOPEN;
  const granted = await reserveTogether([store, await reopen(), await reopen()], 12, 5);
  check(granted === 5, `12 calls at once from three clients under a limit of 5 were granted ${granted}`);
  return undefined;
}

async function revokes({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  check(!(await store.isRevoked(LEASE)), "a lease nobody revoked is revoked");
  await store.revokeLease(LEASE);
  await store.revokeLease(LEASE);
  check(await store.isRevoked(LEASE), "a revoked lease is not revoked");
  check(!(await store.isRevoked("lease-2")), "revoking one lease revoked another");
  return undefined;
}

async function sharesRevocation({ store, reopen }: LeaseStoreUnderTest): Promise<Outcome> {
  if (reopen === undefined) return NO_REOPEN;
  const other = await reopen();
  await store.revokeLease(LEASE);
  check(await other.isRevoked(LEASE), "a client that was already open did not see the revocation");
  check(await (await reopen()).isRevoked(LEASE), "a client opened later did not see the revocation");
  return undefined;
}

async function keepsCount({ store, reopen }: LeaseStoreUnderTest): Promise<Outcome> {
  if (reopen === undefined) return NO_REOPEN;
  await store.reserveOperation(LEASE, DAY, 1);
  const again = await (await reopen()).reserveOperation(LEASE, DAY, 1);
  check(again === "used_up", "a client opened later started the count again");
  return undefined;
}

const CASES: readonly (readonly [string, (made: LeaseStoreUnderTest) => Promise<Outcome>])[] = [
  ["reserveOperation grants up to the limit and then answers used_up", stopsAtLimit],
  ["each lease and each day has a count of its own", countsApart],
  ["calls that arrive together never pass the limit", atomicInOneClient],
  ["calls that arrive together from several clients never pass the limit", atomicAcrossClients],
  ["revokeLease revokes one lease, and revoking it twice is fine", revokes],
  ["a revocation reaches every client of the same data", sharesRevocation],
  ["a count outlives the client that made it", keepsCount],
];

/** The cases, each run against a store from `factory`. */
export function leaseStoreConformanceCases(factory: LeaseStoreFactory): readonly LeaseStoreCase[] {
  return CASES.map(([name, body]) => ({ name, run: async () => body(await factory()) }));
}

/** Runs every case and reports which passed, which skipped and which failed. */
export function runLeaseStoreConformance(factory: LeaseStoreFactory): Promise<LeaseStoreConformanceReport> {
  return runCases(leaseStoreConformanceCases(factory));
}
