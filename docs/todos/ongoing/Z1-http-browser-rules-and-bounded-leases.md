# Z1: Add HTTP/browser permission rules and opt-in Tier 3 bounded capability leases

| Field | Value |
| --- | --- |
| ID | `Z1` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | None |
| ADRs | [0063](../../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md) |
| Branch | `todo/Z1-http-browser-rules-and-bounded-leases` |
| PR title | `feat(harness): add HTTP/browser permission rules and opt-in Tier 3 bounded leases` |
| Size | M |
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
- Add `LeaseEvaluator` and revocable lease registry in `packages/harness/src/permissions/leases.ts` integrated into `PermissionPipeline` after `deny[]` and `hooks`, enforcing host/method allowlists, `denyTools`, unit price caps, daily operation counters, TTL expiry, and explicit `enabled` opt-in (`false` by default).

**Out of scope** (name the todo that covers it):

- Executing `requireCheckPass[]` inside Node `--permission` sandboxes (`Z3`).
- Automatic lease revocation from Offense Board thresholds (`Z8`).

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/lease.ts` | (new) `CapabilityLease`, `SignedCapabilityLease`, `signLease()`, `verifyLease()` |
| `packages/agent-safety/src/index.ts` | Export lease types and functions |
| `packages/agent-safety/test/lease.test.ts` | (new) Unit tests for lease signing, tampering, expiry, and scope validation |
| `packages/harness/src/permissions/types.ts` | Add HTTP/browser fields to `Rule` and optional `leases` config to pipeline options |
| `packages/harness/src/permissions/rules.ts` | Implement exact/wildcard host, URL pattern, HTTP method, and partition matching |
| `packages/harness/src/permissions/leases.ts` | (new) Opt-in Tier 3 lease evaluation, daily counter tracking, and instant revocation |
| `packages/harness/src/permissions/pipeline.ts` | Consult opt-in `LeaseEvaluator` only after `hooks` and `deny[]` pass |
| `packages/harness/test/permissions/http-leases.test.ts` | (new) Pipeline tests covering HTTP rules, opt-in default-off, caps, and revocation |

## Steps

- [ ] Implement `packages/agent-safety/src/lease.ts` using RFC 8785 canonical serialization and `ApprovalSigner` (verifying `expiresAt`, non-empty `scope.tools`, non-empty `scope.allowedHosts`, and rejecting wildcard `"*"` on write tools).
- [ ] Export `signLease`, `verifyLease`, and lease types from `packages/agent-safety/src/index.ts` with complete TSDoc.
- [ ] Extend `Rule` in `packages/harness/src/permissions/types.ts` and `matchRule()` in `rules.ts` to match normalized lowercase hosts (preventing `evil-zara.com` suffix spoofing), HTTP methods, URL path globs, and browser partition (`"public"` vs `"auth"`).
- [ ] Implement `packages/harness/src/permissions/leases.ts` with default-off opt-in (`leasesEnabled: false`), per-lease daily counter tracking, `maxUnitPriceUsd` checks, `denyTools` precedence, and `revokeLease(leaseId)`.
- [ ] Wire `leases.ts` into `PermissionPipeline` strictly after `hooks` and `deny[]` so a `deny` rule or `PermissionHook` always overrides any lease.
- [ ] Add unit and integration tests covering all edge cases and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| No leases configured or `leasesEnabled` omitted | External write falls through to Tier 4 `ask` (default-off) |
| Host `www.zara.com.evil.test` against allowed host `www.zara.com` | Does not match; denied or escalated |
| Lease expired by 1 ms (`now >= expiresAt`) | Lease ignored; call escalated to Tier 4 `ask` |
| Tool in both `scope.tools` and `scope.denyTools` | Hard deny (`denyTools` always wins) |
| `maxDailyOps: 2` reached on 3rd call | 3rd call rejected by lease; escalates to Tier 4 `ask` |
| `revokeLease(leaseId)` called before next dispatch | Subsequent call immediately fails lease check |
| Tampered `maxUnitPriceUsd` on signed lease | `verifyLease()` fails with `invalid_signature` |
| Lease requires `requireCheckPass: ["no-fake-sale-30d"]` without verifier verdict | Fail closed; lease cannot approve without `YES` verdicts |

## Acceptance criteria

- [ ] `Rule` matches `hosts`, `urlPatterns`, `methods`, and `partition` deterministically without regex backtracking vulnerabilities.
- [ ] Tier 3 leases stay disabled by default and never override `hooks` or `deny[]`.
- [ ] Every exported symbol has TSDoc (`pnpm check:api-docs` green).

## Tests

- `packages/agent-safety/test/lease.test.ts` (minimum 8 cases covering signing, tampering, expiry, canonical field order, wildcard refusal).
- `packages/harness/test/permissions/http-leases.test.ts` (minimum 12 cases covering HTTP matching, suffix spoofing, partition separation, default-off behavior, price/daily caps, revocation, `deny[]` override).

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

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z1`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
