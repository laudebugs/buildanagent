/**
 * The lease store conformance suite: what every `LeaseStore` must do so that a lease never approves more calls than its
 * daily limit, counts each call once, and approves none once it is revoked. The cases import no test runner and no Node
 * module, so any runner can call them, in workerd too.
 */
import type { LeaseOperation, LeaseStore } from "../permissions/types.js";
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
const END = "2026-12-31T00:00:00.000Z";
const NO_REOPEN = { skipped: "the factory gives no reopen()" };

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`LeaseStore conformance: ${message}`);
}

/** An operation of the first lease on the first day, with a limit of 1, by one decision for each call. */
const operation = (callKey: string, change: Partial<LeaseOperation> = {}): LeaseOperation => ({
  leaseId: LEASE,
  expiresAt: END,
  day: DAY,
  limit: 1,
  callKey,
  decisionId: `first-${callKey}`,
  ...change,
});

/** Reserves `times` different calls at once, spread over `stores`, and returns how many were granted. */
async function reserveTogether(stores: readonly LeaseStore[], times: number, limit: number): Promise<number> {
  const calls = Array.from({ length: times }, (_, index) =>
    (stores[index % stores.length] as LeaseStore).reserveOperation(operation(`call-${index}`, { limit })),
  );
  return (await Promise.all(calls)).filter((answer) => answer === "reserved").length;
}

