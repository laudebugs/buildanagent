# Z1: Add HTTP/browser permission rules and opt-in Tier 3 bounded capability leases

| Field | Value |
| --- | --- |
| ID | `Z1` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | None |
| ADRs | [0063](../../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md) |
| Branch | `todo/Z1-http-browser-rules-and-bounded-leases` |
| PR title | `feat(harness): add HTTP/browser permission rules and opt-in Tier 3 bounded leases` |
| Size | L (the owner's decisions of 2026-12-24 added the saved lease store and its conformance suite) |
| PR | — |

## Goal

Extend `@buildanagent/harness` permission rules to match browser and HTTP fields (`hosts`, `urlPatterns`, `methods`, `partition`) and add owner-signed **Tier 3 Bounded Capability Leases** (`signLease()` and `verifyLease()`) in `@buildanagent/agent-safety` and `@buildanagent/harness`. Leases remain strictly **off by default** so external writes stay gated by Tier 4 Effect-Bound Approval unless the owner signs a bounded, revocable lease.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): defines the 6-tier capability model and Tier 3 lease schema (`maxUnitPriceUsd`, `maxDailyOps`, `expiresAt`, `requireCheckPass[]`).
- [ADR 0063](../../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md): mandates `buildanagent` as the shared security core with Tier 3 off by default.
- `packages/harness/src/permissions/types.ts`, `rules.ts`, `pipeline.ts`, and `packages/harness/src/session/sticky.ts`: existing deny-first pipeline and sticky allowance implementation.
- `packages/agent-safety/src/pending.ts` and `signer.ts`: existing HMAC signing and RFC 8785 canonical hashing helpers.

## Scope

**In scope:**

- Extend `Rule` in `packages/harness/src/permissions/types.ts` and matcher in `rules.ts` with optional `hosts?: readonly string[]`, `urlPatterns?: readonly string[]`, `methods?: readonly string[]`, and `partition?: "public" | "auth"`.
- Add `CapabilityLease`, `SignedCapabilityLease`, `signLease()`, and `verifyLease()` in `packages/agent-safety/src/lease.ts` (exported from `@buildanagent/agent-safety`), binding `leaseId`, `scope`, `expiresAt`, `revocableImmediately`, and `policyVersion`.
- Add `LeaseEvaluator` and revocable lease registry in `packages/harness/src/permissions/leases.ts` integrated into `PermissionPipeline` after `deny[]` and `hooks`, enforcing host/method allowlists, `denyTools`, unit price caps, daily operation counters, TTL expiry, and an explicit `leasesEnabled` opt-in (`false` by default).
- Add an optional `hasKey()` to `ApprovalSigner`, so a tampered lease (deny) is told apart from one signed with a rotated key (ignored).
- Take each call's URLs, method and partition from an app-supplied `webAccess` function, and its unit price from an app-supplied `unitPrice` function, never from an input field.
- Add the `LeaseStore` interface, `memoryLeaseStore()` for tests, `fileLeaseStore()` behind `@buildanagent/harness/permissions/node`, and one conformance suite that both pass.

**Out of scope** (name the todo that covers it):

