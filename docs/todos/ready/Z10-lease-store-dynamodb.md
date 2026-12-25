# Z10: Add a lease store on DynamoDB

| Field | Value |
| --- | --- |
| ID | `Z10` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z1 |
| ADRs | [0033](../../decisions/0033-three-deployment-targets.md), [0063](../../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md) |
| Branch | `todo/Z10-lease-store-dynamodb` |
| PR title | `feat(harness): add a lease store on DynamoDB` |
| Size | M |
| PR | — |

## Goal

Add `dynamoLeaseStore()`, a `LeaseStore` that keeps each lease's counted calls and its revocation in a DynamoDB table. `Z1` ships only a store on a local disk, so a host on DynamoDB has nowhere to keep a daily limit or a revocation that every instance sees.

## Context

- `packages/harness/src/permissions/types.ts` (from `Z1`): the `LeaseStore` interface and what each method promises.
- `packages/harness/src/testing/lease-store-conformance.ts` (from `Z1`): the suite this store must pass.
- `packages/harness/src/aws/dynamodb-common.ts` and `dynamodb-lock.ts`: our table layout options and conditional writes.
- [ADR 0033](../../decisions/0033-three-deployment-targets.md): every implementation of a portable seam passes one conformance suite.

## Scope

**In scope:**

- Implement `dynamoLeaseStore()` and export it from `@buildanagent/harness/aws/dynamodb`.
- Run `runLeaseStoreConformance()` against it with `reopen()`, so a second client of the same data is tested.

**Out of scope** (name the todo that covers it):

- Changes to the `LeaseStore` interface or the lease rules (`Z1`).
- Revoking leases automatically (`Z8`).

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/aws/dynamodb-lease-store.ts` | (new) `dynamoLeaseStore()` |
| `packages/harness/src/aws/dynamodb.ts` | Export it |
| `packages/harness/test/aws/dynamodb-lease-store.test.ts` | (new) Conformance and the edge cases |
| `packages/harness/README.md` and `llms.txt` | Name the store in the lease section |

## Steps

- [ ] Count an operation with one `TransactWriteItems`: put an item for the operation's `callKey` if none exists, and add 1 to the day's count only while it is below the limit. If the call's item is already there, add this operation's `decisionId` to it, on the condition that it still exists, and answer `reserved`. Map a failed condition on the count to `used_up`.
- [ ] Read a revocation with a strongly consistent read, so a revoked lease stops at the next call.
- [ ] Keep, for each counted call, the `decisionId` of every operation that counted it. `undoReservation()` removes one id, and the call stops counting when none is left, in one atomic step.
- [ ] Keep counts for each lease id and `expiresAt`. Write a lease's ended mark first, then delete its counts. Make the mark's absence a condition of the transaction that counts, so no count follows it. Do not rely on a TTL attribute for the mark or a revocation.
- [ ] Run the conformance suite, then add the edge cases below.
- [ ] Update the README and the permissions guide, regenerate `llms.txt` and the package guides, and add a changeset.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| 40 calls at once from two clients with a limit of 10 | Exactly 10 get `reserved` |
| A limit already reached, then a new client of the same data | `used_up` |
| One call reserved again, from either client, on the same day or the next | `reserved`, and one count |
| A call that got `used_up`, reserved again on a day with room | `reserved`, and one count |
| `hasRoom()` for a full day, and for a call already counted | `false`, then `true`; it counts nothing |
| `undoReservation()` twice, or for a call never counted | One count is given back, or none |
| `undoReservation()` by one of two decisions that counted a call | The call stays counted |
| `deleteExpired()` before, at and after a lease's end | Nothing is deleted, then the counts are; revocations stay |
| `reserveOperation()` for a lease whose counts were deleted | `used_up` |
| `revokeLease()` from one client | `isRevoked()` is true in the other from its next call |
| `revokeLease()` twice, or for a lease never used | Resolves, and the lease is revoked |
| A throttled or failed request | The call rejects, so the pipeline ignores the lease and the other rules and the mode decide |
| A retried transaction whose first try succeeded | `reserved`, and still one count |

## Acceptance criteria

- [ ] The conformance suite passes with no case skipped.
- [ ] `reserveOperation()` never reads a count and then writes it in a separate step.
- [ ] The portable `@buildanagent/harness/permissions` entry does not import this store.

## Tests

Run the suite against the fake client in `packages/harness/test/aws/fake-dynamodb.ts`, extending it if it lacks an expression this store needs. The tests make no network call. Cover every row of the edge-case table, and confirm that the concurrency test fails when the atomic condition is removed.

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

- `packages/harness/README.md`, `llms.txt` and the permissions guide.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

- The owner decides whether leases share the session table or have their own. A shared table needs less setup; a separate one can have narrower IAM permissions.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z10`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z10`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
