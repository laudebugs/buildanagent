// A second process of the file lease store test: it reserves operations of one lease as fast as it can, then prints how
// many it was granted and whether it sees the lease as revoked.
import process from "node:process";
import { fileLeaseStore } from "@buildanagent/harness/permissions/node";

const [dir, leaseId, day, limit, tries] = process.argv.slice(2) as [string, string, string, string, string];
const store = fileLeaseStore({ dir });
let reserved = 0;
for (let attempt = 0; attempt < Number(tries); attempt += 1) {
  if ((await store.reserveOperation(leaseId, day, Number(limit))) === "reserved") reserved += 1;
}
console.log(JSON.stringify({ reserved, revoked: await store.isRevoked(leaseId) }));