- Executing `requireCheckPass[]` inside Node `--permission` sandboxes (`Z3a` and `Z3b`, which replaced `Z3`).
- Automatic lease revocation from Offense Board thresholds (`Z8`).
- Lease stores on Cloudflare (`Z9`), DynamoDB (`Z10`) and Postgres (`Z11`).

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/lease.ts` | (new) `CapabilityLease`, `SignedCapabilityLease`, `signLease()`, `verifyLease()` |
| `packages/agent-safety/src/web-scope.ts` | (new) `parseHostPattern()`, `canonicalHost()` and `parseHttpMethod()`, shared by leases and rules |
| `packages/agent-safety/src/signer.ts`, `errors.ts` | Optional `hasKey()`; the `invalid_lease` code. The SDK's vendored copies change with them |
| `packages/agent-safety/src/index.ts` | Export lease types and functions |
| `packages/agent-safety/test/lease.test.ts` | (new) Unit tests for lease signing, tampering, expiry, and scope validation |
| `packages/harness/src/permissions/types.ts` | Add HTTP/browser fields to `Rule` and optional `leases` config to pipeline options |
| `packages/harness/src/permissions/rules.ts` | Implement exact/wildcard host, URL pattern, HTTP method, and partition matching |
| `packages/harness/src/permissions/web.ts` | (new) Host, URL pattern, method and partition parsing and matching |
| `packages/harness/src/permissions/leases.ts` | (new) Opt-in Tier 3 lease evaluation |
| `packages/harness/src/permissions/memory-lease-store.ts` | (new) `memoryLeaseStore()` |
| `packages/harness/src/permissions/operation-log.ts`, `call-key.ts` | (new) What a store remembers of a lease's counted calls, and the key each call is counted under |
| `packages/harness/src/session/effect-scope.ts`, `runner.ts`, `code-call.ts`, `sandbox/escalation.ts` | Give the pipeline the session and branch of each call |
| `packages/harness/test/permissions/lease-session.test.ts` | (new) One count for each call in a real session |
| `packages/harness/src/permissions/file-lease-store.ts`, `node.ts` | (new) `fileLeaseStore()` and the Node-only `./permissions/node` entry |
| `packages/harness/src/testing/lease-store-conformance.ts` | (new) The suite every `LeaseStore` passes |
| `packages/harness/examples/shopping-lease.ts` | (new) A tested example that the permissions guide shows |
| `packages/harness/src/permissions/pipeline.ts` | Refuse for a tampered lease or `denyTools` after `deny[]`; let a lease approve only after a hook's held ask |
| `packages/harness/test/permissions/web-rules.test.ts`, `leases.test.ts` | (new) Pipeline tests covering HTTP rules, opt-in default-off, caps, and revocation |
| `packages/harness/test/permissions/file-lease-store.test.ts` | (new) Conformance, restart and concurrent-process tests |

## Steps

- [x] Implement `packages/agent-safety/src/lease.ts` using RFC 8785 canonical serialization and `ApprovalSigner` (verifying `expiresAt`, non-empty `scope.tools`, non-empty `scope.allowedHosts`, and rejecting wildcard `"*"` on write tools).
- [x] Export `signLease`, `verifyLease`, and lease types from `packages/agent-safety/src/index.ts` with complete TSDoc.
- [x] Extend `Rule` in `packages/harness/src/permissions/types.ts` and `matchRule()` in `rules.ts` to match normalized lowercase hosts (preventing `evil-zara.com` suffix spoofing), HTTP methods, URL path globs, and browser partition (`"public"` vs `"auth"`).
- [x] Implement `packages/harness/src/permissions/leases.ts` with default-off opt-in (`leasesEnabled: false`), per-lease daily counter tracking, `maxUnitPriceUsd` checks, `denyTools` precedence, and `revokeLease(leaseId)`.
- [x] Wire `leases.ts` into `PermissionPipeline` strictly after `hooks` and `deny[]` so a `deny` rule or `PermissionHook` always overrides any lease.
- [x] Add unit and integration tests covering all edge cases and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| No leases configured or `leasesEnabled` omitted | External write falls through to Tier 4 `ask` (default-off) |
| Host `www.zara.com.evil.test` against allowed host `www.zara.com` | Does not match; denied or escalated |
| Lease expired by 1 ms (`now >= expiresAt`) | Lease ignored; the remaining rules and the mode decide |
| Tool in both `scope.tools` and `scope.denyTools` | Hard deny on the hosts the lease covers; elsewhere the normal rules decide |
| `maxDailyOps: 2` reached on 3rd call | 3rd call not approved by the lease; the remaining rules and the mode decide |
| `revokeLease(leaseId)` called before next dispatch | Subsequent call immediately fails lease check |
| Tampered `maxUnitPriceUsd` on signed lease | `verifyLease()` fails with `invalid_signature`; the pipeline denies the tools the lease names, `denyTools` included, on its hosts, even if another valid lease covers them |
| Lease signed with a key no longer in the ring | `unknown_key`; the remaining rules and the mode decide |
| Unknown price, currency or host, wrong `policyVersion`, malformed lease, or failing store | The lease does not approve; the remaining rules and the mode decide |
| Lease covers a call that an `ask[]` rule names | Lease approves; a hook's ask, `deny[]` and `read_only` still win |
| `*.zara.com` against `zara.com`, `a.b.zara.com` and `evil-zara.com` | Matches the first two, never the third |
| Host with an unusual port | Lease and `allow[]` need the port written out; `deny[]` and `ask[]` cover every port |
| Tool with no `webAccess` function | `allow[]` rules and leases with web conditions don't match; `deny[]` and `ask[]` rules with them do, unless the app marks the tool `not_web` |
| Revocation or a used-up count, then a restart or another process | Still revoked, still used up |
| Shadow mode | Takes nothing from the daily count |
| A lease that leaves out `maxDailyOps`, `maxUnitPriceUsd` or `allowedMethods` | `signLease()` throws `invalid_lease`; `verifyLease()` never returns `ok` for it |
| A stored lease with a field removed, added or altered, and tools and hosts that can be read | `invalid_signature`; the calls it claims are denied |
| A stored lease whose signature is missing, empty or not text, with a key the signer holds | The same: `invalid_signature`, and the calls it claims are denied |
| Either of these, with no key id, a key that left the ring, or no readable tool or host | The remaining rules and the mode decide |
| A stored lease with a `bigint`, a function, a cyclic value or `Infinity` put in, and tools and hosts that can be read | `invalid_signature`; the calls it claims are denied |
| The store, `unitPrice` or `checkVerdicts` fails | Decided as with no lease; `onError` hears once for each decision |
| `onError` throws, rejects or never settles | Ignored; no decision changes, and none waits for its promise |
| One lease counts a call, and the next refuses it | The first count is given back; if that fails, it stays taken; the remaining rules and the mode decide |
| A lease expires | Its counts are deleted, its revocation stays, and it never counts again |
| Deny pattern `https://www.zara.com/pay*` and a call over `http`, or the reverse | Denied; an allow pattern matches only its own scheme |
| Two active leases cover one call, with limits of 3 and 2 a day | Neither approves the third call or counts it |
| One call decided twice, by one process or several | One count |
| The same call id with another input, message, session or branch | A count of its own |
| Lease requires `requireCheckPass: ["no-fake-sale-30d"]` without verifier verdict | Lease cannot approve without `YES` verdicts; the remaining rules and the mode decide |
| Deny pattern `/admin/*` and `//admin/`, `/x/../admin/`, `/x%2f..%2fadmin/` or `/x/..;/admin/` | Denied |
| Deny pattern `/admin/*` and `/admin;x/users`, `/Admin/users` or `/admin` | Denied; `/administrator` is not |
| Deny pattern `https://s.com` and `https://s.com/pay` | Denied; an allow pattern `https://s.com` covers only the home page |
| Deny pattern `/api?a=1&b=2` and `/api?b=2&a=1`, `/api?b=2&c=3&a=1` or `/api?B=2&A=1` | Denied; an allow pattern needs the query as written |
| Deny pattern `/admin/*` and `/admin./users`, `/admin%20/users` or `/admin%00/users` | Denied |
| Deny pattern `/api?delete` and `/api?delete=`, or the reverse | Denied; `/api?delete=1` is not |
| Deny pattern `/api?a=1` and `/api?x=2;a=1` | Denied; `/api?x=2%3Ba=1` is not |
| Addresses of 65,536 characters in one call | Compared as any others |
| Addresses of 65,537 characters in one call | Every deny and ask rule for any of their hosts applies; no allow rule with a web condition and no lease approves the call |
| A call whose comparisons take more steps than the limit, whatever the order of rules or addresses | The same; a deny rule that matches still denies |
| A call over either limit that a host callback refuses, or that nobody can be asked about, and an ask rule for its host | Denied; the ask rule may not match, so it doesn't replace the refusal |
| The hosts of the leases take the call over the limit | The same, and the deny rules are checked again |
| Deny pattern `/api?a=1&a=1` and `/api?a=1&b=2` | Not denied, because `a=1` is there once |
| Allow pattern `/admin/*` and `/admin;x/users`, `/Admin/users` or `/admin` | Not allowed |
| Allow pattern `/products/*` and `/products/..;/cart` or `/products/%252e%252e/cart` | Not allowed |
| A list of URLs with a hole in it | The hole is an unknown URL |
| A rule with an empty list of hosts, URL patterns or methods, or with a port of more than five digits, such as `s.com:008443` | `PermissionConfigError` when the pipeline is created |
| A lease with the host `s.com:99999` or `s.com:008443`, or the method `PO ST` | `signLease()` throws `invalid_lease`; stored and validly signed, it is `malformed` |
| A lease revoked or expired while a price or a check is read | It plays no part, and the counts taken with it are given back |
| A store folder owned by root, or by another user | Root's is accepted, the other refused; either is refused if others can write to it |