async function stopsAtLimit({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  const answers: string[] = [];
  for (let call = 0; call < 4; call += 1) {
    answers.push(await store.reserveOperation(operation(`call-${call}`, { limit: 2 })));
  }
  check(answers.join() === "reserved,reserved,used_up,used_up", `a limit of 2 gave ${answers.join()}`);
  return undefined;
}

async function countsApart({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  const reserves = async (call: string, change: Partial<LeaseOperation>) =>
    (await store.reserveOperation(operation(call, change))) === "reserved";
  await store.reserveOperation(operation("a"));
  check(await reserves("b", { day: NEXT_DAY }), "a new day did not start a new count");
  check(await reserves("b", { leaseId: "lease-2" }), "two leases shared one count");
  // A store that folds letter case, or joins the id and the day, would mix these up with the ones above.
  check(await reserves("c", { leaseId: "Lease-1" }), "ids that differ in case shared one count");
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
  await store.reserveOperation(operation("a"));
  const later = await reopen();
  check((await later.reserveOperation(operation("b"))) === "used_up", "a client opened later started the count again");
  check((await later.reserveOperation(operation("a"))) === "reserved", "a client opened later forgot a counted call");
  return undefined;
}

async function countsACallOnce({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  for (const day of [DAY, DAY, NEXT_DAY]) {
    const answer = await store.reserveOperation(operation("a", { day, limit: 2 }));
    check(answer === "reserved", `a call counted before got ${answer} on ${day}`);
  }
  check(
    (await store.reserveOperation(operation("b", { limit: 2 }))) === "reserved",
    "a repeated call was counted twice",
  );
  check((await store.reserveOperation(operation("a", { limit: 2 }))) === "reserved", "a counted call met a full day");
  const nextDay = await store.reserveOperation(operation("c", { day: NEXT_DAY }));
  check(nextDay === "reserved", "a repeated call was counted again on another day");
  const again = await store.reserveOperation(operation("a", { decisionId: "second" }));
  check(again === "reserved", "a second decision on a counted call was refused");
  // Another lease has not counted the call yet, so it must count it for itself.
  await store.reserveOperation(operation("a", { leaseId: "lease-2" }));
  const other = await store.reserveOperation(operation("b", { leaseId: "lease-2" }));
  check(other === "used_up", "a call that one lease counted was not counted by another");
  return undefined;
}

async function forgetsARefusedCall({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  await store.reserveOperation(operation("a"));
  for (const _ of [1, 2]) {
    check((await store.reserveOperation(operation("b"))) === "used_up", "a refused call was remembered as counted");
  }
  check(
    (await store.reserveOperation(operation("b", { day: NEXT_DAY }))) === "reserved",
    "a refused call stayed refused",
  );
  check((await store.reserveOperation(operation("c", { day: NEXT_DAY }))) === "used_up", "the new day was not counted");
  return undefined;
}

async function countsARepeatedCallOnceAtOnce({ store, reopen }: LeaseStoreUnderTest): Promise<Outcome> {
  if (reopen === undefined) return NO_REOPEN;
  const clients = [store, await reopen(), await reopen()];
  // Two dates, because a call can be decided on both sides of midnight at once.
  const answers = await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      (clients[index % clients.length] as LeaseStore).reserveOperation(
        operation("a", { limit: 2, day: index % 2 === 0 ? DAY : NEXT_DAY }),
      ),
    ),
  );
  check(!answers.includes("used_up"), "one call decided many times at once was refused");
  const more: string[] = [];
  for (const day of [DAY, NEXT_DAY]) {
    for (const call of ["b", "c"])
      more.push(await store.reserveOperation(operation(`${call}-${day}`, { day, limit: 2 })));
  }
  const counted = more.filter((answer) => answer === "reserved").length;
  check(counted === 3, `one call decided many times at once left room for ${counted} more calls and not 3`);
  return undefined;
}

async function undoesACount({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  await store.undoReservation(operation("a"));
  await store.reserveOperation(operation("a"));
  await store.undoReservation(operation("b"));
  check((await store.reserveOperation(operation("b"))) === "used_up", "undoing a call never counted freed a place");
  await store.undoReservation(operation("a"));
  await store.undoReservation(operation("a"));
  check((await store.reserveOperation(operation("b"))) === "reserved", "an undone count still filled the day");
  check((await store.reserveOperation(operation("c"))) === "used_up", "undoing twice freed two places");
  check((await store.reserveOperation(operation("a"))) === "used_up", "an undone call was remembered as counted");
  return undefined;
}

async function undoesOnlyItsOwn({ store, reopen }: LeaseStoreUnderTest): Promise<Outcome> {
  const other = (await reopen?.()) ?? store;
  const first = operation("a");
  const second = operation("a", { decisionId: "second", day: NEXT_DAY });
  await store.reserveOperation(first);
  await other.reserveOperation(second);
  await other.undoReservation(second);
  check((await store.reserveOperation(operation("b"))) === "used_up", "undoing one decision undid an earlier one");
  await other.reserveOperation(second);
  await store.undoReservation(first);
  check((await store.reserveOperation(operation("b"))) === "used_up", "undoing one decision undid a later one");
  await other.undoReservation(second);
  check((await store.reserveOperation(operation("b"))) === "reserved", "a call no decision holds was still counted");
  return undefined;
}

async function undoesTogether({ store, reopen }: LeaseStoreUnderTest): Promise<Outcome> {
  if (reopen === undefined) return NO_REOPEN;
  const clients = [store, await reopen(), await reopen()];
  const clientOf = (index: number) => clients[index % clients.length] as LeaseStore;
  const operations = Array.from({ length: 9 }, (_, index) => operation(`undone-${index}`, { limit: 9 }));
  await Promise.all(operations.map((each, index) => clientOf(index).reserveOperation(each)));
  // Each count is undone from two clients at once while other calls are being counted.
  const undone = operations
    .slice(0, 6)
    .flatMap((each, index) => [clientOf(index).undoReservation(each), clientOf(index + 1).undoReservation(each)]);
  const [granted] = await Promise.all([reserveTogether(clients, 12, 9), ...undone]);
  const after = await reserveTogether([await reopen()], 24, 9);
  // Calls 0 to 11 are repeated here, so `after` holds every call counted and not undone.
  check(granted <= after && after === 6, `nine counts with six undone left ${after} places and not 6`);
  return undefined;
}

async function deletesExpired({ store, reopen }: LeaseStoreUnderTest): Promise<Outcome> {
  const other = (await reopen?.()) ?? store;
  const renewed = { expiresAt: "2027-12-31T00:00:00.000Z" };
  await store.reserveOperation(operation("a", { limit: 5 }));
  await other.reserveOperation(operation("a", renewed));
  await other.revokeLease("lease-2");
  await store.deleteExpired(new Date(Date.parse(END) - 1));
  check((await store.reserveOperation(operation("b"))) === "used_up", "a count was deleted before its lease ended");
  await store.deleteExpired(new Date(END));
  await other.deleteExpired(new Date(END));
  for (const client of [store, other]) {
    // A process whose clock runs behind may still ask, and must not find an empty day.
    for (const call of ["a", "b"]) {
      check(!(await client.hasRoom(operation(call, { limit: 5 }))), "a lease with deleted counts has room");
      const answer = await client.reserveOperation(operation(call, { limit: 5 }));
      check(answer === "used_up", "a lease with deleted counts was counted again");
    }
    await client.undoReservation(operation("a", { limit: 5 }));
    const live = await client.reserveOperation(operation("b", renewed));
    check(live === "used_up", "a lease that has not ended lost its count");
    check(await client.hasRoom(operation("a", renewed)), "a lease that has not ended lost a counted call");
  }
  check(await store.isRevoked("lease-2"), "deleting counts deleted a revocation");
  return undefined;
}

async function tellsRoom({ store }: LeaseStoreUnderTest): Promise<Outcome> {
  for (const _ of [1, 2])
    check(await store.hasRoom(operation("a")), "hasRoom() counted, or saw no room in an empty day");
  await store.reserveOperation(operation("a"));
  check(!(await store.hasRoom(operation("b"))), "hasRoom() saw room in a full day");
  check(await store.hasRoom(operation("a")), "hasRoom() refused a call that was counted");
  check(await store.hasRoom(operation("b", { day: NEXT_DAY })), "hasRoom() saw no room on a new day");
  return undefined;
}

const CASES: readonly (readonly [string, (made: LeaseStoreUnderTest) => Promise<Outcome>])[] = [
  ["reserveOperation grants up to the limit and then answers used_up", stopsAtLimit],
  ["each lease and each day has a count of its own", countsApart],
  ["calls that arrive together never pass the limit", atomicInOneClient],
  ["calls that arrive together from several clients never pass the limit", atomicAcrossClients],
  ["a call is counted once, on whichever day it is decided again", countsACallOnce],
  ["a call that was refused is counted when there is room", forgetsARefusedCall],
  ["one call decided many times at once, from several clients, is counted once", countsARepeatedCallOnceAtOnce],
  ["hasRoom says whether a call would be granted, and counts nothing", tellsRoom],
  ["undoReservation gives back one count, and undoing it twice is fine", undoesACount],
  ["undoReservation leaves a call counted while another decision counts it", undoesOnlyItsOwn],
  ["counts undone and taken together, from several clients, add up", undoesTogether],
  ["deleteExpired deletes the counts of ended leases alone, and none of them counts again", deletesExpired],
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
