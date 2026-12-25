---
"@buildanagent/agent-safety": minor
"@buildanagent/harness": minor
"@buildanagent/sdk": minor
---

Add web rules and signed capability leases. Leases are off by default, so a pipeline you already have decides as before.

In `@buildanagent/harness/permissions`, a `Rule` can now match `hosts`, `urlPatterns`, `methods` and a browser `partition`. The pipeline reads them only from the new `webAccess` functions, one for each tool. An allow rule that names a value the function doesn't give never matches, and a deny or ask rule that names it does. A deny or ask pattern covers `http` and `https` alike.

`signLease()` and `verifyLease()` in `@buildanagent/agent-safety` sign and check a lease: an owner's permission for an agent to make some calls without asking, on named hosts, within limits and until a set time. Each limit must be set or be `"unlimited"`. The pipeline uses the leases in its new `leases` setting only when `leasesEnabled` is `true`. Hooks, deny rules and `read_only` mode still win. When several leases cover a call, all of them must approve it, and each counts the call once. A lease in doubt leaves the call to the normal question, and a lease changed after it was signed, even by taking out a limit or the signature, refuses the calls it claims to cover.

`fileLeaseStore()` in the new `@buildanagent/harness/permissions/node` keeps daily counts and revocations in a folder that several processes can share, and deletes a lease's counts once it has expired. A `PolicyInput` can now carry a `sessionScope`, which the harness's own turns set, so a lease recognises a call it has counted. `memoryLeaseStore()` is for tests, and `runLeaseStoreConformance()` in `@buildanagent/harness/testing` checks a store of your own.

`ApprovalSigner` gains an optional `hasKey()`, which the SDK exports too, and `SafetyErrorCode` gains `invalid_lease`.