## Acceptance criteria

- [x] `Rule` matches `hosts`, `urlPatterns`, `methods`, and `partition` deterministically without regex backtracking vulnerabilities.
- [x] Tier 3 leases stay disabled by default and never override `hooks` or `deny[]`.
- [x] Every exported symbol has TSDoc (`pnpm check:api-docs` green).

## Tests

- `packages/agent-safety/test/lease.test.ts` (minimum 8 cases covering signing, tampering, expiry, canonical field order, wildcard refusal).
- `packages/harness/test/permissions/web-rules.test.ts` and `leases.test.ts` (minimum 12 cases covering HTTP matching, suffix spoofing, partition separation, default-off behavior, price/daily caps, revocation, `deny[]` override).

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/agent-safety/README.md` and `llms.txt` (`--write`).
- `packages/harness/README.md` and `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

- Daily counters must key on UTC date plus `leaseId` and persist through the host's store interface so process restarts do not reset daily spend or operation budgets.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z1`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes

## Implementation Record

### Decisions the owner made on 2026-12-24

1. A lease answers an `ask[]` rule as well as a call that no rule matches. A hook's deny or ask, `deny[]` and `read_only` beat it.
2. A lease whose signature is wrong under a key the signer holds denies the calls its claimed tools and hosts cover, even if another valid lease covers them.
3. A lease signed with a key that left the ring is ordinary doubt, so the remaining rules and the mode decide. `ApprovalSigner` gained the optional `hasKey()` for this.
4. All other doubt leaves the decision to the remaining rules and the mode, so an allow rule or `bypass` can still let the call run (confirmed on 2026-12-25): an expired or revoked lease, a used-up limit, an unreadable price, an unknown host, another `policyVersion`, a failing store, a missing verdict or a malformed record.
5. The unit price comes only from a function the app supplies.
6. The URLs, method and partition come only from a function the app supplies for each tool, which can mark the tool as not using the web. Without a readable value, leases and `allow[]` don't match, and `deny[]` and `ask[]` rules that name the value apply.
7. An exact host matches itself alone. `*.zara.com` matches `zara.com` and its subdomains at any depth.
8. A lease or `allow[]` rule covers `http` and `https` on their default ports, and other ports only when written out. `deny[]` and `ask[]` cover every port.
9. A `*` in a URL pattern matches any text, slashes included. It cannot stand in the scheme, and in the host only as a leading `*.`, as in `hosts`. The owner first ruled it out of the host altogether and allowed the leading `*.` on 2026-12-26.
10. `denyTools` blocks a tool only on the hosts the lease covers.
11. The daily count is taken when a call is approved, and kept even if the call then fails. Shadow mode takes none. It is given back in the case that decision 22 adds, when a lease is revoked or expires after the count, and when a store fails before the decision is made.
12. Counts and revocations live in one `LeaseStore`: in memory for tests, and in local files that several processes share. Both pass one conformance suite.
13. The Cloudflare, DynamoDB and Postgres stores are todos of their own: `Z9`, `Z10` and `Z11`.

