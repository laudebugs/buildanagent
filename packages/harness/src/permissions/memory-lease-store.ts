/** `memoryLeaseStore()`: a `LeaseStore` in the memory of one process, for tests. */
import { OperationLog, recordOf } from "./operation-log.js";
import type { LeaseOperation, LeaseStore } from "./types.js";

/** The counts of one lease are kept under its id and its end, so deleting them never touches a lease signed again. */
const countKey = ({ leaseId, expiresAt }: LeaseOperation): string => JSON.stringify([leaseId, expiresAt]);

/**
 * A `LeaseStore` in this process's memory, for tests. It forgets every count and every revocation when the process
 * ends, and no other process sees them. A host that uses leases needs a store that lasts, such as `fileLeaseStore()`
 * from `@buildanagent/harness/permissions/node`.
 */
export function memoryLeaseStore(): LeaseStore {
  const logs = new Map<string, { readonly expiresAt: string; readonly log: OperationLog }>();
  const ended = new Set<string>();
  const revoked = new Set<string>();
  const standingOf = (operation: LeaseOperation) =>
    ended.has(countKey(operation))
      ? "used_up"
      : (logs.get(countKey(operation))?.log ?? new OperationLog()).standing(operation);
  return {
    // Nothing awaits between a read and its write, so each change is atomic within the process.
    async reserveOperation(operation) {
      const standing = standingOf(operation);
      if (standing === "used_up") return "used_up";
      if (standing === "held") return "reserved";
      const key = countKey(operation);
      const kept = logs.get(key) ?? { expiresAt: operation.expiresAt, log: new OperationLog() };
      kept.log.add(recordOf("hold", operation));
      logs.set(key, kept);
      return "reserved";
    },
    async undoReservation(operation) {
      if (standingOf(operation) === "held") logs.get(countKey(operation))?.log.add(recordOf("undo", operation));
    },
    async hasRoom(operation) {
      return standingOf(operation) !== "used_up";
    },
    async revokeLease(leaseId) {
      revoked.add(leaseId);
    },
    async isRevoked(leaseId) {
      return revoked.has(leaseId);
    },
    async deleteExpired(now) {
      for (const [key, { expiresAt }] of logs) {
        if (!(Date.parse(expiresAt) <= now.getTime())) continue;
        logs.delete(key);
        ended.add(key);
      }
    },
  };
}
