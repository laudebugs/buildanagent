---
"@buildanagent/agent-safety": minor
"@buildanagent/harness": minor
"@buildanagent/sdk": minor
---

Add web rules and signed capability leases. Leases are off by default, so a pipeline you already have decides as before.

In `@buildanagent/harness/permissions`, a `Rule` can now match `hosts`, `urlPatterns`, `methods` and a browser `partition`. The pipeline reads them only from the new `webAccess` functions, one for each tool. An allow rule that names a value the function doesn't give never matches, and a deny or ask rule that names it does. A deny or ask pattern covers `http` and `https` alike, and odd spellings of an address don't escape it: it ignores letter case, a slash at the end, and a `;x`, dots, spaces or control characters after a segment name. A pattern with a query applies when the address has every part it names, in any order. `name` and `name=` are the same part, and a `;` may stand for `&`. When the addresses of one call hold more than 65,536 characters together, every deny and ask rule for any of their hosts applies. No lease and no allow rule with a web condition then approves the call. With no path, such a pattern covers the whole site, and an allow pattern covers only the home page. An allow pattern never covers a path that servers read in different ways. An empty list of hosts, patterns or methods throws `PermissionConfigError`.

`signLease()` and `verifyLease()` in `@buildanagent/agent-safety` sign and check a lease: an owner's permission for an agent to make some calls without asking, on named hosts, within limits and until a set time. Each limit must be set or be `"unlimited"`, and a host or method that no call can have is refused. The price cap is for one unit and the daily limit counts calls, so a lease caps neither quantity nor total spend. The pipeline uses the leases in its new `leases` setting only when `leasesEnabled` is `true`. Hooks, deny rules and `read_only` mode still win. When several leases cover a call, all of them must approve it, and each counts the call once. A lease in doubt is ignored, so the remaining rules and the mode decide. A lease changed after it was signed, even by taking out a limit or the signature, refuses every tool it names on the hosts it names.

`fileLeaseStore()` in the new `@buildanagent/harness/permissions/node` keeps daily counts and revocations in a folder that several processes can share, and deletes a lease's counts once it has expired. A `PolicyInput` can now carry a `sessionScope`, which the harness's own turns set, so a lease recognises a call it has counted. `memoryLeaseStore()` is for tests, and `runLeaseStoreConformance()` in `@buildanagent/harness/testing` checks a store of your own.

`@buildanagent/agent-safety` also exports `parseHostPattern()`, `canonicalHost()` and `parseHttpMethod()`, which read the hosts and methods in rules and leases. `ApprovalSigner` gains an optional `hasKey()`, which the SDK exports too, and `SafetyErrorCode` gains `invalid_lease`.