### Decisions the owner made after the first build, on 2026-12-24

14. `allowedMethods`, `maxUnitPriceUsd` and `maxDailyOps` must each be set or be `"unlimited"`. `signLease()` refuses a lease that leaves one out, and `verifyLease()` accepts none without them.
15. A deny or ask pattern for `http` or `https` covers both. An allow pattern covers the scheme it names.
16. When several active leases cover a call, each must approve it and each counts it, so the strictest wins. An expired or revoked lease, or one for another `policyVersion`, plays no part.
17. A lease counts a call once, however often the call is decided.
18. A covered call uses up the count in `bypass` mode too.
19. A `denyTools` ban lapses to the normal rules while the store fails.
20. Tool names in a lease are exact, `denyTools` included.
21. An allow pattern must match the query.

### Decisions the owner made on the last open questions, on 2026-12-24

22. When one lease has counted a call and another then refuses it, the first gets its count back. A call that was approved and then failed keeps its count.
23. A store deletes a lease's counts once the lease has expired. Revocations stay.
24. A stored lease with a field removed, added or altered blocks the calls it claims to cover, while its tools and hosts can be read and the signer holds its key.
25. A sandbox rerun that a person approved takes a count of its own.

### Decisions the owner made on the remaining choices, on 2026-12-25

26. A stored lease whose signature is missing, empty or not text counts as changed, as in decision 24, while it names a key the signer holds and its tools and hosts can be read. A lease with no key id, or an unknown one, is ignored.
27. A lease whose `allowedMethods` leaves out the call's method doesn't cover the call, so another lease can still approve it.
28. When several leases approve a call, the log's rule names the first, and the reason names them all.
29. When the store fails on one lease, the others get their counts back, as they do when a lease refuses.
30. The pipeline asks for a cleanup at most once an hour, and only while it decides calls, so an expired lease's files can stay longer.
31. Deleting a lease's counts leaves one empty file, which is never deleted.
32. Leases that share an id but end at different times count apart. They still share a revocation.
33. A tampered lease or `denyTools` refuses before a hook's ask, and refuses nothing when the call's host is unknown.
34. Only a price in `USD` meets `maxUnitPriceUsd`, and a price equal to the cap is allowed.
35. A mistyped host or URL pattern throws when the pipeline is created.
36. An allow pattern never matches an address with an encoded slash.
37. A deny pattern for a scheme other than `http` and `https` matches only that scheme.
38. Without `sessionScope` or `entries`, or when a message repeats a call id, each check of a call counts.
39. `fileLeaseStore()` needs an absolute path, and refuses a folder that others can write to.
40. A changed lease whose id can't be read is logged as `lease:unreadable`.

