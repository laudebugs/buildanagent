// A second process of the file lease store test: it reserves operations of one lease as fast as it can, then prints how
// many it was granted and whether it sees the lease as revoked. Each operation is the call `<name>-<attempt>`.
import process from "node:process";
import { fileLeaseStore } from "@buildanagent/harness/permissions/node";

const [dir, leaseId, day, limit, tries, name] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const store = fileLeaseStore({ dir });
let reserved = 0;
for (let attempt = 0; attempt < Number(tries); attempt += 1) {
  const operation = {
    leaseId,
    expiresAt: "2026-12-31T00:00:00.000Z",
    day,
    limit: Number(limit),
    callKey: `${name}-${attempt}`,
    decisionId: `${process.pid}-${attempt}`,
  };
  if ((await store.reserveOperation(operation)) === "reserved") reserved += 1;
}
console.log(JSON.stringify({ reserved, revoked: await store.isRevoked(leaseId) }));