### Decisions the owner made in the first review round, on 2026-12-25

41. `signLease()` refuses hosts and methods that no call can match. A stored lease that holds one is malformed, even with a valid signature.
42. An empty list of hosts, URL patterns or methods in a rule throws when the pipeline is created.
43. A changed lease also refuses the tools in its readable `denyTools`, on the hosts it names.
44. An allow pattern never matches a path with a segment that starts with `..;`, or one that still holds an encoded dot, slash or percent sign after one decode. Deny and ask patterns catch those readings.
45. Replaced by decision 63. A lease that held a value JSON can't store was ignored.
46. `fileLeaseStore()` accepts a folder owned by root or by the user who runs the harness, and refuses any other owner's. Neither may be writable by others.
47. A deny or ask pattern also matches the address with every `;` and what follows it removed from its path segments. The address as written still counts too.
48. A deny or ask pattern matches the path in any letter case.
49. For a deny or ask pattern, a slash at the end of the path makes no difference: `/admin/*` and `/admin/` cover `/admin`, and `/admin` covers `/admin/`. An allow pattern gains nothing from decisions 47 to 49.
50. A lease that declines a call while it is being revoked leaves the call to the remaining rules, even if another lease would approve it.
51. A deny or ask pattern with nothing after the host covers the whole site. An allow pattern with nothing after the host covers only the home page.
52. A deny or ask pattern matches the parts of a query in any order. Decision 56 says what happens when the address has other parts too.
53. In a deny or ask pattern, a `+` in a query equals a space, and an encoded `%2A` also acts as a `*`.
54. A changed lease whose `tools` can't be read, but whose `denyTools` and hosts can, counts as changed and not as malformed.
55. `@buildanagent/agent-safety` exports `parseHostPattern()`, `canonicalHost()`, `parseHttpMethod()` and the type `HostPattern`.

### Decisions the owner made on the last pattern questions, on 2026-12-26

56. A deny or ask pattern with a query applies when the address has every part the pattern names, in any order, whatever other parts it has:
    - A part with no `=` is a part like any other, and a part that is only `*` is any one part.
    - A name that the pattern repeats needs that many matching parts in the address.
    - A `*` stands for text inside one part. In the order written it also takes in several parts.
    - A pattern without a query matches as it did before.
57. A deny or ask pattern ignores the letter case of a query, in names and values.
58. `https://s.com` covers the whole site, and `https://s.com/` only the home page. `https://s.com?x=1` covers the home page, and decision 56 applies to its query.
59. Replaced in part by decision 65, which shares the limit among all addresses of a call. As first decided: an address of more than 65,536 characters triggers the deny and ask rules for its host, as an address that can't be read triggers those for any host. No allow rule for a host or URL covers it, and no lease approves it. The characters are counted as the app's function returned them, before any decoding.
60. An empty part of a pattern's query, as in `/api?a=1&`, names nothing. A pattern of empty parts alone is compared in the order written.
61. `/api?*` needs at least one part, so it doesn't match `/api`. `/api*` covers both `/api` and `/api?a=1`.
62. An encoded `&` belongs to the value it stands in, so `/api?a=1&b=2` doesn't match `/api?b=2%26a=1`.

### Decisions the owner made on the second review, on 2026-12-26

63. A changed lease refuses the tools and sites it names whenever they can still be read, whatever value was put in it. This replaces decision 45. When they can't be read, the lease is malformed.
64. Deny and ask patterns cover three more groups of spellings. Allow patterns gain nothing:
    - `?name` and `?name=` are the same part, in the pattern and in the address, and `?name=*` matches both.
    - Dots, spaces and control characters at the end of a path segment, written or encoded, may be left out. Dot segments keep their meaning.
    - A `;` in a query may separate parts, as `&` does.
65. The limit of 65,536 characters is shared by all the addresses of one call. When they hold more, every deny and ask rule for any of their hosts applies, and no lease and no allow rule with web conditions approves the call. This replaces the limit for each address in decision 59.
66. An allow rule that names only `methods` or `partition` doesn't approve a call over the limit either.
67. A path segment of three or more dots is also read as empty, so a deny pattern `/a` also covers `/.../a`.
68. An encoded `;` stays in its value, so `/api?a=1` doesn't match `/api?x=2%3Ba=1`.
69. The dots at the end of a pattern's own segment are taken literally, so `/admin./*` doesn't match `/admin/users`.
70. An optional `onError` function in the `leases` setting hears when a call to the store fails, or when `unitPrice` or `checkVerdicts` does. It hears of the first failure of each decision only, and it changes no decision.
71. A deny pattern `?del*=` covers `?delete` and `?delete=`, but not `?delete=1`. `?del*=*` covers any value.
72. A host written `s.com:`, with an empty port, is read as `s.com`.
73. The work of one decision has a limit, counted in steps over all its addresses, patterns, rules and lease hosts. Over it, the call is decided as one whose addresses are too long (decisions 65 and 66). The order of rules or addresses and the speed of the machine change nothing. The limit is 25,000,000 steps. The owner kept that number after seeing the measurements in "How far ordinary rules are from the limit".
74. `onError` also reports a failed cleanup of expired counts, and `null` from `unitPrice` or `checkVerdicts`.
75. Over either limit, an ask rule never replaces a refusal by the host callback, or one because nobody can be asked. The host callback can therefore refuse a call that a matching ask rule would have asked about.
76. A lease approves a covered call before ask rules, the mode, allow rules and `hostCallback`, so the callback never sees it, as with allow rules. Hooks, deny rules and `read_only` still win.

### Why a call's addresses have a limit

The time a deny or ask pattern takes grows with the length of the address and with the number of parts of the pattern's query that hold a `*`. Nothing else runs in the process meanwhile. The build machine measured a pattern with 200 such parts:

| Address | Without the limit | With it |
| --- | --- | --- |
| 65,536 characters | 0.2 s | 0.2 s |
| 2.5 million characters | 5.8 s | 0.003 s |

The second review added readings, so the build machine measured one call at the limit again, against 200 patterns with a `*` each. The longest time over thirteen shapes of address was:

| Addresses in the call | ASCII | CJK |
| --- | --- | --- |
| 1 | 0.11 s | 0.46 s |
| 30 | 0.12 s | 0.43 s |

### Why the work has a limit too

The limit on length left calls that took minutes. Matching a pattern's starred query parts to the address's parts now uses the Hopcroft–Karp algorithm, after cheaper checks: the number of parts, the parts without a `*`, and whether each starred part matches anything. Rules that name the same pattern share its result. The step limit bounds the rest. The build machine, busy with another build, measured 200 deny patterns against one call at the limit on length:

| Call | Before | Now |
| --- | --- | --- |
| 200 starred parts in each pattern that can't be paired, 1 address | 57 to 60 s | 0.01 s |
| The same over 30 addresses | 196 to 383 s | 0.4 to 0.6 s |
| 4,600 short addresses with an encoded query | not measured | 0.8 to 1.0 s |
| 5,000 short addresses with an encoded path | not measured | 0.6 to 0.9 s |

The last two are the slowest shapes found. The old and the new matcher gave the same answer in 1,366,480 random comparisons under the step limit. Against trying every pairing, the new one was right in all 279,481 cases.

### How far ordinary rules are from the limit

The limit is 25,000,000 steps. "Path rules" are deny patterns such as `/*/admin1/*`, all for the host of the call:

| Rules | Addresses | Steps | Times under the limit |
| --- | --- | --- | --- |
| 20 with 2 starred parts | 1 | 569 | 44,000 |
| 200 with 5 starred parts | 1 | 4,271 | 5,900 |
| 200 with 5 starred parts | 800 with a query | 1,475,117 | 17 |
| 200 path rules | 800 without a query | 2,097,980 | 12 |
| 200 with 5 starred parts | 800 with an encoded query | 5,482,701 | 4.6 |
| 200 path rules | 800 with a query | 3,998,980 | 6 |
| 200 path rules | 800 with an encoded path and query | 21,757,920 | 1.1 |

The last three are within ten times of the limit. The owner saw these numbers and kept it.

### How a call is recognised

The key a lease counts a call under is a hash of the tenant, the user, the session, its branch, the log entry that made the call, the call's id, the tool and the input. A provider may use a call id twice, so the id alone is not enough. A fork, a revert or a checkout changes the session or the branch, so a call that runs again there counts again. When the pipeline can't identify a call, each decision takes a count: a host that passes no `sessionScope` or `entries`, and a message that holds one call id twice.

### How a count is given back and deleted

- Each decision holds the calls it counts under an id of its own, and a call is counted while any decision holds it. Undoing one decision therefore leaves an earlier or a concurrent one alone.
- The file store writes an undo as one more record of the lease's log, so it needs no lock and can be repeated.
- A process that crashes between two leases' counts leaves the first count taken.
- Counts are kept for each lease id and end. Deleting an ended lease's counts can't touch a lease signed again under the same id.
- The store deletes only its own records and drafts. It leaves a folder alone when it finds none in it, unless its own mark shows a deletion that was cut short.
- The store marks a log as ended before it deletes the files. A process whose clock runs behind then finds no room, instead of an empty day.

### Why an untouched lease never reads as changed

`verifyLease()` checks the signature over the record as stored, before it looks at the fields. A lease that a later version signed with a new field therefore verifies, and is `malformed`, so it is ignored. One case remains, and it was there before decision 24: a host that puts new key bytes under an old key id makes every lease signed with the old bytes look changed.

### Limits

- The pipeline trusts what `webAccess`, `unitPrice` and `checkVerdicts` return.
- A signer without `hasKey()` cannot show that a lease was tampered with, so such a lease is ignored.
- While the store fails, `denyTools` refuses nothing, because the pipeline cannot tell whether the lease was revoked.
- A lease caps neither the quantity in a call nor the total spent: the price is for one unit, and the count is of calls.
- The pipeline checks only the URLs it is given. A tool that follows redirects must refuse them or treat each hop as a new call.
- Denying `127.0.0.1` doesn't cover `[::ffff:127.0.0.1]`.
- A call can still hold up the process for about a second, the time the slowest shape found takes to reach the step limit.
- Hundreds of rules for one host and a call with hundreds of addresses can go over the step limit. The call then meets every deny and ask rule for its hosts, even one whose pattern doesn't match.
- Over either limit, the host callback is asked even when an ask rule for the host applies, because its refusal comes first.
- The pipeline limits the characters and the steps of a call, not the number of its addresses.
- An allow rule that names only a method or a partition still covers a call whose address can't be read.
- A deny pattern that itself ends a segment with dots or spaces is compared with every such ending in place or with none. So `/a./b` doesn't match `/a./b.`.
- A segment of three or more dots is also read as empty, so a deny pattern `/a` also covers `/.../a`.
- Without `onError`, the app doesn't hear that the lease store, `unitPrice` or `checkVerdicts` failed. With it, the app hears of the first failure of each decision only.
- The rule for a slash at the end applies after a star too, so a deny pattern `/admin*/*` also covers `/administrator`.
- A deny pattern that names a `;` itself is compared with every parameter in place or with none. So `/a;b/*` doesn't match `/a;b;c/users`.
- `fileLeaseStore()` needs a local disk, and it forgets everything if its folder is deleted. An agent that can write to the folder can reset its own limits.

### Checks on this machine

Every command in the Verification section passes except `pnpm test`, so its box stays unticked. No remaining failure comes from this branch:

- `verify/copilot-sdk` needs Linux's `unshare` and refuses to run on macOS, which stops the whole command.
- Five harness tests and one SDK test fail on the base commit too. The SDK test fails because macOS adds `__CF_USER_TEXT_ENCODING` to a child's environment.
- Two harness tests fail now and then, on the base commit as well: the WebSocket write timeout, and the one that sets `HOME` for a spawned child.
- Some tests of the harness, the manual, the docs and the CLI time out under load, a different set each time. Their files pass when run alone.
- The manual's `markdown` test can also fail with a `TypeError` in Shiki. Shiki tokenizes each line twice, each time with a limit of 500 ms, and throws when the first pass hits the limit and the second does not. This branch does not change the manual.
